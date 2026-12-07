using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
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
    private readonly IFicheAiAvailability _ai;

    public ReadFicheTextQueryHandler(
        IPatientRepository patients,
        IProcedureTypeRepository procedureTypes,
        IMedicationCatalogRepository medications,
        ICurrentClinicResolver clinicResolver,
        IFicheAiAvailability ai)
    {
        _patients = patients;
        _procedureTypes = procedureTypes;
        _medications = medications;
        _clinicResolver = clinicResolver;
        _ai = ai;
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

        if (!FicheReadingRequest.TryParseDay(request.Day, out var seanceDay))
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
                return Result<FicheReadingDto>.Failure(FicheReadingRequest.PatientNotFound);
            }

            var vocabulary = await FicheReadingRequest.LoadVocabularyAsync(
                _procedureTypes, _medications, clinicId, cancellationToken);
            var reading = FicheTextReader.Read(request.Text, vocabulary, seanceDay);

            // Probed only when there is something to suggest from: an installation without a model pays nothing.
            var aiAvailable = reading.Unread.Count > 0 && _ai.IsConfigured
                              && await _ai.IsReachableAsync(cancellationToken);

            return Result<FicheReadingDto>.Success(ToDto(reading, aiAvailable));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<FicheReadingDto>.Failure(ErrorMessages.Generic, new FicheReadingFailure(ex));
        }
    }

    private static FicheReadingDto ToDto(FicheTextReading reading, bool aiAvailable) => new()
    {
        Acts = reading.Acts.Select(FicheReadingRequest.ToDto).ToList(),
        Medications = reading.Medications.Select(FicheReadingRequest.ToDto).ToList(),
        Examens = reading.Examens.ToList(),
        Notes = reading.Notes.ToList(),
        ImportantNotes = reading.ImportantNotes.ToList(),
        Unread = reading.Unread.ToList(),
        Money = FicheReadingRequest.ToDto(reading.Money),
        AiAvailable = aiAvailable,
    };
}
