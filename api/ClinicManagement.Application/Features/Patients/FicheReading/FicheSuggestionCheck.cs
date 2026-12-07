namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// What a model's rewrite of one unread fragment may add to the fiche, once held against the doctor's own words.
/// Nothing here is applied until the doctor taps it.
/// </summary>
/// <param name="Source">The fragment, character for character as it stands in the reading's notes.</param>
/// <param name="ReplacesSource">Every word of the fragment is carried by the suggestion and the check corrected
/// nothing, so accepting it may take the note away. False keeps the note: a paraphrase never costs the doctor's words.</param>
public sealed record FicheSuggestion(
    string Source,
    IReadOnlyList<ReadAct> Acts,
    IReadOnlyList<ReadPrescriptionLine> Medications,
    bool ReplacesSource);

/// <summary>
/// « Remplir la fiche », second reading: holds a model's rewrite of a fragment against the doctor's words. The model
/// may NAME things — the act a loose phrase describes, the catalogue drug a misspelling means — and nothing else.
///
/// <para>⚠️ <b>Every fact comes from the doctor's words, never the model's.</b> A tooth, a pontique or a face is kept
/// only where <see cref="ToothTextParser"/> reads it in the fragment, « non terminé » only where the fragment says it,
/// and a médicament is the READER's line for the fragment with the one misspelled name corrected — so its strength,
/// form, posology and route are what the doctor wrote, and a dose the model added cannot survive.</para>
/// <para>⚠️ <b>The markers are read in the ORIGINAL</b> (<see cref="FicheFragmentContext"/>): a plan, money, a warning
/// or a negation keeps every act out, a drug already taken keeps every line out. A rewrite that dropped « revoir »
/// would otherwise read as work done today.</para>
/// <para>⚠️ An act is always one of the cabinet's, but nothing proves the fragment described THAT act: which is why a
/// suggestion is tapped by the doctor and never written on the fiche by itself.</para>
/// </summary>
public sealed class FicheSuggestionCheck
{
    /// <param name="Folded">How the reader compares it.</param>
    /// <param name="Spelling">The one word written back into the fragment, as the catalogue spells it.</param>
    /// <param name="Hint">What the model is shown: the whole brand, or the molecule.</param>
    private sealed record DrugName(string Folded, string Spelling, string Hint);

    private readonly FicheVocabularyIndex _index;
    private readonly DateOnly _seanceDay;

    public FicheSuggestionCheck(FicheVocabulary vocabulary, DateOnly seanceDay)
    {
        ArgumentNullException.ThrowIfNull(vocabulary);
        _index = new FicheVocabularyIndex(vocabulary);
        _seanceDay = seanceDay;
    }

    /// <summary>False for a fragment holding a plan, money, a warning or a negation: nothing could come of it.</summary>
    public bool MaySuggest(string fragment) => !Context(fragment).HoldsActs;

    /// <summary>The cabinet's drug names the fragments come close to writing: the only drugs the model is told about.</summary>
    public IReadOnlyList<string> DrugHints(IEnumerable<string> fragments, int max)
    {
        var words = fragments
            .SelectMany(FicheText.Tokenize)
            .Where(MayNameADrug)
            .Select(t => t.Text)
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var hints = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in _index.Drugs.SelectMany(NamesOf))
        {
            if (hints.Count >= max)
            {
                break;
            }

            if (words.Any(w => Near(w, name.Folded)) && seen.Add(name.Hint))
            {
                hints.Add(name.Hint);
            }
        }

        return hints;
    }

    /// <returns>Null when nothing of the rewrite survives the check.</returns>
    public FicheSuggestion? Check(string source, string rewrite)
    {
        ArgumentNullException.ThrowIfNull(source);
        ArgumentNullException.ThrowIfNull(rewrite);

        var context = Context(source);
        var reading = Read(rewrite);
        var said = ToothTextParser.Parse(source);

        // Whole: the suggestion carries the fragment, and nothing had to be corrected on the way.
        var whole = reading.Notes.Count == 0 && reading.ImportantNotes.Count == 0 && reading.Examens.Count == 0;

        var acts = new List<ReadAct>();
        if (context.HoldsActs)
        {
            whole &= reading.Acts.Count == 0;
        }
        else
        {
            // An act her own words already name is the only act the model may complete (measured: « surfaçage » → canal).
            var named = Read(source).Acts.Select(a => a.ProcedureTypeId).ToHashSet();
            foreach (var act in reading.Acts)
            {
                if (named.Count > 0 && !named.Contains(act.ProcedureTypeId))
                {
                    whole = false;
                    continue;
                }

                var (kept, exact) = KeepAct(act, said, context.Unfinished, source);
                whole &= exact;
                if (kept is not null)
                {
                    acts.Add(kept);
                }
            }
        }

        var lines = new List<ReadPrescriptionLine>();
        var renamed = new HashSet<int>();
        if (context.HoldsDrugs)
        {
            whole &= reading.Medications.Count == 0;
        }
        else
        {
            foreach (var line in reading.Medications)
            {
                var (kept, at) = KeepLine(line, source);
                if (kept is null)
                {
                    whole = false;
                    continue;
                }

                whole &= SameFacts(line, kept);
                renamed.Add(at);
                if (!lines.Any(l => l.MedicationId == kept.MedicationId && l.Name == kept.Name))
                {
                    lines.Add(kept);
                }
            }
        }

        if (acts.Count == 0 && lines.Count == 0)
        {
            return null;
        }

        whole &= said.Teeth.All(t => acts.Any(a => a.Teeth.Contains(t)))
                 && said.PonticTeeth.All(t => acts.Any(a => a.PonticTeeth.Contains(t)))
                 && (said.Surfaces ?? string.Empty).All(f => acts.Any(a => a.Surfaces?.Contains(f) == true))
                 && (!context.Unfinished || acts.Any(a => a.IsUnfinished))
                 && EveryWordCarried(source, rewrite, acts, renamed, lines.Count > 0);

        return new FicheSuggestion(source, acts, lines, whole);
    }

    /// <summary>The act with only what the fragment itself says; null when every tooth it named was the model's.</summary>
    private static (ReadAct? Act, bool Exact) KeepAct(ReadAct act, ToothReading said, bool unfinishedSaid, string source)
    {
        var teeth = act.Teeth.Where(said.Teeth.Contains).ToList();
        if (act.Teeth.Count > 0 && teeth.Count == 0)
        {
            return (null, false);
        }

        var pontics = act.PonticTeeth.Where(t => said.PonticTeeth.Contains(t) && teeth.Contains(t)).ToList();
        var faces = act.Surfaces is null || said.Surfaces is null
            ? null
            : new string(act.Surfaces.Where(said.Surfaces.Contains).ToArray());
        if (faces is { Length: 0 })
        {
            faces = null;
        }

        var unfinished = act.IsUnfinished && unfinishedSaid;
        var exact = teeth.Count == act.Teeth.Count
                    && pontics.Count == act.PonticTeeth.Count
                    && (faces?.Length ?? 0) == (act.Surfaces?.Length ?? 0)
                    && unfinished == act.IsUnfinished;

        return (act with { Teeth = teeth, PonticTeeth = pontics, Surfaces = faces, IsUnfinished = unfinished, Evidence = source },
            exact);
    }

    /// <summary>
    /// The reader's own line for the fragment once the word the model renamed is spelled as the catalogue spells it,
    /// and the index of that word — or null when the fragment writes no word that could be that drug.
    /// </summary>
    private (ReadPrescriptionLine? Line, int At) KeepLine(ReadPrescriptionLine line, string source)
    {
        var names = NamesFor(line);
        var tokens = FicheText.Tokenize(source);
        for (var i = 0; i < tokens.Count; i++)
        {
            if (!MayNameADrug(tokens[i]))
            {
                continue;
            }

            var name = names.FirstOrDefault(n => Near(tokens[i].Text, n.Folded));
            if (name is null)
            {
                continue;
            }

            var corrected = string.Concat(source.AsSpan(0, tokens[i].Start), name.Spelling, source.AsSpan(tokens[i].End));
            var reread = Read(corrected).Medications.FirstOrDefault(l => Names(l, name.Folded));
            return reread is null ? (null, -1) : (reread with { Evidence = source }, i);
        }

        return (null, -1);
    }

    /// <summary>The model's line says nothing the doctor's does not: no entry, dose, rhythm, duration or route of its own.</summary>
    private static bool SameFacts(ReadPrescriptionLine model, ReadPrescriptionLine kept) =>
        model.MedicationId == kept.MedicationId && model.Dosage == kept.Dosage && model.Dose == kept.Dose
        && model.TimesPerDay == kept.TimesPerDay && model.Duration == kept.Duration
        && model.DurationUnit == kept.DurationUnit && model.Route == kept.Route;

    /// <summary>The catalogue names a line of the rewrite stands for: its entry's, or — a free line — its brand's.</summary>
    private List<DrugName> NamesFor(ReadPrescriptionLine line)
    {
        if (line.MedicationId is { } id)
        {
            return _index.Drugs.Where(d => d.Drug.Id == id).SelectMany(NamesOf).ToList();
        }

        var first = FicheText.Tokenize(line.Name).Where(t => t.IsWord).Select(t => t.Text).FirstOrDefault();
        return first is null
            ? new List<DrugName>()
            : _index.Drugs.SelectMany(NamesOf).Where(n => n.Folded == first).DistinctBy(n => n.Folded).ToList();
    }

    private bool Names(ReadPrescriptionLine line, string folded) => line.MedicationId is { } id
        ? _index.Drugs.Any(d => d.Drug.Id == id && NamesOf(d).Any(n => n.Folded == folded))
        : FicheText.Fold(line.Name).StartsWith(folded, StringComparison.Ordinal);

    /// <summary>A brand by its first word; a molecule only when it is one word (« acide » names nothing).</summary>
    private static IEnumerable<DrugName> NamesOf(PreparedDrug drug)
    {
        var brand = drug.Drug.BrandName;
        var brandWords = FicheText.Tokenize(brand).Where(t => t.IsWord).ToList();
        if (brandWords.Count > 0)
        {
            yield return new DrugName(brandWords[0].Text, brand[brandWords[0].Start..brandWords[0].End], brand.Trim());
        }

        foreach (var dci in drug.Drug.Dcis)
        {
            var words = FicheText.Tokenize(dci).Where(t => t.IsWord).ToList();
            if (words.Count == 1)
            {
                yield return new DrugName(words[0].Text, dci[words[0].Start..words[0].End], dci.Trim());
            }
        }
    }

    /// <summary>A word a drug's name may hide behind: none the lexicon, the teeth or the posology already own.</summary>
    private static bool MayNameADrug(FicheToken token) =>
        token.IsWord && token.Text.Length >= 3
                     && !FicheLexicon.IsKnownWord(token.Text)
                     && !ToothTextParser.AnatomyWords.Contains(token.Text)
                     && !PosologyParser.PosologyWords.Contains(token.Text);

    /// <summary>
    /// « augm », « amoxi » (cut short) or « ogmentin » (a slip or two), written for <paramref name="known"/>.
    /// <para>⚠️ The reader's own <see cref="FicheText.Like"/>, widened for drug names only — never narrower, so a word
    /// the reader would take is always taken here. The two widenings are why it is not <c>Like</c> itself: a cut-short
    /// name, and two slips from 8 letters (« ogmentin » for « augmentin », which <c>Like</c> caps at one below 10).</para>
    /// </summary>
    private static bool Near(string written, string known)
    {
        if (FicheText.Like(written, known))
        {
            return true;
        }

        if (written.Length >= 4 && known.Length > written.Length && known.StartsWith(written, StringComparison.Ordinal))
        {
            return true;
        }

        var shorter = Math.Min(written.Length, known.Length);
        var cap = shorter >= 8 ? 2 : 1;
        return shorter >= 5 && FicheText.Distance(written, known, cap) <= cap;
    }

    /// <summary>
    /// Every word of the fragment that says something is in the rewrite, is the name the check corrected, or names a
    /// kept act — so taking the note away loses nothing the doctor wrote. Little words, and the words of the teeth
    /// (held by the coverage above), are the only ones let through.
    /// </summary>
    private bool EveryWordCarried(
        string source, string rewrite, IReadOnlyList<ReadAct> acts, HashSet<int> renamed, bool anyLine)
    {
        var written = FicheText.Tokenize(rewrite).Where(t => t.IsWord).Select(t => t.Text).ToList();
        var tokens = FicheText.Tokenize(source);
        for (var i = 0; i < tokens.Count; i++)
        {
            var word = tokens[i];
            if (!word.IsWord || word.Text.Length < 3 || renamed.Contains(i)
                || FicheLexicon.StopWords.Contains(word.Text)
                || ToothTextParser.AnatomyWords.Contains(word.Text)
                || (anyLine && PosologyParser.PosologyWords.Contains(word.Text)))
            {
                continue;
            }

            if (written.Any(w => FicheText.Like(word.Text, w)))
            {
                continue;
            }

            var match = _index.MatchWord(word.Text);
            if (!acts.Any(a => match.Weights.Keys.Any(p => p.Act.Id == a.ProcedureTypeId)))
            {
                return false;
            }
        }

        return true;
    }

    private FicheFragmentContext Context(string text) => new FicheTextRun(text, _index, _seanceDay).ReadContext();

    private FicheTextReading Read(string text) => new FicheTextRun(text, _index, _seanceDay).Read();
}
