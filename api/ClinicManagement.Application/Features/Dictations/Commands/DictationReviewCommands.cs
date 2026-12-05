using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Dictations.Commands;

/// <summary>
/// The dentist added this dictation's lines to a fiche and the fiche saved. Sent by the browser AFTER that save
/// succeeds, so a modal closed without saving offers the draft again on its next opening.
/// </summary>
public sealed record MarkDictationUsedCommand(Guid Id) : IRequest<Result<SeanceDictationDto>>;

/// <summary>
/// « Ignorer » / « Retirer » — a ready draft, a failed dictation, or one still waiting for a worker that may never
/// answer. A waiting one's audio is deleted after the save; a job already holding it finds the row changed and stops.
/// </summary>
public sealed record DiscardDictationCommand(Guid Id) : IRequest<Result<SeanceDictationDto>>;

public sealed class DictationReviewCommandHandler :
    IRequestHandler<MarkDictationUsedCommand, Result<SeanceDictationDto>>,
    IRequestHandler<DiscardDictationCommand, Result<SeanceDictationDto>>
{
    private readonly ISeanceDictationRepository _dictations;
    private readonly IFileStorage _fileStorage;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly ILogger<DictationReviewCommandHandler> _logger;

    public DictationReviewCommandHandler(
        ISeanceDictationRepository dictations,
        IFileStorage fileStorage,
        IUnitOfWork unitOfWork,
        ICurrentClinicResolver clinicResolver,
        ILogger<DictationReviewCommandHandler> logger)
    {
        _dictations = dictations;
        _fileStorage = fileStorage;
        _unitOfWork = unitOfWork;
        _clinicResolver = clinicResolver;
        _logger = logger;
    }

    public Task<Result<SeanceDictationDto>> Handle(MarkDictationUsedCommand request, CancellationToken cancellationToken) =>
        ApplyAsync(request.Id, d => d.Status is DictationStatus.Ready or DictationStatus.Used, d => d.MarkUsed(), cancellationToken);

    public async Task<Result<SeanceDictationDto>> Handle(DiscardDictationCommand request, CancellationToken cancellationToken)
    {
        string? audioKey = null;
        var result = await ApplyAsync(request.Id,
            d => d.Status is not DictationStatus.Used,
            d =>
            {
                audioKey = d.AudioStorageKey;
                d.Discard();
            },
            cancellationToken);

        if (result.IsSuccess && audioKey is not null)
        {
            // After the save, never before: a failed save keeps the row naming the audio, and the sweep purges it.
            try { await _fileStorage.DeleteAsync(audioKey, CancellationToken.None); }
            catch (Exception ex) { _logger.LogWarning(ex, "Dictation {DictationId}: the audio could not be deleted", request.Id); }
        }

        return result;
    }

    private async Task<Result<SeanceDictationDto>> ApplyAsync(
        Guid id, Func<SeanceDictation, bool> allowed, Action<SeanceDictation> apply, CancellationToken cancellationToken)
    {
        try
        {
            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
                return Result<SeanceDictationDto>.Failure(clinic.Error ?? "Unable to resolve current clinic");

            var dictation = await _dictations.GetByIdAsync(id, cancellationToken);
            if (dictation is null || dictation.ClinicId != clinic.Value)
                return Result<SeanceDictationDto>.Failure(DictationRefusals.NotFound, DictationRefusals.NotFoundCode);

            if (!allowed(dictation))
                return Result<SeanceDictationDto>.Failure(DictationRefusals.NotReady, DictationRefusals.NotReadyCode);

            apply(dictation);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return Result<SeanceDictationDto>.Success(SeanceDictationDto.From(dictation));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Updating dictation {DictationId} failed", id);
            return Result<SeanceDictationDto>.Failure("Erreur lors de la mise à jour de la dictée.");
        }
    }
}
