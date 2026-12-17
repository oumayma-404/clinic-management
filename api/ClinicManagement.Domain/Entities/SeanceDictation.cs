using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.Entities;

/// <summary>
/// One « Dictée de séance »: the dentist's spoken notes, from the stored audio to the draft the fiche offers.
///
/// <para>⚠️ <b>Working data, not the clinical record.</b> What the dentist accepts is copied into
/// <c>DentalRecord.Notes</c> by the dentist's own save; this row only carries the draft until then. It is therefore
/// excluded from the cabinet archive and from the PC de secours, and its text is purged after a week.</para>
///
/// <para>⚠️ <b>The draft is never written into the fiche by the system.</b> A job writing <c>DentalRecord.Notes</c>
/// would age the token of the fiche the dentist has open, and their next save would be refused with « modifié par
/// quelqu'un d'autre » — the <c>AppointmentProgressJob</c> trap. So the job writes here and nowhere else.</para>
/// </summary>
public class SeanceDictation : Entity<Guid>, IAuditable
{
    /// <summary>A dictation longer than this is refused before it is stored. Three minutes is a dictation, not a consultation.</summary>
    public const int MaxDurationSeconds = 180;

    /// <summary>How many times the worker may be tried before the dictation is given up as failed.</summary>
    public const int MaxAttempts = 3;

    /// <summary>How long a draft stays on offer; past it the sweep purges its text and any audio left.</summary>
    public static readonly TimeSpan KeptFor = TimeSpan.FromDays(7);

    public const int FailureCodeLength = 64;
    public const int ContentTypeLength = 100;

    public Guid ClinicId { get; private set; }
    public Guid PatientId { get; private set; }
    public DictationStatus Status { get; private set; }

    /// <summary>Where the audio waits in the object store. Null once it has been written out, failed or purged.</summary>
    public string? AudioStorageKey { get; private set; }

    public string AudioContentType { get; private set; } = string.Empty;

    /// <summary>What the browser measured. Bounded by <see cref="MaxDurationSeconds"/>.</summary>
    public int DurationSeconds { get; private set; }

    /// <summary>The written-out lines joined by <c>'\n'</c>; null until ready, and again once purged.</summary>
    public string? Text { get; private set; }

    /// <summary>A refusal code from <c>DictationRefusals</c> when <see cref="Status"/> is <see cref="DictationStatus.Failed"/>.</summary>
    public string? FailureCode { get; private set; }

    public int AttemptCount { get; private set; }
    public DateTime CreatedAt { get; private set; }

    /// <summary>When the job last took it — what the sweep reads to find a worker that died mid-job.</summary>
    public DateTime? AttemptStartedAt { get; private set; }

    private SeanceDictation() { }

    public static SeanceDictation Create(
        Guid clinicId, Guid patientId, string audioStorageKey, string audioContentType, int durationSeconds, DateTime nowUtc)
    {
        if (clinicId == Guid.Empty) throw new ArgumentException("A dictation belongs to a clinic.", nameof(clinicId));
        if (patientId == Guid.Empty) throw new ArgumentException("A dictation belongs to a patient.", nameof(patientId));
        if (string.IsNullOrWhiteSpace(audioStorageKey)) throw new ArgumentException("The audio must be stored first.", nameof(audioStorageKey));
        if (durationSeconds < 0 || durationSeconds > MaxDurationSeconds)
            throw new ArgumentOutOfRangeException(nameof(durationSeconds));

        return new SeanceDictation
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            PatientId = patientId,
            Status = DictationStatus.Queued,
            AudioStorageKey = audioStorageKey,
            AudioContentType = audioContentType,
            DurationSeconds = durationSeconds,
            CreatedAt = nowUtc,
        };
    }

    /// <summary>Whether the job may work on it: still waiting, or taken by a worker that never answered.</summary>
    public bool AwaitsTranscription => Status is DictationStatus.Queued or DictationStatus.Transcribing;

    /// <summary>The job takes it. Counts the attempt so a dictation the worker cannot read is eventually given up.</summary>
    public void StartAttempt(DateTime nowUtc)
    {
        if (!AwaitsTranscription)
            throw new InvalidOperationException($"A dictation in status {Status} cannot be transcribed.");
        Status = DictationStatus.Transcribing;
        AttemptCount++;
        AttemptStartedAt = nowUtc;
    }

    /// <summary>The worker failed this attempt and attempts remain: back in the queue for the sweep to resend.</summary>
    public void Requeue()
    {
        if (Status != DictationStatus.Transcribing)
            throw new InvalidOperationException($"A dictation in status {Status} cannot be requeued.");
        Status = DictationStatus.Queued;
    }

    /// <summary>Written out. The audio's work is done, so its key is dropped here and the blob deleted by the caller.</summary>
    public void Complete(string text)
    {
        if (Status != DictationStatus.Transcribing)
            throw new InvalidOperationException($"A dictation in status {Status} cannot be completed.");
        if (string.IsNullOrWhiteSpace(text))
            throw new ArgumentException("An empty dictation is a failure, not a draft.", nameof(text));
        Status = DictationStatus.Ready;
        Text = text;
        FailureCode = null;
        AudioStorageKey = null;
    }

    public void Fail(string code)
    {
        if (!AwaitsTranscription)
            throw new InvalidOperationException($"A dictation in status {Status} cannot fail.");
        Status = DictationStatus.Failed;
        FailureCode = code.Length > FailureCodeLength ? code[..FailureCodeLength] : code;
        AudioStorageKey = null;
    }

    /// <summary>The dentist added it to a fiche and saved. Idempotent: a retried call changes nothing.</summary>
    public void MarkUsed()
    {
        if (Status == DictationStatus.Used) return;
        if (Status != DictationStatus.Ready)
            throw new InvalidOperationException($"A dictation in status {Status} cannot be marked used.");
        Status = DictationStatus.Used;
    }

    /// <summary>
    /// « Ignorer » / « Retirer ». A dictation still waiting for the worker can be removed too, or a worker that is down
    /// leaves it on the patient with nothing to do. Its audio key is dropped; the caller deletes the blob. Idempotent.
    /// </summary>
    public void Discard()
    {
        if (Status == DictationStatus.Discarded) return;
        if (!AwaitsTranscription && Status is not (DictationStatus.Ready or DictationStatus.Failed))
            throw new InvalidOperationException($"A dictation in status {Status} cannot be discarded.");
        Status = DictationStatus.Discarded;
        AudioStorageKey = null;
    }

    /// <summary>Past its week: the text and any audio left behind are dropped, the row's metadata stays.</summary>
    public void Purge()
    {
        Text = null;
        AudioStorageKey = null;
    }
}
