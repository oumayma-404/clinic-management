using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Application.Features.PatientReplies.Commands;
using ClinicManagement.Application.Features.PatientReplies.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Moq;

namespace ClinicManagement.UnitTests.Features.PatientReplies;

/// <summary>
/// <c>patient-replies</c>, the cabinet's side: « Garder le rendez-vous » answers an open cancel request (and nothing
/// else), and the list read feeds the agenda's badges and « Rappels ». A cancel request on a visit the desk cancelled
/// with its own « Annuler » is answered too — it must stop reading as open.
/// </summary>
public class PatientReplyDeskTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid LinkId = Guid.Parse("aaaaaaaa-0000-0000-0000-0000000000aa");
    private const string DeskUser = "local|salma";

    private static readonly DateTime Start = new(2026, 12, 10, 9, 0, 0, DateTimeKind.Utc);

    private readonly Mock<ICurrentClinicResolver> _resolver = new();
    private readonly Mock<IClinicContext> _context = new();
    private readonly Mock<IAppointmentRepository> _appointments = new();
    private readonly Mock<IPatientReplyRepository> _replies = new();
    private readonly Mock<IUnitOfWork> _unitOfWork = new();
    private readonly List<PatientReply> _answers = new();

    public PatientReplyDeskTests()
    {
        _resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));
        _context.Setup(c => c.GetUserId()).Returns(DeskUser);
        _replies.Setup(r => r.ListForAppointmentAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => _answers.ToList());
        _unitOfWork.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
    }

    private Appointment Visit(Guid? clinicId = null)
    {
        var visit = new Appointment(Guid.NewGuid(), clinicId ?? ClinicId, Guid.NewGuid(), null, Start, TimeSpan.FromMinutes(30));
        _appointments.Setup(r => r.GetByIdAsync(visit.Id, It.IsAny<CancellationToken>())).ReturnsAsync(visit);
        return visit;
    }

    private PatientReply Answer(Appointment visit, PatientReplyKind kind, int minutesAgo = 10, Guid? clinicId = null)
    {
        var reply = PatientReply.Record(
            clinicId ?? visit.ClinicId, visit.Id, LinkId, kind,
            kind == PatientReplyKind.Late ? 15 : null,
            kind == PatientReplyKind.CancelRequested ? PatientCancelReason.Sick : null, null,
            Start.AddDays(-1).AddMinutes(-minutesAgo));
        _answers.Add(reply);
        return reply;
    }

    private KeepAppointmentCommandHandler Keep() =>
        new(_resolver.Object, _context.Object, _appointments.Object, _replies.Object, _unitOfWork.Object);

    private GetPatientRepliesQueryHandler List() => new(_resolver.Object, _replies.Object);

    // ── « Garder le rendez-vous » ───────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Keeping_Answers_The_Open_Request_And_Names_Who_Kept_It()
    {
        var visit = Visit();
        var request = Answer(visit, PatientReplyKind.CancelRequested);

        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = visit.Id }, default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.True(result.Value!.Kept);
        Assert.False(result.Value.CancelRequestOpen);
        Assert.Equal(DeskUser, request.KeptByUserId);
        Assert.NotNull(request.KeptAtUtc);
        Assert.Equal(AppointmentStatus.Scheduled, visit.Status);
        _unitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Only_The_Latest_Answer_Counts()
    {
        var visit = Visit();
        Answer(visit, PatientReplyKind.CancelRequested, minutesAgo: 30);
        Answer(visit, PatientReplyKind.Confirmed, minutesAgo: 5);

        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = visit.Id }, default);

        Assert.Equal(PatientReplyRefusals.NothingToKeepCode, result.Code);
        _unitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Request_Already_Kept_Cannot_Be_Kept_Twice()
    {
        var visit = Visit();
        Answer(visit, PatientReplyKind.CancelRequested).Keep("local|amel", Start.AddDays(-1));

        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = visit.Id }, default);

        Assert.Equal(PatientReplyRefusals.NothingToKeepCode, result.Code);
    }

    [Fact]
    public async Task A_Visit_The_Desk_Already_Cancelled_Has_Nothing_To_Keep()
    {
        var visit = Visit();
        var request = Answer(visit, PatientReplyKind.CancelRequested);
        visit.Cancel("Demande du patient");

        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = visit.Id }, default);

        Assert.Equal(PatientReplyRefusals.NothingToKeepCode, result.Code);
        Assert.Null(request.KeptAtUtc);
    }

    [Fact]
    public async Task A_Visit_Of_Another_Cabinet_Reads_As_Nothing_To_Keep()
    {
        var visit = Visit(OtherClinicId);
        var request = Answer(visit, PatientReplyKind.CancelRequested);

        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = visit.Id }, default);

        Assert.Equal(PatientReplyRefusals.NothingToKeepCode, result.Code);
        Assert.Null(request.KeptAtUtc);
        _replies.Verify(r => r.ListForAppointmentAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task An_Unknown_Visit_Reads_As_Nothing_To_Keep()
    {
        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = Guid.NewGuid() }, default);

        Assert.Equal(PatientReplyRefusals.NothingToKeepCode, result.Code);
    }

    [Fact]
    public async Task An_Answer_Filed_Under_Another_Cabinet_Is_Never_Kept()
    {
        var visit = Visit();
        var foreign = Answer(visit, PatientReplyKind.CancelRequested, clinicId: OtherClinicId);

        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = visit.Id }, default);

        Assert.Equal(PatientReplyRefusals.NothingToKeepCode, result.Code);
        Assert.Null(foreign.KeptAtUtc);
    }

    [Fact]
    public async Task Keeping_Needs_A_Signed_In_Account()
    {
        var visit = Visit();
        Answer(visit, PatientReplyKind.CancelRequested);
        _context.Setup(c => c.GetUserId()).Returns((string?)null);

        var result = await Keep().Handle(new KeepAppointmentCommand { AppointmentId = visit.Id }, default);

        Assert.False(result.IsSuccess);
        _unitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // ── The list the agenda and « Rappels » read ────────────────────────────────────────────────────────────

    [Theory]
    [InlineData(0)]   // ends where it starts
    [InlineData(-1)]  // ends before it starts
    [InlineData(63)]  // over two months
    public async Task A_Window_That_Is_Empty_Reversed_Or_Too_Wide_Is_Refused(int days)
    {
        var result = await List().Handle(
            new GetPatientRepliesQuery { FromUtc = Start, ToUtc = Start.AddDays(days) }, default);

        Assert.Equal(GetPatientRepliesQueryHandler.InvalidWindowCode, result.Code);
        _replies.Verify(r => r.LatestForVisitsBetweenAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Two_Months_Are_Read_With_Utc_Bounds()
    {
        _replies.Setup(r => r.LatestForVisitsBetweenAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<PatientReplyOnVisit>());
        var from = DateTime.SpecifyKind(Start, DateTimeKind.Unspecified);

        var result = await List().Handle(new GetPatientRepliesQuery { FromUtc = from, ToUtc = from.AddDays(62) }, default);

        Assert.True(result.IsSuccess, result.Error);
        _replies.Verify(r => r.LatestForVisitsBetweenAsync(
            It.Is<DateTime>(d => d == Start && d.Kind == DateTimeKind.Utc),
            It.Is<DateTime>(d => d == Start.AddDays(62) && d.Kind == DateTimeKind.Utc),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Cancel_Request_Reads_As_Open_Until_The_Desk_Cancels_Or_Keeps_The_Visit()
    {
        var waiting = Visit();
        var cancelled = Visit();
        var kept = Visit();
        var late = Visit();
        var rows = new[]
        {
            new PatientReplyOnVisit(Answer(waiting, PatientReplyKind.CancelRequested), AppointmentStatus.Scheduled),
            new PatientReplyOnVisit(Answer(cancelled, PatientReplyKind.CancelRequested), AppointmentStatus.Cancelled),
            new PatientReplyOnVisit(KeptRequest(kept), AppointmentStatus.Confirmed),
            new PatientReplyOnVisit(Answer(late, PatientReplyKind.Late), AppointmentStatus.Scheduled),
        };
        _replies.Setup(r => r.LatestForVisitsBetweenAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(rows);

        var result = await List().Handle(new GetPatientRepliesQuery { FromUtc = Start, ToUtc = Start.AddDays(7) }, default);

        Assert.True(result.IsSuccess, result.Error);
        var byVisit = result.Value!.ToDictionary(r => r.AppointmentId);
        Assert.True(byVisit[waiting.Id].CancelRequestOpen);
        Assert.False(byVisit[cancelled.Id].CancelRequestOpen);
        Assert.False(byVisit[kept.Id].CancelRequestOpen);
        Assert.True(byVisit[kept.Id].Kept);
        Assert.False(byVisit[late.Id].CancelRequestOpen);
        Assert.Equal(15, byVisit[late.Id].Answer.LateMinutes);
        Assert.Equal("Je suis malade", byVisit[waiting.Id].Answer.CancelReasonLabel);
    }

    [Fact]
    public async Task An_Answer_Of_Another_Cabinet_Is_Never_Listed()
    {
        var mine = Visit();
        var theirs = Visit(OtherClinicId);
        _replies.Setup(r => r.LatestForVisitsBetweenAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[]
            {
                new PatientReplyOnVisit(Answer(mine, PatientReplyKind.Confirmed), AppointmentStatus.Scheduled),
                new PatientReplyOnVisit(Answer(theirs, PatientReplyKind.Confirmed), AppointmentStatus.Scheduled),
            });

        var result = await List().Handle(new GetPatientRepliesQuery { FromUtc = Start, ToUtc = Start.AddDays(7) }, default);

        Assert.Equal(mine.Id, Assert.Single(result.Value!).AppointmentId);
    }

    private PatientReply KeptRequest(Appointment visit)
    {
        var reply = Answer(visit, PatientReplyKind.CancelRequested);
        reply.Keep("local|amel", Start.AddDays(-1));
        return reply;
    }
}
