using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Application.Features.PatientReplies.Commands;
using ClinicManagement.Application.Features.PatientReplies.Queries;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace ClinicManagement.UnitTests.Features.PatientReplies;

/// <summary>
/// One reminder link of one cabinet, opened by an anonymous request: the REAL <see cref="PatientReplyPages"/>, the REAL
/// <see cref="TenantScope"/> (starting <c>Unset</c>, as a request with no user does) and the REAL
/// <see cref="PatientReplyAlert"/>, over mocked repositories. A group practice — Dr Sami with an account, two
/// secretaries — so a ring lands in his secrétariat. Every collection read is stubbed, since Moq's default for one is null.
/// </summary>
internal sealed class PatientReplyHarness
{
    public static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    public static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    public static readonly Guid PatientId = Guid.Parse("aaaaaaaa-0000-0000-0000-00000000000a");
    public static readonly Guid DoctorId = Guid.Parse("aaaaaaaa-0000-0000-0000-00000000000d");
    public static readonly Guid NotificationId = Guid.Parse("aaaaaaaa-0000-0000-0000-00000000000e");

    /// <summary>Eight base62 characters — a well-formed code.</summary>
    public const string Code = "K7p2Qx9m";

    public Mock<IPatientReplyLinkRepository> Links { get; } = new();
    public Mock<IPatientReplyRepository> Replies { get; } = new();
    public Mock<IAppointmentRepository> Appointments { get; } = new();
    public Mock<IPatientRepository> Patients { get; } = new();
    public Mock<IDoctorRepository> Doctors { get; } = new();
    public Mock<IClinicRepository> Clinics { get; } = new();
    public Mock<IClinicReminderSettingsRepository> Settings { get; } = new();
    public Mock<IReminderReplyLinks> ReplyLinks { get; } = new();
    public Mock<IUnitOfWork> UnitOfWork { get; } = new();
    public Mock<IAuditActorProvider> AuditActor { get; } = new();
    public Mock<IRealtimeNotifier> Realtime { get; } = new();
    public Mock<IUserRepository> Users { get; } = new();
    public Mock<IStaffMessageRepository> Messages { get; } = new();
    public Mock<IStaffChatPushQueue> Push { get; } = new();

    public TenantScope Scope { get; } = new(NullLogger<TenantScope>.Instance);

    public User DentistAccount { get; } = User.CreateLocalUser(ClinicId, "doctor", "sami@cabinet.tn", "HASH", "Dr Sami");
    public User Salma { get; } = User.CreateLocalUser(ClinicId, "secretary", "salma@cabinet.tn", "HASH", "Salma");
    public User Amel { get; } = User.CreateLocalUser(ClinicId, "secretary", "amel@cabinet.tn", "HASH", "Amel");

    public Appointment Appointment { get; private set; } = null!;
    public PatientReplyLink Link { get; private set; } = null!;
    public Patient Patient { get; } = new(PatientId, ClinicId, "Sami", "Ben Ali", null, "M");
    public Doctor Doctor { get; } = new(DoctorId, ClinicId, "Sami", "Trabelsi", "General");
    public Clinic Clinic { get; } = new(ClinicId, "Cabinet Trabelsi", phone: "71 234 567");
    public ClinicReminderSettings ReminderSettings { get; } = new(ClinicId);

    /// <summary>The answers already on record for the visit, oldest first.</summary>
    public List<PatientReply> Answers { get; } = new();

    /// <summary>Every answer the handler recorded.</summary>
    public List<PatientReply> Recorded { get; } = new();

    /// <summary>Every chat message the ring posted.</summary>
    public List<StaffMessage> Rung { get; } = new();

    public PatientReplyHarness(DateTime? start = null, int minutes = 30)
    {
        Doctor.LinkToUser(DentistAccount.Id);
        UseVisit(start ?? DateTime.UtcNow.AddDays(3), minutes);

        ReplyLinks.SetupGet(r => r.LinkHost).Returns("app.apexa.tn");
        Links.Setup(r => r.FindByTokenHashAcrossClinicsAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string hash, CancellationToken _) => hash == PatientReplyLink.HashCode(Code) ? Link : null);
        Appointments.Setup(r => r.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid id, CancellationToken _) => id == Appointment.Id ? Appointment : null);
        Replies.Setup(r => r.ListForAppointmentAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => Answers.ToList());
        Replies.Setup(r => r.AddAsync(It.IsAny<PatientReply>(), It.IsAny<CancellationToken>()))
            .Callback((PatientReply reply, CancellationToken _) => Recorded.Add(reply))
            .Returns(Task.CompletedTask);
        Settings.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(ReminderSettings);

        Patients.Setup(r => r.GetByIdAsync(PatientId, It.IsAny<CancellationToken>())).ReturnsAsync(() => Patient);
        Patients.Setup(r => r.GetByIdsAsync(It.IsAny<Guid>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, Patient>());
        Doctors.Setup(r => r.GetByIdAsync(DoctorId, It.IsAny<CancellationToken>())).ReturnsAsync(Doctor);
        Doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new[] { Doctor }.AsEnumerable());
        Clinics.Setup(r => r.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(Clinic);
        Users.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<string?>(), It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => PagedResult<User>.Unpaged(new[] { DentistAccount, Salma, Amel }));

        Messages.Setup(r => r.AddAsync(It.IsAny<StaffMessage>(), It.IsAny<CancellationToken>()))
            .Callback((StaffMessage message, CancellationToken _) => Rung.Add(message))
            .Returns(Task.CompletedTask);
        Messages.Setup(r => r.GetLinkedAppointmentsAsync(It.IsAny<Guid>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<StaffLinkedAppointment>());

        UnitOfWork.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
    }

    /// <summary>Replaces the visit the link points at (the link is re-issued for it).</summary>
    public void UseVisit(DateTime start, int minutes = 30)
    {
        Appointment = new Appointment(Guid.NewGuid(), ClinicId, PatientId, DoctorId, start, TimeSpan.FromMinutes(minutes));
        Link = PatientReplyLink.Issue(ClinicId, Appointment.Id, NotificationId, Code, DateTime.UtcNow.AddDays(-1));
    }

    /// <summary>
    /// A visit under way today: started a minute ago, or at the clinic's midnight if that is later — so « today » never
    /// straddles midnight, whenever the suite runs.
    /// </summary>
    public static DateTime StartedJustNow()
    {
        var now = DateTime.UtcNow;
        var midnight = ClinicClock.StartOfLocalDayUtc(ClinicClock.ClinicToday(now));
        var start = now.AddMinutes(-1);
        return start < midnight ? midnight : start;
    }

    public PatientReply AnswerOnRecord(PatientReplyKind kind, int? late = null, PatientCancelReason? reason = null)
    {
        var reply = PatientReply.Record(
            ClinicId, Appointment.Id, Link.Id, kind, late,
            kind == PatientReplyKind.CancelRequested ? reason ?? PatientCancelReason.Sick : null, null,
            DateTime.UtcNow.AddMinutes(-5));
        Answers.Add(reply);
        return reply;
    }

    public PatientReplyPages Pages() => new(
        Links.Object, Replies.Object, Appointments.Object, Patients.Object, Doctors.Object, Clinics.Object,
        Settings.Object, ReplyLinks.Object, Scope);

    public PatientReplyAlert Alert() => new(
        Users.Object, Doctors.Object, Messages.Object, Patients.Object, UnitOfWork.Object, Realtime.Object, Push.Object,
        NullLogger<PatientReplyAlert>.Instance);

    public AnswerReminderCommandHandler Answer() => new(
        Pages(), Replies.Object, Patients.Object, UnitOfWork.Object, AuditActor.Object, Realtime.Object, Alert(),
        NullLogger<AnswerReminderCommandHandler>.Instance);

    public GetPatientReplyPageQueryHandler Page() => new(Pages());
}
