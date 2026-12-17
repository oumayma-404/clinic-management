using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Domain.Repositories;

public interface ISeanceDictationRepository
{
    Task<SeanceDictation?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default);

    /// <summary>
    /// The dictation's clinic, read <b>without</b> the tenant filter: the job has no clinic in scope until it knows
    /// which one to declare (<c>IMedicalDocumentRepository.GetOwningClinicIdAsync</c>'s shape).
    /// </summary>
    Task<Guid?> GetOwningClinicIdAsync(Guid id, CancellationToken cancellationToken = default);

    /// <summary>
    /// A patient's dictations the fiche still has something to say about — waiting, being written out, ready or
    /// failed — created on or after <paramref name="sinceUtc"/>, newest first, <c>Id</c> as the tie-break.
    /// </summary>
    Task<IReadOnlyList<SeanceDictation>> GetPendingForPatientAsync(
        Guid patientId, DateTime sinceUtc, CancellationToken cancellationToken = default);

    /// <summary>
    /// The sweep's resend list, cross-clinic: queued since before <paramref name="queuedBeforeUtc"/> (an enqueue that
    /// was lost, or a requeued attempt), or taken by the worker since before <paramref name="takenBeforeUtc"/> (a
    /// worker that died mid-job). Two thresholds because a long dictation on a busy processor legitimately takes minutes.
    /// A null <paramref name="queuedBeforeUtc"/> leaves every queued row out: they are waiting in line, not lost.
    /// </summary>
    Task<IReadOnlyList<SeanceDictation>> GetStalledAsync(
        DateTime? queuedBeforeUtc, DateTime takenBeforeUtc, int take, CancellationToken cancellationToken = default);

    /// <summary>
    /// Whether the worker is writing one out right now, cross-clinic: a row taken on or after
    /// <paramref name="takenSinceUtc"/>. While it is, the queued rows are a backlog behind it, not lost enqueues.
    /// </summary>
    Task<bool> IsAnyBeingTranscribedAsync(DateTime takenSinceUtc, CancellationToken cancellationToken = default);

    /// <summary>Created before <paramref name="olderThanUtc"/> and still holding text or audio — the sweep's purge list. Cross-clinic.</summary>
    Task<IReadOnlyList<SeanceDictation>> GetPurgeableAsync(DateTime olderThanUtc, int take, CancellationToken cancellationToken = default);

    Task AddAsync(SeanceDictation dictation, CancellationToken cancellationToken = default);
}
