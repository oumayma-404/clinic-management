using ClinicManagement.Application.Common.Behaviors;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Dictations;
using ClinicManagement.Application.Features.Dictations.Commands;
using ClinicManagement.Application.Features.Patients.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Hangfire;

namespace ClinicManagement.API.BackgroundJobs;

/// <summary>
/// Writes one « Dictée de séance » out: audio → our own speech worker → normalised lines on the dictation row → the
/// open fiche repaints through the realtime signal.
///
/// <para>⚠️ <b>It writes the dictation row and nothing else.</b> Writing <c>DentalRecord.Notes</c> would age the token
/// of the fiche the dentist has open, and their next save would be refused (« modifié par quelqu'un d'autre »). The
/// fiche takes the lines through the dentist's own save.</para>
///
/// <para>⚠️ <b>One at a time, on its own queue</b> (<c>dictation</c>, one worker — <c>Program.cs</c>): the speech worker
/// is capped at two cores so the agenda never slows, and a backlog at closing time is a wait for dictations only.
/// Retries are ours (<see cref="SeanceDictation.AttemptCount"/>), so <c>[AutomaticRetry(Attempts = 0)]</c>: a
/// Hangfire retry would race the sweep's resend.</para>
///
/// <para>⚠️ <b>The dentist may remove it while it is being written out</b> (« Retirer »). Every save here is then a
/// conflict on the row's token, and the job stops there: the removal wins, and nothing is written back.</para>
/// </summary>
public class DictationTranscriptionJob
{
    public const string QueueName = "dictation";

    private readonly ISeanceDictationRepository _dictations;
    private readonly IFileStorage _fileStorage;
    private readonly ISpeechTranscriber _transcriber;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRealtimeNotifier _realtime;
    private readonly IAuditActorProvider _auditActor;
    private readonly ITenantScope _tenantScope;
    private readonly IProcedureTypeRepository _procedureTypes;
    private readonly IMedicationCatalogRepository _medications;
    private readonly ILogger<DictationTranscriptionJob> _logger;

    public DictationTranscriptionJob(
        ISeanceDictationRepository dictations,
        IFileStorage fileStorage,
        ISpeechTranscriber transcriber,
        IUnitOfWork unitOfWork,
        IRealtimeNotifier realtime,
        IAuditActorProvider auditActor,
        ITenantScope tenantScope,
        IProcedureTypeRepository procedureTypes,
        IMedicationCatalogRepository medications,
        ILogger<DictationTranscriptionJob> logger)
    {
        _dictations = dictations;
        _fileStorage = fileStorage;
        _transcriber = transcriber;
        _unitOfWork = unitOfWork;
        _realtime = realtime;
        _auditActor = auditActor;
        _tenantScope = tenantScope;
        _procedureTypes = procedureTypes;
        _medications = medications;
        _logger = logger;
    }

    [Queue(QueueName)]
    [AutomaticRetry(Attempts = 0)]
    public async Task TranscribeAsync(Guid dictationId, CancellationToken cancellationToken)
    {
        _auditActor.RunAs(nameof(DictationTranscriptionJob));

        // One dictation, one clinic: resolve the owner with the scope-independent read, then declare it
        // (PdfGenerationJob's shape). SystemWide would switch the tenant backstop off to write one row.
        var clinicId = await _dictations.GetOwningClinicIdAsync(dictationId, cancellationToken);
        if (clinicId is null)
        {
            _logger.LogWarning("Dictation {DictationId} no longer exists; nothing to transcribe", dictationId);
            return;
        }

        _tenantScope.UseClinic(clinicId.Value);

        var dictation = await _dictations.GetByIdAsync(dictationId, cancellationToken);
        if (dictation is null || !dictation.AwaitsTranscription || dictation.AudioStorageKey is null)
        {
            return; // Already written out, failed or purged: a resend by the sweep is harmless.
        }

        dictation.StartAttempt(DateTime.UtcNow);
        if (!await SaveUnlessRemovedAsync(dictationId, cancellationToken)) return;

        var audioKey = dictation.AudioStorageKey;
        var vocabulary = await VocabularyAsync(clinicId.Value, dictationId, cancellationToken);
        string heard;
        try
        {
            await using var audio = await _fileStorage.DownloadAsync(audioKey, cancellationToken);
            heard = await _transcriber.TranscribeAsync(
                audio, FileNameFor(dictation), dictation.AudioContentType, vocabulary, cancellationToken);
        }
        // The object store's own exceptions too: anything but a shutdown counts the attempt instead of stranding the row.
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "Dictation {DictationId}: attempt {Attempt} failed", dictationId, dictation.AttemptCount);
            if (dictation.AttemptCount >= SeanceDictation.MaxAttempts)
            {
                dictation.Fail(DictationRefusals.WorkerFailedCode);
                if (!await SaveUnlessRemovedAsync(dictationId, cancellationToken)) return;
                await DeleteAudioAsync(audioKey, dictationId);
                await NotifyAsync(clinicId.Value);
            }
            else
            {
                dictation.Requeue();
                await SaveUnlessRemovedAsync(dictationId, cancellationToken);
            }

            return;
        }

        var text = DictationText.Normalize(heard);
        if (text.Length == 0)
        {
            dictation.Fail(DictationRefusals.NothingHeardCode);
        }
        else
        {
            dictation.Complete(text);
        }

        if (!await SaveUnlessRemovedAsync(dictationId, cancellationToken)) return;
        await DeleteAudioAsync(audioKey, dictationId);
        await NotifyAsync(clinicId.Value);
    }

    /// <summary>
    /// The cabinet's act and drug names, the words « Remplir la fiche » reads the text against (`fiche-from-text`
    /// Part 3). A failed read costs the priming only, never the dictation: null leaves the installation's prompt.
    /// </summary>
    private async Task<string?> VocabularyAsync(Guid clinicId, Guid dictationId, CancellationToken cancellationToken)
    {
        try
        {
            var words = await FicheReadingRequest.LoadVocabularyAsync(_procedureTypes, _medications, clinicId, cancellationToken);
            return DictationVocabulary.Prompt(words.Acts.Select(a => a.Name), words.Drugs.Select(d => d.BrandName));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Dictation {DictationId}: the cabinet's words could not be read; the default prompt is used", dictationId);
            return null;
        }
    }

    /// <summary>False when the row changed under the job — the dentist removed it — and nothing was written.</summary>
    private async Task<bool> SaveUnlessRemovedAsync(Guid dictationId, CancellationToken cancellationToken)
    {
        try
        {
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (ConflictException)
        {
            _logger.LogInformation("Dictation {DictationId} changed while being written out; the job stops", dictationId);
            return false;
        }
    }

    private static string FileNameFor(SeanceDictation dictation) => dictation.AudioContentType switch
    {
        "audio/ogg" => "dictee.ogg",
        "audio/mp4" => "dictee.m4a",
        _ => "dictee.webm",
    };

    /// <summary>After the save, never before: a failed save keeps the audio so the next attempt still has it.</summary>
    private async Task DeleteAudioAsync(string key, Guid dictationId)
    {
        try
        {
            await _fileStorage.DeleteAsync(key, CancellationToken.None);
        }
        catch (Exception ex)
        {
            // The sweep's purge deletes any audio a row still names; a row no longer naming it leaves an orphan the
            // cabinet's own prefix sweep removes with the cabinet. Logged, never thrown — the dictation is done.
            _logger.LogWarning(ex, "Dictation {DictationId}: the audio could not be deleted", dictationId);
        }
    }

    private Task NotifyAsync(Guid clinicId) =>
        _realtime.NotifyEntityChangedAsync(
            clinicId, RealtimeResourceResolver.Resolve(typeof(MarkDictationUsedCommand))!, CancellationToken.None);
}
