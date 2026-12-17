using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Clinics.Queries;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Moq;

namespace ClinicManagement.UnitTests.Features.Clinics;

/// <summary>
/// <c>patient-replies</c>: the « Réponse » column of « Rappels ». Each reminder row carries what the patient answered
/// through its link — read ONCE for the whole page, filed under the caller's cabinet only, and « open » only while the
/// desk has neither kept nor cancelled the visit.
/// </summary>
public class ReminderLogPatientReplyTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly DateTime Start = new(2026, 12, 10, 13, 30, 0, DateTimeKind.Utc);

    private readonly Mock<IPatientReplyRepository> _replies = new();
    private readonly List<IReadOnlyCollection<Guid>> _askedFor = new();
    private readonly List<PatientReply> _answers = new();

    private static Appointment Visit() =>
        new(Guid.NewGuid(), ClinicId, Guid.NewGuid(), Guid.NewGuid(), Start, TimeSpan.FromMinutes(30));

    private static Notification Reminder(Appointment? visit)
    {
        var row = new Notification(
            Guid.NewGuid(), NotificationType.SMS, "Rappel", "Rappel de rendez-vous", Start.AddDays(-1),
            visit?.Id, visit?.PatientId, ClinicId);
        // The log read loads the visit with the row; there is no public way to attach it outside EF.
        if (visit is not null)
        {
            typeof(Notification).GetProperty(nameof(Notification.Appointment))!.SetValue(row, visit);
        }

        return row;
    }

    private PatientReply Answer(Appointment visit, PatientReplyKind kind, Guid? clinicId = null)
    {
        var reply = PatientReply.Record(
            clinicId ?? ClinicId, visit.Id, Guid.NewGuid(), kind,
            kind == PatientReplyKind.Late ? 10 : null,
            kind == PatientReplyKind.CancelRequested ? PatientCancelReason.Sick : null,
            null, Start.AddHours(-20));
        _answers.Add(reply);
        return reply;
    }

    private async Task<IReadOnlyList<ReminderStatusDto>> Log(params Notification[] rows)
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
            .ReturnsAsync(new PagedResult<Notification>(rows, 1, 25, rows.Length));
        notifications.Setup(r => r.GetClinicLogCountsAsync(
                ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ReminderLogCounts(0, 0, 0, 0, 0, 0));
        notifications.Setup(r => r.GetClinicLogStatusCountsAsync(
                ClinicId, It.IsAny<NotificationType?>(), It.IsAny<DateTime?>(), It.IsAny<DateTime?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ReminderLogStatusCounts(0, 0, 0, 0));
        var provider = new Mock<IReminderSettingsProvider>();
        provider.Setup(p => p.ResolveAsync(ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ResolvedReminderSettings { EnabledChannels = [] });

        _replies.Setup(r => r.LatestForAppointmentsAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .Callback((IReadOnlyCollection<Guid> ids, CancellationToken _) => _askedFor.Add(ids))
            .ReturnsAsync((IReadOnlyCollection<Guid> ids, CancellationToken _) =>
                _answers.Where(a => ids.Contains(a.AppointmentId)).ToList());

        var result = await new GetClinicReminderLogQueryHandler(
                notifications.Object, users.Object, context.Object, provider.Object,
                Mock.Of<IVendorMessagingAvailability>(), _replies.Object)
            .Handle(new GetClinicReminderLogQuery(), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        return result.Value!.Page.Items;
    }

    [Fact]
    public async Task Each_Row_Carries_Its_Visits_Answer_From_One_Read_For_The_Whole_Page()
    {
        var late = Visit();
        var silent = Visit();
        Answer(late, PatientReplyKind.Late);

        var rows = await Log(Reminder(late), Reminder(late), Reminder(silent), Reminder(visit: null));

        var asked = Assert.Single(_askedFor);
        Assert.Equal(new[] { late.Id, silent.Id }.OrderBy(i => i), asked.OrderBy(i => i));
        Assert.Equal("Late", rows[0].Reply?.Answer.Kind);
        Assert.Equal(10, rows[0].Reply?.Answer.LateMinutes);
        Assert.Equal("Late", rows[1].Reply?.Answer.Kind);
        Assert.Null(rows[2].Reply);
        Assert.Null(rows[3].Reply);
    }

    [Fact]
    public async Task A_Cancel_Request_Is_Open_Until_The_Desk_Keeps_Or_Cancels_The_Visit()
    {
        var waiting = Visit();
        var kept = Visit();
        var cancelled = Visit();
        Answer(waiting, PatientReplyKind.CancelRequested);
        Answer(kept, PatientReplyKind.CancelRequested).Keep("local|salma", Start.AddHours(-19));
        Answer(cancelled, PatientReplyKind.CancelRequested);
        cancelled.Cancel("Le patient a appelé");

        var rows = await Log(Reminder(waiting), Reminder(kept), Reminder(cancelled));

        Assert.True(rows[0].Reply!.CancelRequestOpen);
        Assert.Equal("Je suis malade", rows[0].Reply!.Answer.CancelReasonLabel);
        Assert.False(rows[1].Reply!.CancelRequestOpen);
        Assert.True(rows[1].Reply!.Kept);
        Assert.False(rows[2].Reply!.CancelRequestOpen);
    }

    [Fact]
    public async Task An_Answer_Filed_Under_Another_Cabinet_Is_Never_Shown()
    {
        var visit = Visit();
        Answer(visit, PatientReplyKind.CancelRequested, OtherClinicId);

        var rows = await Log(Reminder(visit));

        Assert.Null(Assert.Single(rows).Reply);
    }

    [Fact]
    public async Task A_Page_Of_Recalls_Asks_For_Nothing()
    {
        var rows = await Log(Reminder(visit: null), Reminder(visit: null));

        Assert.All(rows, r => Assert.Null(r.Reply));
        _replies.Verify(r => r.LatestForAppointmentsAsync(
            It.Is<IReadOnlyCollection<Guid>>(ids => ids.Count > 0), It.IsAny<CancellationToken>()), Times.Never);
    }
}
