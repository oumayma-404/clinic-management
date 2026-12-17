using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Commands;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using ClinicManagement.UnitTests.Features.Messaging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Platform;

/// <summary>« Les rappels SMS sont activés » (owner, 2026-12-02): the cabinet is told, by e-mail and on « Nouveautés ».</summary>
public class RemindersAnnouncementTests
{
    private static readonly Guid ClinicId = MessagingVendorHarness.ClinicId;
    private static readonly Guid AccountId = Guid.Parse("dddddddd-dddd-dddd-dddd-dddddddddddd");
    private static readonly DateTime Now = new(2026, 12, 2, 10, 7, 27, DateTimeKind.Utc);

    private static PlatformNewsRecipientInput Admin(Guid clinicId, string email) => new(clinicId, "Cabinet", email, null);

    // ------------------------------------------------------------------ the aggregate

    [Fact]
    public void An_Announcement_With_No_Address_Stands_In_The_App_Alone_And_Is_Settled_At_Once()
    {
        var broadcast = PlatformNewsBroadcast.CreateForClinic(
            Guid.NewGuid(), ClinicId, PlatformNewsTopic.RemindersActivated, "Objet",
            RemindersActivatedAnnouncement.Items(200), [], AccountId, "Console", Now);

        Assert.Equal(ClinicId, broadcast.AudienceClinicId);
        Assert.Equal(PlatformNewsTopic.RemindersActivated, broadcast.Topic);
        Assert.Empty(broadcast.Recipients);
        Assert.Equal(Now, broadcast.CompletedAtUtc);
        Assert.True(broadcast.IsVisibleInApp);
    }

    [Fact]
    public void An_Announcement_Writes_To_Its_Own_Cabinet_Only_And_Names_What_It_Is_About()
    {
        Assert.Throws<ArgumentException>(() => PlatformNewsBroadcast.CreateForClinic(
            Guid.NewGuid(), ClinicId, PlatformNewsTopic.RemindersActivated, "Objet",
            RemindersActivatedAnnouncement.Items(200), [Admin(MessagingVendorHarness.OtherClinicId, "x@autre.tn")],
            AccountId, "Console", Now));

        Assert.Throws<ArgumentException>(() => PlatformNewsBroadcast.CreateForClinic(
            Guid.NewGuid(), ClinicId, PlatformNewsTopic.General, "Objet",
            RemindersActivatedAnnouncement.Items(200), [Admin(ClinicId, "a@cab.tn")], AccountId, "Console", Now));
    }

    [Fact]
    public void A_Product_News_Still_Needs_A_Recipient_And_Goes_To_Every_Cabinet()
    {
        Assert.Throws<ArgumentException>(() => PlatformNewsBroadcast.Create(
            Guid.NewGuid(), "Objet", RemindersActivatedAnnouncement.Items(200), [], AccountId, "Console", Now));

        var news = PlatformNewsBroadcast.Create(
            Guid.NewGuid(), "Objet", RemindersActivatedAnnouncement.Items(200), [Admin(ClinicId, "a@cab.tn")],
            AccountId, "Console", Now);

        Assert.Null(news.AudienceClinicId);
        Assert.Equal(PlatformNewsTopic.General, news.Topic);
        Assert.Null(news.CompletedAtUtc);
    }

    [Fact]
    public void The_Announcement_Names_The_Monthly_Figure_And_Points_At_Rappels()
    {
        var items = RemindersActivatedAnnouncement.Items(400);

        Assert.Contains("400 SMS par mois, cumulables", items[1].Text);
        Assert.Matches(@"4\s800 SMS par an", items[1].Text);
        Assert.All(items[0].Steps!, step => Assert.StartsWith("Rappels", step));
        Assert.DoesNotContain(items[0].Steps!, step => step.Contains("« Modifier » :"));
        Assert.All(items, item => Assert.True(item.Text.Length <= PlatformNewsItem.TextMaxLength));
    }

    // ------------------------------------------------------------------ « the current activation »

    [Fact]
    public void Only_An_Announcement_Made_Since_The_Last_Switch_On_Belongs_To_It()
    {
        var subscription = ClinicSubscription.For(ClinicId, Now.AddMonths(-3));
        subscription.SetRemindersIncluded(true, "console|x", Now);

        Assert.True(RemindersActivatedAnnouncement.BelongsToCurrentActivation(Now, subscription));
        Assert.True(RemindersActivatedAnnouncement.BelongsToCurrentActivation(Now.AddHours(1), subscription));
        Assert.False(RemindersActivatedAnnouncement.BelongsToCurrentActivation(Now.AddDays(-1), subscription));

        subscription.SetRemindersIncluded(false, "console|x", Now.AddHours(2));
        Assert.False(RemindersActivatedAnnouncement.BelongsToCurrentActivation(Now.AddHours(1), subscription));
        Assert.False(RemindersActivatedAnnouncement.BelongsToCurrentActivation(Now, null));
    }

    // ------------------------------------------------------------------ the e-mail

    [Fact]
    public void The_Email_Opens_On_The_Announcement_And_A_Product_News_Reads_As_Before()
    {
        var items = RemindersActivatedAnnouncement.Items(200);

        var announcement = PlatformNewsEmail.Compose(
            new PlatformNewsDraft("Objet", items, PlatformNewsTopic.RemindersActivated), "Dr Sassi", "Cabinet", null, null);
        var news = PlatformNewsEmail.Compose(new PlatformNewsDraft("Objet", items), "Dr Sassi", "Cabinet", null, null);

        Assert.Equal(RemindersActivatedAnnouncement.Intro, Assert.Single(announcement.Intro));
        Assert.Equal(PlatformNewsEmail.Intro, Assert.Single(news.Intro));
        Assert.StartsWith(RemindersActivatedAnnouncement.Intro, announcement.Preheader);
    }

    [Fact]
    public void A_Resumed_Send_Keeps_The_Announcements_Topic()
    {
        var broadcast = PlatformNewsBroadcast.CreateForClinic(
            Guid.NewGuid(), ClinicId, PlatformNewsTopic.RemindersActivated, "Objet",
            RemindersActivatedAnnouncement.Items(200), [Admin(ClinicId, "a@cab.tn")], AccountId, "Console", Now);

        var draft = PlatformNewsDraft.From(broadcast);

        var written = RemindersActivatedAnnouncement.Items(200);
        Assert.Equal(PlatformNewsTopic.RemindersActivated, draft.Topic);
        Assert.Equal(written[0].Steps!, draft.Items[0].Steps!);
        Assert.Equal(written[1].Description, draft.Items[1].Description);
    }

    // ------------------------------------------------------------------ the announcer

    private readonly Mock<IPlatformNewsRepository> _news = new();
    private readonly Mock<IClinicActivityRepository> _activity = new();
    private readonly Mock<IPlatformAccountRepository> _accounts = new();
    private readonly Mock<IPlatformSessionContext> _session = new();
    private readonly Mock<ITransactionalEmailSender> _email = new();
    private readonly List<PlatformNewsBroadcast> _staged = [];

    public RemindersAnnouncementTests()
    {
        _session.Setup(s => s.GetAccountId()).Returns(AccountId);
        _session.Setup(s => s.GetEmail()).Returns("vendor@editeur.tn");
        _email.SetupGet(e => e.IsConfigured).Returns(true);
        _news.Setup(n => n.AddAsync(It.IsAny<PlatformNewsBroadcast>(), It.IsAny<CancellationToken>()))
            .Callback<PlatformNewsBroadcast, CancellationToken>((b, _) => _staged.Add(b))
            .Returns(Task.CompletedTask);
        _activity.Setup(a => a.GetNewsAudienceForClinicAsync(ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PlatformNewsAudienceClinic(ClinicId, "Cabinet Ben Ali",
            [
                new PlatformNewsAudienceAdmin("owner@cabinet.tn", "Dr Ben Salah"),
                new PlatformNewsAudienceAdmin("OWNER@cabinet.tn", "Doublon"),
                new PlatformNewsAudienceAdmin("assoc@cabinet.tn", null),
            ]));
    }

    private RemindersAnnouncer Announcer() =>
        new(_news.Object, _activity.Object, _accounts.Object, _session.Object, _email.Object);

    [Fact]
    public async Task The_Announcement_Goes_To_The_Cabinets_Admins_Once_Each_And_Is_Only_Staged()
    {
        var requestId = Guid.NewGuid();

        var broadcast = await Announcer().StageAsync(ClinicId, 200, requestId, Now, CancellationToken.None);

        Assert.Same(broadcast, Assert.Single(_staged));
        Assert.Equal(requestId, broadcast.RequestId);
        Assert.Equal(new[] { "owner@cabinet.tn", "assoc@cabinet.tn" }, broadcast.Recipients.Select(r => r.Email));
        Assert.All(broadcast.Recipients, r => Assert.Equal(ClinicId, r.ClinicId));
        Assert.Equal(RemindersActivatedAnnouncement.Subject, broadcast.Subject);
        Assert.Equal("vendor@editeur.tn", broadcast.SentByName);
        Assert.Null(broadcast.CompletedAtUtc);
    }

    [Fact]
    public async Task Without_Smtp_The_Announcement_Is_Still_Shown_In_The_App()
    {
        _email.SetupGet(e => e.IsConfigured).Returns(false);

        var broadcast = await Announcer().StageAsync(ClinicId, 200, Guid.NewGuid(), Now, CancellationToken.None);

        Assert.Empty(broadcast.Recipients);
        Assert.Equal(ClinicId, broadcast.AudienceClinicId);
        Assert.NotNull(broadcast.CompletedAtUtc);
    }

    // ------------------------------------------------------------------ « Envoyer l'annonce »

    private readonly MessagingVendorHarness _harness = new();
    private readonly Mock<IClinicSubscriptionRepository> _subscriptions = new();
    private readonly Mock<IRemindersAnnouncer> _announcer = new();
    private ClinicSubscription? _subscription;

    private SendRemindersAnnouncementFromConsoleCommandHandler Send(bool sells = true)
    {
        var policy = new Mock<IMessagingAllowancePolicy>();
        policy.SetupGet(p => p.DefaultMessagesPerMonth).Returns(200);
        var availability = new Mock<IVendorMessagingAvailability>();
        availability.SetupGet(a => a.SellsVendorMessaging).Returns(sells);
        _subscriptions.Setup(s => s.GetByClinicAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(() => _subscription);
        _announcer
            .Setup(a => a.StageAsync(ClinicId, It.IsAny<int>(), It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid clinic, int monthly, Guid request, DateTime now, CancellationToken _) =>
                PlatformNewsBroadcast.CreateForClinic(
                    request, clinic, PlatformNewsTopic.RemindersActivated, "Objet",
                    RemindersActivatedAnnouncement.Items(monthly), [Admin(clinic, "a@cab.tn")], AccountId, "Console", now));
        var scope = new TenantScope(NullLogger<TenantScope>.Instance);
        PlatformTenantScope.Declare(scope);

        return new SendRemindersAnnouncementFromConsoleCommandHandler(
            _harness.Clinics.Object, _subscriptions.Object, _harness.Allowances, policy.Object, availability.Object,
            _news.Object, _announcer.Object, _harness.UnitOfWork.Object, scope,
            NullLogger<SendRemindersAnnouncementFromConsoleCommandHandler>.Instance);
    }

    private Task<Result<PlatformRemindersAnnouncementQueuedDto>> Press(Guid? requestId = null, Guid? clinicId = null, bool sells = true) =>
        Send(sells).Handle(
            new SendRemindersAnnouncementFromConsoleCommand
            {
                ClinicId = clinicId ?? ClinicId,
                RequestId = requestId ?? Guid.NewGuid(),
            },
            CancellationToken.None);

    private void SwitchedOn(DateTime at)
    {
        _subscription = ClinicSubscription.For(ClinicId, at.AddMonths(-3));
        _subscription.SetRemindersIncluded(true, "console|x", at);
    }

    [Fact]
    public async Task A_Cabinet_Switched_On_Before_The_Announcement_Existed_Is_Told_With_Its_Own_Figure()
    {
        SwitchedOn(Now.AddDays(-1));
        _harness.GivenStanding(400, ClinicClock.CurrentMonthKey());

        var result = await Press();

        Assert.True(result.IsSuccess, result.Error);
        Assert.False(result.Value!.AlreadySent);
        Assert.Equal(1, result.Value.Recipients);
        Assert.Equal(1, _harness.Saves);
        _announcer.Verify(a => a.StageAsync(ClinicId, 400, It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task An_Activation_Already_Announced_Is_Not_Announced_Twice()
    {
        SwitchedOn(Now);
        var existing = Guid.NewGuid();
        _news.Setup(n => n.GetLatestClinicAnnouncementAsync(ClinicId, PlatformNewsTopic.RemindersActivated, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PlatformNewsClinicAnnouncementRow(existing, Now, Now, 2, 2, 0));

        var result = await Press();

        Assert.True(result.Value!.AlreadySent);
        Assert.Equal(existing, result.Value.BroadcastId);
        Assert.Equal(0, _harness.Saves);
        _announcer.Verify(a => a.StageAsync(It.IsAny<Guid>(), It.IsAny<int>(), It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task An_Announcement_Of_An_Earlier_Activation_Does_Not_Count()
    {
        SwitchedOn(Now);
        _news.Setup(n => n.GetLatestClinicAnnouncementAsync(ClinicId, PlatformNewsTopic.RemindersActivated, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PlatformNewsClinicAnnouncementRow(Guid.NewGuid(), Now.AddDays(-20), Now.AddDays(-20), 1, 1, 0));

        var result = await Press();

        Assert.False(result.Value!.AlreadySent);
        Assert.Equal(1, _harness.Saves);
    }

    [Fact]
    public async Task A_Repeated_Press_Answers_The_First()
    {
        SwitchedOn(Now);
        var requestId = Guid.NewGuid();
        var first = PlatformNewsBroadcast.CreateForClinic(
            requestId, ClinicId, PlatformNewsTopic.RemindersActivated, "Objet",
            RemindersActivatedAnnouncement.Items(200), [Admin(ClinicId, "a@cab.tn")], AccountId, "Console", Now);
        _news.Setup(n => n.GetByRequestIdAsync(requestId, It.IsAny<CancellationToken>())).ReturnsAsync(first);

        var result = await Press(requestId);

        Assert.True(result.Value!.AlreadySent);
        Assert.Equal(first.Id, result.Value.BroadcastId);
        Assert.Equal(0, _harness.Saves);
    }

    [Fact]
    public async Task Reminders_Switched_Off_Are_Refused_With_A_Code()
    {
        _subscription = ClinicSubscription.For(ClinicId, Now.AddMonths(-3));

        var result = await Press();

        Assert.True(result.IsFailure);
        Assert.Equal(SendRemindersAnnouncementFromConsoleCommandHandler.RemindersOffCode, result.Code);
        Assert.Equal(0, _harness.Saves);
    }

    [Fact]
    public async Task An_Unknown_Cabinet_No_Key_Or_A_Deployment_That_Sells_No_Reminders_Is_Refused()
    {
        SwitchedOn(Now);

        Assert.Equal(
            SetClinicRemindersIncludedFromConsoleCommandHandler.UnknownClinicCode,
            (await Press(clinicId: Guid.NewGuid())).Code);
        Assert.Equal(PlatformNewsRules.InvalidCode, (await Press(Guid.Empty)).Code);
        Assert.Equal(SetClinicRemindersIncludedFromConsoleCommandHandler.NotSoldCode, (await Press(sells: false)).Code);
        Assert.Equal(0, _harness.Saves);
    }
}
