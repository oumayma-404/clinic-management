using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Commands;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Application.Features.Platform.Queries;
using ClinicManagement.Application.Features.Subscriptions.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using ClinicManagement.UnitTests.Features.Platform;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Subscriptions;

/// <summary>
/// The parrainage's console edges (<c>clinic-referral</c>): what a cancellation preview says it will do to the
/// remises, a payment submitted twice, and the <c>subscription-grant</c> verb as the second door that records a
/// friend's first payment.
///
/// <para>The preview lines are the only warning the vendor gets before an irreversible cancellation moves somebody
/// else's remise, so each of the four cases a payment can be in has its own test.</para>
/// </summary>
public class ReferralConsoleEdgeTests
{
    private static readonly Guid Me = SubscriptionVendorHarness.ClinicId;
    private static readonly Guid Parrain = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly Guid Friend1 = Guid.Parse("d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1");
    private static readonly Guid Friend2 = Guid.Parse("d2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2");
    private static readonly Guid Friend3 = Guid.Parse("d3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3");
    private static readonly DateTime T0 = new(2026, 10, 1, 9, 0, 0, DateTimeKind.Utc);

    private readonly SubscriptionVendorHarness _harness = new();
    private readonly FakeReferralRepository _referrals = new();
    private readonly FakeAccessLedger _access = new();
    private readonly List<StaffNotification> _bell = new();

    public ReferralConsoleEdgeTests()
    {
        _harness.Clinics
            .Setup(c => c.GetByIdAsync(Me, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Clinic(Me, "Cabinet Ben Ali", city: "Tunis"));
        _harness.Clinics
            .Setup(c => c.GetByIdAsync(Friend1, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Clinic(Friend1, "Clinique Les Jasmins", city: "Sfax"));

        _harness.StaffNotifications
            .Setup(n => n.AddAsync(It.IsAny<StaffNotification>(), It.IsAny<CancellationToken>()))
            .Callback<StaffNotification, CancellationToken>((n, _) => _bell.Add(n))
            .Returns(Task.CompletedTask);

        _referrals.AddCabinet(Me, "Cabinet Ben Ali", "BENAL2");
        _referrals.AddCabinet(Parrain, "Cabinet Dr Trabelsi", "TRAB22");
        _referrals.AddCabinet(Friend1, "Clinique Les Jasmins", "JASM22");
        _referrals.AddCabinet(Friend2, "Cabinet Dr Mzoughi", "MZOU22");
        _referrals.AddCabinet(Friend3, "Cabinet Dr Kefi", "KEFI22");
    }

    // ------------------------------------------------------------------ harness

    private static TenantScope PlatformScope()
    {
        var scope = new TenantScope(NullLogger<TenantScope>.Instance);
        PlatformTenantScope.Declare(scope);
        return scope;
    }

    private RecordSubscriptionPeriodCommandHandler RecordHandler() =>
        new(_harness.Clinics.Object, _harness.Users.Object, _harness.Subscriptions, _access,
            new FakePlatformSession { AccountId = Guid.NewGuid(), Email = "vendeur@editeur.tn" },
            _harness.UnitOfWork.Object, PlatformScope(), _referrals, _harness.StaffNotifications.Object,
            NullLogger<RecordSubscriptionPeriodCommandHandler>.Instance);

    private static RecordSubscriptionPeriodCommand DiscountedPayment(string key, int expected) => new()
    {
        ClinicId = Me,
        IdempotencyKey = key,
        DurationMonths = 12,
        AmountDt = 699m * (100 - expected * ReferralRewardPolicy.PercentPerReward) / 100,
        Method = nameof(SubscriptionPaymentMethod.Transfer),
        ApplyReferralRewards = true,
        ExpectedReferralRewardCount = expected,
        ListAmountDt = 699m,
    };

    private Referral Invited(Guid referrer, Guid friend, int day = 0)
    {
        var referral = Referral.Create(
            referrer, friend, _referrals.Cabinets[referrer].ReferralCode!, ReferralRewardPolicy.PercentPerReward,
            ReferralSource.Signup, T0.AddDays(day));
        _referrals.Referrals.Add(referral);
        return referral;
    }

    /// <summary>The console's fiche of <paramref name="clinicId"/>, read from <paramref name="ledger"/>.</summary>
    private GetPlatformClinicDetailQueryHandler Detail(Guid clinicId, string name, IClinicSubscriptionRepository ledger)
    {
        var activity = new Mock<IClinicActivityRepository>();
        activity
            .Setup(r => r.GetClinicRowAsync(clinicId, It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PlatformClinicRow(
                clinicId, name, "Tunis", T0.AddMonths(-2),
                HasEntitlement: true,
                Plan: SubscriptionPlan.Cabinet,
                SubscriptionEndsOn: null,
                SubscriptionIsSuspended: false,
                LatestCoverKind: SubscriptionPeriodKind.Paid,
                Users: 1, Patients: 0, Appointments30d: 0, Writes7d: 0, Writes30d: 0, ActiveDays30d: 0,
                LastWriteAt: null, LastLoginAt: null, CountersComputedAt: null,
                HasMessagingMonth: false, MessagingAllowance: 0, MessagingConsumed: 0));
        activity
            .Setup(r => r.GetDaysAsync(
                It.IsAny<Guid>(), It.IsAny<DateOnly>(), It.IsAny<DateOnly>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ClinicActivityDay>());

        var users = new Mock<IUserRepository>();
        users
            .Setup(r => r.GetPrimaryAdminContactAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((ClinicAdminContact?)null);

        return new GetPlatformClinicDetailQueryHandler(
            activity.Object, users.Object, ledger, new FakeAccessLedger(),
            new FakePlatformSession { AccountId = Guid.NewGuid(), Email = "vendeur@editeur.tn" },
            _harness.UnitOfWork.Object, PlatformScope(),
            PlatformMessagingReadStubs.NoAllowances(), PlatformMessagingReadStubs.NoReminderSettings(),
            PlatformMessagingReadStubs.NotSold(), PlatformRelayReadStubs.NoRelays(),
            NullLogger<GetPlatformClinicDetailQueryHandler>.Instance,
            referrals: _referrals);
    }

    private async Task<PlatformSubscriptionEntryDto> EntryOnFiche(
        Guid clinicId, string name, IClinicSubscriptionRepository ledger, Guid entryId)
    {
        var detail = await Detail(clinicId, name, ledger)
            .Handle(new GetPlatformClinicDetailQuery { ClinicId = clinicId }, CancellationToken.None);

        Assert.True(detail.IsSuccess, detail.Error);
        return Assert.Single(detail.Value!.Payments, p => p.EntryId == entryId);
    }

    /// <summary>A friend's ledger holding exactly <paramref name="payments"/>, each also known to the referral fold.</summary>
    private FakeSubscriptionRepository FriendLedger(params SubscriptionPeriod[] payments)
    {
        var ledger = new FakeSubscriptionRepository();
        foreach (var payment in payments)
        {
            ledger.Seed(payment);
        }

        return ledger;
    }

    // ------------------------------------------------------------------ the cancellation preview

    // The referrer's discounted payment: cancelling it gives back every remise it spent, and the fiche says how many.
    [Fact]
    public async Task Cancelling_The_Payment_That_Spent_Three_Remises_Says_All_Three_Come_Back()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddMonths(-11), durationMonths: 12);
        Invited(Me, Friend1, 0);
        Invited(Me, Friend2, 1);
        Invited(Me, Friend3, 2);
        _referrals.Pay(Friend1, T0.AddDays(3));
        _referrals.Pay(Friend2, T0.AddDays(4));
        _referrals.Pay(Friend3, T0.AddDays(5));

        var recorded = await RecordHandler().Handle(DiscountedPayment("key-1", expected: 3), CancellationToken.None);
        Assert.True(recorded.IsSuccess, recorded.Error);
        var entry = _harness.Subscriptions.Entries.Single(e => e.Id == recorded.Value!.EntryId);
        _referrals.Periods.Add(entry); // committed: the fold now reads it as live

        var line = await EntryOnFiche(Me, "Cabinet Ben Ali", _harness.Subscriptions, entry.Id);

        Assert.Equal(60, line.ReferralRewardPercent);
        Assert.Equal(699m, line.ListAmountDt);
        Assert.NotNull(line.IfCancelled);
        Assert.Equal(3, line.IfCancelled!.ReferralRewardsReturned);
        Assert.Null(line.IfCancelled.ReferralRewardLostBy);
    }

    // The friend's only payment while the parrain has not spent the remise it earned: cancelling it takes that
    // remise away, and the preview names whose it is.
    [Fact]
    public async Task Cancelling_A_Friends_Only_Payment_Names_The_Parrain_Who_Loses_The_Remise()
    {
        Invited(Parrain, Friend1);
        var paid = _referrals.Pay(Friend1, T0.AddDays(3));

        var line = await EntryOnFiche(Friend1, "Clinique Les Jasmins", FriendLedger(paid), paid.Id);

        Assert.NotNull(line.IfCancelled);
        Assert.Equal("Cabinet Dr Trabelsi", line.IfCancelled!.ReferralRewardLostBy);
        Assert.Equal(0, line.IfCancelled.ReferralRewardsReturned);
    }

    // A remise already spent stays spent (the money was given), so cancelling the friend's payment takes nothing.
    [Fact]
    public async Task Cancelling_A_Friends_Payment_Whose_Remise_Was_Already_Spent_Takes_Nothing_Away()
    {
        var referral = Invited(Parrain, Friend1);
        var paid = _referrals.Pay(Friend1, T0.AddDays(3));
        var parrainsDiscounted = _referrals.Pay(Parrain, T0.AddDays(10), amount: 559.200m);
        referral.ApplyTo(parrainsDiscounted.Id, T0.AddDays(10));

        var line = await EntryOnFiche(Friend1, "Clinique Les Jasmins", FriendLedger(paid), paid.Id);

        Assert.NotNull(line.IfCancelled);
        Assert.Null(line.IfCancelled!.ReferralRewardLostBy);
    }

    // With two live payments neither is « the » first: cancelling one leaves the friend a paying cabinet.
    [Fact]
    public async Task Cancelling_One_Of_A_Friends_Two_Payments_Takes_Nothing_Away()
    {
        Invited(Parrain, Friend1);
        var first = _referrals.Pay(Friend1, T0.AddDays(3));
        var second = _referrals.Pay(Friend1, T0.AddDays(40));
        var ledger = FriendLedger(first, second);

        var firstLine = await EntryOnFiche(Friend1, "Clinique Les Jasmins", ledger, first.Id);
        var secondLine = await EntryOnFiche(Friend1, "Clinique Les Jasmins", ledger, second.Id);

        Assert.Null(firstLine.IfCancelled!.ReferralRewardLostBy);
        Assert.Null(secondLine.IfCancelled!.ReferralRewardLostBy);
    }

    // A friend past the parrain's limit earned nothing, so its payment has nothing to take away.
    [Fact]
    public async Task Cancelling_The_Payment_Of_A_Friend_Past_The_Limit_Takes_Nothing_Away()
    {
        var friends = Enumerable.Range(1, ReferralRewardPolicy.MaxRewards)
            .Select(i => Guid.Parse($"e{i}e{i}e{i}e{i}-e{i}e{i}-e{i}e{i}-e{i}e{i}-e{i}e{i}e{i}e{i}e{i}e{i}"))
            .ToList();
        foreach (var (friend, i) in friends.Select((f, i) => (f, i)))
        {
            _referrals.AddCabinet(friend, $"Cabinet {i}", $"EEEE{(char)('A' + i)}{(char)('A' + i)}");
            Invited(Parrain, friend, i);
            _referrals.Pay(friend, T0.AddDays(1 + i));
        }

        Invited(Parrain, Friend1, 9);
        var late = _referrals.Pay(Friend1, T0.AddDays(20)); // the sixth to pay

        var line = await EntryOnFiche(Friend1, "Clinique Les Jasmins", FriendLedger(late), late.Id);

        Assert.Null(line.IfCancelled!.ReferralRewardLostBy);
    }

    // ------------------------------------------------------------------ a payment submitted twice

    // A double-click sends the same idempotency key twice: the second answer is the first payment, re-read, and the
    // remises are spent once — on the one payment that exists.
    [Fact]
    public async Task A_Second_Submission_Of_The_Same_Sheet_Replays_The_First_And_Spends_The_Remises_Once()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddMonths(-11), durationMonths: 12);
        var invited = new[] { Invited(Me, Friend1, 0), Invited(Me, Friend2, 1) };
        _referrals.Pay(Friend1, T0.AddDays(3));
        _referrals.Pay(Friend2, T0.AddDays(4));

        var first = await RecordHandler().Handle(DiscountedPayment("same-key", expected: 2), CancellationToken.None);
        var entriesAfterFirst = _harness.Subscriptions.Entries.Count;
        var second = await RecordHandler().Handle(DiscountedPayment("same-key", expected: 2), CancellationToken.None);

        Assert.True(first.IsSuccess, first.Error);
        Assert.True(second.IsSuccess, second.Error);
        Assert.True(second.Value!.AlreadyRecorded);
        Assert.Equal(first.Value!.EntryId, second.Value.EntryId);
        Assert.Equal(entriesAfterFirst, _harness.Subscriptions.Entries.Count);
        Assert.All(invited, r => Assert.Equal(first.Value.EntryId, r.RewardPeriodId));
    }

    // The race the read-first check cannot see: the second submission read « nothing recorded » before the first
    // saved, so by the time it counts the remises the first has spent them. It must still answer with the first
    // payment — not refuse a payment that was in fact recorded.
    [Fact]
    public async Task A_Second_Submission_That_Read_Before_The_First_Saved_Still_Answers_With_The_First_Payment()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddMonths(-11), durationMonths: 12);
        Invited(Me, Friend1, 0);
        _referrals.Pay(Friend1, T0.AddDays(3));

        var first = await RecordHandler().Handle(DiscountedPayment("raced-key", expected: 1), CancellationToken.None);
        Assert.True(first.IsSuccess, first.Error);
        _referrals.Periods.Add(_harness.Subscriptions.Entries.Single(e => e.Id == first.Value!.EntryId)); // committed
        _access.BlindReadsRemaining = 1;
        var second = await RecordHandler().Handle(DiscountedPayment("raced-key", expected: 1), CancellationToken.None);

        Assert.True(second.IsSuccess, $"{second.Code}: {second.Error}");
        Assert.Equal(first.Value!.EntryId, second.Value!.EntryId);
        Assert.True(second.Value.AlreadyRecorded);
    }

    // ------------------------------------------------------------------ the verb's door

    // `subscription-grant` records a friend's first payment exactly as the console does, so the parrain's admins
    // hear about it the same way.
    [Fact]
    public async Task A_Friends_First_Payment_Granted_By_The_Verb_Tells_The_Parrains_Admins()
    {
        // The harness's own cabinet plays the friend here.
        var referral = Invited(Parrain, Me);
        _harness.GivenEntitlement(ClinicClock.ClinicToday(), durationMonths: 1);

        var handler = new GrantSubscriptionPeriodCommandHandler(
            _harness.Subscriptions, _harness.Clinics.Object, _harness.Users.Object, _harness.UnitOfWork.Object,
            _referrals, _harness.StaffNotifications.Object,
            NullLogger<GrantSubscriptionPeriodCommandHandler>.Instance);

        var result = await handler.Handle(
            new GrantSubscriptionPeriodCommand
            {
                ClinicId = Me,
                Kind = SubscriptionPeriodKind.Paid,
                DurationMonths = 12,
                Amount = 699m,
                Method = SubscriptionPaymentMethod.Transfer,
            },
            CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var bell = Assert.Single(_bell);
        Assert.Equal(NotificationCategory.ReferralRewardEarned, bell.Category);
        Assert.Equal(Parrain, bell.ClinicId);
        Assert.NotNull(referral.RewardNoticedAtUtc);
    }
}
