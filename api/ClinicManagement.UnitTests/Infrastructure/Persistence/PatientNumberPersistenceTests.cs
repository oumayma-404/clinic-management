using System.Reflection;
using System.Text.RegularExpressions;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Infrastructure.Persistence;
using ClinicManagement.UnitTests.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Persistence;

/// <summary>
/// « N° patient » is given by the database (trigger <c>trg_patients_assign_number</c>), never by C#: what the EF model,
/// the hand-written migration and the PC de secours return must agree on for that to hold. The trigger itself is SQL —
/// proven on a database copy and by <c>e2e/relay-roundtrip</c>, never here.
/// </summary>
public class PatientNumberPersistenceTests
{
    private static ApplicationDbContext ModelOnly() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=localhost;Database=model_only;Username=none;Password=none").Options);

    private static IEntityType PatientEntity(ApplicationDbContext db) => db.Model.FindEntityType(typeof(Patient))!;

    private static string MigrationsDirectory() =>
        Path.Combine(SolutionSources.Root().FullName, "ClinicManagement.Infrastructure", "Migrations");

    private static string MigrationSource() =>
        File.ReadAllText(Path.Combine(MigrationsDirectory(), PatientNumbering.Migration + ".cs"));

    private static string InfrastructureSource(string file) =>
        File.ReadAllText(Path.Combine(SolutionSources.Root().FullName, "ClinicManagement.Infrastructure", "Persistence", file));

    /// <summary>Why a migration's source would leave the uniqueness a plain index, or null when it keeps it deferrable.</summary>
    private static string? DeferrabilityLost(string source)
    {
        if (!source.Contains(PatientNumbering.UniqueConstraint, StringComparison.Ordinal))
        {
            return null;
        }

        var readded = Regex.IsMatch(source,
            $@"ADD CONSTRAINT \\?""{PatientNumbering.UniqueConstraint}\\?"" UNIQUE[^;]*DEFERRABLE INITIALLY IMMEDIATE");
        return readded ? null : $"names {PatientNumbering.UniqueConstraint} without re-adding it DEFERRABLE INITIALLY IMMEDIATE";
    }

    [Fact]
    public void The_Number_Is_Sent_Only_When_Set_And_Never_Written_By_An_Update()
    {
        using var db = ModelOnly();
        var number = PatientEntity(db).FindProperty(nameof(Patient.Number))!;

        Assert.Equal(ValueGenerated.OnAdd, number.ValueGenerated);
        // An identity column is one sequence for every cabinet — never 1, 2, 3 per cabinet.
        Assert.Equal(NpgsqlValueGenerationStrategy.None, number.GetValueGenerationStrategy());
        Assert.Equal(PropertySaveBehavior.Save, number.GetBeforeSaveBehavior());
        Assert.Equal(PropertySaveBehavior.Ignore, number.GetAfterSaveBehavior());
    }

    [Fact]
    public void The_Unique_Index_Has_The_Name_Of_The_Deferrable_Constraint_The_Migration_Creates()
    {
        using var db = ModelOnly();
        var index = PatientEntity(db).GetIndexes()
            .Single(i => i.Properties.Select(p => p.Name).SequenceEqual(new[] { nameof(Patient.ClinicId), nameof(Patient.Number) }));

        Assert.True(index.IsUnique);
        Assert.Equal(PatientNumbering.UniqueConstraint, index.GetDatabaseName());
        Assert.Matches(
            $@"ADD CONSTRAINT ""{PatientNumbering.UniqueConstraint}"" UNIQUE \(""ClinicId"", ""Number""\)\s+DEFERRABLE INITIALLY IMMEDIATE",
            MigrationSource());
    }

    [Fact]
    public void A_Number_Below_One_Is_Refused_By_The_Database()
    {
        using var db = ModelOnly();

        var designTime = db.GetService<IDesignTimeModel>().Model.FindEntityType(typeof(Patient))!;

        var check = Assert.Single(designTime.GetCheckConstraints(), c => c.Name == "CK_Patients_Number_Positive");
        Assert.Equal("\"Number\" > 0", check.Sql);
    }

    [Fact]
    public void A_Return_From_The_Pc_De_Secours_Never_Overwrites_A_Patient_Number()
    {
        using var db = ModelOnly();
        var plan = ClinicRelayScope.For(db.Model);
        static IReadOnlySet<string> Columns(string method, ClinicRelayTable table) =>
            (IReadOnlySet<string>)typeof(ClinicRelayRowStore)
                .GetMethod(method, BindingFlags.NonPublic | BindingFlags.Static)!
                .Invoke(null, new object[] { table })!;

        var patients = plan.Find(nameof(Patient))!;
        Assert.Contains(nameof(Patient.Number), Columns("ReturnKeptColumns", patients));
        Assert.Superset(new HashSet<string>(Columns("CloudKeptColumns", patients)), new HashSet<string>(Columns("ReturnKeptColumns", patients)));

        var appointments = plan.Find(nameof(Appointment))!;
        Assert.Equal(Columns("CloudKeptColumns", appointments).Order(), Columns("ReturnKeptColumns", appointments).Order());
    }

    [Fact]
    public void The_Migration_Declares_Every_Object_The_Sql_Names()
    {
        var migration = MigrationSource();

        Assert.Contains($"CREATE OR REPLACE FUNCTION \"{PatientNumbering.ReserveFunction}\"(", migration, StringComparison.Ordinal);
        Assert.Contains($"CREATE OR REPLACE FUNCTION \"{PatientNumbering.NextFunction}\"(p_clinic_id uuid)", migration, StringComparison.Ordinal);
        Assert.Contains($"CREATE TABLE \"{PatientNumbering.CounterTable}\"", migration, StringComparison.Ordinal);
        Assert.Contains($"NEW.\"Number\" := \"{PatientNumbering.NextFunction}\"(NEW.\"ClinicId\")", migration, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("ClinicRelayRowStore.Handback.cs")]
    [InlineData("ClinicArchiveStore.cs")]
    public void The_Archive_And_The_Return_Reserve_Numbers_Through_The_Declared_Function(string file)
    {
        var source = InfrastructureSource(file);

        Assert.Contains("PatientNumbering.ReserveFunction", source, StringComparison.Ordinal);
        Assert.DoesNotContain("fn_patients_", source, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("migrationBuilder.DropIndex(name: \"IX_Patients_ClinicId_Number\", table: \"Patients\");", true)]
    [InlineData("migrationBuilder.CreateIndex(name: \"IX_Patients_ClinicId_Number\", table: \"Patients\", columns: new[] { \"ClinicId\", \"Number\" }, unique: true);", true)]
    [InlineData("migrationBuilder.RenameIndex(name: \"IX_Patients_ClinicId_Number\", table: \"Patients\", newName: \"IX_Patients_Number\");", true)]
    [InlineData("ALTER TABLE \"Patients\" ADD CONSTRAINT \"IX_Patients_ClinicId_Number\" UNIQUE (\"ClinicId\", \"Number\");", true)]
    [InlineData("ALTER TABLE \"Patients\" ADD CONSTRAINT \"IX_Patients_ClinicId_Number\" UNIQUE (\"ClinicId\", \"Number\") DEFERRABLE INITIALLY IMMEDIATE;", false)]
    [InlineData("migrationBuilder.AddColumn<string>(name: \"Nickname\", table: \"Patients\");", false)]
    public void The_Deferrability_Rule_Flags_An_Index_Operation_On_The_Constraint(string source, bool flagged)
    {
        Assert.Equal(flagged, DeferrabilityLost(source) is not null);
    }

    [Fact]
    public void No_Later_Migration_Turns_The_Number_Constraint_Back_Into_A_Plain_Index()
    {
        Assert.Null(DeferrabilityLost(MigrationSource()));

        var later = Directory.GetFiles(MigrationsDirectory(), "2*.cs")
            .Where(f => !f.EndsWith(".Designer.cs", StringComparison.Ordinal))
            .Where(f => string.CompareOrdinal(Path.GetFileNameWithoutExtension(f), PatientNumbering.Migration) > 0)
            .Select(f => (File: Path.GetFileName(f), Reason: DeferrabilityLost(File.ReadAllText(f))))
            .Where(m => m.Reason is not null)
            .Select(m => $"{m.File}: {m.Reason}")
            .ToList();

        Assert.Empty(later);
    }
}
