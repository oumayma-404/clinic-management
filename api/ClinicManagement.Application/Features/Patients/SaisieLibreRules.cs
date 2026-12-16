using ClinicManagement.Application.Common.Models;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Application.Features.Patients;

/// <summary>
/// What a « saisie libre » may carry — date, notes, encaissé, an RDV or none — and the refusals for the rest.
/// Asked by both fiche commands, so a libre is the same thing whichever door wrote it
/// (<c>features/saisie-libre/blueprint.md</c>).
/// </summary>
public static class SaisieLibreRules
{
    public const string UnknownKindCode = "dental_record_kind_unknown";
    public const string HasActsCode = "libre_has_no_acts";
    public const string FieldNotAllowedCode = "libre_field_not_allowed";
    public const string OneDestinationCode = "libre_one_destination";
    public const string PlanRequiredCode = "libre_plan_required";
    public const string VisitChoiceConflictCode = "dental_record_visit_choice_conflict";
    public const string FicheCannotBecomeLibreCode = "fiche_cannot_become_libre";
    public const string VisitOnTreatmentStepCode = "libre_visit_on_treatment_step";
    public const string VisitNotFoundCode = "libre_visit_not_found";
    public const string VisitAlreadyLinkedCode = "libre_visit_already_linked";

    /// <summary>
    /// May a libre document this visit? Not one booked for a devis step: only a fiche may say a step was done
    /// (<c>DentalRecordLinker</c>), so a libre there would close the visit and leave the step booked for ever.
    /// </summary>
    public static Result CheckVisit(Appointment? visit, Guid patientId, Guid clinicId)
    {
        if (visit is null || visit.ClinicId != clinicId || visit.PatientId != patientId)
        {
            return Result.Failure("Rendez-vous introuvable.", VisitNotFoundCode);
        }

        return visit.LinkedTreatmentPlanItemIds.Count > 0
            ? Result.Failure(
                "Ce rendez-vous est une séance d'un traitement : remplissez sa fiche de soins.",
                VisitOnTreatmentStepCode)
            : Result.Success();
    }

    /// <summary>Reads the wire value; null or blank is « not said ».</summary>
    public static Result<DentalRecordKind?> ParseKind(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return Result<DentalRecordKind?>.Success(null);
        }

        return Enum.TryParse<DentalRecordKind>(value.Trim(), ignoreCase: true, out var kind)
               && Enum.IsDefined(kind)
            ? Result<DentalRecordKind?>.Success(kind)
            : Result<DentalRecordKind?>.Failure("Type de fiche inconnu.", UnknownKindCode);
    }

    /// <summary>
    /// Everything a libre refuses, checked before anything is written. « Pour » is one destination: this séance
    /// (a note d'honoraires) or a treatment (its échéance) — never both, or one amount reaches la caisse twice.
    /// </summary>
    public static Result Check(
        int actCount,
        bool carriesPrescription,
        bool carriesPlanAct,
        decimal amountPaid,
        decimal amountCollectedOnPlan,
        Guid? treatmentPlanId)
    {
        if (actCount > 0)
        {
            return Result.Failure("Une saisie libre n'a pas d'acte : complétez-la en fiche de soins.", HasActsCode);
        }

        if (carriesPrescription || carriesPlanAct)
        {
            return Result.Failure(
                "Une saisie libre ne porte ni ordonnance ni acte de devis : utilisez la fiche de soins.",
                FieldNotAllowedCode);
        }

        if (amountPaid > 0m && amountCollectedOnPlan > 0m)
        {
            return Result.Failure(
                "Encaissez soit pour cette séance, soit pour le traitement, pas les deux.", OneDestinationCode);
        }

        if (amountCollectedOnPlan > 0m && treatmentPlanId is null)
        {
            return Result.Failure("Choisissez le traitement sur lequel encaisser.", PlanRequiredCode);
        }

        return Result.Success();
    }
}
