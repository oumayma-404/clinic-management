using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.Entities;

/// <summary>
/// One answer a patient gave from the link in a reminder SMS. Append-only: a new answer is a new row, and the latest
/// one is what the cabinet sees. ⚠️ It never writes the appointment — no status, no retard, no cancel — so a
/// patient's tap cannot age the version of a form somebody has open, and a cancel is a request the desk decides.
/// </summary>
public class PatientReply : AggregateRoot<Guid>
{
    public const int MaxCancelNoteLength = 200;

    /// <summary>The only delays a patient may announce, in minutes. Above that: « appelez le cabinet ».</summary>
    public static readonly IReadOnlyList<int> LateChoices = [5, 10, 15, 20, 30];

    public Guid ClinicId { get; private set; }
    public Guid AppointmentId { get; private set; }

    /// <summary>The SMS link this answer came through.</summary>
    public Guid LinkId { get; private set; }

    public PatientReplyKind Kind { get; private set; }
    public int? LateMinutes { get; private set; }
    public PatientCancelReason? CancelReason { get; private set; }
    public string? CancelNote { get; private set; }
    public DateTime AnsweredAtUtc { get; private set; }

    /// <summary>When the desk chose « Garder le rendez-vous » over a cancel request.</summary>
    public DateTime? KeptAtUtc { get; private set; }
    public string? KeptByUserId { get; private set; }

    /// <summary>A cancel request the desk has not answered yet.</summary>
    public bool IsOpenCancelRequest => Kind == PatientReplyKind.CancelRequested && KeptAtUtc is null;

    private PatientReply() { } // For EF Core

    public static PatientReply Record(
        Guid clinicId, Guid appointmentId, Guid linkId, PatientReplyKind kind,
        int? lateMinutes, PatientCancelReason? cancelReason, string? cancelNote, DateTime nowUtc)
    {
        if (clinicId == Guid.Empty) throw new ArgumentException("Clinic is required.", nameof(clinicId));
        if (appointmentId == Guid.Empty) throw new ArgumentException("Appointment is required.", nameof(appointmentId));
        if (linkId == Guid.Empty) throw new ArgumentException("Link is required.", nameof(linkId));
        if (!Enum.IsDefined(kind)) throw new ArgumentOutOfRangeException(nameof(kind));

        var note = string.IsNullOrWhiteSpace(cancelNote) ? null : cancelNote.Trim();
        switch (kind)
        {
            case PatientReplyKind.Confirmed:
                lateMinutes = null;
                cancelReason = null;
                note = null;
                break;
            case PatientReplyKind.Late:
                if (lateMinutes is not { } minutes || !LateChoices.Contains(minutes))
                    throw new ArgumentOutOfRangeException(nameof(lateMinutes), "Late minutes must be one of the offered choices.");
                cancelReason = null;
                note = null;
                break;
            case PatientReplyKind.CancelRequested:
                if (cancelReason is not { } reason || !Enum.IsDefined(reason))
                    throw new ArgumentException("A cancel request needs a reason.", nameof(cancelReason));
                if (note is { Length: > MaxCancelNoteLength })
                    throw new ArgumentException($"The note is limited to {MaxCancelNoteLength} characters.", nameof(cancelNote));
                lateMinutes = null;
                break;
        }

        return new PatientReply
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            AppointmentId = appointmentId,
            LinkId = linkId,
            Kind = kind,
            LateMinutes = lateMinutes,
            CancelReason = cancelReason,
            CancelNote = note,
            AnsweredAtUtc = nowUtc,
        };
    }

    /// <summary>« Garder le rendez-vous »: the desk answered the request by keeping the visit. Once.</summary>
    public void Keep(string userId, DateTime nowUtc)
    {
        if (!IsOpenCancelRequest)
            throw new InvalidOperationException("Only an open cancel request can be kept.");
        if (string.IsNullOrWhiteSpace(userId))
            throw new ArgumentException("User is required.", nameof(userId));
        KeptAtUtc = nowUtc;
        KeptByUserId = userId;
    }

    /// <summary>
    /// The same answer twice — a double tap — records nothing. A cancel request the desk KEPT is not « the same »:
    /// asking again afterwards is a new request.
    /// </summary>
    public bool SameAnswerAs(PatientReplyKind kind, int? lateMinutes) =>
        Kind == kind && KeptAtUtc is null && (kind != PatientReplyKind.Late || LateMinutes == lateMinutes);

    /// <summary>The newest answer, by when it was given (the id breaks a tie so the pick is stable).</summary>
    public static PatientReply? Latest(IEnumerable<PatientReply> answers) =>
        answers.OrderByDescending(r => r.AnsweredAtUtc).ThenByDescending(r => r.Id).FirstOrDefault();
}
