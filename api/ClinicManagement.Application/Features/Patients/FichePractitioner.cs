using ClinicManagement.Application.Common;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Patients;

/// <summary>
/// The practitioner a fiche de soins attributes its séance to: the one named on the request › the visit's
/// dentist › the caller's own record (<see cref="PractitionerAttribution"/>). Shared by the fiche's create, its
/// update and the ordonnance aperçu, so the preview names the dentist the save will (cabinet de groupe A3).
/// </summary>
public static class FichePractitioner
{
    public static async Task<Guid?> ResolveAsync(
        Guid? explicitDoctorId,
        Guid? appointmentId,
        Guid clinicId,
        string? callerUserId,
        IDoctorRepository doctors,
        IAppointmentRepository appointments,
        CancellationToken cancellationToken)
    {
        var clinicDoctorIds = await PractitionerAttribution.LoadClinicDoctorIdsAsync(
            doctors, clinicId, cancellationToken);

        Guid? appointmentDoctorId = null;
        if (appointmentId is { } visitId && visitId != Guid.Empty)
        {
            appointmentDoctorId = (await appointments.GetByIdAsync(visitId, cancellationToken))?.DoctorId;
        }

        Guid? callerDoctorId = null;
        if (!string.IsNullOrEmpty(callerUserId))
        {
            callerDoctorId = (await doctors.GetByUserIdAsync(callerUserId, cancellationToken))?.Id;
        }

        // The roster check inside Resolve is the tenant guard: a foreign visit's dentist is not in the set.
        return PractitionerAttribution.Resolve(
            explicitDoctorId, appointmentDoctorId, callerDoctorId, clinicDoctorIds);
    }
}
