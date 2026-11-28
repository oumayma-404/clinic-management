using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Documents;

/// <summary>
/// The practitioner a document is issued in the name of — the id, the printed name and the spécialité, taken
/// from ONE <see cref="Doctor"/> record (cabinet de groupe A1). Before this, the name was the browser's free
/// text and the cachet was resolved from the id, so reopening a colleague's ordonnance printed one dentist's
/// cachet under another's name.
/// </summary>
public static class DocumentIssuer
{
    /// <summary>
    /// The chosen practitioner, or null. Tenant-checked and retired practitioners included: a document keeps
    /// the dentist who issued it after they leave the roster.
    /// </summary>
    public static async Task<Doctor?> ResolveAsync(
        Guid? doctorId, Guid clinicId, IDoctorRepository doctors, CancellationToken cancellationToken)
    {
        if (doctorId is not { } id || id == Guid.Empty)
        {
            return null;
        }

        var doctor = await doctors.GetByIdAsync(id, cancellationToken);
        return doctor != null && doctor.ClinicId == clinicId ? doctor : null;
    }

    /// <summary>
    /// The printed name. ⚠️ Two conventions, both pre-existing: the fiche's own ordonnance has always printed
    /// « Dr. Nom », while the editor's documents print the bare name — the certificat's sentence already says
    /// « Je soussigné(e) Docteur … », so a prefix there would read « Docteur Dr. ».
    /// </summary>
    public static string PrintedName(Doctor doctor, bool ficheOwned) =>
        ficheOwned ? $"Dr. {doctor.FullName}" : doctor.FullName;

    /// <summary>Issue <paramref name="document"/> in <paramref name="doctor"/>'s name, in the document's own convention.</summary>
    public static void Apply(MedicalDocument document, Doctor doctor) =>
        document.SetIssuingDoctor(
            doctor.Id,
            PrintedName(doctor, ficheOwned: document.DentalRecordId is not null),
            DoctorSpecialtyLabels.Label(doctor.Specialty));
}
