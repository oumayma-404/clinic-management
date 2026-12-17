using System.Text;

namespace ClinicManagement.Application.Features.Dictations;

/// <summary>
/// The words the speech model is primed with for one cabinet: its own act names, then its drug names
/// (`fiche-from-text` Part 3). A prompt is context, not an instruction — it makes « Augmentin » or « inlay-core » the
/// likelier spelling of what was heard, and the fiche's reader then matches those words against the same catalogue.
///
/// <para>⚠️ <b>Only catalogue names, never a patient.</b> The prompt travels with the audio to this deployment's own
/// worker; nothing about the person dictated about belongs in it.</para>
/// </summary>
public static class DictationVocabulary
{
    /// <summary>
    /// Whisper keeps at most 224 prompt tokens and drops the FIRST ones past that. 560 characters stays under ~200
    /// tokens of accented French, so the lead and the acts are never the part cut.
    /// </summary>
    public const int MaxChars = 560;

    /// <summary>The acts' share — the words a fiche is filled from. The drugs take what is left.</summary>
    public const int ActChars = 360;

    public const string Lead = "Séance dentaire.";

    /// <summary>« Séance dentaire. Détartrage, …, Augmentin, … » — or null when the cabinet has no names to give.</summary>
    public static string? Prompt(IEnumerable<string> actNames, IEnumerable<string> drugNames)
    {
        var prompt = new StringBuilder(Lead);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var added = 0;

        Append(actNames, ActChars);
        Append(drugNames, MaxChars);
        if (added == 0) return null;

        prompt.Append('.');
        return prompt.ToString();

        void Append(IEnumerable<string> names, int budget)
        {
            foreach (var raw in names)
            {
                var name = string.Join(' ', (raw ?? string.Empty).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
                if (name.Length == 0 || seen.Contains(name)) continue;

                var piece = (added == 0 ? " " : ", ") + name;
                // + 1 for the closing full stop. A name too long for what is left is skipped: a shorter one may fit.
                if (prompt.Length + piece.Length + 1 > budget) continue;

                prompt.Append(piece);
                seen.Add(name);
                added++;
            }
        }
    }
}
