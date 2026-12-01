using System.Text.Json;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Relay;
using ClinicManagement.Application.Features.Relay.Commands;
using ClinicManagement.Application.Features.Relay.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Relay;

/// <summary>
/// « À reprendre » (<c>clinic-pc-copy</c> US-7, AC-7.3 → AC-7.5) and the French line each listed record reads as
/// (AC-5.6, AC-7.4): what an overruled PC held becomes one line per record, never applied, once per cut.
/// </summary>
public class RelayReEnterTests
{
    private const string Build = "20261008_Return+1.0.0+aaaaaaaaaaaa";
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid PatientId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly IReadOnlyDictionary<Guid, string> Names = new Dictionary<Guid, string> { [PatientId] = "Amel Trabelsi" };

    // ---- the French line ------------------------------------------------------------------------------------------

    [Fact]
    public void Each_Record_Reads_As_What_It_Is_Never_As_Json()
    {
        Assert.Equal("Amel Trabelsi", RelayRecordSummary.Describe("Patient", "{\"FirstName\":\"Amel\",\"LastName\":\"Trabelsi\"}", Names));
        Assert.Equal("Fournitures — 22,000 DT — 08/10/2026",
            RelayRecordSummary.Describe("Expense", "{\"Description\":\"Fournitures\",\"Amount\":22,\"ExpenseDate\":\"2026-10-08T10:00:00+00:00\"}", Names));
        Assert.Equal("Note d'honoraires 2026-0793 — 50,000 DT — Amel Trabelsi",
            RelayRecordSummary.Describe("Invoice", $"{{\"Number\":\"2026-0793\",\"TotalTtc\":50,\"PatientId\":\"{PatientId}\"}}", Names));
        Assert.Equal("Rendez-vous du 11/10/2026 à 14:00 — Amel Trabelsi",
            RelayRecordSummary.Describe("Appointment", $"{{\"AppointmentDateTime\":\"2026-10-11T13:00:00+00:00\",\"PatientId\":\"{PatientId}\"}}", Names));
        Assert.Null(RelayRecordSummary.Describe("Patient", null, Names));
        Assert.Null(RelayRecordSummary.Describe("Patient", "not json", Names));
    }

    // [AC-7.5] A numbered document printed on an overruled PC is flagged — only on « À reprendre », only with a number.
    [Fact]
    public void A_Document_Numbered_On_An_Overruled_Pc_Is_Flagged_To_Be_Redone()
    {
        Assert.Equal("Document n° 2026-0042 remis au patient : ce numéro n'est pas valable, à refaire.",
            RelayRecordSummary.Warning(RelayReviewKind.ToReEnter, "Invoice", "{\"Number\":\"2026-0042\"}"));
        Assert.Null(RelayRecordSummary.Warning(RelayReviewKind.BothChanged, "Invoice", "{\"Number\":\"2026-0042\"}"));
        Assert.Null(RelayRecordSummary.Warning(RelayReviewKind.ToReEnter, "Invoice", "{\"Number\":null}"));
        Assert.Null(RelayRecordSummary.Warning(RelayReviewKind.ToReEnter, "Expense", "{\"Number\":\"x\"}"));
    }

    // ---- the lines -----------------------------------------------------------------------------------------------

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private static RelayHandbackRequest Cut(params RelayRow[] rows) =>
        new(Guid.NewGuid(), 40, DateTime.UtcNow.AddHours(-2), Array.Empty<RelayHandbackChange>(), rows,
            new[] { new RelayHandbackJournalEntry("local|desk", "desk@cabinet.tn", "Invoice", "n1", (int)AuditAction.Insert, null, DateTime.UtcNow.AddHours(-1)) },
            Array.Empty<RelaySignInTrace>(), Array.Empty<RelayRecoveryCodeUse>());

    // Review finding 3 (2026-10-13): every row of the cut is kept — a note AND its lines and payment, a fiche AND its acts.
    // It used to keep only the rows pointing to nothing else, and the PC then copied the cloud afresh: a fiche's acts and
    // a note's payment were gone from both sides. Accounts and delivery state stay out; a deletion is kept.
    [Fact]
    public void Every_Row_Of_The_Cut_Is_Kept_Not_Only_The_Records_Roots()
    {
        var cut = Cut(
            new RelayRow("Invoice", "n1", Json("{\"Number\":\"2026-P0A1B2C3D\"}")),
            new RelayRow("InvoiceLine", "l1", Json("{\"Designation\":\"Détartrage\"}")),
            new RelayRow("Payment", "p1", Json("{\"Amount\":60}")),
            new RelayRow("DentalRecordAct", "a1", Json("{\"ProcedureName\":\"Obturation\"}")),
            new RelayRow("User", "local|u1", Json("{}")),
            new RelayRow("Notification", "r1", Json("{}")),
            new RelayRow("Expense", "e1", null));
        IEnumerable<RelayRowKey> Refs(string table, JsonElement _) => table switch
        {
            "InvoiceLine" or "Payment" => new[] { new RelayRowKey("Invoice", "n1") },
            _ => Array.Empty<RelayRowKey>(),
        };

        var lines = ListOverruledCutCommandHandler.Lines(cut, Refs);

        Assert.Equal(
            new[] { ("DentalRecordAct", "a1"), ("Expense", "e1"), ("Invoice", "n1"), ("InvoiceLine", "l1"), ("Payment", "p1") },
            lines.Select(l => (l.Key.Table, l.Key.Key)));
        Assert.Null(lines.Single(l => l.Key.Table == "Expense").Json);
        Assert.Contains("Détartrage", lines.Single(l => l.Key.Table == "InvoiceLine").Json);
        Assert.Contains("60", lines.Single(l => l.Key.Table == "Payment").Json);
    }

    private static ClinicRelay Relay(bool reclaimed)
    {
        var now = DateTime.UtcNow;
        var (relay, _) = ClinicRelay.BeginPairing(ClinicId, "PC", "local|admin", now.AddDays(-1));
        relay.Pair("PC", "key", null, null, Build, now.AddDays(-1));
        if (reclaimed)
        {
            relay.Reclaim("local|admin", now.AddMinutes(-30));
        }

        return relay;
    }

    private static async Task<(ClinicManagement.Application.Common.Models.Result<RelayHandbackResultDto> Result, List<RelayReviewItem> Added)> ListAsync(
        ClinicRelay relay, RelayHandbackRequest cut, List<RelayReviewItem>? existing = null)
    {
        var context = new Mock<IClinicContext>();
        context.Setup(c => c.GetUserId()).Returns(relay.Subject);
        var relays = new Mock<IClinicRelayRepository>();
        relays.Setup(r => r.GetByIdAcrossClinicsAsync(relay.Id, It.IsAny<CancellationToken>())).ReturnsAsync(relay);
        var build = new Mock<IRelayBuildInfo>();
        build.Setup(b => b.Current).Returns(Build);
        var store = new Mock<IRelayHandbackStore>();
        store.Setup(s => s.References(It.IsAny<string>(), It.IsAny<JsonElement>())).Returns(Array.Empty<RelayRowKey>());
        store.Setup(s => s.CurrentRowsAsync(ClinicId, It.IsAny<IReadOnlyCollection<RelayRowKey>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<RelayRowKey, string>());
        var added = new List<RelayReviewItem>();
        var reviews = new Mock<IRelayReviewItemRepository>();
        reviews.Setup(r => r.GetForCutAsync(relay.Id, It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(existing ?? new List<RelayReviewItem>());
        reviews.Setup(r => r.AddRangeAsync(It.IsAny<IReadOnlyCollection<RelayReviewItem>>(), It.IsAny<CancellationToken>()))
            .Callback<IReadOnlyCollection<RelayReviewItem>, CancellationToken>((i, _) => added.AddRange(i))
            .Returns(Task.CompletedTask);

        var handler = new ListOverruledCutCommandHandler(context.Object, relays.Object, new TenantScope(NullLogger<TenantScope>.Instance),
            build.Object, store.Object, reviews.Object, new Mock<IAuditEntryRepository>().Object, new Mock<IUnitOfWork>().Object,
            NullLogger<ListOverruledCutCommandHandler>.Instance);
        return (await handler.Handle(new ListOverruledCutCommand(cut, Build), CancellationToken.None), added);
    }

    // [AC-7.3] Every record is listed « À reprendre », with who entered it on the PC — and nothing is applied.
    [Fact]
    public async Task An_Overruled_Cut_Is_Listed_With_Who_Entered_Each_Record()
    {
        var (result, added) = await ListAsync(Relay(reclaimed: true), Cut(new RelayRow("Invoice", "n1", Json("{\"Number\":\"2026-0042\"}"))));

        Assert.True(result.IsSuccess, result.Error);
        var item = Assert.Single(added);
        Assert.Equal(RelayReviewKind.ToReEnter, item.Kind);
        Assert.Equal("desk@cabinet.tn", item.CabinetChangedBy);
        Assert.Contains("2026-0042", item.CabinetVersion);
    }

    [Fact]
    public async Task A_Cut_Already_Listed_Is_Not_Listed_Twice_And_A_Cut_Nobody_Overruled_Is_Refused()
    {
        var relay = Relay(reclaimed: true);
        var cut = Cut(new RelayRow("Invoice", "n1", Json("{}")));
        var existing = new List<RelayReviewItem>
        {
            new(ClinicId, relay.Id, cut.CutSinceUtc!.Value, RelayReviewKind.ToReEnter, "Invoice", "n1", null, "{}", null, null, null, DateTime.UtcNow),
        };

        var (again, added) = await ListAsync(relay, cut, existing);
        Assert.True(again.Value!.AlreadyApplied);
        Assert.Empty(added);

        var (refused, _) = await ListAsync(Relay(reclaimed: false), cut);
        Assert.Equal(RelayRefusals.NotOverruledCode, refused.Code);
    }

    // A PC whose cut this cloud already took back, and which it does not fence for (Dr Hamdane, 2026-11-30): its lease was
    // unreadable and claims « since 1970 ». Not reclaimed — yet never takeable either.
    private static ClinicRelay ReturnedRelay(DateTime cutSince)
    {
        var relay = Relay(reclaimed: false);
        relay.RecordHeartbeat(new RelayHeartbeat(40, 100, true, 0, 0, null, false, Build, null, null, null, null,
            Holding: true, HoldingSinceUtc: cutSince), 40, cutSince.AddMinutes(1));
        var id = Guid.NewGuid();
        relay.RecordHandbackApplied(id, cutSince, cutSince.AddHours(1));
        relay.ConfirmReturn(id, cutSince.AddHours(1));
        return relay;
    }

    private static RelayHandbackRequest StaleCut(DateTime claimedSince, DateTime firstSave) =>
        Cut(new RelayRow("Patient", "p1", Json("{\"Notes\":\"allergie\"}"))) with
        {
            CutSinceUtc = claimedSince,
            Changes = new[]
            {
                new RelayHandbackChange(2, "Patient", "p1", false, null, firstSave.AddMinutes(3)),
                new RelayHandbackChange(1, "Patient", "p1", false, null, firstSave),
            },
        };

    // The saves of a stale cut are listed like an overruled cut's — under the day they began, not the 1970 the lease
    // claims, so a second stale cut of the same PC is never mistaken for this one and silently skipped.
    [Fact]
    public async Task A_Stale_Cut_Is_Listed_Under_The_Day_Its_Saves_Began()
    {
        var returned = DateTime.UtcNow.AddDays(-50);
        var firstSave = DateTime.UtcNow.AddDays(-14);
        var relay = ReturnedRelay(returned);
        Assert.Null(relay.ReclaimedAtUtc);

        var (result, added) = await ListAsync(relay, StaleCut(DateTime.UnixEpoch, firstSave));

        Assert.True(result.IsSuccess, result.Error);
        var item = Assert.Single(added);
        Assert.Equal(RelayReviewKind.ToReEnter, item.Kind);
        Assert.Equal(firstSave, item.CutSinceUtc);
        Assert.Contains("allergie", item.CabinetVersion);
    }

    // Only a cut the cloud already took back: a claim newer than the last returned cut is a real takeover, and nobody
    // overruled it — its saves go back by the ordinary return, never « À reprendre ».
    [Fact]
    public async Task A_Newer_Claim_Nobody_Overruled_Is_Still_Refused()
    {
        var returned = DateTime.UtcNow.AddDays(-50);
        var relay = ReturnedRelay(returned);

        var (refused, added) = await ListAsync(relay, StaleCut(returned.AddDays(1), returned.AddDays(1)));

        Assert.Equal(RelayRefusals.NotOverruledCode, refused.Code);
        Assert.Empty(added);
    }

    // A cloud locked for this PC's current takeover is never told a cut is stale (IsStaleCut needs no fence).
    [Fact]
    public void A_Claim_Is_Not_Stale_While_The_Cloud_Fences_For_This_Pc()
    {
        var returned = DateTime.UtcNow.AddDays(-50);
        var relay = ReturnedRelay(returned);
        Assert.True(relay.IsStaleCut(DateTime.UnixEpoch));

        relay.RecordHeartbeat(new RelayHeartbeat(40, 100, true, 0, 0, null, false, Build, null, null, null, null,
            Holding: true, HoldingSinceUtc: DateTime.UtcNow.AddMinutes(-5)), 40, DateTime.UtcNow);

        Assert.NotNull(relay.PcHoldingSinceUtc);
        Assert.False(relay.IsStaleCut(DateTime.UnixEpoch));
    }

    // [AC-7.4] What an overruled PC held stays on the bell until every record is « Repris ».
    [Fact]
    public void Records_To_Re_Enter_Stay_On_The_Admins_Bell()
    {
        var row = Assert.Single(RelayAlertRules.Wanted(Relay(reclaimed: false), null, Array.Empty<RelayAlert>(), DateTime.UtcNow,
            pendingReEntries: 2), r => r.Alert == RelayAlert.ToReEnter);

        Assert.Equal("2 enregistrements faits sur le PC de secours pendant la coupure sont à reprendre dans le cloud.", row.Message);
    }
}
