namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Reads a séance written or dictated in French into the fiche's fields: acts with their teeth, médicaments with
/// their posology, examens, notes. Pure — no I/O, no model — so the corpus tests pin every rule without a database.
///
/// <para>⚠️ It never invents. An act or a drug is only ever one of the clinic's own (<see cref="FicheVocabulary"/>),
/// a tie between two acts is not a guess (the words go to the notes and the doctor picks), and every word it could
/// not place is kept, in the doctor's own spelling, in a note.</para>
/// <para>⚠️ Work to come is not work done. A clause carrying a plan (« revoir », « à prévoir », « dans 15 jours »)
/// is a note even when it names an act, because an act on the fiche becomes a fee.</para>
/// <para>⚠️ A drug named beside a warning (« allergie », « contre-indiqué », « sous Kardégic », « arrêter ») is
/// never a prescription line: an allergy read as an ordonnance is the one mistake here that could hurt somebody.</para>
/// </summary>
public static class FicheTextReader
{
    /// <summary>The longest text read at once: a séance, not a dossier.</summary>
    public const int MaxLength = 2000;

    /// <param name="seanceDay">The fiche's own day: work written beside another date was not done at this séance.</param>
    public static FicheTextReading Read(string text, FicheVocabulary vocabulary, DateOnly seanceDay)
    {
        ArgumentNullException.ThrowIfNull(text);
        ArgumentNullException.ThrowIfNull(vocabulary);
        return new FicheTextRun(text, new FicheVocabularyIndex(vocabulary), seanceDay).Read();
    }

    /// <summary>The same word, or its plural: how markers and known words are compared — never fuzzily.</summary>
    internal static bool SameWord(string a, string b) =>
        a == b || (a.Length >= 4 && b.Length >= 4 && a.TrimEnd('s') == b.TrimEnd('s'));
}
