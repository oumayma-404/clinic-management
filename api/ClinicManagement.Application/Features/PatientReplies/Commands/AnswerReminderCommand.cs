using ClinicManagement.Application.Common.Behaviors;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.PatientReplies.Commands;

/// <summary>
/// <b>Anonymous.</b> « Je confirme », « Je serai en retard de … min » or « J'annule » from the reminder SMS link. Records
/// a <see cref="PatientReply"/> — append-only — and answers with the page as it now stands.
///
/// <para>⚠️ <b>It never writes the appointment</b>: no status, no retard, no cancel. A cancel is a request the desk
/// decides with its own « Annuler », so a patient's tap cannot age the version of a form somebody has open.</para>
/// </summary>
public sealed class AnswerReminderCommand : IRequest<Result<PatientReplyPageDto>>
{
    public string? Code { get; init; }

    /// <summary><c>Confirmed</c> · <c>Late</c> · <c>CancelRequested</c>.</summary>
    public string? Kind { get; init; }

    public int? LateMinutes { get; init; }

    /// <summary><c>Sick</c> · <c>Impediment</c> · <c>AnotherDay</c> · <c>Other</c>.</summary>
    public string? CancelReason { get; init; }

    public string? CancelNote { get; init; }
}

public sealed class AnswerReminderCommandHandler : IRequestHandler<AnswerReminderCommand, Result<PatientReplyPageDto>>
{
    private readonly PatientReplyPages _pages;
    private readonly IPatientReplyRepository _replies;
    private readonly IPatientRepository _patients;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IAuditActorProvider _auditActor;
    private readonly IRealtimeNotifier _realtime;
    private readonly PatientReplyAlert _alert;
    private readonly ILogger<AnswerReminderCommandHandler> _logger;

    public AnswerReminderCommandHandler(
        PatientReplyPages pages,
        IPatientReplyRepository replies,
        IPatientRepository patients,
        IUnitOfWork unitOfWork,
        IAuditActorProvider auditActor,
        IRealtimeNotifier realtime,
        PatientReplyAlert alert,
        ILogger<AnswerReminderCommandHandler> logger)
    {
        _pages = pages;
        _replies = replies;
        _patients = patients;
        _unitOfWork = unitOfWork;
        _auditActor = auditActor;
        _realtime = realtime;
        _alert = alert;
        _logger = logger;
    }

    public async Task<Result<PatientReplyPageDto>> Handle(AnswerReminderCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var visit = await _pages.OpenAsync(request.Code, cancellationToken);
            if (visit is null)
                return Failure(PatientReplyRefusals.LinkUnknown, PatientReplyRefusals.LinkUnknownCode);

            if (!TryParseDefined<PatientReplyKind>(request.Kind, out var kind))
                return Failure(PatientReplyRefusals.Invalid, PatientReplyRefusals.InvalidCode);

            int? lateMinutes = null;
            PatientCancelReason? reason = null;
            string? note = null;
            switch (kind)
            {
                case PatientReplyKind.Late:
                    if (request.LateMinutes is not { } minutes || !PatientReply.LateChoices.Contains(minutes))
                        return Failure(PatientReplyRefusals.LateOutOfRange, PatientReplyRefusals.LateOutOfRangeCode);
                    lateMinutes = minutes;
                    break;
                case PatientReplyKind.CancelRequested:
                    if (!TryParseDefined<PatientCancelReason>(request.CancelReason, out var parsed))
                        return Failure(PatientReplyRefusals.CancelReasonRequired, PatientReplyRefusals.CancelReasonRequiredCode);
                    reason = parsed;
                    note = string.IsNullOrWhiteSpace(request.CancelNote) ? null : request.CancelNote.Trim();
                    if (note is { Length: > PatientReply.MaxCancelNoteLength })
                        return Failure(PatientReplyRefusals.CancelNoteTooLong, PatientReplyRefusals.CancelNoteTooLongCode);
                    break;
            }

            // A double tap answers the same thing twice: the page as it is, nothing recorded, nobody rung again.
            // Asked before the window, or the second tap of « J'annule » would be refused as « déjà envoyée ».
            var nowUtc = DateTime.UtcNow;
            if (PatientReply.Latest(visit.Answers) is { } latest && latest.SameAnswerAs(kind, lateMinutes))
                return Result<PatientReplyPageDto>.Success(
                    await _pages.PageAsync(visit, visit.Answers, nowUtc, cancellationToken));

            var window = PatientReplyWindow.Evaluate(visit.Appointment, visit.Answers, visit.ReplyLinkEnabled, nowUtc);
            if (window.State == PatientReplyPageState.CancelRequested)
                return Failure(PatientReplyRefusals.AlreadyCancelRequested, PatientReplyRefusals.AlreadyCancelRequestedCode);
            if (!window.Allows(kind))
                return Failure(PatientReplyRefusals.NotAllowedNow, PatientReplyRefusals.NotAllowedNowCode);

            var reply = PatientReply.Record(
                visit.Link.ClinicId, visit.Appointment.Id, visit.Link.Id, kind, lateMinutes, reason, note, nowUtc);
            // The journal names the link the answer came through: « Patient (lien SMS) ».
            _auditActor.AuthenticatedAs(AuditActor.Patient(visit.Link.Id).UserId, null);
            await _replies.AddAsync(reply, cancellationToken);
            try
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }
            catch (ClinicFencedException)
            {
                // The cabinet's saves are held on its PC de secours right now: nothing recorded, the patient calls.
                return Failure(PatientReplyRefusals.CabinetUnavailable, PatientReplyRefusals.CabinetUnavailableCode);
            }

            await BroadcastAsync(visit.Link.ClinicId, cancellationToken);
            if (PatientReplyAlert.Rings(reply)
                && await _patients.GetByIdAsync(visit.Appointment.PatientId!.Value, cancellationToken) is { } patient
                && patient.ClinicId == visit.Link.ClinicId)
            {
                await _alert.RingAsync(visit.Appointment, patient, reply, cancellationToken);
            }

            var answers = visit.Answers.Append(reply).ToList();
            return Result<PatientReplyPageDto>.Success(await _pages.PageAsync(visit, answers, nowUtc, cancellationToken));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<PatientReplyPageDto>.Failure("Erreur lors de l'envoi de votre réponse.", ex);
        }
    }

    /// <summary>The pipeline broadcasts nothing for an anonymous request, so the agenda hears the answer here.</summary>
    private async Task BroadcastAsync(Guid clinicId, CancellationToken cancellationToken)
    {
        try
        {
            await _realtime.NotifyEntityChangedAsync(
                clinicId, RealtimeResourceResolver.Resolve(typeof(AnswerReminderCommand))!, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Patient answer: broadcast failed for clinic {ClinicId}", clinicId);
        }
    }

    /// <summary>A member's own name only — never a number, which <see cref="Enum.TryParse{TEnum}(string, out TEnum)"/> would accept.</summary>
    private static bool TryParseDefined<TEnum>(string? value, out TEnum parsed) where TEnum : struct, Enum
    {
        parsed = default;
        return !string.IsNullOrWhiteSpace(value)
            && !char.IsDigit(value.Trim()[0])
            && Enum.TryParse(value.Trim(), ignoreCase: false, out parsed)
            && Enum.IsDefined(parsed);
    }

    private static Result<PatientReplyPageDto> Failure(string error, string code) =>
        Result<PatientReplyPageDto>.Failure(error, code);
}
