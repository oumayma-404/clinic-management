using ClinicManagement.API.BackgroundJobs;
using ClinicManagement.Application.Common.Authorization;
using ClinicManagement.Application.Common.Files;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Dictations.Commands;
using ClinicManagement.Application.Features.Dictations.Queries;
using Hangfire;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicManagement.API.Controllers;

/// <summary>
/// « Dictée de séance » (<c>features/seance-dictation</c>): the dentist dictates the séance's notes in the fiche, our
/// own speech worker writes them out, and the fiche offers them as a draft.
///
/// <para>⚠️ <b><c>AnyClinicRole</c>, by the clinical record's charter</b> — « record yes, erase no »
/// (<c>AuthorizationPolicies.AdminOrDoctor</c>'s own warning). A dictation only ever reaches the record through the
/// fiche's ordinary save, which is itself <c>AnyClinicRole</c>.</para>
/// </summary>
[ApiController]
[Route("api")]
[Authorize(Policy = AuthorizationPolicies.AnyClinicRole)]
public class DictationsController : ApiControllerBase
{
    private readonly IMediator _mediator;
    private readonly IBackgroundJobClient _jobs;
    private readonly ILogger<DictationsController> _logger;

    public DictationsController(IMediator mediator, IBackgroundJobClient jobs, ILogger<DictationsController> logger)
    {
        _mediator = mediator;
        _jobs = jobs;
        _logger = logger;
    }

    /// <summary>Whether « Dicter » is drawn, and whether the worker answers right now.</summary>
    [HttpGet("dictations/availability")]
    public async Task<ActionResult<DictationAvailabilityDto>> Availability(CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new GetDictationAvailabilityQuery(), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : HandleFailure(result);
    }

    /// <summary>The patient's dictations the fiche still has something to say about.</summary>
    [HttpGet("patients/{patientId:guid}/dictations")]
    public async Task<ActionResult<IReadOnlyList<SeanceDictationDto>>> List(Guid patientId, CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new GetPatientDictationsQuery(patientId), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : HandleFailure(result);
    }

    /// <summary>
    /// Stores the audio and queues it. The job is enqueued only once the row has committed; a lost enqueue is
    /// recovered by <see cref="DictationSweepJob"/>, so the row — not Hangfire — is the queue of record.
    /// </summary>
    [HttpPost("patients/{patientId:guid}/dictations")]
    [RequestSizeLimit(FileTypeCatalog.DictationBytes + (64 * 1024))]
    [RequestFormLimits(MultipartBodyLengthLimit = FileTypeCatalog.DictationBytes + (64 * 1024))]
    public async Task<ActionResult<SeanceDictationDto>> Create(
        Guid patientId,
        [FromForm] Models.DictationUploadRequest request,
        CancellationToken cancellationToken)
    {
        if (request.Audio is null || request.Audio.Length == 0)
        {
            return Failure(FileUploadValidator.EmptyFileMessage);
        }

        await using var audio = request.Audio.OpenReadStream();
        var result = await _mediator.Send(new CreateDictationCommand
        {
            PatientId = patientId,
            FileName = request.Audio.FileName,
            FileSize = request.Audio.Length,
            Audio = audio,
            DurationSeconds = request.DurationSeconds,
        }, cancellationToken);

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        var dictationId = result.Value!.Id;
        try
        {
            _jobs.Enqueue<DictationTranscriptionJob>(job => job.TranscribeAsync(dictationId, CancellationToken.None));
        }
        catch (Exception ex)
        {
            // The row has committed and the sweep resends a queued row, so a lost enqueue is a delay, never a refusal.
            _logger.LogWarning(ex, "Dictation {DictationId}: enqueue failed; the sweep will resend it", dictationId);
        }

        return Ok(result.Value);
    }

    /// <summary>The dentist's fiche saved with this dictation's lines in it.</summary>
    [HttpPost("dictations/{id:guid}/used")]
    public async Task<ActionResult<SeanceDictationDto>> MarkUsed(Guid id, CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new MarkDictationUsedCommand(id), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : HandleFailure(result, NotFoundOr400(result.Code));
    }

    /// <summary>« Ignorer ».</summary>
    [HttpPost("dictations/{id:guid}/discard")]
    public async Task<ActionResult<SeanceDictationDto>> Discard(Guid id, CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new DiscardDictationCommand(id), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : HandleFailure(result, NotFoundOr400(result.Code));
    }

    private static int NotFoundOr400(string? code) =>
        code == Application.Features.Dictations.DictationRefusals.NotFoundCode
            ? StatusCodes.Status404NotFound
            : StatusCodes.Status400BadRequest;
}
