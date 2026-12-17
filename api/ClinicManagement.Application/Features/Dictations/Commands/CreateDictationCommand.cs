using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Files;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Dictations.Commands;

/// <summary>
/// Stores a dictation's audio and queues it for the speech worker. The caller (the controller) enqueues the job
/// once this has committed; until then the row is the queue, and the sweep re-sends one whose enqueue was lost.
/// Refused, with nothing stored, while the worker does not answer.
/// </summary>
public sealed class CreateDictationCommand : IRequest<Result<SeanceDictationDto>>
{
    public Guid PatientId { get; init; }
    public string? FileName { get; init; }
    public long FileSize { get; init; }
    public Stream? Audio { get; init; }

    /// <summary>What the browser measured, in seconds.</summary>
    public int DurationSeconds { get; init; }
}

public sealed class CreateDictationCommandHandler : IRequestHandler<CreateDictationCommand, Result<SeanceDictationDto>>
{
    /// <summary>A recorder stopped by its own 180 s timer can report a second or two more; that is not « too long ».</summary>
    private const int DurationToleranceSeconds = 5;

    private readonly IPatientRepository _patients;
    private readonly ISeanceDictationRepository _dictations;
    private readonly IFileStorage _fileStorage;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IDictationAvailability _availability;
    private readonly ILogger<CreateDictationCommandHandler> _logger;

    public CreateDictationCommandHandler(
        IPatientRepository patients,
        ISeanceDictationRepository dictations,
        IFileStorage fileStorage,
        IUnitOfWork unitOfWork,
        ICurrentClinicResolver clinicResolver,
        IDictationAvailability availability,
        ILogger<CreateDictationCommandHandler> logger)
    {
        _patients = patients;
        _dictations = dictations;
        _fileStorage = fileStorage;
        _unitOfWork = unitOfWork;
        _clinicResolver = clinicResolver;
        _availability = availability;
        _logger = logger;
    }

    public async Task<Result<SeanceDictationDto>> Handle(CreateDictationCommand request, CancellationToken cancellationToken)
    {
        if (!_availability.IsConfigured)
            return Result<SeanceDictationDto>.Failure(DictationRefusals.Unavailable, DictationRefusals.UnavailableCode);

        if (request.Audio is null || request.FileSize <= 0)
            return Result<SeanceDictationDto>.Failure(FileUploadValidator.EmptyFileMessage);

        if (request.DurationSeconds > SeanceDictation.MaxDurationSeconds + DurationToleranceSeconds)
            return Result<SeanceDictationDto>.Failure(DictationRefusals.TooLong, DictationRefusals.TooLongCode);

        // A worker that does not answer now would leave the dictation waiting on the patient; the browser keeps the
        // audio for « Réessayer » instead.
        if (!await _availability.IsReachableAsync(cancellationToken))
            return Result<SeanceDictationDto>.Failure(DictationRefusals.WorkerUnreachable, DictationRefusals.WorkerUnreachableCode);

        try
        {
            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
                return Result<SeanceDictationDto>.Failure(clinic.Error ?? "Unable to resolve current clinic");

            var patient = await _patients.GetByIdAsync(request.PatientId, cancellationToken);
            if (patient is null || patient.ClinicId != clinic.Value)
                return Result<SeanceDictationDto>.Failure("Patient introuvable.");

            var validation = await FileUploadValidator.ValidateAsync(
                FileUploadProfile.Dictation, request.FileName, request.FileSize, request.Audio, cancellationToken);
            if (validation.IsFailure)
                return Result<SeanceDictationDto>.Failure(validation.Error!);

            var upload = validation.Value!;
            var storageKey = await _fileStorage.UploadAsync(
                upload.Content, upload.ContentType, patient.ClinicId, cancellationToken);

            var duration = Math.Clamp(request.DurationSeconds, 0, SeanceDictation.MaxDurationSeconds);
            var dictation = SeanceDictation.Create(
                patient.ClinicId, patient.Id, storageKey, upload.ContentType, duration, DateTime.UtcNow);

            try
            {
                await _dictations.AddAsync(dictation, cancellationToken);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }
            catch
            {
                // Store-then-persist: a failed save must not leave the audio behind with no row naming it.
                try { await _fileStorage.DeleteAsync(storageKey, CancellationToken.None); }
                catch { /* best-effort; the original failure is the one worth reporting */ }
                throw;
            }

            return Result<SeanceDictationDto>.Success(SeanceDictationDto.From(dictation));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Storing a dictation failed");
            return Result<SeanceDictationDto>.Failure("Erreur lors de l'envoi de la dictée.");
        }
    }
}
