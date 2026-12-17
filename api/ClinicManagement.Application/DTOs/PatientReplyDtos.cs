namespace ClinicManagement.Application.DTOs;

/// <summary>
/// The patient's reply page (<c>/r/{code}</c>): what the visit is and which answers are offered. Shown to whoever holds
/// the link, so it carries the first name only and never the act.
/// </summary>
public sealed class PatientReplyPageDto
{
    /// <summary><c>open</c> · <c>cancelRequested</c> · <c>cancelledByCabinet</c> · <c>over</c> · <c>off</c>.</summary>
    public string State { get; init; } = "over";

    public string FirstName { get; init; } = string.Empty;

    /// <summary>« mercredi 21 octobre 2026 », in Tunis.</summary>
    public string DayLabel { get; init; } = string.Empty;

    /// <summary>« 14:30 », in Tunis.</summary>
    public string TimeLabel { get; init; } = string.Empty;

    /// <summary>« Dr Salma Ben Youssef »; null when the visit names no dentist.</summary>
    public string? DentistName { get; init; }

    public string ClinicName { get; init; } = string.Empty;

    /// <summary>The cabinet's telephone, for « Appeler le cabinet »; null when it has none.</summary>
    public string? ClinicPhone { get; init; }

    public bool CanConfirm { get; init; }
    public bool CanBeLate { get; init; }
    public bool CanCancel { get; init; }

    /// <summary>The delays a patient may announce, in minutes.</summary>
    public IReadOnlyList<int> LateChoices { get; init; } = Array.Empty<int>();

    /// <summary>The reasons « J'annule » offers, in order, with their wording.</summary>
    public IReadOnlyList<PatientCancelReasonDto> CancelReasons { get; init; } = Array.Empty<PatientCancelReasonDto>();

    /// <summary>Longest note « Autre raison » takes.</summary>
    public int CancelNoteMaxLength { get; init; }

    /// <summary>The latest answer, if any.</summary>
    public PatientReplyAnswerDto? Current { get; init; }
}

public sealed class PatientCancelReasonDto
{
    /// <summary>The enum member's name (<c>Sick</c>, <c>Other</c>, …) — what the answer sends back.</summary>
    public string Key { get; init; } = string.Empty;

    public string Label { get; init; } = string.Empty;

    /// <summary>Only « Autre raison » asks for a note.</summary>
    public bool TakesNote { get; init; }
}

/// <summary>One answer as the patient's page and the cabinet's screens show it.</summary>
public sealed class PatientReplyAnswerDto
{
    /// <summary><c>Confirmed</c> · <c>Late</c> · <c>CancelRequested</c>.</summary>
    public string Kind { get; init; } = string.Empty;

    public int? LateMinutes { get; init; }

    /// <summary>The reason's key (<c>Sick</c>, …) — null unless a cancel request.</summary>
    public string? CancelReason { get; init; }

    /// <summary>« Je suis malade » — null unless a cancel request.</summary>
    public string? CancelReasonLabel { get; init; }

    public string? CancelNote { get; init; }
    public DateTime AnsweredAt { get; init; }
}

/// <summary>A visit's latest answer, for the agenda, the waiting room and « Rappels ».</summary>
public sealed class PatientReplySummaryDto
{
    public Guid AppointmentId { get; init; }
    public PatientReplyAnswerDto Answer { get; init; } = new();

    /// <summary>A cancel request the desk answered with « Garder le rendez-vous ».</summary>
    public bool Kept { get; init; }

    /// <summary>A cancel request still waiting for the desk — the red card.</summary>
    public bool CancelRequestOpen { get; init; }
}

/// <summary>What « J'annule », « Je confirme » or « Je serai en retard » sends.</summary>
public sealed class AnswerReminderRequest
{
    public string? Code { get; init; }

    /// <summary><c>Confirmed</c> · <c>Late</c> · <c>CancelRequested</c>.</summary>
    public string? Kind { get; init; }

    public int? LateMinutes { get; init; }
    public string? CancelReason { get; init; }
    public string? CancelNote { get; init; }
}

/// <summary>Opening the page: the code travels in the body, never in a path the API logs.</summary>
public sealed class PatientReplyLookupRequest
{
    public string? Code { get; init; }
}
