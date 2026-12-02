using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Application.Features.Messaging.Commands;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Messaging;

/// <summary>
/// What the owner promised customers (2026-11-30), one rule per test: unused messages roll over and never expire;
/// « Ajouter chaque mois » adds N to every month; reminders are an option the vendor switches on per cabinet.
/// </summary>
public class RemindersPromiseTests
{
    private static readonly Guid AccountId = Guid.Parse("dddddddd-dddd-dddd-dddd-dddddddddddd");
    private static readonly DateTime Recorded = new(2026, 9, 1, 8, 0, 0, DateTimeKind.Utc);

    private readonly MessagingVendorHarness _harness = new();
    private readonly RecordingAccessLedger _journal = new();
    private readonly Mock<IReminderScheduler> _scheduler = new();
    private readonly Mock<IRemindersAnnouncer> _announcer = new();
    private readonly Mock<IClinicSubscriptionRepository> _subscriptions = new();
    private readonly ClinicSubscription _subscription =
        ClinicSubscription.For(MessagingVendorHarness.ClinicId, new DateTime(2026, 1, 5, 9, 0, 0, DateTimeKind.Utc));

    private static string ThisMonth => ClinicClock.CurrentMonthKey();

    private static string LastMonth => ClinicClock.PrecedingMonthKeys(ThisMonth, 1)[0];

    public RemindersPromiseTests()
    {
        _subscriptions
            .Setup(s => s.GetByClinicAsync(MessagingVendorHarness.ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(_subscription);
    }

    private static MessagingAllowanceLedgerEntry Standing(int messages, string month, int minute = 0) => new(
        Guid.NewGuid(), MessagingAllowanceKind.Standing, messages, month, Recorded.AddMinutes(minute), IsCancelled: false);

    // ------------------------------------------------------------------ roll-over

    [Fact]
    public void A_Cabinets_First_Month_Carries_Nothing()
    {
        Assert.Equal(0, MessagingCarryOver.CarriedInto("2026-10", previous: null, Array.Empty<MessagingAllowanceLedgerEntry>()));
    }

    [Fact]
    public void What_Last_Month_Left_Over_Is_Carried_Into_This_One()
    {
        var september = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, "2026-09", 200, Recorded, carriedInMessages: 50);
        for (var i = 0; i < 30; i++)
        {
            september.RecordSend(Recorded);
        }

        // 200 + 50 carried − 30 sent = 220, and it never expires.
        Assert.Equal(220, MessagingCarryOver.CarriedInto("2026-10", september, new[] { Standing(200, "2026-01") }));
    }

    [Fact]
    public void A_Month_Never_Starts_In_Debt()
    {
        var september = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, "2026-09", 2, Recorded, carriedInMessages: 0);
        for (var i = 0; i < 5; i++)
        {
            september.RecordSend(Recorded);
        }

        Assert.Equal(0, MessagingCarryOver.CarriedInto("2026-10", september, new[] { Standing(2, "2026-01") }));
    }

    // A month with no row spent nothing, so its whole forfait is still there.
    [Fact]
    public void A_Month_With_No_Row_Carries_Its_Whole_Forfait()
    {
        var august = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, "2026-08", 200, Recorded, carriedInMessages: 0);

        Assert.Equal(400, MessagingCarryOver.CarriedInto("2026-10", august, new[] { Standing(200, "2026-01") }));
    }

    // Otherwise the first month after deploy would bank every unused forfait since the cabinet opened.
    [Fact]
    public void A_Row_Written_Before_Roll_Over_Existed_Carries_Nothing()
    {
        var legacy = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, "2026-09", 200, Recorded);
        typeof(ClinicMessagingMonth).GetProperty(nameof(ClinicMessagingMonth.CarriedInMessages))!.SetValue(legacy, null);

        Assert.Equal(0, MessagingCarryOver.CarriedInto("2026-10", legacy, new[] { Standing(200, "2026-01") }));
    }

    [Fact]
    public void What_Can_Be_Spent_Is_The_Forfait_Plus_What_Was_Carried()
    {
        var month = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, ThisMonth, 200, Recorded, carriedInMessages: 140);
        month.RecordSend(Recorded);

        Assert.Equal(340, month.AvailableMessages);
        Assert.Equal(339, month.RemainingMessages);
        Assert.False(month.IsExhausted);
    }

    [Fact]
    public void Rechain_Walks_Forward_And_Leaves_Pre_Roll_Over_Rows_Alone()
    {
        var ledger = new[] { Standing(200, "2026-01") };
        var legacy = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, "2026-08", 200, Recorded);
        typeof(ClinicMessagingMonth).GetProperty(nameof(ClinicMessagingMonth.CarriedInMessages))!.SetValue(legacy, null);
        var september = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, "2026-09", 200, Recorded, carriedInMessages: 999);
        var october = ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, "2026-10", 200, Recorded, carriedInMessages: 0);

        var changed = MessagingCarryOver.Rechain(previous: null, new[] { october, legacy, september }, ledger, Recorded);

        Assert.Null(legacy.CarriedInMessages);
        Assert.Equal(0, september.CarriedInMessages);   // its predecessor is pre-roll-over: nothing banked
        Assert.Equal(200, october.CarriedInMessages);   // September's 200 unused
        Assert.Equal(new[] { september, october }, changed);
    }

    // A refold after a change to an earlier month moves every later month's carried balance.
    [Fact]
    public async Task A_Raise_Last_Month_Reaches_This_Months_Carried_Balance()
    {
        _harness.Allowances.Seed(MessagingAllowanceEntry.Provisioned(MessagingVendorHarness.ClinicId, 200, LastMonth, Recorded));
        _harness.Allowances.SeedMonth(
            ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, LastMonth, 200, Recorded, carriedInMessages: 0));
        var current = _harness.Allowances.SeedMonth(
            ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, ThisMonth, 200, Recorded, carriedInMessages: 200));

        var topUp = MessagingAllowanceEntry.Create(
            MessagingVendorHarness.ClinicId, MessagingAllowanceKind.TopUp, 50, LastMonth, Recorded.AddDays(1));
        await _harness.Allowances.AddEntryAsync(topUp);

        var saved = await MessagingAllowanceRefold.SaveAsync(
            MessagingVendorHarness.ClinicId, topUp, LastMonth, _harness.Allowances, _harness.UnitOfWork.Object,
            NullLogger.Instance, CancellationToken.None);

        Assert.True(saved.IsSuccess);
        Assert.Equal(250, current.CarriedInMessages);
        Assert.Equal(450, current.AvailableMessages);
    }

    // ------------------------------------------------------------------ « Ajouter chaque mois »

    [Fact]
    public void Adding_Each_Month_Raises_The_Standing_Figure_From_This_Month()
    {
        var plan = MessagingAllowancePlan.Decide(
            null, null, null, null, new[] { Standing(200, "2026-01") }, ThisMonth, addPerMonth: 200);

        Assert.True(plan.IsSuccess);
        Assert.Equal(MessagingAllowanceKind.Standing, plan.Value!.Kind);
        Assert.Equal(400, plan.Value.Messages);
        Assert.Equal(ThisMonth, plan.Value.EffectiveMonth);
        Assert.Equal("Ajout de 200 par mois (200 → 400). Virement reçu", plan.Value.NoteWith(" Virement reçu "));
    }

    [Fact]
    public void Adding_To_A_Cabinet_With_No_Forfait_Starts_From_Zero()
    {
        var plan = MessagingAllowancePlan.Decide(null, null, null, null, Array.Empty<MessagingAllowanceLedgerEntry>(),
            ThisMonth, addPerMonth: 150);

        Assert.Equal(150, plan.Value!.Messages);
    }

    [Theory]
    [InlineData(0, null, null, MessagingAllowancePlan.AddNeedsAtLeastOneError)]
    [InlineData(100, "2026-12", null, MessagingAllowancePlan.MonthOnAdditionError)]
    [InlineData(100, null, 300, MessagingAllowancePlan.BothFormsError)]
    public void Adding_Each_Month_Is_Refused_In_A_Form_It_Cannot_Mean(
        int add, string? month, int? perMonth, string expected)
    {
        var plan = MessagingAllowancePlan.Decide(perMonth, null, month, null,
            new[] { Standing(200, "2026-01") }, ThisMonth, addPerMonth: add);

        Assert.True(plan.IsFailure);
        Assert.Equal(expected, plan.Error);
    }

    [Fact]
    public async Task The_Grant_Command_Adds_Each_Month_And_Says_So_In_The_Note()
    {
        _harness.GivenStanding(200, ThisMonth);

        var result = await new GrantMessagingAllowanceCommandHandler(
                _harness.Allowances, _harness.Clinics.Object, _harness.Users.Object, _harness.UnitOfWork.Object,
                NullLogger<GrantMessagingAllowanceCommandHandler>.Instance)
            .Handle(new GrantMessagingAllowanceCommand { ClinicId = MessagingVendorHarness.ClinicId, AddPerMonth = 200 },
                CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(400, result.Value!.AllowanceThisMonth);
        Assert.Equal("Ajout de 200 par mois (200 → 400).", _harness.Allowances.Entries[^1].Note);
    }

    // ------------------------------------------------------------------ « Rappels inclus »

    private SetClinicRemindersIncludedFromConsoleCommandHandler Switch(bool sells = true)
    {
        var policy = new Mock<IMessagingAllowancePolicy>();
        policy.SetupGet(p => p.DefaultMessagesPerMonth).Returns(200);
        var availability = new Mock<IVendorMessagingAvailability>();
        availability.SetupGet(a => a.SellsVendorMessaging).Returns(sells);
        var session = new Mock<IPlatformSessionContext>();
        session.Setup(s => s.GetAccountId()).Returns(AccountId);
        session.Setup(s => s.GetEmail()).Returns("vendor@editeur.tn");
        var scope = new TenantScope(NullLogger<TenantScope>.Instance);
        PlatformTenantScope.Declare(scope);

        return new SetClinicRemindersIncludedFromConsoleCommandHandler(
            _harness.Clinics.Object, _subscriptions.Object, _harness.Allowances, policy.Object, availability.Object,
            _journal, session.Object, _harness.UnitOfWork.Object, scope, _scheduler.Object, _announcer.Object,
            NullLogger<SetClinicRemindersIncludedFromConsoleCommandHandler>.Instance);
    }

    private Task<Result<ClinicManagement.Application.Features.Platform.Dtos.PlatformRemindersSwitchedDto>> SetIncluded(
        bool included, bool sells = true) =>
        Switch(sells).Handle(
            new SetClinicRemindersIncludedFromConsoleCommand { ClinicId = MessagingVendorHarness.ClinicId, Included = included },
            CancellationToken.None);

    [Fact]
    public async Task Switching_Reminders_On_Gives_The_Cabinet_200_A_Month_From_Now_And_Journals_It()
    {
        var (_, month) = _harness.GivenStanding(0, ThisMonth);   // what signup provisions now

        var result = await SetIncluded(true);

        Assert.True(result.IsSuccess);
        Assert.True(_subscription.RemindersIncluded);
        Assert.Equal(200, result.Value!.StandingAllowance);
        Assert.Equal(200, month.AllowanceMessages);
        Assert.Equal(PlatformAccessAction.RemindersIncluded, Assert.Single(_journal.Entries).Action);
        Assert.Equal(1, _harness.Saves);
        // F1: the visits already booked get their reminders too.
        _scheduler.Verify(s => s.ResyncUpcomingForClinicAsync(MessagingVendorHarness.ClinicId, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Switching_Off_Stops_Accrual_This_Month_And_Keeps_What_Was_Banked()
    {
        _subscription.SetRemindersIncluded(true, "console|x", Recorded);
        _harness.Allowances.Seed(MessagingAllowanceEntry.Provisioned(MessagingVendorHarness.ClinicId, 200, "2026-01", Recorded));
        // Last month: 200, 110 sent — so 90 rode into this month.
        var last = _harness.Allowances.SeedMonth(
            ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, LastMonth, 200, Recorded, carriedInMessages: 0));
        for (var i = 0; i < 110; i++)
        {
            last.RecordSend(Recorded);
        }

        var month = _harness.Allowances.SeedMonth(
            ClinicMessagingMonth.For(MessagingVendorHarness.ClinicId, ThisMonth, 200, Recorded, carriedInMessages: 90));

        var result = await SetIncluded(false);

        Assert.True(result.IsSuccess);
        Assert.False(_subscription.RemindersIncluded);
        Assert.Equal(0, result.Value!.StandingAllowance);
        Assert.Equal(0, month.AllowanceMessages);
        Assert.Equal(90, month.CarriedInMessages);
        Assert.Equal(PlatformAccessAction.RemindersExcluded, Assert.Single(_journal.Entries).Action);
        _scheduler.Verify(s => s.ResyncUpcomingForClinicAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // Off then on gives back a forfait the vendor had raised, not the default.
    [Fact]
    public async Task Switching_Back_On_Restores_The_Last_Figure()
    {
        _harness.GivenStanding(400, ThisMonth);
        _subscription.SetRemindersIncluded(true, "console|x", Recorded);

        await SetIncluded(false);
        var result = await SetIncluded(true);

        Assert.Equal(400, result.Value!.StandingAllowance);
        Assert.Equal(400, MessagingAllowanceLedger.Fold(
            _harness.Allowances.Entries.Select(e => e.ToLedgerEntry()), ThisMonth));
    }

    [Fact]
    public async Task A_Repeated_Switch_Records_Nothing()
    {
        _harness.GivenStanding(200, ThisMonth);
        _subscription.SetRemindersIncluded(true, "console|x", Recorded);
        var entriesBefore = _harness.Allowances.Entries.Count;

        var result = await SetIncluded(true);

        Assert.True(result.IsSuccess);
        Assert.Empty(_journal.Entries);
        Assert.Equal(entriesBefore, _harness.Allowances.Entries.Count);
        Assert.Equal(0, _harness.Saves);
        _scheduler.Verify(s => s.ResyncUpcomingForClinicAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // Owner, 2026-12-02: switching on tells the cabinet — one announcement, staged in the switch's own save.
    [Fact]
    public async Task Switching_On_Announces_It_To_The_Cabinet_With_Its_Monthly_Figure()
    {
        _harness.GivenStanding(0, ThisMonth);
        var announcement = PlatformNewsBroadcast.CreateForClinic(
            Guid.NewGuid(), MessagingVendorHarness.ClinicId, PlatformNewsTopic.RemindersActivated, "Objet",
            RemindersActivatedAnnouncement.Items(200), [], AccountId, "Console", Recorded);
        var savesWhenStaged = -1;
        _announcer
            .Setup(a => a.StageAsync(MessagingVendorHarness.ClinicId, 200, It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .Callback(() => savesWhenStaged = _harness.Saves)
            .ReturnsAsync(announcement);

        var result = await SetIncluded(true);

        Assert.Equal(announcement.Id, result.Value!.AnnouncementId);
        Assert.Equal(0, savesWhenStaged);
        Assert.Equal(1, _harness.Saves);
        // Stamped with the switch's own instant, which « the current activation » compares against.
        _announcer.Verify(a => a.StageAsync(
            MessagingVendorHarness.ClinicId, 200, It.IsAny<Guid>(), _subscription.RemindersIncludedChangedAtUtc!.Value,
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Switching_Back_On_Is_Announced_Again_With_The_Restored_Figure()
    {
        _harness.GivenStanding(400, ThisMonth);
        _subscription.SetRemindersIncluded(true, "console|x", Recorded);

        await SetIncluded(false);
        await SetIncluded(true);

        _announcer.Verify(a => a.StageAsync(
            MessagingVendorHarness.ClinicId, 400, It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Switching_Off_Or_Repeating_A_Switch_Announces_Nothing()
    {
        _harness.GivenStanding(200, ThisMonth);
        _subscription.SetRemindersIncluded(true, "console|x", Recorded);

        var repeated = await SetIncluded(true);
        var off = await SetIncluded(false);

        Assert.Null(repeated.Value!.AnnouncementId);
        Assert.Null(off.Value!.AnnouncementId);
        _announcer.Verify(a => a.StageAsync(
            It.IsAny<Guid>(), It.IsAny<int>(), It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Where_Nothing_Is_Sold_The_Switch_Does_Not_Exist()
    {
        var result = await SetIncluded(true, sells: false);

        Assert.Equal(SetClinicRemindersIncludedFromConsoleCommandHandler.NotSoldCode, result.Code);
        Assert.False(_subscription.RemindersIncluded);
    }

    // ------------------------------------------------------------------ the scheduler's and dispatcher's gate

    [Fact]
    public async Task A_Cabinet_Without_The_Option_Has_No_Channel_And_Says_Why()
    {
        var resolved = await Provider(included: false).ResolveAsync(MessagingVendorHarness.ClinicId);

        Assert.Empty(resolved.EnabledChannels);
        Assert.True(resolved.NotIncludedByVendor);
    }

    // The vendor switched it on because the cabinet asked: the cabinet's own switch is a pause, not a second opt-in.
    [Fact]
    public async Task A_Cabinet_With_The_Option_Sends_Sms_Unless_It_Paused_Them()
    {
        Assert.Contains(NotificationType.SMS,
            (await Provider(included: true).ResolveAsync(MessagingVendorHarness.ClinicId)).EnabledChannels);
        Assert.DoesNotContain(NotificationType.SMS,
            (await Provider(included: true, smsEnabled: false).ResolveAsync(MessagingVendorHarness.ClinicId)).EnabledChannels);
    }

    private ClinicManagement.Infrastructure.Services.ReminderSettingsProvider Provider(bool included, bool? smsEnabled = null)
    {
        _subscription.SetRemindersIncluded(included, "console|x", Recorded);

        var settings = new Mock<IClinicReminderSettingsRepository>();
        if (smsEnabled is { } enabled)
        {
            var row = new ClinicReminderSettings(MessagingVendorHarness.ClinicId);
            typeof(ClinicReminderSettings).GetProperty(nameof(ClinicReminderSettings.SmsEnabled))!.SetValue(row, enabled);
            settings.Setup(s => s.GetByClinicIdAsync(MessagingVendorHarness.ClinicId, It.IsAny<CancellationToken>()))
                .ReturnsAsync(row);
        }

        var availability = new Mock<IVendorMessagingAvailability>();
        availability.SetupGet(a => a.SellsVendorMessaging).Returns(true);

        return new ClinicManagement.Infrastructure.Services.ReminderSettingsProvider(
            settings.Object,
            Mock.Of<IReminderSecretProtector>(),
            new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build(),
            availability.Object,
            _subscriptions.Object,
            NullLogger<ClinicManagement.Infrastructure.Services.ReminderSettingsProvider>.Instance);
    }

    private sealed class RecordingAccessLedger : IPlatformAccessEntryRepository
    {
        public List<PlatformAccessEntry> Entries { get; } = new();

        public Task AddAsync(PlatformAccessEntry entry, CancellationToken cancellationToken = default)
        {
            Entries.Add(entry);
            return Task.CompletedTask;
        }

        public Task<PlatformAccessEntry?> GetByIdempotencyKeyAsync(
            string idempotencyKey, CancellationToken cancellationToken = default) =>
            Task.FromResult<PlatformAccessEntry?>(null);

        public Task<ClinicManagement.Domain.Common.PagedResult<PlatformAccessEntry>> GetPageAsync(
            Guid? platformAccountId, Guid? clinicId, ClinicManagement.Domain.Common.PageRequest? paging = null,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task<IReadOnlyList<PlatformAccessActor>> GetRecordedActorsAsync(
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }
}
