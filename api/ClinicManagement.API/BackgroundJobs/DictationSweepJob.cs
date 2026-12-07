using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Dictations;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Services.Speech;
using Hangfire;

namespace ClinicManagement.API.BackgroundJobs;

/// <summary>
/// The safety net under « Dictée de séance »: resends a dictation whose enqueue was lost or whose worker died
/// mid-job, gives one up after <see cref="SeanceDictation.MaxAttempts"/>, and purges a week-old dictation's text
/// and any audio it still names.
///
/// <para>⚠️ The dictation row is the queue of record, not Hangfire: the controller enqueues after the commit, and a
/// process killed between the two would otherwise leave a dentist's dictation waiting for ever.</para>
/// </summary>
public class DictationSweepJob
{
    /// <summary>
    /// A queued dictation older than this, while nothing is being written out, was not picked up: its enqueue was
    /// lost, or it was requeued. While one is being written out, the queued ones are a backlog and are left alone.
    /// </summary>
    public static readonly TimeSpan QueuedResendAfter = TimeSpan.FromMinutes(2);

    /// <summary>Past the worker's configured timeout and this margin, an attempt died with its process.</summary>
    public static readonly TimeSpan TakenMargin = TimeSpan.FromMinutes(5);

    private const int BatchSize = 100;

    private readonly ISeanceDictationRepository _dictations;
    private readonly IFileStorage _fileStorage;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IBackgroundJobClient _jobs;
    private readonly IAuditActorProvider _auditActor;
    private readonly ITenantScope _tenantScope;
    private readonly IConfiguration _configuration;
    private readonly ILogger<DictationSweepJob> _logger;

    public DictationSweepJob(
        ISeanceDictationRepository dictations,
        IFileStorage fileStorage,
        IUnitOfWork unitOfWork,
        IBackgroundJobClient jobs,
        IAuditActorProvider auditActor,
        ITenantScope tenantScope,
        IConfiguration configuration,
        ILogger<DictationSweepJob> logger)
    {
        _dictations = dictations;
        _fileStorage = fileStorage;
        _unitOfWork = unitOfWork;
        _jobs = jobs;
        _auditActor = auditActor;
        _tenantScope = tenantScope;
        _configuration = configuration;
        _logger = logger;
    }

    /// <summary>How long an attempt may legitimately run: the worker's own timeout, plus a margin.</summary>
    public static TimeSpan TakenResendAfter(IConfiguration configuration) =>
        DictationConfig.Timeout(configuration) + TakenMargin;

    [DisableConcurrentExecution(timeoutInSeconds: 300)]
    [AutomaticRetry(Attempts = 1)]
    public Task Sweep() => SweepAsync(DateTime.UtcNow, CancellationToken.None);

    public async Task SweepAsync(DateTime nowUtc, CancellationToken cancellationToken)
    {
        _auditActor.RunAs(nameof(DictationSweepJob));
        _tenantScope.UseSystemWide("DictationSweepJob resends and purges dictations across every cabinet");

        var takenBefore = nowUtc - TakenResendAfter(_configuration);
        var busy = await _dictations.IsAnyBeingTranscribedAsync(takenBefore, cancellationToken);
        var stalled = await _dictations.GetStalledAsync(
            busy ? null : nowUtc - QueuedResendAfter, takenBefore, BatchSize, cancellationToken);

        var givenUp = new List<string>();
        foreach (var dictation in stalled)
        {
            if (dictation.AttemptCount >= SeanceDictation.MaxAttempts)
            {
                if (dictation.AudioStorageKey is { } key) givenUp.Add(key);
                dictation.Fail(DictationRefusals.WorkerFailedCode);
            }
            else
            {
                var id = dictation.Id;
                _jobs.Enqueue<DictationTranscriptionJob>(job => job.TranscribeAsync(id, CancellationToken.None));
            }
        }

        var purgeable = await _dictations.GetPurgeableAsync(nowUtc - SeanceDictation.KeptFor, BatchSize, cancellationToken);
        var purgedAudio = new List<string>();
        foreach (var dictation in purgeable)
        {
            if (dictation.AwaitsTranscription) dictation.Fail(DictationRefusals.WorkerFailedCode);
            if (dictation.AudioStorageKey is { } key) purgedAudio.Add(key);
            dictation.Purge();
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        // Blobs after the save: a failed save keeps the rows naming them, and the next sweep tries again.
        foreach (var key in givenUp.Concat(purgedAudio))
        {
            try { await _fileStorage.DeleteAsync(key, cancellationToken); }
            catch (Exception ex) { _logger.LogWarning(ex, "A dictation's audio could not be deleted"); }
        }

        if (stalled.Count > 0 || purgeable.Count > 0)
        {
            _logger.LogInformation(
                "Dictation sweep: {Resent} resent, {GivenUp} given up, {Purged} purged",
                stalled.Count - givenUp.Count, givenUp.Count, purgeable.Count);
        }
    }
}
