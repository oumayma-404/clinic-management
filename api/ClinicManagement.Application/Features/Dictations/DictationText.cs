using System.Text.RegularExpressions;

namespace ClinicManagement.Application.Features.Dictations;

/// <summary>
/// Turns what the speech model heard into the lines a fiche's « Notes de séance » holds — one sentence per line.
///
/// <para>⚠️ <b>It never rewrites clinical content.</b> It trims, splits on sentence ends, and drops two things that are
/// not the dentist's words: the model's own markers (<c>[BLANK_AUDIO]</c>, <c>[Musique]</c>) and a short, closed list
/// of the subtitle credits Whisper models invent on silence. Anything else passes through as heard, and the dentist
/// reads every line before it reaches the record.</para>
/// </summary>
public static partial class DictationText
{
    /// <summary>
    /// Phrases a Whisper model emits on silence because its French training data was subtitled video. Matched
    /// case-insensitively against a whole sentence; a sentence that merely contains a dental word is never dropped.
    /// </summary>
    private static readonly string[] SilencePhrases =
    {
        "sous-titres réalisés par",
        "sous-titrage st'",
        "sous-titrage société radio-canada",
        "amara.org",
        "merci d'avoir regardé",
        "merci de votre attention",
        "abonnez-vous",
    };

    [GeneratedRegex(@"\[[^\]]*\]|\(\s*(?:musique|rires|silence|applaudissements)\s*\)", RegexOptions.IgnoreCase)]
    private static partial Regex Markers();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    // A sentence ends at . ! ? or … followed by a space. « Dent 3.6 » keeps its dot: no space follows it.
    [GeneratedRegex(@"(?<=[.!?…])\s+")]
    private static partial Regex SentenceBreak();

    public static IReadOnlyList<string> ToLines(string? heard)
    {
        if (string.IsNullOrWhiteSpace(heard)) return Array.Empty<string>();

        var text = Markers().Replace(heard, " ");
        text = Whitespace().Replace(text, " ").Trim();
        if (text.Length == 0) return Array.Empty<string>();

        return SentenceBreak().Split(text)
            .Select(sentence => sentence.Trim())
            .Where(sentence => sentence.Length > 0 && !IsSilencePhrase(sentence))
            .ToList();
    }

    /// <summary>The lines joined for storage on the dictation row; empty when nothing usable was heard.</summary>
    public static string Normalize(string? heard) => string.Join('\n', ToLines(heard));

    /// <summary>The stored text split back into lines.</summary>
    public static IReadOnlyList<string> Split(string? stored) =>
        string.IsNullOrEmpty(stored)
            ? Array.Empty<string>()
            : stored.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    private static bool IsSilencePhrase(string sentence) =>
        SilencePhrases.Any(phrase => sentence.Contains(phrase, StringComparison.OrdinalIgnoreCase))
        || sentence.Trim('.', '!', '?', '…', ' ').Length == 0;
}
