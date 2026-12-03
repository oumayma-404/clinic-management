using System.Globalization;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Documents;
using ClinicManagement.Application.Features.Patients.FicheReading;
using ClinicManagement.Domain.Repositories;
using MediatR;

namespace ClinicManagement.Application.Features.Patients.Queries;

/// <summary>
/// « Remplir la fiche »: reads a séance written or dictated in French against the cabinet's own acts and drugs.
/// Writes nothing — the doctor checks the filled fiche and saves it as usual.
///
/// <para>⚠️ The text is patient data: it is never logged, here or anywhere it travels.</para>
/// </summary>
public class ReadFicheTextQuery : IRequest<Result<FicheReadingDto>>
{
    public Guid PatientId { get; set; }

    public string Text { get; set; } = string.Empty;

    /// <summary>The fiche's own day, « YYYY-MM-DD »; absent means the cabinet's today.</summary>
    public string? Day { get; set; }
}

public class ReadFicheTextQueryHandler : IRequestHandler<ReadFicheTextQuery, Result<FicheReadingDto>>
{
    private readonly IPatientRepository _patients;
    private readonly IProcedureTypeRepository _procedureTypes;
    private readonly IMedicationCatalogRepository _medications;
    private readonly ICurrentClinicResolver _clinicResolver;

    public ReadFicheTextQueryHandler(
        IPatientRepository patients,
        IProcedureTypeRepository procedureTypes,
        IMedicationCatalogRepository medications,
        ICurrentClinicResolver clinicResolver)
    {
        _patients = patients;
        _procedureTypes = procedureTypes;
        _medications = medications;
        _clinicResolver = clinicResolver;
    }

    public async Task<Result<FicheReadingDto>> Handle(ReadFicheTextQuery request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Text))
        {
            return Result<FicheReadingDto>.Failure(FicheReadingRefusals.Empty, FicheReadingRefusals.EmptyCode);
        }

        if (request.Text.Length > FicheTextReader.MaxLength)
        {
            return Result<FicheReadingDto>.Failure(FicheReadingRefusals.TooLong, FicheReadingRefusals.TooLongCode);
        }

        DateOnly seanceDay;
        if (string.IsNullOrWhiteSpace(request.Day))
        {
            seanceDay = DateOnly.FromDateTime(ClinicClock.ClinicToday());
        }
        else if (!DateOnly.TryParseExact(request.Day.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture,
                     DateTimeStyles.None, out seanceDay))
        {
            return Result<FicheReadingDto>.Failure(FicheReadingRefusals.DayInvalid, FicheReadingRefusals.DayInvalidCode);
        }

        try
        {
            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
            {
                return Result<FicheReadingDto>.Failure(clinic.Error ?? "Unable to resolve current clinic");
            }

            var clinicId = clinic.Value;
            var patient = await _patients.GetByIdAsync(request.PatientId, cancellationToken);
            if (patient is null || patient.ClinicId != clinicId)
            {
                return Result<FicheReadingDto>.Failure("Patient introuvable.");
            }

            var acts = await _procedureTypes.GetFilteredAsync(
                clinicId, includeInactive: false, paging: null, cancellationToken: cancellationToken);
            var drugs = await _medications.GetAllAsync(
                includeInactive: false, paging: null, cancellationToken: cancellationToken);

            // Checked again here: a deactivated act or another cabinet's drug must never become a line.
            var vocabulary = new FicheVocabulary(
                acts.Items
                    .Where(a => a.IsActive && a.ClinicId == clinicId)
                    .Select(a => new VocabularyAct(a.Id, a.Name))
                    .ToList(),
                drugs.Items
                    .Where(d => d.IsActive && d.ClinicId == clinicId)
                    .Select(d => new VocabularyDrug(d.Id, d.BrandName, d.Form, d.Strength,
                        d.ActiveIngredients.Select(i => i.Dci).OrderBy(x => x, StringComparer.OrdinalIgnoreCase).ToList()))
                    .ToList());

            return Result<FicheReadingDto>.Success(ToDto(FicheTextReader.Read(request.Text, vocabulary, seanceDay)));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<FicheReadingDto>.Failure(ErrorMessages.Generic, ex);
        }
    }

    private static FicheReadingDto ToDto(FicheTextReading reading) => new()
    {
        Acts = reading.Acts.Select(a => new FicheReadActDto
        {
            ProcedureTypeId = a.ProcedureTypeId,
            ProcedureName = a.ProcedureName,
            Teeth = a.Teeth.ToList(),
            PonticTeeth = a.PonticTeeth.ToList(),
            Surfaces = a.Surfaces,
            IsUnfinished = a.IsUnfinished,
            Evidence = a.Evidence,
        }).ToList(),
        Medications = reading.Medications.Select(m => new FicheReadPrescriptionLineDto
        {
            Kind = PrescriptionLineKinds.Medicament,
            Name = m.Name,
            Dosage = m.Dosage,
            Dose = m.Dose,
            TimesPerDay = m.TimesPerDay ?? string.Empty,
            Route = m.Route,
            Duration = m.Duration ?? string.Empty,
            DurationUnit = m.DurationUnit,
            MedicationId = m.MedicationId,
            Dci = m.Dci?.ToList(),
            Evidence = m.Evidence,
        }).ToList(),
        Examens = reading.Examens.ToList(),
        Notes = reading.Notes.ToList(),
        ImportantNotes = reading.ImportantNotes.ToList(),
        Unread = reading.Unread.ToList(),
    };
}
