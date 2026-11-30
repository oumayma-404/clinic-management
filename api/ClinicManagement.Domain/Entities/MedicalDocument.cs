using ClinicManagement.Domain.Common;

namespace ClinicManagement.Domain.Entities;

public class MedicalDocument : Entity<Guid>, IAuditable
{
    public Guid PatientId { get; private set; }

    /// <summary>The owning clinic, denormalised from <see cref="Patient"/>. See <see cref="PatientMedicalHistory.ClinicId"/>.</summary>
    public Guid ClinicId { get; private set; }

    public string DocumentType { get; private set; } // prescription, liaison, honoraires, certificat
    public DateTime DocumentDate { get; private set; }
    
    // Patient info (snapshot at time of creation)
    public string PatientName { get; private set; }
    public string? PatientAge { get; private set; }
    
    // Recipient (for liaison letters)
    public string? RecipientDoctorName { get; private set; }
    public string? RecipientDoctorSpecialty { get; private set; }
    
    // Document content (stored as JSON for flexibility)
    public string ContentJson { get; private set; }
    
    // Clinic/Doctor info (snapshot at time of creation)
    public string ClinicName { get; private set; }
    public string ClinicAddress { get; private set; }
    public string ClinicPhone { get; private set; }
    public string DoctorName { get; private set; }
    public string DoctorSpecialty { get; private set; }

    /// <summary>
    /// The practitioner this document is issued in the name of — the id behind <see cref="DoctorName"/>. In a
    /// cabinet de groupe the editor must reopen a document on ITS dentist, and a text name cannot say which record
    /// it was. No FK, like <see cref="AppointmentId"/>: a retired practitioner stays named on their papers.
    /// Null on every document written before this column (nothing is backfilled), and on one issued by nobody.
    /// </summary>
    public Guid? IssuingDoctorId { get; private set; }
    
    public bool IsDraft { get; private set; }
    public Guid? FileId { get; private set; } // Reference to PatientFile if saved as file

    // Optional link to the appointment this record documents. When set, creating the record marks that
    // appointment Completed (post-visit review flow). No FK — deleting the appointment leaves the record.
    public Guid? AppointmentId { get; private set; }

    /// <summary>
    /// The fiche de soins that produced this document — set only on an ordonnance emitted by the séance itself.
    /// No FK, exactly like <see cref="AppointmentId"/>: deleting the fiche must leave the document standing,
    /// because it may already have been printed and handed to the patient.
    ///
    /// <para>
    /// ⚠️ <b><see cref="AppointmentId"/> could not do this job, and that is why the column exists.</b> It is
    /// null on any fiche entered outside the agenda, and on every day where <c>DentalRecordVisitLink</c>
    /// deliberately refuses to guess between several visits — so joining a séance to its ordonnance through the
    /// appointment loses precisely the fiches charted from the patient's own page. The read still falls back to
    /// the appointment for documents written before this column existed; nothing was backfilled, because
    /// inferring the link would freeze an inference into data.
    /// </para>
    /// </summary>
    public Guid? DentalRecordId { get; private set; }

    public DateTime CreatedAt { get; private set; }
    public DateTime? UpdatedAt { get; private set; }
    
    // Navigation properties
    public Patient Patient { get; private set; } = null!;
    
    private MedicalDocument() { } // For EF Core
    
    public MedicalDocument(
        Guid id,
        Guid patientId,
        Guid clinicId,
        string documentType,
        DateTime documentDate,
        string patientName,
        string? patientAge,
        string contentJson,
        string clinicName,
        string clinicAddress,
        string clinicPhone,
        string doctorName,
        string doctorSpecialty,
        bool isDraft = false,
        string? recipientDoctorName = null,
        string? recipientDoctorSpecialty = null,
        Guid? fileId = null,
        Guid? appointmentId = null,
        Guid? dentalRecordId = null)
    {
        if (string.IsNullOrWhiteSpace(documentType))
            throw new ArgumentException("Document type cannot be null or empty", nameof(documentType));
        
        if (string.IsNullOrWhiteSpace(patientName))
            throw new ArgumentException("Patient name cannot be null or empty", nameof(patientName));
        
        if (string.IsNullOrWhiteSpace(contentJson))
            throw new ArgumentException("Content JSON cannot be null or empty", nameof(contentJson));
        
        Id = id;
        PatientId = patientId;
        ClinicId = clinicId;
        DocumentType = documentType;
        DocumentDate = documentDate;
        PatientName = patientName;
        PatientAge = patientAge;
        ContentJson = contentJson;
        ClinicName = clinicName;
        ClinicAddress = clinicAddress;
        ClinicPhone = clinicPhone;
        DoctorName = doctorName;
        DoctorSpecialty = doctorSpecialty;
        RecipientDoctorName = recipientDoctorName;
        RecipientDoctorSpecialty = recipientDoctorSpecialty;
        IsDraft = isDraft;
        FileId = fileId;
        AppointmentId = appointmentId;
        DentalRecordId = dentalRecordId;
        CreatedAt = DateTime.UtcNow;
    }
    
    /// <summary>
    /// Cut this document loose from the fiche that emitted it — the fiche is being deleted, the paper is not.
    ///
    /// <para>
    /// ⚠️ <b>The document survives, and that is the decision, not an omission.</b> A fiche never erases its own
    /// ordonnance: the sheet may already be in the patient's hand, and destroying it is its own
    /// <c>AdminOrDoctor</c> verb (<c>DeleteMedicalDocumentCommand</c>) taken deliberately, never a side effect
    /// of tidying a record away.
    /// </para>
    /// <para>
    /// ⚠️ What cannot survive is the pointer. « Modifier » routes on <see cref="DentalRecordId"/> because a
    /// document a fiche owns is recomposed from that fiche's next save — and a deleted fiche has no next save,
    /// so the document would send its reader to an editor that can never open it. Cleared, it is an ordinary
    /// document again.
    /// </para>
    /// <para>Idempotent: a document that never belonged to a fiche is left exactly as it is.</para>
    /// </summary>
    public void ReleaseFromDentalRecord()
    {
        if (DentalRecordId is null)
        {
            return;
        }

        DentalRecordId = null;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Issue this document in a practitioner's name: the id, and the name + spécialité printed from that same
    /// record. One mutator for the three, so the cachet (resolved from the id) and the printed name cannot come
    /// from two different dentists. Does not stamp <see cref="UpdatedAt"/>: it always travels with a content write.
    /// </summary>
    public void SetIssuingDoctor(Guid? doctorId, string doctorName, string doctorSpecialty)
    {
        IssuingDoctorId = doctorId == Guid.Empty ? null : doctorId;
        DoctorName = doctorName ?? string.Empty;
        DoctorSpecialty = doctorSpecialty ?? string.Empty;
    }

    public void Update(
        DateTime documentDate,
        string contentJson,
        string? recipientDoctorName = null,
        string? recipientDoctorSpecialty = null,
        bool? isDraft = null,
        Guid? fileId = null)
    {
        if (string.IsNullOrWhiteSpace(contentJson))
            throw new ArgumentException("Content JSON cannot be null or empty", nameof(contentJson));
        
        DocumentDate = documentDate;
        ContentJson = contentJson;
        RecipientDoctorName = recipientDoctorName;
        RecipientDoctorSpecialty = recipientDoctorSpecialty;
        if (isDraft.HasValue)
            IsDraft = isDraft.Value;
        if (fileId.HasValue)
            FileId = fileId;
        UpdatedAt = DateTime.UtcNow;
    }
}

