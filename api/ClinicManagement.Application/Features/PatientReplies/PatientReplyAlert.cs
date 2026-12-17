using System.Globalization;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.StaffChat;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.PatientReplies;

/// <summary>
/// Rings the cabinet when a patient answers « en retard » or « J'annule »: an URGENT staff-chat message from
/// <see cref="StaffMessage.PatientSender"/> — the one alert the product cannot let pass (it rings when muted, stays
/// until « Je m'en occupe », and pushes the phones). « Je confirme » rings nothing.
///
/// <para>Into the visit's dentist's secrétariat when it is open, so the dentist AND every secretary hear it; into the
/// cabinet's thread otherwise (a solo dentist, a dentist with no account) — never skipped, unlike the call-in.</para>
///
/// <para>Best-effort and post-commit: the answer is recorded and the agenda shows it either way.</para>
/// </summary>
public sealed class PatientReplyAlert
{
    /// <summary>The quick-message keys — what the client branches on to show a patient's answer.</summary>
    public const string LateKey = "patient-reply:late";
    public const string CancelKey = "patient-reply:cancel";

    public const string LateLabel = "Retard annoncé";
    public const string CancelLabel = "Annulation demandée";

    private readonly IUserRepository _users;
    private readonly IDoctorRepository _doctors;
    private readonly IStaffMessageRepository _messages;
    private readonly IPatientRepository _patients;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRealtimeNotifier _realtime;
    private readonly IStaffChatPushQueue _push;
    private readonly ILogger<PatientReplyAlert> _logger;

    public PatientReplyAlert(
        IUserRepository users,
        IDoctorRepository doctors,
        IStaffMessageRepository messages,
        IPatientRepository patients,
        IUnitOfWork unitOfWork,
        IRealtimeNotifier realtime,
        IStaffChatPushQueue push,
        ILogger<PatientReplyAlert> logger)
    {
        _users = users;
        _doctors = doctors;
        _messages = messages;
        _patients = patients;
        _unitOfWork = unitOfWork;
        _realtime = realtime;
        _push = push;
        _logger = logger;
    }

    /// <summary>Whether this answer rings at all.</summary>
    public static bool Rings(PatientReply reply) =>
        reply.Kind is PatientReplyKind.Late or PatientReplyKind.CancelRequested;

    public async Task RingAsync(Appointment appointment, Patient patient, PatientReply reply, CancellationToken cancellationToken)
    {
        if (!Rings(reply))
            return;

        try
        {
            var roster = await StaffChatRoster.LoadForClinicAsync(appointment.ClinicId, _users, _doctors, cancellationToken);
            var conversation = ConversationFor(appointment, roster);
            var snapshot = reply.Kind == PatientReplyKind.Late
                ? new StaffQuickMessageSnapshot(LateKey, LateLabel, true)
                : new StaffQuickMessageSnapshot(CancelKey, CancelLabel, true);

            var message = StaffMessage.Create(
                appointment.ClinicId, conversation, StaffMessage.PatientSender, Body(appointment, patient, reply), snapshot,
                patient.Id, appointment.Id, DateTime.UtcNow);
            await _messages.AddAsync(message, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            await StaffMessagePosted.AnnounceAsync(
                message, conversation, roster, _realtime, _push, _patients, _messages, _logger, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Patient answer {ReplyId} recorded, but the cabinet could not be rung", reply.Id);
        }
    }

    /// <summary>
    /// The visit's dentist's secrétariat when it is open (an account, and a secretary to read it); otherwise the
    /// cabinet's own thread, which every account reads.
    /// </summary>
    public static StaffConversation ConversationFor(Appointment appointment, StaffChatRoster roster)
    {
        var dentist = roster.Dentists.FirstOrDefault(d =>
            d.DoctorId == appointment.DoctorId && d.IsActive && !string.IsNullOrEmpty(d.UserId));
        if (dentist is null)
            return StaffConversation.Clinic;

        var desk = StaffConversation.Desk(dentist.UserId!);
        var members = desk.Members(roster.Members);
        return members.Contains(dentist.UserId!) && roster.Members.Any(m => m.IsSecretary && m.IsActive && members.Contains(m.UserId))
            ? desk
            : StaffConversation.Clinic;
    }

    /// <summary>« Sami Ben Ali · 14:30 · en retard de 15 min » — the date too (« 21/10 14:30 ») when it is not today.</summary>
    public static string Body(Appointment appointment, Patient patient, PatientReply reply, DateTime? nowUtc = null)
    {
        var name = $"{patient.FirstName} {patient.LastName}".Trim();
        var local = ClinicClock.ToClinicLocal(appointment.AppointmentDateTime);
        var today = ClinicClock.ClinicToday(nowUtc ?? DateTime.UtcNow).Date;
        var time = local.ToString(local.Date == today ? "HH:mm" : "dd/MM HH:mm", CultureInfo.InvariantCulture);
        var body = $"{name} · {time} · {PatientReplyLabels.RingSentence(reply)}";
        return body.Length <= StaffMessage.BodyMaxLength ? body : body[..StaffMessage.BodyMaxLength];
    }
}
