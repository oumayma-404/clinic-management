using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Clinics.Queries;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Moq;

namespace ClinicManagement.UnitTests.Features.Clinics;

/// <summary>
/// The status chips on « Rappels » are the status filter, so each one counts what tapping it will list: the period
/// and the channel on screen, never the status filter itself (owner, 2026-12-01 — option A of the redesign).
/// </summary>
public class ReminderLogStatusCountsTests
{
    private static readonly Guid ClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    private static (GetClinicReminderLogQueryHandler Handler, Mock<INotificationRepository> Notifications) Build()
    {
        var user = User.CreateLocalUser(ClinicId, "secretary", "accueil@cabinet.tn", "HASH", "Accueil");
        var users = new Mock<IUserRepository>();
        users.Setup(r => r.GetByAuth0SubAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        var context = new Mock<IClinicContext>();
        context.Setup(c => c.GetUserId()).Returns(user.Id);

        var notifications = new Mock<INotificationRepository>();
        notifications.Setup(r => r.GetClinicLogAsync(
                ClinicId, It.IsAny<NotificationStatus?>(), It.IsAny<NotificationType?>(), It.IsAny<DateTime?>(),
                It.IsAny<DateTime?>(), It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PagedResult<Notification>([], 1, 25, 0));
        notifications.Setup(r => r.GetClinicLogCountsAsync(
                ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ReminderLogCounts(3, 9, 1, 4, 0, 0));
        notifications.Setup(r => r.GetClinicLogStatusCountsAsync(
                ClinicId, It.IsAny<NotificationType?>(), It.IsAny<DateTime?>(), It.IsAny<DateTime?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ReminderLogStatusCounts(41, 5, 0, 2));

        var provider = new Mock<IReminderSettingsProvider>();
        provider.Setup(p => p.ResolveAsync(ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ResolvedReminderSettings { EnabledChannels = [] });

        var handler = new GetClinicReminderLogQueryHandler(
            notifications.Object, users.Object, context.Object, provider.Object,
            Mock.Of<IVendorMessagingAvailability>(), ReminderLogSendingChannelsTests.NoAnswers());
        return (handler, notifications);
    }

    [Fact]
    public async Task The_Period_Counts_Reach_The_Page_Beside_The_Clinic_Wide_Counters()
    {
        var (handler, _) = Build();

        var result = await handler.Handle(new GetClinicReminderLogQuery(), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var counts = result.Value!.StatusCounts;
        Assert.NotNull(counts);
        Assert.Equal((41, 5, 0, 2), (counts.Sent, counts.Pending, counts.Blocked, counts.Failed));
        // The clinic-wide counters are a different question and stay as they were.
        Assert.Equal(3, result.Value.SentToday);
        Assert.Equal(1, result.Value.FailedRecent);
        Assert.Equal(4, result.Value.Blocked);
    }

    [Fact]
    public async Task The_Counts_Follow_The_Period_And_Channel_But_Never_The_Status_Filter()
    {
        var (handler, notifications) = Build();

        await handler.Handle(
            new GetClinicReminderLogQuery { Status = "failed", Channel = "SMS", From = "2026-11-17", To = "2026-12-31" },
            CancellationToken.None);

        // The same channel and bounds the page itself was read with — and no status, which the signature has no
        // room for: a chip filtered by the active chip would read 0 on every other one.
        notifications.Verify(r => r.GetClinicLogAsync(
            ClinicId, NotificationStatus.Failed, NotificationType.SMS,
            It.Is<DateTime?>(d => d != null), It.Is<DateTime?>(d => d != null),
            It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()), Times.Once);
        notifications.Verify(r => r.GetClinicLogStatusCountsAsync(
            ClinicId, NotificationType.SMS,
            ClinicClock.StartOfLocalDayUtc(new DateTime(2026, 11, 17)),
            ClinicClock.LastTickOfLocalDayUtc(new DateTime(2026, 12, 31)),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task No_Filter_Counts_The_Whole_Log()
    {
        var (handler, notifications) = Build();

        await handler.Handle(new GetClinicReminderLogQuery(), CancellationToken.None);

        notifications.Verify(r => r.GetClinicLogStatusCountsAsync(
            ClinicId, null, null, null, It.IsAny<CancellationToken>()), Times.Once);
    }
}
