using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Application.Features.Appointments;

/// <summary>
/// What follows an RDV to its new dentist (cabinet-de-groupe round 2, C2/C3). One rule for the edit dialog and for the
/// salle d'attente (« Changer de praticien », a seat taken for a dentist, their « Annuler »): the ~24 h reminder names
/// the new dentist and rings their phone, and the end-of-visit prompt — bell row and banner — is re-addressed while the
/// visit is still to happen. Before it, a board change left both with the first dentist.
/// </summary>
public static class AppointmentDentistNotices
{
    /// <summary>
    /// The statuses whose end-of-visit prompt follows the RDV's end and dentist. The edit dialog's own list, shared so
    /// the board cannot keep a different one.
    /// </summary>
    public static bool PromptFollowsVisit(AppointmentStatus status) =>
        status is AppointmentStatus.Scheduled or AppointmentStatus.Confirmed or AppointmentStatus.InProgress;

    /// <summary>Re-address the RDV's notices to <see cref="Appointment.DoctorId"/>. Best-effort, like the generator.</summary>
    public static async Task FollowAsync(
        INotificationGenerator notifications, Appointment appointment, string patientName, CancellationToken cancellationToken)
    {
        if (appointment.PatientId is null)
        {
            return;
        }

        await notifications.AppointmentDentistChangedAsync(
            appointment.ClinicId, appointment.Id, patientName, appointment.AppointmentDateTime, appointment.DoctorId,
            cancellationToken);

        if (PromptFollowsVisit(appointment.Status))
        {
            await notifications.EnsurePostVisitReviewAsync(
                appointment.ClinicId, appointment.Id, appointment.DoctorId, patientName, appointment.ExpectedEndUtc,
                cancellationToken);
        }
    }
}
