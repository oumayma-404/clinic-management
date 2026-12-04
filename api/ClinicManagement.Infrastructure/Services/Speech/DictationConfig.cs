using Microsoft.Extensions.Configuration;

namespace ClinicManagement.Infrastructure.Services.Speech;

/// <summary>
/// The <c>Dictation</c> section: where this deployment's own speech worker listens, and how to ask it.
///
/// <para>⚠️ <b>An unset <c>WorkerUrl</c> means « no dictation on this installation »</b>, not an error: the LAN install
/// runs no worker today, and the button is then not drawn. Every value is parsed by hand — <c>GetValue&lt;T&gt;</c>
/// throws on a typo, and a typo here must cost dictation, never the API's startup.</para>
/// </summary>
public static class DictationConfig
{
    public const string Section = "Dictation";

    /// <summary>
    /// Nudges Whisper toward dental vocabulary and the note-taking register. A prompt is context, not an instruction:
    /// the model may still write what it heard, which is the point.
    /// </summary>
    public const string DefaultPrompt =
        "Notes de séance dentaire. Dent 36, carie distale, pulpite, coiffage pulpaire au MTA, obturation composite, "
        + "détartrage, extraction, couronne céramique, inlay-core, traitement canalaire, radiographie rétro-alvéolaire.";

    public static Uri? WorkerUrl(IConfiguration configuration) =>
        Uri.TryCreate(configuration[$"{Section}:WorkerUrl"], UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            ? uri
            : null;

    /// <summary>The language the model is told to expect. « fr » for French dictation; « ar » for the Tunisian fine-tunes.</summary>
    public static string Language(IConfiguration configuration) =>
        NonBlank(configuration[$"{Section}:Language"]) ?? "fr";

    public static string InferencePath(IConfiguration configuration) =>
        NonBlank(configuration[$"{Section}:InferencePath"]) ?? "/inference";

    /// <summary>
    /// An operator's <c>Dictation:Prompt</c> wins (a deliberate choice; an empty value sends none); else the cabinet's
    /// own act and drug names; else <see cref="DefaultPrompt"/>.
    /// </summary>
    public static string Prompt(IConfiguration configuration, string? cabinetVocabulary = null) =>
        configuration[$"{Section}:Prompt"] is { } configured ? configured.Trim()
        : !string.IsNullOrWhiteSpace(cabinetVocabulary) ? cabinetVocabulary.Trim()
        : DefaultPrompt;

    /// <summary>
    /// How long one transcription may take. A three-minute dictation on two processor cores can take several minutes;
    /// past this the attempt is counted as failed and the sweep retries it.
    /// </summary>
    public static TimeSpan Timeout(IConfiguration configuration) =>
        int.TryParse(configuration[$"{Section}:TimeoutSeconds"], out var seconds) && seconds is >= 10 and <= 3600
            ? TimeSpan.FromSeconds(seconds)
            : TimeSpan.FromMinutes(10);

    private static string? NonBlank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
