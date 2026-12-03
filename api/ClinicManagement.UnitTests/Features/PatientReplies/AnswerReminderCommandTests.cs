using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Application.Features.PatientReplies.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Moq;

namespace ClinicManagement.UnitTests.Features.PatientReplies;

/// <summary>
/// <c>patient-replies</c>: « Je confirme » · « Je serai en retard » · « J'annule » from the reminder SMS link. The
/// request has no user, so the handler must scope itself to the link's cabinet, sign the journal as the link, broadcast
/// on its own (the pipeline skips anonymous requests) — and never write the appointment. Late and cancel ring the
/// cabinet; a confirmation rings nobody.
/// </summary>
public class AnswerReminderCommandTests
{
    private static AnswerReminderCommand Command(
        string? kind, int? late = null, string? reason = null, string? note = null, string? code = PatientReplyHarness.Code) =>
        new() { Code = code, Kind = kind, LateMinutes = late, CancelReason = reason, CancelNote = note };

    [Fact]
    public async Task A_Confirmation_Is_Recorded_And_Rings_Nobody()
    {
        var h = new PatientReplyHarness();

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.True(result.IsSuccess, result.Error);
        var reply = Assert.Single(h.Recorded);
        Assert.Equal(PatientReplyKind.Confirmed, reply.Kind);
        Assert.Equal(h.Appointment.Id, reply.AppointmentId);
        Assert.Equal(h.Link.Id, reply.LinkId);
        Assert.Equal("Confirmed", result.Value!.Current?.Kind);
        Assert.Empty(h.Rung);
        h.Push.Verify(p => p.QueueAsync(It.IsAny<StaffMessage>(), It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task The_Request_Is_Scoped_To_The_Links_Cabinet_And_Signed_As_The_Link()
    {
        var h = new PatientReplyHarness();
        Assert.Equal(TenantScopeKind.Unset, h.Scope.Kind);

        await h.Answer().Handle(Command("Confirmed"), default);

        Assert.Equal(TenantScopeKind.Clinic, h.Scope.Kind);
        Assert.Equal(PatientReplyHarness.ClinicId, h.Scope.ClinicId);
        h.AuditActor.Verify(a => a.AuthenticatedAs(AuditActor.Patient(h.Link.Id).UserId, null), Times.Once);
    }

    [Fact]
    public async Task The_Answer_Never_Writes_The_Appointment()
    {
        var h = new PatientReplyHarness();
        h.AnswerOnRecord(PatientReplyKind.Confirmed);

        var result = await h.Answer().Handle(Command("CancelRequested", reason: "Sick"), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AppointmentStatus.Scheduled, h.Appointment.Status);
        // A read of the visit, and nothing else: no update, no cancel, no version spent on somebody's open form.
        Assert.All(h.Appointments.Invocations, i => Assert.Equal(nameof(IAppointmentRepository.GetByIdAsync), i.Method.Name));
    }

    [Fact]
    public async Task The_Agenda_Hears_It_Through_The_Answers_Own_Broadcast()
    {
        var h = new PatientReplyHarness();

        await h.Answer().Handle(Command("Confirmed"), default);

        h.Realtime.Verify(r => r.NotifyEntityChangedAsync(PatientReplyHarness.ClinicId, "patientreplies", It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Delay_Rings_The_Dentist_And_His_Secretariat()
    {
        var h = new PatientReplyHarness(PatientReplyHarness.StartedJustNow(), minutes: 60);

        var result = await h.Answer().Handle(Command("Late", late: 15), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(15, Assert.Single(h.Recorded).LateMinutes);
        var message = Assert.Single(h.Rung);
        Assert.Equal(StaffMessage.PatientSender, message.SenderUserId);
        Assert.Equal(StaffConversation.Desk(h.DentistAccount.Id).Key, message.ConversationKey);
        Assert.Equal(PatientReplyAlert.LateKey, message.QuickMessageKey);
        Assert.True(message.IsUrgent);
        Assert.EndsWith("en retard de 15 min", message.Body);
        Assert.Equal(h.Appointment.Id, message.AppointmentId);
        Assert.Equal(PatientReplyHarness.PatientId, message.PatientId);

        h.Push.Verify(p => p.QueueAsync(
            message,
            It.Is<IReadOnlyCollection<string>>(to =>
                to.Count == 3 && to.Contains(h.DentistAccount.Id) && to.Contains(h.Salma.Id) && to.Contains(h.Amel.Id)),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Cancel_Request_Rings_With_Its_Reason_And_Note()
    {
        var h = new PatientReplyHarness();

        var result = await h.Answer().Handle(Command("CancelRequested", reason: "Other", note: "  Voyage imprévu  "), default);

        Assert.True(result.IsSuccess, result.Error);
        var reply = Assert.Single(h.Recorded);
        Assert.Equal(PatientCancelReason.Other, reply.CancelReason);
        Assert.Equal("Voyage imprévu", reply.CancelNote);
        var message = Assert.Single(h.Rung);
        Assert.Equal(PatientReplyAlert.CancelKey, message.QuickMessageKey);
        Assert.EndsWith("demande d'annulation : Autre raison — « Voyage imprévu »", message.Body);
        Assert.Equal("cancelRequested", result.Value!.State);
        Assert.False(result.Value.CanConfirm || result.Value.CanBeLate || result.Value.CanCancel);
    }

    [Fact]
    public async Task A_Ring_That_Fails_Never_Fails_The_Answer()
    {
        var h = new PatientReplyHarness();
        h.Messages.Setup(r => r.AddAsync(It.IsAny<StaffMessage>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("chat down"));

        var result = await h.Answer().Handle(Command("CancelRequested", reason: "Sick"), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Single(h.Recorded);
    }

    [Fact]
    public async Task A_Broadcast_That_Fails_Never_Fails_The_Answer()
    {
        var h = new PatientReplyHarness();
        h.Realtime.Setup(r => r.NotifyEntityChangedAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("hub down"));

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.True(result.IsSuccess, result.Error);
    }

    [Fact]
    public async Task A_Patient_Of_Another_Cabinet_Is_Never_Named_In_A_Ring()
    {
        var h = new PatientReplyHarness();
        h.Patients.Setup(r => r.GetByIdAsync(PatientReplyHarness.PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Patient(PatientReplyHarness.PatientId, PatientReplyHarness.OtherClinicId, "X", "Y", null, "M"));

        var result = await h.Answer().Handle(Command("CancelRequested", reason: "Sick"), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Empty(h.Rung);
        Assert.Equal(string.Empty, result.Value!.FirstName);
    }

    // ── One refusal for every « no » about the link ──────────────────────────────────────────────────────────

    [Theory]
    [InlineData("Zz9Zz9Zz")]  // well-formed, unknown
    [InlineData("K7p2Qx9")]   // seven characters
    [InlineData("K7p2Qx9m1")] // nine
    [InlineData("K7p2Qx9!")]  // not base62
    [InlineData("")]
    [InlineData(null)]
    public async Task Every_Bad_Code_Gets_The_Same_Refusal(string? code)
    {
        var h = new PatientReplyHarness();

        var result = await h.Answer().Handle(Command("Confirmed", code: code), default);

        Assert.Equal(PatientReplyRefusals.LinkUnknownCode, result.Code);
        Assert.Equal(PatientReplyRefusals.LinkUnknown, result.Error);
        Assert.Empty(h.Recorded);
    }

    [Fact]
    public async Task A_Malformed_Code_Is_Never_Looked_Up()
    {
        var h = new PatientReplyHarness();

        await h.Answer().Handle(Command("Confirmed", code: "K7p2Qx9!"), default);

        h.Links.Verify(r => r.FindByTokenHashAcrossClinicsAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Deployment_Serving_No_Page_Answers_No_Link()
    {
        var h = new PatientReplyHarness();
        h.ReplyLinks.SetupGet(r => r.LinkHost).Returns((string?)null);

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.Equal(PatientReplyRefusals.LinkUnknownCode, result.Code);
        h.Links.Verify(r => r.FindByTokenHashAcrossClinicsAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Browser_Signed_In_To_Another_Cabinet_Does_Not_Widen_Its_Scope()
    {
        var h = new PatientReplyHarness();
        h.Scope.UseClinic(PatientReplyHarness.OtherClinicId);

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.Equal(PatientReplyRefusals.LinkUnknownCode, result.Code);
        Assert.Equal(PatientReplyHarness.OtherClinicId, h.Scope.ClinicId);
        Assert.Empty(h.Recorded);
    }

    [Fact]
    public async Task A_Deleted_Visit_Answers_No_Link()
    {
        var h = new PatientReplyHarness();
        h.Appointments.Setup(r => r.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Appointment?)null);

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.Equal(PatientReplyRefusals.LinkUnknownCode, result.Code);
    }

    // ── A double tap, and a second answer ───────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_Double_Tap_Records_Nothing_And_Rings_Nobody_Again()
    {
        var h = new PatientReplyHarness(PatientReplyHarness.StartedJustNow(), minutes: 60);
        h.AnswerOnRecord(PatientReplyKind.Late, late: 15);

        var result = await h.Answer().Handle(Command("Late", late: 15), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Empty(h.Recorded);
        Assert.Empty(h.Rung);
        h.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        h.Realtime.Verify(r => r.NotifyEntityChangedAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
        Assert.Equal(15, result.Value!.Current?.LateMinutes);
    }

    [Fact]
    public async Task A_New_Delay_Is_A_New_Answer()
    {
        var h = new PatientReplyHarness(PatientReplyHarness.StartedJustNow(), minutes: 60);
        h.AnswerOnRecord(PatientReplyKind.Late, late: 10);

        var result = await h.Answer().Handle(Command("Late", late: 20), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(20, Assert.Single(h.Recorded).LateMinutes);
        Assert.Single(h.Rung);
        Assert.Equal(20, result.Value!.Current?.LateMinutes);
    }

    [Fact]
    public async Task A_Second_Cancel_Tap_Shows_The_Page_Rather_Than_A_Refusal()
    {
        var h = new PatientReplyHarness();
        h.AnswerOnRecord(PatientReplyKind.CancelRequested, reason: PatientCancelReason.Sick);

        var result = await h.Answer().Handle(Command("CancelRequested", reason: "Impediment"), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Empty(h.Recorded);
        Assert.Equal("cancelRequested", result.Value!.State);
        Assert.Equal("Sick", result.Value.Current?.CancelReason);
    }

    [Fact]
    public async Task After_A_Cancel_Request_No_Other_Answer_Is_Taken()
    {
        var h = new PatientReplyHarness();
        h.AnswerOnRecord(PatientReplyKind.CancelRequested);

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.Equal(PatientReplyRefusals.AlreadyCancelRequestedCode, result.Code);
        Assert.Empty(h.Recorded);
    }

    [Fact]
    public async Task Once_The_Desk_Kept_The_Visit_The_Patient_May_Ask_Again()
    {
        var h = new PatientReplyHarness();
        h.AnswerOnRecord(PatientReplyKind.CancelRequested).Keep("local|desk", DateTime.UtcNow.AddMinutes(-1));

        var result = await h.Answer().Handle(Command("CancelRequested", reason: "Sick"), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Single(h.Recorded);
        Assert.Single(h.Rung);
    }

    // ── The window ──────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_Delay_Is_Refused_Before_The_Day_Of_The_Visit()
    {
        var h = new PatientReplyHarness();

        var result = await h.Answer().Handle(Command("Late", late: 15), default);

        Assert.Equal(PatientReplyRefusals.NotAllowedNowCode, result.Code);
        Assert.Empty(h.Recorded);
        Assert.Empty(h.Rung);
    }

    [Fact]
    public async Task A_Visit_The_Cabinet_Cancelled_Takes_No_Answer()
    {
        var h = new PatientReplyHarness();
        h.Appointment.Cancel("Cabinet fermé");

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.Equal(PatientReplyRefusals.NotAllowedNowCode, result.Code);
        Assert.Empty(h.Recorded);
    }

    [Fact]
    public async Task A_Cabinet_Whose_Link_Is_Switched_Off_Takes_No_Answer()
    {
        var h = new PatientReplyHarness();
        h.ReminderSettings.SetReplyLinkEnabled(false);

        var result = await h.Answer().Handle(Command("Confirmed"), default);

        Assert.Equal(PatientReplyRefusals.NotAllowedNowCode, result.Code);
        Assert.Empty(h.Recorded);
    }

    [Fact]
    public async Task A_Cabinet_Held_On_Its_Pc_De_Secours_Asks_The_Patient_To_Call()
    {
        var h = new PatientReplyHarness();
        h.UnitOfWork.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new ClinicFencedException("Saves are held on the PC de secours.", "clinic_on_relay"));

        var result = await h.Answer().Handle(Command("CancelRequested", reason: "Sick"), default);

        Assert.Equal(PatientReplyRefusals.CabinetUnavailableCode, result.Code);
        Assert.Empty(h.Rung);
        h.Realtime.Verify(r => r.NotifyEntityChangedAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // ── The payload ─────────────────────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Bogus")]
    [InlineData("confirmed")] // a member's own name, case included
    [InlineData("0")]         // never a number, which Enum.TryParse would accept
    [InlineData("1")]
    public async Task An_Unknown_Kind_Is_Refused(string? kind)
    {
        var h = new PatientReplyHarness();

        var result = await h.Answer().Handle(Command(kind), default);

        Assert.Equal(PatientReplyRefusals.InvalidCode, result.Code);
        Assert.Empty(h.Recorded);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(0)]
    [InlineData(7)]
    [InlineData(45)]
    [InlineData(-5)]
    public async Task A_Delay_Outside_The_Offered_Choices_Is_Refused(int? minutes)
    {
        var h = new PatientReplyHarness(PatientReplyHarness.StartedJustNow(), minutes: 60);

        var result = await h.Answer().Handle(Command("Late", late: minutes), default);

        Assert.Equal(PatientReplyRefusals.LateOutOfRangeCode, result.Code);
        Assert.Empty(h.Recorded);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("sick")]
    [InlineData("1")]
    [InlineData("Whatever")]
    public async Task A_Cancel_Without_A_Known_Reason_Is_Refused(string? reason)
    {
        var h = new PatientReplyHarness();

        var result = await h.Answer().Handle(Command("CancelRequested", reason: reason), default);

        Assert.Equal(PatientReplyRefusals.CancelReasonRequiredCode, result.Code);
        Assert.Empty(h.Recorded);
    }

    [Fact]
    public async Task A_Note_Over_The_Limit_Is_Refused_And_One_At_The_Limit_Is_Kept()
    {
        var h = new PatientReplyHarness();

        var tooLong = await h.Answer().Handle(
            Command("CancelRequested", reason: "Other", note: new string('a', PatientReply.MaxCancelNoteLength + 1)), default);
        Assert.Equal(PatientReplyRefusals.CancelNoteTooLongCode, tooLong.Code);
        Assert.Empty(h.Recorded);

        // Padding is trimmed before the length is judged.
        var atLimit = await h.Answer().Handle(
            Command("CancelRequested", reason: "Other", note: "  " + new string('a', PatientReply.MaxCancelNoteLength) + "  "), default);
        Assert.True(atLimit.IsSuccess, atLimit.Error);
        Assert.Equal(PatientReply.MaxCancelNoteLength, Assert.Single(h.Recorded).CancelNote!.Length);
    }
}
