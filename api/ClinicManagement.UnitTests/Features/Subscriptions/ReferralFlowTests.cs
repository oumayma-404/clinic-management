using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Email;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Auth.Commands;
using ClinicManagement.Application.Features.Auth.Sessions;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Commands;
using ClinicManagement.Application.Features.Subscriptions.Referrals;
using ClinicManagement.Application.Features.Subscriptions.Referrals.Commands;
using ClinicManagement.Application.Features.Subscriptions.Referrals.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using ClinicManagement.UnitTests.Features.Platform;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Subscriptions;

/// <summary>
/// The parrainage end to end over the real handlers (<c>clinic-referral</c>): a code at sign-up becomes a referral at
/// verification, the friend's first payment tells the referrer, and the referrer's next payment spends every remise
/// it earned — stacked, linked to that payment, and refused if the count changed since the sheet was opened.
///
/// <para>The load-bearing case is <see cref="A_Remise_Earned_Since_The_Sheet_Opened_Refuses_The_Payment"/>: the
/// vendor types the amount by hand from the count the sheet showed, so a friend paying in between would otherwise
/// spend a remise nobody priced — silently, in the cabinet's favour or the vendor's.</para>
/// </summary>
public class ReferralFlowTests
{
    private static readonly Guid Me = SubscriptionVendorHarness.ClinicId;
    private static readonly Guid Parrain = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly Guid Friend1 = Guid.Parse("d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1");
    private static readonly Guid Friend2 = Guid.Parse("d2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2");
    private static readonly Guid Friend3 = Guid.Parse("d3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3");
    private static readonly DateTime T0 = new(2026, 10, 1, 9, 0, 0, DateTimeKind.Utc);

    private readonly SubscriptionVendorHarness _harness = new();
    private readonly FakeReferralRepository _referrals = new();
    private readonly List<StaffNotification> _bell = new();

    public ReferralFlowTests()
    {
        _harness.Clinics
            .Setup(c => c.GetByIdAsync(Me, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Clinic(Me, "Cabinet Ben Ali", city: "Tunis"));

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

    private RecordSubscriptionPeriodCommandHandler RecordHandler()
    {
        var scope = new TenantScope(NullLogger<TenantScope>.Instance);
        PlatformTenantScope.Declare(scope);
        return new RecordSubscriptionPeriodCommandHandler(
            _harness.Clinics.Object, _harness.Users.Object, _harness.Subscriptions, new FakeAccessLedger(),
            new FakePlatformSession { AccountId = Guid.NewGuid(), Email = "vendeur@editeur.tn" },
            _harness.UnitOfWork.Object, scope, _referrals, _harness.StaffNotifications.Object,
            NullLogger<RecordSubscriptionPeriodCommandHandler>.Instance);
    }

    private static RecordSubscriptionPeriodCommand Payment(
        decimal amount = 279.600m,
        bool applyRewards = false,
        int? expected = null,
        decimal? listAmount = null,
        bool complimentary = false) => new()
    {
        ClinicId = Me,
        DurationMonths = 12,
        AmountDt = complimentary ? null : amount,
        Method = complimentary ? null : nameof(SubscriptionPaymentMethod.Transfer),
        Complimentary = complimentary,
        ApplyReferralRewards = applyRewards,
        ExpectedReferralRewardCount = expected,
        ListAmountDt = listAmount,
    };

    private Referral Invited(Guid referrer, Guid friend, int day = 0)
    {
        var referral = Referral.Create(
            referrer, friend, _referrals.Cabinets[referrer].ReferralCode!, ReferralRewardPolicy.PercentPerReward,
            ReferralSource.Signup, T0.AddDays(day));
        _referrals.Referrals.Add(referral);
        return referral;
    }

    // ------------------------------------------------------------------ the referrer's next payment

    [Fact]
    public async Task Three_Paying_Friends_Take_Sixty_Percent_Off_And_Are_Linked_To_That_Payment()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddMonths(-11), durationMonths: 12);
        var invited = new[] { Invited(Me, Friend1, 0), Invited(Me, Friend2, 1), Invited(Me, Friend3, 2) };
        _referrals.Pay(Friend1, T0.AddDays(3));
        _referrals.Pay(Friend2, T0.AddDays(4));
        _referrals.Pay(Friend3, T0.AddDays(5));

        var result = await RecordHandler().Handle(
            Payment(279.600m, applyRewards: true, expected: 3, listAmount: 699m), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var entry = Assert.Single(_harness.Subscriptions.Entries, e => e.Id == result.Value!.EntryId);
        Assert.Equal(699m, entry.ListAmount);
        Assert.Equal(279.600m, entry.Amount);
        Assert.All(invited, r => Assert.Equal(entry.Id, r.RewardPeriodId));
    }

    [Fact]
    public async Task A_Remise_Earned_Since_The_Sheet_Opened_Refuses_The_Payment()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddMonths(-11), durationMonths: 12);
        var first = Invited(Me, Friend1, 0);
        var second = Invited(Me, Friend2, 1);
        _referrals.Pay(Friend1, T0.AddDays(3));
        _referrals.Pay(Friend2, T0.AddDays(4)); // paid after the sheet showed « 1 remise »

        var before = _harness.Subscriptions.Entries.Count;
        var result = await RecordHandler().Handle(
            Payment(559.200m, applyRewards: true, expected: 1, listAmount: 699m), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(ReferralRefusals.RewardsChangedCode, result.Code);
        Assert.Equal(before, _harness.Subscriptions.Entries.Count);
        Assert.Null(first.RewardPeriodId);
        Assert.Null(second.RewardPeriodId);
    }

    [Fact]
    public async Task Remises_Cannot_Be_Spent_On_A_Complimentary_Period()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddMonths(-11), durationMonths: 12);
        Invited(Me, Friend1);
        _referrals.Pay(Friend1, T0.AddDays(3));

        var result = await RecordHandler().Handle(
            Payment(applyRewards: true, expected: 1, complimentary: true), CancellationToken.None);

        Assert.Equal(ReferralRefusals.RewardsNeedPaymentCode, result.Code);
    }

    [Fact]
    public async Task A_Payment_Without_Remises_Leaves_Them_Waiting()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddMonths(-11), durationMonths: 12);
        var referral = Invited(Me, Friend1);
        _referrals.Pay(Friend1, T0.AddDays(3));

        var result = await RecordHandler().Handle(Payment(699m), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(referral.RewardPeriodId);
        Assert.Null(_harness.Subscriptions.Entries.Single(e => e.Id == result.Value!.EntryId).ListAmount);
    }

    // ------------------------------------------------------------------ the friend's first payment

    [Fact]
    public async Task A_Friends_First_Payment_Tells_The_Referrers_Admins_Once()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddDays(-20), durationDays: 30);
        var referral = Invited(Parrain, Me);

        var result = await RecordHandler().Handle(Payment(699m), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var row = Assert.Single(_bell);
        Assert.Equal(Parrain, row.ClinicId);
        Assert.Equal(NotificationCategory.ReferralRewardEarned, row.Category);
        Assert.Equal(User.RoleAdmin, row.TargetRole);
        Assert.Contains("Cabinet Ben Ali", row.Title);
        Assert.NotNull(referral.RewardNoticedAtUtc);

        // The payment is now on record; a second one earns nothing new and rings nothing.
        _referrals.Periods.Add(_harness.Subscriptions.Entries.Single(e => e.Id == result.Value!.EntryId));
        await RecordHandler().Handle(Payment(699m), CancellationToken.None);

        Assert.Single(_bell);
    }

    [Fact]
    public async Task A_Complimentary_Period_Is_Not_A_Payment_And_Tells_Nobody()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddDays(-20), durationDays: 30);
        var referral = Invited(Parrain, Me);

        await RecordHandler().Handle(Payment(complimentary: true), CancellationToken.None);

        Assert.Empty(_bell);
        Assert.Null(referral.RewardNoticedAtUtc);
    }

    [Fact]
    public async Task A_Friend_Past_The_Referrers_Limit_Rings_Nothing()
    {
        _harness.GivenEntitlement(ClinicClock.ClinicToday().AddDays(-20), durationDays: 30);
        for (var i = 0; i < ReferralRewardPolicy.MaxRewards; i++)
        {
            var other = Guid.NewGuid();
            _referrals.AddCabinet(other, $"Cabinet {i}", $"ABCDE{ReferralCodeFormat.Alphabet[i]}");
            Invited(Parrain, other, i);
            _referrals.Pay(other, T0.AddDays(i + 1));
        }

        var referral = Invited(Parrain, Me, 10);

        await RecordHandler().Handle(Payment(699m), CancellationToken.None);

        Assert.Empty(_bell);
        Assert.NotNull(referral.RewardNoticedAtUtc);
    }

    // ------------------------------------------------------------------ « Vous avez un code de parrainage ? »

    private ApplyReferralCodeCommandHandler ApplyHandler()
    {
        var resolver = new Mock<ICurrentClinicResolver>();
        resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Application.Common.Models.Result<Guid>.Success(Me));
        var appUrl = new Mock<IPublicAppUrlProvider>();
        appUrl.SetupGet(u => u.IsConfigured).Returns(true);
        appUrl.SetupGet(u => u.BaseUrl).Returns("https://app.apexa.tn/");
        return new ApplyReferralCodeCommandHandler(
            resolver.Object, _referrals, _harness.UnitOfWork.Object, appUrl.Object,
            NullLogger<ApplyReferralCodeCommandHandler>.Instance);
    }

    [Fact]
    public async Task A_Code_Typed_Later_Makes_The_Referral()
    {
        var result = await ApplyHandler().Handle(new ApplyReferralCodeCommand { Code = "trab-22" }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var referral = Assert.Single(_referrals.Referrals);
        Assert.Equal(Parrain, referral.ClinicId);
        Assert.Equal(Me, referral.ReferredClinicId);
        Assert.Equal(ReferralSource.EnteredLater, referral.Source);
        Assert.Equal("Cabinet Dr Trabelsi", result.Value!.ReferredByName);
        Assert.False(result.Value.CanEnterCode);
        Assert.Equal("https://app.apexa.tn/signup?parrain=BENAL2", result.Value.ShareUrl);
    }

    [Theory]
    [InlineData("ZZZZZZ", ReferralRefusals.UnknownCodeCode)]
    [InlineData("nope", ReferralRefusals.UnknownCodeCode)]
    [InlineData("BENAL2", ReferralRefusals.OwnCodeCode)]
    public async Task A_Code_That_Cannot_Be_Used_Is_Refused_By_Name(string code, string refusal)
    {
        var result = await ApplyHandler().Handle(new ApplyReferralCodeCommand { Code = code }, CancellationToken.None);

        Assert.Equal(refusal, result.Code);
        Assert.Empty(_referrals.Referrals);
    }

    [Fact]
    public async Task A_Cabinet_Is_Referred_Once()
    {
        Invited(Friend1, Me);

        var result = await ApplyHandler().Handle(new ApplyReferralCodeCommand { Code = "TRAB22" }, CancellationToken.None);

        Assert.Equal(ReferralRefusals.AlreadySetCode, result.Code);
        Assert.Single(_referrals.Referrals);
    }

    [Fact]
    public async Task A_Code_Comes_Too_Late_After_The_First_Payment()
    {
        _referrals.Pay(Me, T0);

        var result = await ApplyHandler().Handle(new ApplyReferralCodeCommand { Code = "TRAB22" }, CancellationToken.None);

        Assert.Equal(ReferralRefusals.TooLateCode, result.Code);
    }

    // ------------------------------------------------------------------ the card

    [Fact]
    public async Task The_Card_Names_Each_Friend_And_What_Its_Remise_Is_Worth()
    {
        Invited(Me, Friend1, 0);
        Invited(Me, Friend2, 1);
        _referrals.Pay(Friend1, T0.AddDays(3));

        var resolver = new Mock<ICurrentClinicResolver>();
        resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Application.Common.Models.Result<Guid>.Success(Me));
        var appUrl = new Mock<IPublicAppUrlProvider>();
        var handler = new GetReferralSummaryQueryHandler(
            resolver.Object, _referrals, appUrl.Object, NullLogger<GetReferralSummaryQueryHandler>.Instance);

        var result = await handler.Handle(new GetReferralSummaryQuery(), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var card = result.Value!;
        Assert.Equal("BENAL2", card.Code);
        Assert.Null(card.ShareUrl); // no public address configured: the code alone, never a link to nowhere
        Assert.Equal(1, card.AvailableCount);
        Assert.Equal(20, card.AvailablePercent);
        Assert.Equal(new[] { "Cabinet Dr Mzoughi", "Clinique Les Jasmins" }, card.Items.Select(i => i.ClinicName));
        Assert.Equal(new[] { "Trial", "Earned" }, card.Items.Select(i => i.Status));
    }

    // ------------------------------------------------------------------ sign-up and verification

    private static Mock<ITransactionalEmailSender> Sender()
    {
        var sender = new Mock<ITransactionalEmailSender>();
        sender.SetupGet(s => s.IsConfigured).Returns(true);
        sender.Setup(s => s.SendAsync(
                It.IsAny<string>(), It.IsAny<string>(), It.IsAny<EmailContent>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(TransactionalEmailResult.Sent);
        return sender;
    }

    private async Task<(Application.Common.Models.Result<ClinicSignUpResultDto> Result, ClinicSignup? Stored)> SignUp(
        string? code)
    {
        ClinicSignup? stored = null;
        var signups = new Mock<IClinicSignupRepository>();
        signups.Setup(r => r.GetByEmailAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((ClinicSignup?)null);
        signups.Setup(r => r.AddAsync(It.IsAny<ClinicSignup>(), It.IsAny<CancellationToken>()))
            .Callback<ClinicSignup, CancellationToken>((s, _) => stored = s)
            .Returns(Task.CompletedTask);
        var users = new Mock<IUserRepository>();
        users.Setup(r => r.GetByEmailAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((User?)null);
        var localAuth = new Mock<ILocalAuthService>();
        localAuth.Setup(s => s.HashPassword(It.IsAny<string>())).Returns("hashed");
        var appUrl = new Mock<IPublicAppUrlProvider>();
        appUrl.SetupGet(u => u.IsConfigured).Returns(true);
        appUrl.SetupGet(u => u.BaseUrl).Returns("https://app.apexa.tn");

        var handler = new SignUpClinicCommandHandler(
            signups.Object, users.Object, localAuth.Object, Sender().Object, new Mock<IUnitOfWork>().Object,
            appUrl.Object, new Mock<ISubscriptionPolicy>().Object, _referrals,
            new Mock<ILogger<SignUpClinicCommandHandler>>().Object);

        var result = await handler.Handle(
            new SignUpClinicCommand
            {
                ClinicName = "Cabinet Kefi",
                FullName = "Dr Kefi",
                Email = "dr.kefi@cabinet.tn",
                Password = "correct horse battery staple",
                ReferralCode = code,
            },
            CancellationToken.None);

        return (result, stored);
    }

    [Fact]
    public async Task A_Sign_Up_Keeps_The_Code_As_Typed_Normalised()
    {
        var (result, stored) = await SignUp(" trab-22 ");

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("TRAB22", stored!.ReferralCode);
    }

    [Fact]
    public async Task A_Sign_Up_With_An_Unknown_Code_Is_Refused_Before_Anything_Is_Written()
    {
        var (result, stored) = await SignUp("ZZZZZZ");

        Assert.Equal(ReferralRefusals.UnknownCodeCode, result.Code);
        Assert.Null(stored);
    }

    [Fact]
    public async Task A_Sign_Up_Without_A_Code_Is_Unchanged()
    {
        var (result, stored) = await SignUp(null);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(stored!.ReferralCode);
    }

    private async Task<bool> Verify(string? code)
    {
        const string rawToken = "raw-token-for-the-referral-test";
        var signup = ClinicSignup.Create(
            "Cabinet Kefi", "Dr Kefi", "dr.kefi@cabinet.tn", "hashed",
            ClinicSignup.HashToken(rawToken), DateTime.UtcNow, referralCode: code);

        var signups = new Mock<IClinicSignupRepository>();
        signups.Setup(r => r.GetByTokenHashAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(signup);
        var users = new Mock<IUserRepository>();
        users.Setup(r => r.GetByEmailAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((User?)null);
        var accounts = new Mock<IPlatformAccountRepository>();
        accounts.Setup(r => r.GetActiveEmailsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<string>());

        var handler = new VerifyClinicSignUpCommandHandler(
            signups.Object, new Mock<IClinicRepository>().Object, users.Object,
            new Mock<IDoctorRepository>().Object, new Mock<IProcedureTypeRepository>().Object,
            new Mock<IClinicCatalogSeeder>().Object, new Mock<IClinicSubscriptionRepository>().Object,
            new Mock<ISubscriptionPolicy>().Object, new Mock<IMessagingAllowanceRepository>().Object,
            new Mock<IUnitOfWork>().Object, Sender().Object,
            new Mock<IPublicAppUrlProvider>().Object, accounts.Object, _referrals, Mock.Of<ISessionOpener>(),
            new Mock<ILogger<VerifyClinicSignUpCommandHandler>>().Object);

        var result = await handler.Handle(new VerifyClinicSignUpCommand { Token = rawToken }, CancellationToken.None);
        return result.IsSuccess;
    }

    [Fact]
    public async Task Verifying_A_Sign_Up_With_A_Code_Makes_The_Referral()
    {
        Assert.True(await Verify("TRAB22"));

        var referral = Assert.Single(_referrals.Referrals);
        Assert.Equal(Parrain, referral.ClinicId);
        Assert.NotEqual(Guid.Empty, referral.ReferredClinicId);
        Assert.Equal(ReferralSource.Signup, referral.Source);
        Assert.Equal(ReferralRewardPolicy.PercentPerReward, referral.RewardPercent);
    }

    [Fact]
    public async Task A_Referrer_Gone_Since_The_Sign_Up_Never_Fails_The_Verification()
    {
        _referrals.Cabinets.Remove(Parrain);

        Assert.True(await Verify("TRAB22"));
        Assert.Empty(_referrals.Referrals);
    }
}
