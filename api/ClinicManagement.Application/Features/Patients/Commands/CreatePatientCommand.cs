using ClinicManagement.Application.Common;
using MediatR;
using Microsoft.EntityFrameworkCore;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Files;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;

namespace ClinicManagement.Application.Features.Patients.Commands;

public class CreatePatientCommand : IRequest<Result<PatientDto>>
{
    public string FirstName { get; set; } = string.Empty;
    public string LastName { get; set; } = string.Empty;
    /// <summary>Optional — a walk-in registered with nothing but a name has none (AC-18).</summary>
    public DateTime? DateOfBirth { get; set; }
    /// <summary>
    /// The day the patient's file was opened in the practice's PREVIOUS software — a calendar day, like
    /// <see cref="DateOfBirth"/>. Omitted (the form never sends it) means « today », as it always did. Sent by an
    /// import so a patient of fifteen years is not counted as a new one; see <see cref="PatientRegistrationDate"/>.
    /// </summary>
    public DateTime? RegisteredOn { get; set; }
    public string Gender { get; set; } = string.Empty;
    /// <summary>
    /// <c>"Child"</c> or <c>"Adult"</c>. Required by the form, but **optional on the wire**: omitted or unrecognised
    /// falls back to <see cref="DentitionRules.FromDateOfBirth"/>, which itself answers null with no date of birth —
    /// so an undated patient is left unasserted rather than charted on adult teeth. The fallback is what keeps the
    /// server-internal creators working — the AI dispatcher and the Google→App sync's placeholder patient know
    /// nothing about teeth, and hard-rejecting them would break appointment sync to make a form field mandatory.
    /// </summary>
    public string? Dentition { get; set; }
    /// <summary>
    /// Optional, like every other contact detail on a patient — and <b>nullable is what makes that true on the
    /// wire</b>. Declared as a non-nullable <c>string</c> these two were <b>implicitly `[Required]`</b>: with
    /// nullable reference types enabled, ASP.NET's model binder infers a required-ness the type is asserting, so
    /// « Ajouter un patient » was answered with « The PhoneNumber field is required. » — a 400 before the handler,
    /// on a field the form does not even mark with an asterisk.
    ///
    /// <para>Everything around them already said optional: <c>Patient.PhoneNumber</c> and <c>.Email</c> are
    /// nullable, <c>PatientDto</c> reads <c>patient.PhoneNumber?.Value</c>, <c>PatientFromRequest.Build</c> guards
    /// with <c>IsNullOrWhiteSpace</c> and maps blank to <c>null</c>, and <c>UpdatePatientCommand</c> has always
    /// declared both <c>string?</c>. `data-and-money-integrity` retired four sentinel literals
    /// (<c>noemail@example.com</c>, <c>0000000000</c>, …) specifically so a patient with no phone could be
    /// recorded as having none. The create path was the one door still refusing.</para>
    ///
    /// <para>⚠️ A patient genuinely has no number to give — a child brought by a parent, a walk-in who does not
    /// want to leave one — and refusing the record is the wrong trade. The <i>form</i> says « recommandé » and
    /// names the consequence (no SMS/WhatsApp reminder); the API takes the patient either way.</para>
    /// </summary>
    public string? Email { get; set; }

    /// <inheritdoc cref="Email"/>
    public string? PhoneNumber { get; set; }

    /// <summary>
    /// The country <see cref="PhoneNumber"/> is to be read as when it carries no country code — an ISO 3166-1
    /// alpha-2 code, from the form's country selector. Absent ⇒ <see cref="Domain.ValueObjects.PhoneNumber.DefaultRegion"/>.
    ///
    /// <para>⚠️ <b>Without this the selector's choice never left the browser, and every foreign number was
    /// refused on save.</b> <c>PhoneNumber.ToE164</c> has taken a region since international-phone-numbers
    /// shipped and its docstring says « the country selector passes the user's own choice » — but not one
    /// production call site ever passed one, so the server kept validating against Tunisia. Measured in
    /// production on 2026-09-11: a receptionist picked « France », typed <c>06 12 34 56 78</c> (valid, and
    /// accepted by the browser's own pre-check) and was refused on save. The refusal was unreadable as a server
    /// refusal because <c>PhoneRefusals.Invalid</c> and the browser's <c>PHONE_ERROR_FR</c> are the SAME
    /// sentence — see the note on <c>PhoneRefusals</c>.</para>
    ///
    /// <para>⚠️ It is a <b>validation input, not stored state</b>, and that is a KNOWN REMAINING GAP: nothing
    /// persists it, so every read that re-derives E.164 from the stored string (<c>PatientDto.PhoneE164</c>,
    /// <c>PatientDuplicateIndex</c>, <c>ReminderPhone</c>) still assumes Tunisia. A French number stored as
    /// <c>06 12 34 56 78</c> therefore saves, but resolves to <c>null</c> E.164 — so it gets no WhatsApp action
    /// and no reminder. Closing that needs the number to reach storage already carrying its country code, or a
    /// persisted region beside it; both change stored data and are the owner's call, not this fix's.</para>
    /// </summary>
    public string? PhoneRegion { get; set; }

    /// <summary>
    /// The patient's other numbers — see <see cref="Domain.ValueObjects.PatientPhone"/>. Omitted or empty
    /// means the patient has only the one number, which is nearly every patient.
    /// <para>⚠️ Each row carries its OWN <c>Region</c>: a patient's mobile may be Tunisian and their son's
    /// French, so one <see cref="PhoneRegion"/> for the whole record would be wrong exactly where this
    /// feature is useful.</para>
    /// </summary>
    public List<PatientPhoneInputDto>? AdditionalPhones { get; set; }
    public string? MedicalHistory { get; set; }
    public string? Allergies { get; set; }
    public string? Medications { get; set; }
    public AddressDto? Address { get; set; }
    public CnamInfoDto? CnamInfo { get; set; }

    /// <summary>« Motif de consultation » — why the patient came in the first place. Optional, free text.</summary>
    public string? ConsultationReason { get; set; }

    /// <summary>« Tabac ». Omitted leaves it unanswered — never « non-fumeur ».</summary>
    public TobaccoUseDto? TobaccoUse { get; set; }
    public string? EmergencyContactName { get; set; }
    public string? EmergencyContactPhone { get; set; }
    /// <summary>Optional « adressé par » — the referring practitioner, free text.</summary>
    public string? ReferredBy { get; set; }
    /// <summary>Optional « Profession », « Situation familiale », « Pays d'origine » — free text.</summary>
    public string? Occupation { get; set; }
    public string? MaritalStatus { get; set; }
    public string? CountryOfOrigin { get; set; }
    /// <summary>Optional patient-level notes; <see cref="ImportantNotes"/> is shown highlighted on the file.</summary>
    public string? Notes { get; set; }
    /// <inheritdoc cref="Notes"/>
    public string? ImportantNotes { get; set; }
    public List<MedicalHistoryEntryDto>? MedicalHistoryEntries { get; set; }
    public List<FamilyHistoryEntryDto>? FamilyHistoryEntries { get; set; }

    /// <summary>
    /// The patient's answer about automated SMS/WhatsApp reminders, if it was taken at registration —
    /// <c>"Granted"</c> or <c>"Refused"</c>. Omitted leaves it <c>NotRecorded</c>: an honest « nobody has asked
    /// yet », not a silent yes. A string, for <c>UpdatePatientCommand.ReminderConsent</c>'s reason.
    /// </summary>
    public string? ReminderConsent { get; set; }

    /// <summary>
    /// « Créer quand même » — the caller has been shown that this person appears to be on file already and has
    /// confirmed they are a different patient.
    ///
    /// <para><b>Absent means "check first"</b>, which is why this is an opt-<i>in</i> override and not an
    /// opt-out guard: every existing caller keeps the safe behaviour without being edited, and a new one has to
    /// say out loud that it means to create a second record. See <see cref="PatientDuplicateIndex"/> for why the
    /// answer cannot simply be to refuse — two patients really can share a name, and this product's own
    /// « Nouveau patient » form is where an emergency walk-in is registered with nothing but a name.</para>
    /// </summary>
    public bool? AllowDuplicate { get; set; }

    /// <summary>
    /// The dossier number the practice's PREVIOUS software gave this patient, kept as his « N° » here so the paper
    /// file and the screen agree. Sent only by an import; omitted, the database gives the next number as always.
    /// <para>Refused unless the caller runs the clinic, the number is 1–<see cref="Patient.MaxImportedNumber"/>, and no
    /// patient of the clinic holds it (<see cref="NumberTakenCode"/>). New patients then continue after the highest.</para>
    /// <para>⚠️ Deliberately absent from <c>PatientFromRequest</c> and the CSV import: one door, gated here.</para>
    /// </summary>
    public int? ImportedNumber { get; set; }

    /// <summary>The refusal code when <see cref="ImportedNumber"/> is already held — an importer reads it as « already
    /// created », since the old number is unique in the old software too.</summary>
    public const string NumberTakenCode = "patient_number_taken";
}

public class MedicalHistoryEntryDto
{
    public string Description { get; set; } = string.Empty;
    public DateTime? Date { get; set; }
    public string? Notes { get; set; }
}

public class FamilyHistoryEntryDto
{
    public string Relationship { get; set; } = string.Empty;
    public string Condition { get; set; } = string.Empty;
    public string? Notes { get; set; }
}

public class CreatePatientCommandHandler : IRequestHandler<CreatePatientCommand, Result<PatientDto>>
{
    private readonly IPatientRepository _patientRepository;
    private readonly IUserRepository _userRepository;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;

    public CreatePatientCommandHandler(
        IPatientRepository patientRepository,
        IUserRepository userRepository,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork)
    {
        _patientRepository = patientRepository;
        _userRepository = userRepository;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result<PatientDto>> Handle(CreatePatientCommand request, CancellationToken cancellationToken)
    {
        try
        {
            // Get user ID from token
            var userId = _clinicContext.GetUserId();
            if (string.IsNullOrEmpty(userId))
            {
                return Result<PatientDto>.Failure("Session invalide, veuillez vous reconnecter.");
            }

            // Get user from database to get clinic ID
            var user = await _userRepository.GetByAuth0SubAsync(userId, cancellationToken);
            if (user == null)
            {
                return Result<PatientDto>.Failure("Utilisateur introuvable.");
            }

            var clinicId = user.ClinicId;

            if (request.ImportedNumber is { } importedNumber)
            {
                if (!user.RunsTheClinic())
                {
                    return Result<PatientDto>.Failure(
                        "Seuls l'administrateur ou le gestionnaire du cabinet peuvent reprendre un numéro de dossier.");
                }

                if (importedNumber is < 1 or > Patient.MaxImportedNumber)
                {
                    return Result<PatientDto>.Failure(
                        $"Un numéro de dossier va de 1 à {Patient.MaxImportedNumber}.");
                }

                if (await _patientRepository.NumberTakenAsync(clinicId, importedNumber, cancellationToken))
                {
                    return NumberTaken(importedNumber);
                }
            }

            /*
             * « Ce patient existe déjà » — the duplicate guard, run before anything is built or written.
             *
             * Until this existed, the CSV import was the *only* door that checked: the hand-typed form and the
             * appointment dialog's « Nouveau patient » switch both created a second file for a patient already on
             * record without a word, and a duplicate is the one mistake this product cannot undo (no merge, no soft
             * delete — and `DeletePatientCommand` refuses as soon as anything is attached). The concrete report was
             * a receptionist booking an appointment with the inline new-patient form and finding the person listed
             * twice on /patients afterwards.
             *
             * ⚠️ Advisory, not a prohibition. Two different people can share a name, and this form is also how a
             * walk-in with nothing but a name gets registered — so a match is refused with
             * `PatientDuplicateIndex.RefusalCode`, and the client offers « Créer quand même », which comes back as
             * `AllowDuplicate`. Same contract as the appointment collision.
             *
             * ⚠️ It reads the clinic's whole identity projection (five columns) rather than issuing a targeted
             * query. That is deliberate: matching folds names through `SearchTerm.Normalize` and phones through
             * `PhoneNumber.ToE164`, so a SQL predicate would be a *second* definition of "the same person" and would
             * be the one that drifts. Creating a patient is an occasional action, not a per-keystroke one.
             */
            if (request.AllowDuplicate != true)
            {
                var identities = await _patientRepository.GetIdentitiesAsync(clinicId, cancellationToken);
                var match = PatientDuplicateIndex.Build(identities).Match(
                    request.LastName,
                    request.FirstName,
                    // Null means "not supplied", and the index reads it as such — the name-alone rule fires instead
                    // of a date comparison.
                    request.DateOfBirth,
                    request.PhoneNumber);

                if (match.Found)
                {
                    return Result<PatientDto>.Failure(
                        PatientDuplicateIndex.Refusal(match),
                        PatientDuplicateIndex.RefusalCode);
                }
            }

            // Every validation and every field of a new patient — the phone rule, the blank-means-blank contact
            // handling, the all-four-parts address, the dentition fallback, the flag. It lives in
            // `PatientFromRequest` rather than here so the CSV import (L5) runs the identical rules without going
            // through MediatR per row; see that file for why sending the command 3 000 times was not an option.
            var built = PatientFromRequest.Build(request, clinicId);
            if (built.IsFailure)
            {
                return Result<PatientDto>.FailureFrom(built);
            }

            var patient = built.Value!;

            if (request.ImportedNumber is { } adopted)
            {
                patient.AdoptImportedNumber(adopted);
            }

            await _patientRepository.AddAsync(patient, cancellationToken);
            try
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException ex) when (request.ImportedNumber is { } raced && UniqueViolation.Is(ex))
            {
                // Taken between the check above and the save — `IX_Patients_ClinicId_Number` decided it.
                return NumberTaken(raced);
            }

            // Create medical history entries if provided
            if (request.MedicalHistoryEntries != null && request.MedicalHistoryEntries.Any())
            {
                foreach (var entryDto in request.MedicalHistoryEntries)
                {
                    if (!string.IsNullOrWhiteSpace(entryDto.Description))
                    {
                        var entry = new PatientMedicalHistory(
                            Guid.NewGuid(),
                            patient.Id,
                            patient.ClinicId,
                            entryDto.Description,
                            entryDto.Date,
                            entryDto.Notes);

                        patient.AddMedicalHistoryEntry(entry);
                        await _patientRepository.AddMedicalHistoryEntryAsync(entry, cancellationToken);
                    }
                }
            }

            // Create family history entries if provided
            if (request.FamilyHistoryEntries != null && request.FamilyHistoryEntries.Any())
            {
                foreach (var entryDto in request.FamilyHistoryEntries)
                {
                    if (!string.IsNullOrWhiteSpace(entryDto.Relationship) && !string.IsNullOrWhiteSpace(entryDto.Condition))
                    {
                        var entry = new PatientFamilyHistory(
                            Guid.NewGuid(),
                            patient.Id,
                            patient.ClinicId,
                            entryDto.Relationship,
                            entryDto.Condition,
                            entryDto.Notes);

                        patient.AddFamilyHistoryEntry(entry);
                        await _patientRepository.AddFamilyHistoryEntryAsync(entry, cancellationToken);
                    }
                }
            }

            /*
             * ⚠️ The history rows are saved on their own, and the patient row is NOT re-marked.
             *
             * This used to be an unconditional `UpdateAsync(patient)` + `SaveChangesAsync()`, which meant every
             * single patient creation wrote TWO audit entries: the genuine « Création » from the save above, and a
             * « Modification » nobody made — 19 of the 22 « Patient/Modification » rows in the journal were these
             * ghosts. `AuditSaveChangesInterceptor` stamps a mutated aggregate root, and re-marking the row it had
             * just inserted is a mutation as far as it can tell.
             *
             * The entries are already tracked as Added by `Add*HistoryEntryAsync`; adding one to the patient's own
             * collection changes no column on the patient row, so nothing else needs marking. Saving only when
             * there is something to save is what removes the phantom without touching the « Création » beside it.
             */
            // The same conditions the two loops above apply, so the flag cannot say « saved » for a payload whose
            // every entry was skipped as blank.
            var wroteHistory =
                request.MedicalHistoryEntries?.Any(e => !string.IsNullOrWhiteSpace(e.Description)) == true
                || request.FamilyHistoryEntries?.Any(e =>
                    !string.IsNullOrWhiteSpace(e.Relationship) && !string.IsNullOrWhiteSpace(e.Condition)) == true;

            if (wroteHistory)
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }

            // The shared mapper, never a hand-written copy. The initialiser this replaces was a second, silently
            // divergent mapping of the same entity: it omitted `IsArchived`, `ArchivedAt`, `ArchiveReason` and
            // `CalendarImportPendingReviewSince` — the exact omission `UpdatePatientCommand` already returns
            // `ToDto()` to avoid — and it was a second place every new patient field had to be remembered.
            return Result<PatientDto>.Success(patient.ToDto());
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<PatientDto>.Failure(ErrorMessages.Generic, ex);
        }
    }

    private static Result<PatientDto> NumberTaken(int number) =>
        Result<PatientDto>.Failure(
            $"Le N° {number} est déjà attribué à un patient de ce cabinet.",
            CreatePatientCommand.NumberTakenCode);
}
