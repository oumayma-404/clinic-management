using System.Globalization;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Documents;
using ClinicManagement.Application.Features.Patients.FicheReading;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Patients.Queries;

/// <summary>
/// What the read and the suggestions share: the séance's day, the cabinet's words, the wire shape of an act and a
/// line. One copy, so a suggestion can never be read against other words than the fill it completes.
/// </summary>
public static class FicheReadingRequest
{
    public const string PatientNotFound = "Patient introuvable.";

    /// <summary>« YYYY-MM-DD », or absent for the cabinet's today; false for anything else, never « today ».</summary>
    public static bool TryParseDay(string? day, out DateOnly seanceDay)
    {
        if (string.IsNullOrWhiteSpace(day))
        {
            seanceDay = DateOnly.FromDateTime(ClinicClock.ClinicToday());
            return true;
        }

        return DateOnly.TryParseExact(day.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None,
            out seanceDay);
    }

    /// <summary>The cabinet's ACTIVE acts and drugs, checked again here: another cabinet's never becomes a line.</summary>
    public static async Task<FicheVocabulary> LoadVocabularyAsync(
        IProcedureTypeRepository procedureTypes,
        IMedicationCatalogRepository medications,
        Guid clinicId,
        CancellationToken cancellationToken)
    {
        var acts = await procedureTypes.GetFilteredAsync(
            clinicId, includeInactive: false, paging: null, cancellationToken: cancellationToken);
        var drugs = await medications.GetAllAsync(
            includeInactive: false, paging: null, cancellationToken: cancellationToken);

        return new FicheVocabulary(
            acts.Items
                .Where(a => a.IsActive && a.ClinicId == clinicId)
                .Select(a => new VocabularyAct(a.Id, a.Name, a.DefaultSteps.Select(s => s.Label).ToList()))
                .ToList(),
            drugs.Items
                .Where(d => d.IsActive && d.ClinicId == clinicId)
                .Select(d => new VocabularyDrug(d.Id, d.BrandName, d.Form, d.Strength,
                    d.ActiveIngredients.Select(i => i.Dci).OrderBy(x => x, StringComparer.OrdinalIgnoreCase).ToList()))
                .ToList());
    }

    public static FicheReadActDto ToDto(ReadAct act) => new()
    {
        ProcedureTypeId = act.ProcedureTypeId,
        ProcedureName = act.ProcedureName,
        Teeth = act.Teeth.ToList(),
        PonticTeeth = act.PonticTeeth.ToList(),
        Surfaces = act.Surfaces,
        IsUnfinished = act.IsUnfinished,
        Evidence = act.Evidence,
        StepRank = act.StepRank,
        StepLabel = act.StepLabel,
    };

    public static FicheReadMoneyDto? ToDto(ReadMoney? money) => money is null
        ? null
        : new FicheReadMoneyDto { Total = ToDto(money.Total), Paid = ToDto(money.Paid) };

    private static FicheReadAmountDto? ToDto(ReadAmount? amount) => amount is null
        ? null
        : new FicheReadAmountDto { Amount = amount.Amount, Evidence = amount.Evidence };

    public static FicheReadPrescriptionLineDto ToDto(ReadPrescriptionLine line) => new()
    {
        Kind = PrescriptionLineKinds.Medicament,
        Name = line.Name,
        Dosage = line.Dosage,
        Dose = line.Dose,
        TimesPerDay = line.TimesPerDay ?? string.Empty,
        Route = line.Route,
        Duration = line.Duration ?? string.Empty,
        DurationUnit = line.DurationUnit,
        MedicationId = line.MedicationId,
        Dci = line.Dci?.ToList(),
        Evidence = line.Evidence,
    };
}
