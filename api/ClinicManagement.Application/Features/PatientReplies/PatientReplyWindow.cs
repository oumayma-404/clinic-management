using ClinicManagement.Application.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Application.Features.PatientReplies;

/// <summary>What the reply page shows, and so what a patient may still do.</summary>
public enum PatientReplyPageState
{
    /// <summary>At least one answer is offered.</summary>
    Open,

    /// <summary>The patient asked to cancel and the desk has not answered yet. Final on the patient's side.</summary>
    CancelRequested,

    /// <summary>The cabinet cancelled the visit.</summary>
    CancelledByCabinet,

    /// <summary>The visit has happened, is happening, was missed, or nothing can be answered any more.</summary>
    Over,

    /// <summary>The cabinet switched the reply link off: details and phone only.</summary>
    Off,
}

/// <summary>The window's verdict for one appointment, at one instant.</summary>
public sealed record PatientReplyWindowResult(
    PatientReplyPageState State,
    bool CanConfirm,
    bool CanBeLate,
    bool CanCancel,
    PatientReply? Latest)
{
    public bool Allows(PatientReplyKind kind) => kind switch
    {
        PatientReplyKind.Confirmed => CanConfirm,
        PatientReplyKind.Late => CanBeLate,
        PatientReplyKind.CancelRequested => CanCancel,
        _ => false,
    };
}

/// <summary>
/// <b>The one owner</b> of « what may this patient do now ». The page read and the answer command both ask it, so
/// the buttons a patient sees and the answers the server accepts cannot disagree.
///
/// <para>⚠️ Decided from the <b>live appointment</b>, never from the link: a visit moved after the SMS left shows its
/// new time and a cancelled one says so the moment the page opens. The link has no expiry column for that reason.</para>
/// </summary>
public static class PatientReplyWindow
{
    /// <summary>How long after the booked start « Je serai en retard » is still offered.</summary>
    public static readonly TimeSpan LateGrace = TimeSpan.FromMinutes(30);

    public static PatientReplyWindowResult Evaluate(
        Appointment appointment, IEnumerable<PatientReply> answers, bool replyLinkEnabled, DateTime nowUtc)
    {
        var latest = PatientReply.Latest(answers);

        if (appointment.Status == AppointmentStatus.Cancelled)
            return Closed(PatientReplyPageState.CancelledByCabinet, latest);

        // A patient who has arrived, a visit under way or past, a no-show: nothing left to answer.
        var stillAhead = appointment.Status is AppointmentStatus.Scheduled or AppointmentStatus.Confirmed
            && appointment.ArrivedAtUtc is null
            && nowUtc < appointment.ExpectedEndUtc;
        if (!stillAhead)
            return Closed(PatientReplyPageState.Over, latest);

        if (!replyLinkEnabled)
            return Closed(PatientReplyPageState.Off, latest);

        if (latest is { IsOpenCancelRequest: true })
            return Closed(PatientReplyPageState.CancelRequested, latest);

        var start = appointment.AppointmentDateTime;
        var beforeStart = nowUtc < start;
        var sameClinicDay = ClinicClock.ToClinicLocal(start).Date == ClinicClock.ClinicToday(nowUtc).Date;
        var canBeLate = sameClinicDay && nowUtc < start + LateGrace;

        if (!beforeStart && !canBeLate)
            return Closed(PatientReplyPageState.Over, latest);

        return new PatientReplyWindowResult(PatientReplyPageState.Open, beforeStart, canBeLate, beforeStart, latest);
    }

    private static PatientReplyWindowResult Closed(PatientReplyPageState state, PatientReply? latest) =>
        new(state, false, false, false, latest);
}
