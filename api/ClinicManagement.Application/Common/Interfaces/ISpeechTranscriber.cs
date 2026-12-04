namespace ClinicManagement.Application.Common.Interfaces;

/// <summary>
/// Writes a dictation's audio out as text (« Dictée de séance »). The implementation talks to the speech worker this
/// deployment runs itself — a free model on our own server, never an outside company (owner's decision, 2026-11-18).
/// </summary>
public interface ISpeechTranscriber
{
    /// <summary>
    /// The raw text the model heard. Throws <see cref="SpeechWorkerException"/> when the worker cannot answer.
    /// <paramref name="vocabulary"/> is the cabinet's own words to prime the model with
    /// (<c>DictationVocabulary.Prompt</c>); null leaves the installation's prompt.
    /// </summary>
    Task<string> TranscribeAsync(
        Stream audio, string fileName, string contentType, string? vocabulary, CancellationToken cancellationToken);
}

/// <summary>Whether this installation can take a dictation at all, and whether its worker answers right now.</summary>
public interface IDictationAvailability
{
    /// <summary>
    /// A worker address is configured. False on an install that has no speech worker (the LAN install today): the
    /// « Dicter » button is then not drawn, rather than drawn and refusing.
    /// </summary>
    bool IsConfigured { get; }

    /// <summary>The worker answers. Cached for a few seconds; never throws.</summary>
    Task<bool> IsReachableAsync(CancellationToken cancellationToken);
}

/// <summary>The speech worker could not be reached, or answered with an error. Retried by the job, never shown raw.</summary>
public sealed class SpeechWorkerException : Exception
{
    public SpeechWorkerException(string message, Exception? inner = null) : base(message, inner) { }
}
