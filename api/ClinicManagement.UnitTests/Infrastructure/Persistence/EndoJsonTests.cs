using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.ValueObjects;
using ClinicManagement.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Persistence;

/// <summary><c>DentalRecordAct.Endo</c>'s column: camelCase out, any case in, enums by name, null when empty. Model-only — no connection.</summary>
public class EndoJsonTests
{
    private static EndoRecord Record(decimal lt = 20.5m) => new(
        new[]
        {
            new EndoTooth(36, PulpDiagnosis.Necrose, ApicalDiagnosis.AbcesApicalChronique,
                new EndoTests(ColdResponse.Absente, true, false),
                new[] { new EndoCanal("MV", lt, "Cuspide MV", 25, 6, 25, EndoCanalState.Bouche) }),
        },
        new EndoSession(true, new[] { Irrigant.Hypochlorite }, IntracanalMedication.HydroxydeDeCalcium, true,
            ObturationTechnique.ConeUnique, "AH Plus", new[] { EndoIncident.Butee }));

    [Fact]
    public void Serialize_Writes_CamelCase_And_Enums_By_Name()
    {
        var json = EndoJson.Serialize(Record());

        Assert.Contains("\"workingLengthMm\":20.5", json);
        Assert.Contains("\"pulp\":\"Necrose\"", json);
        Assert.Contains("\"state\":\"Bouche\"", json);
        Assert.Contains("\"irrigants\":[\"Hypochlorite\"]", json);
        Assert.DoesNotContain("WorkingLengthMm", json);
    }

    [Fact]
    public void Deserialize_Reads_A_PascalCase_Document()
    {
        var read = EndoJson.Deserialize(
            "{\"Teeth\":[{\"Tooth\":36,\"Pulp\":\"Necrose\",\"Canals\":[{\"Name\":\"MV\",\"WorkingLengthMm\":21,\"State\":\"Bouche\"}]}]}");

        var tooth = Assert.Single(read!.Teeth);
        Assert.Equal(PulpDiagnosis.Necrose, tooth.Pulp);
        var canal = Assert.Single(tooth.Canals);
        Assert.Equal(21m, canal.WorkingLengthMm);
        Assert.Equal(EndoCanalState.Bouche, canal.State);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void A_Blank_Column_Reads_As_No_Record(string stored)
    {
        Assert.Null(EndoJson.Deserialize(stored));
    }

    [Fact]
    public void A_Full_Record_Survives_The_Round_Trip()
    {
        var json = EndoJson.Serialize(Record());

        Assert.Equal(json, EndoJson.Serialize(EndoJson.Deserialize(json)!));
    }

    [Fact]
    public void The_Comparer_Sees_An_Edit_Inside_A_Canal()
    {
        Assert.True(EndoJson.Comparer.Equals(Record(), Record()));
        Assert.False(EndoJson.Comparer.Equals(Record(20.5m), Record(21m)));
        Assert.True(EndoJson.Comparer.Equals(null, null));
        Assert.False(EndoJson.Comparer.Equals(null, Record()));
        Assert.Equal(EndoJson.Comparer.GetHashCode(Record()), EndoJson.Comparer.GetHashCode(Record()));
    }

    [Fact]
    public void The_Endo_Column_Is_Nullable_Text_In_The_Model_And_The_Snapshot()
    {
        using var db = new ApplicationDbContext(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=localhost;Database=model_only;Username=none;Password=none")
            .Options, null);

        var live = db.Model.FindEntityType(typeof(DentalRecordAct))!.FindProperty(nameof(DentalRecordAct.Endo))!;
        var snapshot = db.GetService<IMigrationsAssembly>().ModelSnapshot!.Model
            .FindEntityType(typeof(DentalRecordAct).FullName!)!.FindProperty(nameof(DentalRecordAct.Endo))!;

        Assert.Equal("text", live.GetColumnType());
        Assert.True(live.IsNullable);
        Assert.NotNull(live.GetValueConverter());
        Assert.Equal("text", snapshot.GetColumnType());
        Assert.True(snapshot.IsNullable);
    }
}
