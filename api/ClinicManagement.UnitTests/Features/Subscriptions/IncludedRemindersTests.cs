using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Commands;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Services;
using ClinicManagement.UnitTests.Features.Messaging;
using ClinicManagement.UnitTests.Features.Platform;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Subscriptions;

/// <summary>
/// A paid period sold « avec rappels SMS » (owner, 2026-12-15): the reminders and their forfait switch on the first day
/// the period covers — the day after the free trial — and a period recorded without the option switches nothing.
/// </summary>
public class IncludedRemindersTests
{
    private static readonly Guid ClinicId = SubscriptionVendorHarness.ClinicId;
    private static readonly Guid AccountId = Guid.Parse("aaaaaaaa-1111-1111-1111-aaaaaaaaaaaa");
    private static readonly string SoldBy = AuditActor.Console(AccountId).UserId;
    private static readonly DateTime LongAgo = new(2026, 1, 1, 9, 0, 0, DateTimeKind.Utc);

    private readonly SubscriptionVendorHarness _harness = new();
    private readonly FakeMessagingAllowanceRepository _allowances = new();
    private readonly Mock<IRemindersAnnouncer> _announcer = new();
    private readonly Mock<IReminderScheduler> _scheduler = new();
    private readonly FakeAccessLedger _journal = new();

    public IncludedRemindersTests()
    {
        _harness.Clinics
            .Setup(c => c.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Clinic(ClinicId, "Cabinet Ben Ali", city: "Tunis"));

        _announcer
            .Setup(a => a.StageForAccountAsync(
                ClinicId, It.IsAny<int>(), It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<DateTime>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid clinicId, int messages, Guid requestId, Guid accountId, DateTime now, CancellationToken _) =>
                PlatformNewsBroadcast.CreateForClinic(
                    requestId, clinicId, PlatformNewsTopic.RemindersActivated, "Objet",
                    RemindersActivatedAnnouncement.Items(messages), [], accountId, "Console", now));
    }

    // ------------------------------------------------------------------ the rule

    private static SubscriptionPeriod Entry(
        SubscriptionPeriodKind kind,
        DateTime recordedOn,
        int minute,
        int? months = null,
        int? days = null,
        DateTime? until = null,
        bool reminders = false) =>
        SubscriptionPeriod.Create(
            ClinicId, kind, recordedOn, recordedOn.AddHours(9).AddMinutes(minute),
            durationMonths: months, durationDays: days, explicitEndsOn: until,
            recordedBy: SoldBy, includesReminders: reminders);

    /// <summary>TDental's own ledger: trial, then a complimentary extension to 06/01, then a year sold with SMS.</summary>
    private static (IReadOnlyList<SubscriptionPeriod> Ledger, SubscriptionPeriod Year) TDentalShape()
    {
        var trial = Entry(SubscriptionPeriodKind.Trial, new DateTime(2026, 11, 20), 0, days: 30);
        var extension = Entry(SubscriptionPeriodKind.Complimentary, new DateTime(2026, 12, 15), 0,
            until: new DateTime(2027, 1, 6));
        var year = Entry(SubscriptionPeriodKind.Paid, new DateTime(2026, 12, 16), 0, months: 12, reminders: true);
        return (new[] { trial, extension, year }, year);
    }

    [Fact]
    public void A_Year_Sold_During_The_Trial_Starts_Its_Reminders_The_Day_After_The_Trial()
    {
        var (ledger, year) = TDentalShape();

        Assert.Equal(new DateTime(2027, 1, 7), IncludedReminders.StartDayOf(ledger, year.Id));
        Assert.Equal(new DateTime(2027, 1, 7), IncludedReminders.StartsOn(ledger, new DateTime(2026, 12, 16)));
        Assert.Empty(IncludedReminders.DueOn(ledger, new DateTime(2027, 1, 6)));
        Assert.Same(year, Assert.Single(IncludedReminders.DueOn(ledger, new DateTime(2027, 1, 7))));
    }

    // A pass missed on the start day still starts it later in the period.
    [Fact]
    public void A_Period_Already_Under_Way_Is_Still_Due()
    {
        var (ledger, year) = TDentalShape();

        Assert.Same(year, Assert.Single(IncludedReminders.DueOn(ledger, new DateTime(2027, 3, 1))));
    }

    // Starting a forfait for a stretch that is over would switch on a cabinet nobody is paying for.
    [Fact]
    public void A_Period_That_Has_Ended_Is_Never_Started()
    {
        var (ledger, _) = TDentalShape();

        Assert.Empty(IncludedReminders.DueOn(ledger, new DateTime(2028, 1, 7)));
        Assert.Null(IncludedReminders.StartsOn(ledger, new DateTime(2028, 1, 7)));
    }

    [Fact]
    public void A_Cancelled_Or_Already_Started_Period_Is_Not_Due()
    {
        var (ledger, year) = TDentalShape();
        year.MarkRemindersStarted(new DateTime(2027, 1, 7, 0, 0, 0, DateTimeKind.Utc));

        Assert.Empty(IncludedReminders.DueOn(ledger, new DateTime(2027, 1, 8)));
        Assert.Null(IncludedReminders.StartsOn(ledger, new DateTime(2027, 1, 8)));
        Assert.Equal(new DateTime(2027, 1, 7), IncludedReminders.StartDayOf(ledger, year.Id));

        var (other, otherYear) = TDentalShape();
        otherYear.Cancel("Erreur de saisie", SoldBy, DateTime.UtcNow);
        Assert.Empty(IncludedReminders.DueOn(other, new DateTime(2027, 1, 7)));
        Assert.Null(IncludedReminders.StartDayOf(other, otherYear.Id));
    }

    [Fact]
    public void A_Period_Without_The_Option_Starts_Nothing()
    {
        var trial = Entry(SubscriptionPeriodKind.Trial, new DateTime(2026, 11, 20), 0, days: 30);
        var year = Entry(SubscriptionPeriodKind.Paid, new DateTime(2026, 12, 16), 1, months: 12);

        Assert.Empty(IncludedReminders.DueOn(new[] { trial, year }, new DateTime(2027, 1, 1)));
        Assert.Null(IncludedReminders.StartDayOf(new[] { trial, year }, year.Id));
    }

    // ------------------------------------------------------------------ the entity

    [Fact]
    public void A_Trial_Cannot_Include_Reminders()
    {
        Assert.Throws<ArgumentException>(() =>
            Entry(SubscriptionPeriodKind.Trial, new DateTime(2026, 11, 20), 0, days: 30, reminders: true));
    }

    [Fact]
    public void Only_A_Period_Sold_With_Reminders_Can_Start_Them_And_The_First_Start_Stands()
    {
        var plain = Entry(SubscriptionPeriodKind.Paid, new DateTime(2026, 12, 16), 0, months: 12);
        Assert.Throws<InvalidOperationException>(() => plain.MarkRemindersStarted(DateTime.UtcNow));

        var sold = Entry(SubscriptionPeriodKind.Paid, new DateTime(2026, 12, 16), 0, months: 12, reminders: true);
        var first = new DateTime(2027, 1, 7, 0, 5, 0, DateTimeKind.Utc);
        sold.MarkRemindersStarted(first);
        sold.MarkRemindersStarted(first.AddMinutes(15));

        Assert.Equal(first, sold.RemindersStartedAtUtc);
    }

    [Theory]
    [InlineData("console|aaaaaaaa-1111-1111-1111-aaaaaaaaaaaa", true)]
    [InlineData("console|00000000-0000-0000-0000-000000000000", false)]
    [InlineData("console|pas-un-guid", false)]
    [InlineData("job|IncludedRemindersJob", false)]
    [InlineData(null, false)]
    public void Only_A_Console_Author_Names_An_Account(string? userId, bool named)
    {
        Assert.Equal(named ? AccountId : null, AuditActor.ConsoleAccountIdOf(userId));
    }

    // ------------------------------------------------------------------ the starter

    private IncludedRemindersStarter Starter(bool sells = true)
    {
        var policy = new Mock<IMessagingAllowancePolicy>();
        policy.SetupGet(p => p.DefaultMessagesPerMonth).Returns(200);
        var availability = new Mock<IVendorMessagingAvailability>();
        availability.SetupGet(a => a.SellsVendorMessaging).Returns(sells);

        return new IncludedRemindersStarter(
            _harness.Subscriptions, _allowances, policy.Object, availability.Object, _announcer.Object,
            _scheduler.Object, _harness.UnitOfWork.Object, NullLogger<IncludedRemindersStarter>.Instance);
    }

    /// <summary>An entitlement holding <paramref name="entries"/>, folded.</summary>
    private ClinicSubscription Given(params SubscriptionPeriod[] entries)
    {
        var subscription = ClinicSubscription.For(ClinicId, LongAgo);
        foreach (var entry in entries)
        {
            _harness.Subscriptions.Seed(entry);
        }

        subscription.RecomputeFrom(entries, DateTime.UtcNow);
        _harness.Subscriptions.Subscription = subscription;
        // What signup provisions: a standing zero and this month's counting row.
        _allowances.Seed(MessagingAllowanceEntry.Provisioned(ClinicId, 0, ClinicClock.CurrentMonthKey(), LongAgo));
        _allowances.SeedMonth(ClinicMessagingMonth.For(ClinicId, ClinicClock.CurrentMonthKey(), 0, LongAgo));
        return subscription;
    }

    /// <summary>A period covering today, sold with the reminders — a cabinet whose trial ended.</summary>
    private static SubscriptionPeriod CoveringToday(bool reminders = true, string? recordedBy = null) =>
        SubscriptionPeriod.Create(
            ClinicId, SubscriptionPeriodKind.Paid, ClinicClock.ClinicToday(), LongAgo, durationMonths: 12,
            recordedBy: recordedBy ?? SoldBy, includesReminders: reminders);

    [Fact]
    public async Task On_The_Start_Day_The_Reminders_Switch_On_With_200_A_Month_And_The_Cabinet_Is_Told()
    {
        var period = CoveringToday();
        var subscription = Given(period);

        var start = await Starter().StartDueAsync(ClinicId);

        Assert.Equal(1, start.PeriodsStarted);
        Assert.True(start.SwitchedOn);
        Assert.NotNull(start.AnnouncementId);
        Assert.True(subscription.RemindersIncluded);
        Assert.Equal(SoldBy, subscription.RemindersIncludedChangedBy);
        Assert.NotNull(period.RemindersStartedAtUtc);
        Assert.Equal(200, MessagingAllowanceLedger.StandingInForce(
            _allowances.Entries.Select(e => e.ToLedgerEntry()).ToList(), ClinicClock.CurrentMonthKey()));
        Assert.Equal(1, _harness.Saves);
        _announcer.Verify(a => a.StageForAccountAsync(
            ClinicId, 200, It.IsAny<Guid>(), AccountId, It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Once);
        _scheduler.Verify(s => s.ResyncUpcomingForClinicAsync(ClinicId, It.IsAny<CancellationToken>()), Times.Once);
    }

    // Switched on by hand already: the period is marked, and nothing else moves — no second forfait, no second e-mail.
    [Fact]
    public async Task When_The_Reminders_Are_Already_On_The_Period_Is_Only_Marked()
    {
        var period = CoveringToday();
        var subscription = Given(period);
        subscription.SetRemindersIncluded(true, SoldBy, LongAgo);
        var allowancesBefore = _allowances.Entries.Count;

        var start = await Starter().StartDueAsync(ClinicId);

        Assert.Equal(1, start.PeriodsStarted);
        Assert.False(start.SwitchedOn);
        Assert.Null(start.AnnouncementId);
        Assert.NotNull(period.RemindersStartedAtUtc);
        Assert.Equal(allowancesBefore, _allowances.Entries.Count);
        Assert.Equal(1, _harness.Saves);
        _announcer.VerifyNoOtherCalls();
        _scheduler.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task Before_The_Start_Day_Nothing_Moves()
    {
        var trial = SubscriptionPeriod.Create(
            ClinicId, SubscriptionPeriodKind.Trial, ClinicClock.ClinicToday(), LongAgo, durationDays: 21);
        var year = SubscriptionPeriod.Create(
            ClinicId, SubscriptionPeriodKind.Paid, ClinicClock.ClinicToday(), LongAgo.AddMinutes(1),
            durationMonths: 12, recordedBy: SoldBy, includesReminders: true);
        var subscription = Given(trial, year);

        var start = await Starter().StartDueAsync(ClinicId);

        Assert.Same(IncludedRemindersStart.None, start);
        Assert.False(subscription.RemindersIncluded);
        Assert.Null(year.RemindersStartedAtUtc);
        Assert.Equal(0, _harness.Saves);
    }

    [Fact]
    public async Task Where_Reminders_Are_Not_Sold_Nothing_Starts()
    {
        var period = CoveringToday();
        Given(period);

        var start = await Starter(sells: false).StartDueAsync(ClinicId);

        Assert.Same(IncludedRemindersStart.None, start);
        Assert.Null(period.RemindersStartedAtUtc);
        Assert.Equal(0, _harness.Saves);
    }

    // A period not recorded from the console (a verb) switches on all the same, but has no account to sign an e-mail.
    [Fact]
    public async Task A_Period_Not_Sold_From_The_Console_Switches_On_Without_An_Announcement()
    {
        var period = CoveringToday(recordedBy: "job|subscription-grant");
        var subscription = Given(period);

        var start = await Starter().StartDueAsync(ClinicId);

        Assert.True(start.SwitchedOn);
        Assert.Null(start.AnnouncementId);
        Assert.True(subscription.RemindersIncluded);
        _announcer.VerifyNoOtherCalls();
    }

    // ------------------------------------------------------------------ « Enregistrer un paiement »

    private RecordSubscriptionPeriodCommandHandler Record(bool sells = true)
    {
        var availability = new Mock<IVendorMessagingAvailability>();
        availability.SetupGet(a => a.SellsVendorMessaging).Returns(sells);
        var scope = new TenantScope(NullLogger<TenantScope>.Instance);
        PlatformTenantScope.Declare(scope);

        return new RecordSubscriptionPeriodCommandHandler(
            _harness.Clinics.Object, _harness.Users.Object, _harness.Subscriptions, _journal,
            new FakePlatformSession { AccountId = AccountId, Email = "vendeur@editeur.tn" },
            _harness.UnitOfWork.Object, scope, _harness.Referrals.Object, _harness.StaffNotifications.Object,
            NullLogger<RecordSubscriptionPeriodCommandHandler>.Instance, availability.Object, Starter(sells));
    }

    private static RecordSubscriptionPeriodCommand AYear(bool withReminders) => new()
    {
        ClinicId = ClinicId,
        DurationMonths = 12,
        AmountDt = 1_200.000m,
        Method = nameof(SubscriptionPaymentMethod.Transfer),
        IncludesReminders = withReminders,
    };

    [Fact]
    public async Task A_Year_Recorded_During_The_Trial_With_Reminders_Says_When_They_Start_And_Starts_Nothing_Yet()
    {
        var today = ClinicClock.ClinicToday();
        var subscription = Given(SubscriptionPeriod.Create(
            ClinicId, SubscriptionPeriodKind.Trial, today, LongAgo, durationDays: 21));

        var result = await Record().Handle(AYear(withReminders: true), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(result.Value!.IncludesReminders);
        Assert.Equal(today.AddDays(21), result.Value.RemindersStartOn);
        Assert.Null(result.Value.RemindersStartedAt);
        Assert.Null(result.Value.AnnouncementId);
        Assert.True(_harness.Subscriptions.Entries[^1].IncludesReminders);
        Assert.False(subscription.RemindersIncluded);
    }

    // A lapsed cabinet: the year covers today, so the reminders start with the click rather than at the next pass.
    [Fact]
    public async Task A_Year_Recorded_On_A_Lapsed_Cabinet_Starts_Its_Reminders_At_Once()
    {
        var subscription = Given(SubscriptionPeriod.Create(
            ClinicId, SubscriptionPeriodKind.Trial, ClinicClock.ClinicToday().AddDays(-40), LongAgo, durationDays: 21));

        var result = await Record().Handle(AYear(withReminders: true), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(ClinicClock.ClinicToday(), result.Value!.RemindersStartOn);
        Assert.NotNull(result.Value.RemindersStartedAt);
        Assert.NotNull(result.Value.AnnouncementId);
        Assert.True(subscription.RemindersIncluded);
    }

    [Fact]
    public async Task A_Year_Recorded_Without_The_Option_Is_The_Subscription_Alone()
    {
        var subscription = Given(SubscriptionPeriod.Create(
            ClinicId, SubscriptionPeriodKind.Trial, ClinicClock.ClinicToday().AddDays(-40), LongAgo, durationDays: 21));

        var result = await Record().Handle(AYear(withReminders: false), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.False(result.Value!.IncludesReminders);
        Assert.Null(result.Value.RemindersStartOn);
        Assert.False(_harness.Subscriptions.Entries[^1].IncludesReminders);
        Assert.False(subscription.RemindersIncluded);
        Assert.Equal(1, _harness.Saves);
    }

    [Fact]
    public async Task The_Option_Is_Refused_Where_Reminders_Are_Not_Sold()
    {
        Given(SubscriptionPeriod.Create(
            ClinicId, SubscriptionPeriodKind.Trial, ClinicClock.ClinicToday(), LongAgo, durationDays: 21));
        var entriesBefore = _harness.Subscriptions.Entries.Count;

        var result = await Record(sells: false).Handle(AYear(withReminders: true), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(SetClinicRemindersIncludedFromConsoleCommandHandler.NotSoldCode, result.Code);
        Assert.Equal(entriesBefore, _harness.Subscriptions.Entries.Count);
        Assert.Equal(0, _harness.Saves);
    }

    // A repeated click on the same payment answers what the first recorded, reminders included.
    [Fact]
    public async Task A_Replay_Answers_The_Reminders_Of_The_First_Recording()
    {
        var today = ClinicClock.ClinicToday();
        Given(SubscriptionPeriod.Create(ClinicId, SubscriptionPeriodKind.Trial, today, LongAgo, durationDays: 21));
        var command = AYear(withReminders: true);
        command.IdempotencyKey = "pay-1";

        await Record().Handle(command, CancellationToken.None);
        var replay = await Record().Handle(command, CancellationToken.None);

        Assert.True(replay.IsSuccess);
        Assert.True(replay.Value!.AlreadyRecorded);
        Assert.True(replay.Value.IncludesReminders);
        Assert.Equal(today.AddDays(21), replay.Value.RemindersStartOn);
    }
}
