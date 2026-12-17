using ClinicManagement.API.BackgroundJobs;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using ClinicManagement.Infrastructure.Services;
using ClinicManagement.UnitTests.Common;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// patient-replies — the reply link at send time: an SMS about a visit carries it, the outbox row records it masked,
/// and every reason not to carry it (WhatsApp, the cabinet's switch, no room, a failed save) sends the reminder plain
/// rather than not at all — and writes no link row the patient will never receive.
/// </summary>
public class NotificationJobReplyLinkTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private const string Host = "app.apexa.tn";

    private sealed class RecordingSender : IReminderChannelSender
    {
        public RecordingSender(NotificationType channel) => Channel = channel;

        public NotificationType Channel { get; }
        public int Calls { get; private set; }
        public string? LastMessage { get; private set; }

        public Task<ReminderSendResult> SendAsync(
            string phoneE164, string message, ResolvedReminderSettings settings, CancellationToken cancellationToken = default)
        {
            Calls++;
            LastMessage = message;
            return Task.FromResult(ReminderSendResult.Sent);
        }
    }

    private sealed class Harness
    {
        public Harness(
            Notification row,
            Appointment appointment,
            Patient patient,
            TestReplyLinks links,
            bool replyLinkEnabled = true,
            string clinicName = "Cabinet El Menzah")
        {
            Row = row;
            Links = links;
            Sms = new RecordingSender(NotificationType.SMS);
            WhatsApp = new RecordingSender(NotificationType.WhatsApp);

            var notifications = new Mock<INotificationRepository>();
            notifications.Setup(r => r.GetDueForDispatchAsync(It.IsAny<int>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new[] { row });
            notifications.Setup(r => r.GetBlockedForReviewAsync(It.IsAny<int>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Array.Empty<Notification>());
            notifications.Setup(r => r.UpdateAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
                .Returns(Task.CompletedTask);

            var patients = new Mock<IPatientRepository>();
            patients.Setup(r => r.GetByIdAsync(patient.Id, It.IsAny<CancellationToken>())).ReturnsAsync(patient);

            var appointments = new Mock<IAppointmentRepository>();
            appointments.Setup(r => r.GetByIdAsync(appointment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(appointment);

            var probe = new Mock<IInternetProbe>();
            probe.Setup(p => p.IsInternetReachableAsync(It.IsAny<CancellationToken>())).ReturnsAsync(true);

            var settings = new Mock<IReminderSettingsProvider>();
            settings.Setup(p => p.ResolveAsync(It.IsAny<Guid?>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new ResolvedReminderSettings
                {
                    EnabledChannels = [NotificationType.SMS, NotificationType.WhatsApp],
                    ReplyLinkEnabled = replyLinkEnabled,
                });

            var clinics = new Mock<IClinicRepository>();
            clinics.Setup(r => r.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new Clinic(ClinicId, clinicName));

            var policy = new Mock<ISubscriptionPolicy>();
            policy.Setup(p => p.RequiresSubscription).Returns(false);

            Job = new NotificationJob(
                notifications.Object, patients.Object, appointments.Object, new Mock<IUnitOfWork>().Object, probe.Object,
                settings.Object, new ConfigurationBuilder().Build(), new IReminderChannelSender[] { Sms, WhatsApp },
                new Mock<INotificationGenerator>().Object, policy.Object, new Mock<IClinicSubscriptionRepository>().Object,
                new Mock<IVendorMessagingAvailability>().Object, new Mock<IMessagingAllowanceRepository>().Object,
                new Mock<IClinicReminderSettingsRepository>().Object, clinics.Object,
                new Mock<IAuditActorProvider>().Object, new Mock<ITenantScope>().Object,
                TestFence.None, links, NullLogger<NotificationJob>.Instance);
        }

        public Notification Row { get; }
        public TestReplyLinks Links { get; }
        public RecordingSender Sms { get; }
        public RecordingSender WhatsApp { get; }
        public NotificationJob Job { get; }
    }

    private static readonly Patient Sami =
        new(Guid.NewGuid(), ClinicId, "Sami", "Ben Ali", new DateTime(1990, 1, 1, 0, 0, 0, DateTimeKind.Utc), "M",
            phoneNumber: new PhoneNumber("20 123 456"));

    // Tomorrow, 14:30 in Tunis.
    private static Appointment Visit() =>
        new(Guid.NewGuid(), ClinicId, Sami.Id, null,
            ClinicClock.ToUtc(ClinicClock.ClinicToday().AddDays(1).AddHours(14).AddMinutes(30)), TimeSpan.FromMinutes(30));

    private static Notification RowFor(NotificationType channel, Appointment appointment) =>
        new(Guid.NewGuid(), channel, "Rappel de rendez-vous", "aperçu", DateTime.UtcNow.AddMinutes(-1),
            appointment.Id, Sami.Id, ClinicId, appointment.AppointmentDateTime);

    private static Harness For(
        NotificationType channel, TestReplyLinks links, bool replyLinkEnabled = true, string clinicName = "Cabinet El Menzah")
    {
        var appointment = Visit();
        return new Harness(RowFor(channel, appointment), appointment, Sami, links, replyLinkEnabled, clinicName);
    }

    [Fact]
    public async Task The_Sms_Carries_The_Code_Of_The_Link_Issued_For_That_Visit()
    {
        var h = For(NotificationType.SMS, TestReplyLinks.At(Host));

        await h.Job.ProcessPendingNotifications();

        var (link, code) = Assert.Single(h.Links.Issued);
        Assert.Equal(h.Row.AppointmentId, link.AppointmentId);
        Assert.Equal(h.Row.Id, link.NotificationId);
        Assert.EndsWith($"\nRépondre : {Host}/r/{code}", h.Sms.LastMessage);
        Assert.True(h.Sms.LastMessage!.Length <= ReminderText.SmsMaxLength);
        Assert.Equal(NotificationStatus.Sent, h.Row.Status);
    }

    [Fact]
    public async Task The_Row_Records_What_Was_Sent_With_The_Code_Masked()
    {
        var h = For(NotificationType.SMS, TestReplyLinks.At(Host));

        await h.Job.ProcessPendingNotifications();

        var (_, code) = Assert.Single(h.Links.Issued);
        Assert.DoesNotContain(code, h.Row.Message);
        Assert.Equal(h.Sms.LastMessage, h.Row.Message.Replace(ReminderText.MaskedCode, code));
    }

    [Fact]
    public async Task WhatsApp_Carries_No_Link_And_Issues_None()
    {
        var h = For(NotificationType.WhatsApp, TestReplyLinks.At(Host));

        await h.Job.ProcessPendingNotifications();

        Assert.Equal(1, h.WhatsApp.Calls);
        Assert.DoesNotContain(ReminderText.ReplyLinkLead, h.WhatsApp.LastMessage);
        Assert.Empty(h.Links.Issued);
    }

    [Fact]
    public async Task A_Cabinet_That_Switched_The_Link_Off_Sends_The_Reminder_Plain()
    {
        var h = For(NotificationType.SMS, TestReplyLinks.At(Host), replyLinkEnabled: false);

        await h.Job.ProcessPendingNotifications();

        Assert.Equal(1, h.Sms.Calls);
        Assert.DoesNotContain(ReminderText.ReplyLinkLead, h.Sms.LastMessage);
        Assert.Empty(h.Links.Issued);
    }

    [Fact]
    public async Task No_Room_For_The_Link_Writes_No_Link_Row()
    {
        // The name fits whole without the link, not with it: the link gives way, and no row is left for a code
        // nobody received.
        var h = For(NotificationType.SMS, TestReplyLinks.At(Host),
            clinicName: "Centre de Medecine Dentaire Esthetique et Implantologie du Lac");

        await h.Job.ProcessPendingNotifications();

        Assert.Equal(1, h.Sms.Calls);
        Assert.Contains("Implantologie du Lac.", h.Sms.LastMessage);
        Assert.DoesNotContain(ReminderText.ReplyLinkLead, h.Sms.LastMessage);
        Assert.Empty(h.Links.Issued);
    }

    [Fact]
    public async Task A_Link_That_Could_Not_Be_Saved_Still_Lets_The_Reminder_Leave()
    {
        var h = For(NotificationType.SMS, TestReplyLinks.Failing(Host));

        await h.Job.ProcessPendingNotifications();

        Assert.Equal(1, h.Sms.Calls);
        Assert.DoesNotContain(ReminderText.ReplyLinkLead, h.Sms.LastMessage);
        Assert.Equal(h.Sms.LastMessage, h.Row.Message);
        Assert.Equal(NotificationStatus.Sent, h.Row.Status);
    }

    [Fact]
    public async Task A_Deployment_With_No_Reply_Page_Sends_Exactly_What_It_Sent_Before()
    {
        var h = For(NotificationType.SMS, TestReplyLinks.None);

        await h.Job.ProcessPendingNotifications();

        Assert.Equal(1, h.Sms.Calls);
        Assert.DoesNotContain(ReminderText.ReplyLinkLead, h.Sms.LastMessage);
        Assert.Equal(h.Sms.LastMessage, h.Row.Message);
    }
}
