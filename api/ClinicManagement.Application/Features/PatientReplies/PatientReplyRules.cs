using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Application.Features.PatientReplies;

/// <summary>The refusals of the reply page — each sentence beside its code, so a client branches on the code.</summary>
public static class PatientReplyRefusals
{
    /// <summary>
    /// ONE answer for every « no » about the link itself — unknown, malformed, a deployment that serves no page, a
    /// deleted visit — so the page cannot be used to test codes.
    /// </summary>
    public const string LinkUnknownCode = "reply_link_unknown";
    public const string LinkUnknown = "Ce lien n'est pas valable. Appelez le cabinet si besoin.";

    public const string NotAllowedNowCode = "reply_not_allowed_now";
    public const string NotAllowedNow = "Cette réponse n'est plus possible pour ce rendez-vous. Appelez le cabinet si besoin.";

    public const string AlreadyCancelRequestedCode = "reply_already_cancel_requested";
    public const string AlreadyCancelRequested = "Votre demande d'annulation est déjà envoyée au cabinet.";

    public const string LateOutOfRangeCode = "reply_late_out_of_range";
    public const string LateOutOfRange = "Choisissez un retard de 5 à 30 minutes. Au-delà, appelez le cabinet.";

    public const string CancelReasonRequiredCode = "reply_cancel_reason_required";
    public const string CancelReasonRequired = "Choisissez la raison de l'annulation.";

    public const string CancelNoteTooLongCode = "reply_cancel_note_too_long";
    public static readonly string CancelNoteTooLong =
        $"La raison est limitée à {PatientReply.MaxCancelNoteLength} caractères.";

    public const string InvalidCode = "reply_invalid";
    public const string Invalid = "Réponse non reconnue.";

    /// <summary>The cabinet's saves are held elsewhere right now (PC de secours) — the answer cannot be recorded.</summary>
    public const string CabinetUnavailableCode = "reply_cabinet_unavailable";
    public const string CabinetUnavailable = "Le cabinet ne peut pas recevoir votre réponse pour le moment. Appelez-le.";

    /// <summary>« Garder le rendez-vous » on a visit with no open cancel request.</summary>
    public const string NothingToKeepCode = "reply_nothing_to_keep";
    public const string NothingToKeep = "Aucune demande d'annulation en attente pour ce rendez-vous.";
}

/// <summary>The words of the reply feature — one owner, read by the patient's page, the cabinet's screens and the ring.</summary>
public static class PatientReplyLabels
{
    public static readonly IReadOnlyList<PatientCancelReason> ReasonOrder =
        [PatientCancelReason.Sick, PatientCancelReason.Impediment, PatientCancelReason.AnotherDay, PatientCancelReason.Other];

    public static string Reason(PatientCancelReason reason) => reason switch
    {
        PatientCancelReason.Sick => "Je suis malade",
        PatientCancelReason.Impediment => "Un empêchement",
        PatientCancelReason.AnotherDay => "Je veux un autre jour",
        PatientCancelReason.Other => "Autre raison",
        _ => reason.ToString(),
    };

    public static IReadOnlyList<PatientCancelReasonDto> Reasons { get; } = ReasonOrder
        .Select(r => new PatientCancelReasonDto
        {
            Key = r.ToString(),
            Label = Reason(r),
            TakesNote = r == PatientCancelReason.Other,
        })
        .ToList();

    public static string StateKey(PatientReplyPageState state) => state switch
    {
        PatientReplyPageState.Open => "open",
        PatientReplyPageState.CancelRequested => "cancelRequested",
        PatientReplyPageState.CancelledByCabinet => "cancelledByCabinet",
        PatientReplyPageState.Over => "over",
        PatientReplyPageState.Off => "off",
        _ => "over",
    };

    public static PatientReplyAnswerDto ToAnswerDto(PatientReply reply) => new()
    {
        Kind = reply.Kind.ToString(),
        LateMinutes = reply.LateMinutes,
        CancelReason = reply.CancelReason?.ToString(),
        CancelReasonLabel = reply.CancelReason is { } reason ? Reason(reason) : null,
        CancelNote = reply.CancelNote,
        AnsweredAt = reply.AnsweredAtUtc,
    };

    /// <summary>
    /// A visit's latest answer for the cabinet's screens. A cancel request is « open » until the desk keeps the visit
    /// OR cancels it with its own « Annuler » — the latter answers it just as surely.
    /// </summary>
    public static PatientReplySummaryDto ToSummaryDto(PatientReply reply, AppointmentStatus appointmentStatus) => new()
    {
        AppointmentId = reply.AppointmentId,
        Answer = ToAnswerDto(reply),
        Kept = reply.Kind == PatientReplyKind.CancelRequested && reply.KeptAtUtc is not null,
        CancelRequestOpen = reply.IsOpenCancelRequest && appointmentStatus != AppointmentStatus.Cancelled,
    };

    /// <summary>
    /// What the ring says after the patient's name and the time: « en retard de 15 min » · « demande d'annulation :
    /// Je suis malade ». The note follows in quotes when there is one.
    /// </summary>
    public static string RingSentence(PatientReply reply) => reply.Kind switch
    {
        PatientReplyKind.Late => $"en retard de {reply.LateMinutes} min",
        PatientReplyKind.CancelRequested => reply.CancelNote is { Length: > 0 } note
            ? $"demande d'annulation : {Reason(reply.CancelReason!.Value)} — « {note} »"
            : $"demande d'annulation : {Reason(reply.CancelReason!.Value)}",
        _ => "a confirmé",
    };
}
