using System.Data.Common;
using System.Text.RegularExpressions;
using ClinicManagement.Infrastructure.Persistence;
using ClinicManagement.Infrastructure.Repositories;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Persistence;

/// <summary>
/// Every list searched in SQL finds a row by its patient through the patients page's own rule — N° exactly, the
/// primary and the extra phones, both name orders — beside the list's own keys, archived patients included.
/// Each repository's real read runs against a context that never connects; its first command is captured and thrown.
/// </summary>
public class PatientSearchInRecordListsTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private const string NumberTerm = "N° 247";

    private sealed class SqlCaptured(string sql) : Exception
    {
        public string Sql { get; } = sql;
    }

    private sealed class NeverConnect : DbConnectionInterceptor
    {
        public override InterceptionResult ConnectionOpening(
            DbConnection connection, ConnectionEventData eventData, InterceptionResult result) =>
            InterceptionResult.Suppress();

        public override ValueTask<InterceptionResult> ConnectionOpeningAsync(
            DbConnection connection, ConnectionEventData eventData, InterceptionResult result,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(InterceptionResult.Suppress());
    }

    private sealed class CaptureFirstCommand : DbCommandInterceptor
    {
        public override InterceptionResult<DbDataReader> ReaderExecuting(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result) =>
            throw new SqlCaptured(command.CommandText);

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default) =>
            throw new SqlCaptured(command.CommandText);

        public override ValueTask<InterceptionResult<object>> ScalarExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<object> result,
            CancellationToken cancellationToken = default) =>
            throw new SqlCaptured(command.CommandText);
    }

    private static ApplicationDbContext Context() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=localhost;Database=never_connected;Username=none;Password=none")
            .AddInterceptors(new NeverConnect(), new CaptureFirstCommand())
            .Options);

    private static async Task<string> SqlOf(Func<ApplicationDbContext, Task> read)
    {
        await using var db = Context();
        var thrown = await Assert.ThrowsAnyAsync<Exception>(() => read(db));

        for (Exception? ex = thrown; ex is not null; ex = ex.InnerException)
        {
            if (ex is SqlCaptured captured)
            {
                return captured.Sql;
            }
        }

        throw new Xunit.Sdk.XunitException($"No SQL was captured: {thrown.GetType().Name}: {thrown.Message}");
    }

    private static (Func<ApplicationDbContext, Task> Read, string OwnKeyColumn) ListRead(string list, string term) =>
        list switch
        {
            "factures" => (db => new InvoiceRepository(db).GetFilteredAsync(ClinicId, searchTerm: term), "Number"),
            "devis" => (db => new TreatmentPlanRepository(db).GetFilteredAsync(ClinicId, searchTerm: term), "Title"),
            "traitements-suivis" => (db => new TreatmentPlanRepository(db).GetTreatmentsInProgressAsync(
                ClinicId, paging: null, searchTerm: term), "Number"),
            "bons-de-labo" => (db => new LabWorkOrderRepository(db).GetByClinicIdAsync(ClinicId, searchTerm: term), "Prosthetist"),
            "liste-d-attente" => (db => new WaitingListRepository(db).GetByClinicIdAsync(ClinicId, searchTerm: term), "Note"),
            "series-recurrentes" => (db => new RecurringAppointmentRepository(db).GetByClinicIdAsync(
                ClinicId, searchTerm: term), "DoctorName"),
            _ => throw new ArgumentOutOfRangeException(nameof(list), list, null),
        };

    public static TheoryData<string> Lists => new()
    {
        "factures", "devis", "traitements-suivis", "bons-de-labo", "liste-d-attente", "series-recurrentes",
    };

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task A_List_Matches_Its_Patient_By_Number_And_By_Every_Phone(string list)
    {
        var (read, _) = ListRead(list, NumberTerm);

        var sql = await SqlOf(read);

        Assert.Matches("\"Number\" = @", sql);
        Assert.Contains("\"PhoneNumber\"", sql, StringComparison.Ordinal);
        Assert.Contains("\"PatientPhoneNumbers\"", sql, StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task A_List_Matches_Its_Patient_By_Name_In_Both_Orders(string list)
    {
        var (read, _) = ListRead(list, "ben salah");

        var sql = await SqlOf(read);

        var firstThenLast = Regex.Matches(sql, "\"FirstName\" \\|\\| ' ' \\|\\| [a-z0-9]+\\.\"LastName\"").Count;
        var lastThenFirst = Regex.Matches(sql, "\"LastName\" \\|\\| ' ' \\|\\| [a-z0-9]+\\.\"FirstName\"").Count;
        Assert.True(firstThenLast > 0 && lastThenFirst > 0, sql);
    }

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task A_List_Still_Matches_Its_Own_Keys(string list)
    {
        var (read, ownKeyColumn) = ListRead(list, NumberTerm);

        var sql = await SqlOf(read);

        Assert.Matches($"\"{ownKeyColumn}\"\\) ILIKE @", sql);
    }

    // A filter, not a column: a list that includes its patient selects "IsArchived" without narrowing on it.
    private static readonly Regex ArchivedFilter = new("NOT \\(?[a-z0-9]+\\.\"IsArchived\"|\"IsArchived\" (=|<>)");

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task An_Archived_Patients_Rows_Stay_Findable(string list)
    {
        var (read, _) = ListRead(list, NumberTerm);

        var sql = await SqlOf(read);

        Assert.DoesNotMatch(ArchivedFilter, sql);
    }

    [Fact]
    public async Task The_Archived_Check_Sees_A_Real_Archived_Filter()
    {
        var sql = await SqlOf(db => new PatientRepository(db).GetByClinicIdAsync(ClinicId, includeArchived: false));

        Assert.Matches(ArchivedFilter, sql);
    }

    [Fact]
    public async Task The_Id_Lookup_For_In_Memory_Lists_Is_The_Same_Rule_Scoped_To_The_Clinic_Archived_Included()
    {
        var sql = await SqlOf(db => new PatientRepository(db).GetIdsMatchingSearchAsync(ClinicId, NumberTerm));

        Assert.Matches("\"Number\" = @", sql);
        Assert.Contains("\"PatientPhoneNumbers\"", sql, StringComparison.Ordinal);
        Assert.Contains("\"ClinicId\" = @", sql, StringComparison.Ordinal);
        Assert.DoesNotMatch(ArchivedFilter, sql);
    }

    [Fact]
    public async Task Without_A_Term_A_List_Asks_Nothing_Of_The_Patients()
    {
        var sql = await SqlOf(db => new InvoiceRepository(db).GetFilteredAsync(ClinicId, searchTerm: null));

        Assert.DoesNotContain("\"PatientPhoneNumbers\"", sql, StringComparison.Ordinal);
    }
}
