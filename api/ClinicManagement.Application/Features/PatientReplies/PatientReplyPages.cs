using System.Globalization;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Application.Features.StaffChat;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.PatientReplies;

/// <summary>One visit as its reply link reaches it: the link, the live appointment, its answers so far.</summary>
public sealed record PatientReplyVisit(
    PatientReplyLink Link,
    Appointment Appointment,
    IReadOnlyList<PatientReply> Answers,
    bool ReplyLinkEnabled,
    string? SmsClinicName);

/// <summary>
/// The anonymous half of <c>patient-replies</c>, shared by the page read and the answer: code → link → the link's
/// cabinet as this request's scope → the live visit. Both ask <see cref="PatientReplyWindow"/>, so the buttons a
/// patient sees and the answers the server accepts cannot disagree.
/// </summary>
public sealed class PatientReplyPages
{
    private static readonly CultureInfo French = CultureInfo.GetCultureInfo("fr-FR");

    private readonly IPatientReplyLinkRepository _links;
    private readonly IPatientReplyRepository _replies;
    private readonly IAppointmentRepository _appointments;
    private readonly IPatientRepository _patients;
    private readonly IDoctorRepository _doctors;
    private readonly IClinicRepository _clinics;
    private readonly IClinicReminderSettingsRepository _settings;
    private readonly IReminderReplyLinks _replyLinks;
    private readonly ITenantScope _tenantScope;

    public PatientReplyPages(
        IPatientReplyLinkRepository links,
        IPatientReplyRepository replies,
        IAppointmentRepository appointments,
        IPatientRepository patients,
        IDoctorRepository doctors,
        IClinicRepository clinics,
        IClinicReminderSettingsRepository settings,
        IReminderReplyLinks replyLinks,
        ITenantScope tenantScope)
    {
        _links = links;
        _replies = replies;
        _appointments = appointments;
        _patients = patients;
        _doctors = doctors;
        _clinics = clinics;
        _settings = settings;
        _replyLinks = replyLinks;
        _tenantScope = tenantScope;
    }

    /// <summary>
    /// The visit a code opens, with this request scoped to its cabinet — or null for every kind of « no » (a deployment
    /// serving no page, a malformed or unknown code, a deleted visit), which the caller answers with ONE refusal.
    /// </summary>
    public async Task<PatientReplyVisit?> OpenAsync(string? code, CancellationToken cancellationToken)
    {
        // No public page on this deployment ⇒ no link was ever sent from it, and none answers.
        if (_replyLinks.LinkHost is null || !PatientReplyLink.IsWellFormed(code))
            return null;

        var link = await _links.FindByTokenHashAcrossClinicsAsync(PatientReplyLink.HashCode(code!), cancellationToken);
        if (link is null)
            return null;

        // The request has no user, so no scope yet: this read names the cabinet. A scope already naming another one
        // (a signed-in browser of a different cabinet) does not widen — the link is simply not found.
        var compatible = _tenantScope.Kind == TenantScopeKind.Unset
            || (_tenantScope.Kind == TenantScopeKind.Clinic && _tenantScope.ClinicId == link.ClinicId);
        if (!compatible)
            return null;
        if (_tenantScope.Kind == TenantScopeKind.Unset)
            _tenantScope.UseClinic(link.ClinicId);

        var appointment = await _appointments.GetByIdAsync(link.AppointmentId, cancellationToken);
        if (appointment is null || appointment.ClinicId != link.ClinicId || appointment.PatientId is null)
            return null;

        var answers = await _replies.ListForAppointmentAsync(appointment.Id, cancellationToken);
        var settings = await _settings.GetByClinicIdAsync(link.ClinicId, cancellationToken);
        return new PatientReplyVisit(
            link, appointment, answers, settings?.ReplyLinkEnabled ?? true, settings?.SmsClinicName);
    }

    /// <summary>The page for <paramref name="visit"/> at <paramref name="nowUtc"/>, answers included.</summary>
    public async Task<PatientReplyPageDto> PageAsync(
        PatientReplyVisit visit, IReadOnlyList<PatientReply> answers, DateTime nowUtc, CancellationToken cancellationToken)
    {
        var appointment = visit.Appointment;
        var window = PatientReplyWindow.Evaluate(appointment, answers, visit.ReplyLinkEnabled, nowUtc);

        var patient = await _patients.GetByIdAsync(appointment.PatientId!.Value, cancellationToken);
        var clinic = await _clinics.GetByIdAsync(appointment.ClinicId, cancellationToken);
        var doctor = appointment.DoctorId is { } doctorId
            ? await _doctors.GetByIdAsync(doctorId, cancellationToken)
            : null;
        var local = ClinicClock.ToClinicLocal(appointment.AppointmentDateTime);

        return new PatientReplyPageDto
        {
            State = PatientReplyLabels.StateKey(window.State),
            FirstName = patient?.ClinicId == appointment.ClinicId ? patient.FirstName.Trim() : string.Empty,
            DayLabel = local.ToString("dddd d MMMM yyyy", French),
            TimeLabel = local.ToString("HH:mm", CultureInfo.InvariantCulture),
            DentistName = doctor is not null && doctor.ClinicId == appointment.ClinicId
                ? StaffChatRoster.DentistName(doctor.FullName)
                : null,
            ClinicName = ReminderText.OwnClinicName(visit.SmsClinicName ?? clinic?.Name),
            ClinicPhone = string.IsNullOrWhiteSpace(clinic?.Phone) ? null : clinic.Phone.Trim(),
            CanConfirm = window.CanConfirm,
            CanBeLate = window.CanBeLate,
            CanCancel = window.CanCancel,
            LateChoices = window.CanBeLate ? PatientReply.LateChoices : Array.Empty<int>(),
            CancelReasons = window.CanCancel ? PatientReplyLabels.Reasons : Array.Empty<PatientCancelReasonDto>(),
            CancelNoteMaxLength = PatientReply.MaxCancelNoteLength,
            Current = window.Latest is { } latest ? PatientReplyLabels.ToAnswerDto(latest) : null,
        };
    }
}
