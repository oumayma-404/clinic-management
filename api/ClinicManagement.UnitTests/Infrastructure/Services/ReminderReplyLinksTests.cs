using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Deployment;
using ClinicManagement.Infrastructure.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// patient-replies — which host a reminder's reply link names, on which deployment, and the link row saved before the
/// send (its code hashed, never stored; a failed save sends the reminder without a link rather than not at all).
/// </summary>
public class ReminderReplyLinksTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly DateTime Now = new(2026, 12, 3, 9, 0, 0, DateTimeKind.Utc);

    private sealed class Harness
    {
        public readonly Mock<IPatientReplyLinkRepository> Links = new();
        public readonly Mock<IUnitOfWork> UnitOfWork = new();
        public readonly List<PatientReplyLink> Added = new();

        public Harness(DeploymentKind kind = DeploymentKind.HostedMultiTenant, string? frontendUrl = "https://app.apexa.tn")
        {
            var url = new Mock<IPublicAppUrlProvider>();
            url.Setup(u => u.IsConfigured).Returns(frontendUrl is not null);
            url.Setup(u => u.BaseUrl).Returns(frontendUrl ?? "http://localhost:3000");
            Links.Setup(r => r.AddAsync(It.IsAny<PatientReplyLink>(), It.IsAny<CancellationToken>()))
                .Callback<PatientReplyLink, CancellationToken>((link, _) => Added.Add(link))
                .Returns(Task.CompletedTask);

            Service = new ReminderReplyLinks(
                DeploymentProfile.For(kind), url.Object, Links.Object, UnitOfWork.Object,
                NullLogger<ReminderReplyLinks>.Instance);
        }

        public ReminderReplyLinks Service { get; }
    }

    private static Appointment Visit() =>
        new(Guid.NewGuid(), ClinicId, Guid.NewGuid(), null, Now.AddDays(1), TimeSpan.FromMinutes(30));

    private static Notification Reminder(Appointment appointment) =>
        new(Guid.NewGuid(), NotificationType.SMS, "Rappel de rendez-vous", "aperçu", Now,
            appointment.Id, appointment.PatientId, ClinicId, appointment.AppointmentDateTime);

    [Theory]
    [InlineData("https://app.apexa.tn", "app.apexa.tn")]
    [InlineData("https://app.apexa.tn/", "app.apexa.tn")]
    [InlineData("https://APP.Apexa.TN", "app.apexa.tn")]
    [InlineData("https://app.apexa.tn:443", "app.apexa.tn")]
    [InlineData("http://localhost:3000", "localhost:3000")]
    [InlineData("https://app.apexa.tn/cabinet", null)]
    [InlineData("ftp://app.apexa.tn", null)]
    [InlineData("app.apexa.tn", null)]
    [InlineData("", null)]
    public void The_Link_Names_The_Bare_Host_Of_The_Public_Url(string baseUrl, string? expected)
    {
        Assert.Equal(expected, ReminderReplyLinks.HostOf(baseUrl));
    }

    [Fact]
    public void The_Hosted_Deployment_Names_Its_Public_Host()
    {
        Assert.Equal("app.apexa.tn", new Harness().Service.LinkHost);
    }

    [Fact]
    public void A_Deployment_That_Was_Never_Told_Its_Address_Sends_No_Link()
    {
        // Unset FrontendUrl falls back to localhost — a link to the patient's own phone.
        Assert.Null(new Harness(frontendUrl: null).Service.LinkHost);
    }

    [Theory]
    [InlineData(DeploymentKind.SelfHostedLan)]
    [InlineData(DeploymentKind.ClinicRelay)]
    [InlineData(DeploymentKind.PublicDemo)]
    public void Only_The_Hosted_Deployment_Serves_The_Reply_Page(DeploymentKind kind)
    {
        Assert.Null(new Harness(kind).Service.LinkHost);
    }

    [Fact]
    public async Task Issuing_Saves_The_Hash_Of_The_Code_Before_Returning_It()
    {
        var h = new Harness();
        var appointment = Visit();
        var reminder = Reminder(appointment);

        var code = await h.Service.IssueAsync(reminder, appointment, Now);

        Assert.True(PatientReplyLink.IsWellFormed(code));
        var link = Assert.Single(h.Added);
        Assert.Equal(PatientReplyLink.HashCode(code!), link.TokenHash);
        Assert.NotEqual(code, link.TokenHash);
        Assert.Equal(ClinicId, link.ClinicId);
        Assert.Equal(appointment.Id, link.AppointmentId);
        Assert.Equal(reminder.Id, link.NotificationId);
        Assert.Equal(Now, link.CreatedAtUtc);
        h.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Two_Sends_Get_Two_Codes()
    {
        var h = new Harness();
        var appointment = Visit();

        var first = await h.Service.IssueAsync(Reminder(appointment), appointment, Now);
        var second = await h.Service.IssueAsync(Reminder(appointment), appointment, Now);

        Assert.NotEqual(first, second);
        Assert.Equal(2, h.Added.Count);
    }

    [Fact]
    public async Task A_Link_That_Cannot_Be_Saved_Is_Forgotten_And_The_Reminder_Goes_Without_It()
    {
        var h = new Harness();
        h.UnitOfWork.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("database unavailable"));
        var appointment = Visit();

        var code = await h.Service.IssueAsync(Reminder(appointment), appointment, Now);

        Assert.Null(code);
        // Untracked, so the reminder row's own save does not try the insert again.
        h.UnitOfWork.Verify(u => u.StopTracking(Assert.Single(h.Added)), Times.Once);
    }

    [Fact]
    public async Task With_No_Host_Nothing_Is_Written()
    {
        var h = new Harness(DeploymentKind.SelfHostedLan);
        var appointment = Visit();

        Assert.Null(await h.Service.IssueAsync(Reminder(appointment), appointment, Now));
        Assert.Empty(h.Added);
        h.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }
}
