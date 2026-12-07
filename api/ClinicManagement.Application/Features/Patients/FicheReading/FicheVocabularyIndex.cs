using System.Globalization;

namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>An act's name cut into folded words, with the ones that make it a specialisation, and its séances.</summary>
internal sealed record PreparedAct(VocabularyAct Act, string[] Words, HashSet<string> Qualifiers)
{
    /// <summary>The steps whose name says more than the act's own name: « Bilan pré-implantaire », never
    /// « Gingivectomie » for the act « Gingivectomie » — naming the act is not naming a séance.</summary>
    public IReadOnlyList<PreparedStep> Steps { get; init; } = Array.Empty<PreparedStep>();
}

/// <summary>
/// One step of an act, as the words to find in the text: folded, little words dropped, an ordinal written as
/// « #N » (« 1er », « premier » → « #1 ») so « surfaçage du premier quadrant » finds « Surfaçage 1er quadrant ».
/// </summary>
internal sealed record PreparedStep(int Rank, string Label, string[] Units)
{
    /// <summary>The whole name, then each part of it said alone — « retrait du drain » for « Contrôle et retrait du
    /// drain » — when that part is at least two words and says more than the act's own name.</summary>
    public IReadOnlyList<string[]> Alternatives { get; init; } = Array.Empty<string[]>();

    public static IReadOnlyList<string[]> AlternativesOf(string label, string[] units, string[] actWords)
    {
        var alternatives = new List<string[]> { units };
        foreach (var part in System.Text.RegularExpressions.Regex.Split(label, @"\s*\+\s*|\s+et\s+"))
        {
            var partUnits = UnitsOf(part);
            if (partUnits.Length >= 2 && !partUnits.SequenceEqual(units)
                && partUnits.Any(u => !actWords.Any(w => FicheTextReader.SameWord(u, w))))
            {
                alternatives.Add(partUnits);
            }
        }

        return alternatives;
    }

    public static string[] UnitsOf(string label)
    {
        var tokens = FicheText.Tokenize(label);
        var units = new List<string>();
        for (var i = 0; i < tokens.Count; i++)
        {
            var token = tokens[i];
            if (token.IsNumber && i + 1 < tokens.Count && tokens[i + 1].IsWord
                && FicheLexicon.OrdinalSuffixes.Contains(tokens[i + 1].Text) && token.Value > 0)
            {
                units.Add("#" + token.Value.ToString(CultureInfo.InvariantCulture));
                i++;
            }
            else if (token.IsWord && FicheLexicon.SeanceOrdinals.TryGetValue(token.Text, out var rank))
            {
                units.Add("#" + rank.ToString(CultureInfo.InvariantCulture));
            }
            else if (token.IsWord && token.Text.Length > 1 && !FicheLexicon.StopWords.Contains(token.Text))
            {
                units.Add(token.Text);
            }
            else if (token.IsNumber)
            {
                units.Add(token.Text);
            }
        }

        return units.ToArray();
    }
}

/// <summary>A strength as a comparable amount: milligrams, or (M)UI for the drugs dosed that way.</summary>
internal readonly record struct DrugStrength(double Amount, string Unit)
{
    public bool SameAs(DrugStrength other) => Unit == other.Unit && Math.Abs(Amount - other.Amount) < 1e-6;

    /// <summary>The first « number unit » of a catalogue strength: « 500 mg/62,5 mg » is 500 mg.</summary>
    public static DrugStrength? Parse(string strength)
    {
        var tokens = FicheText.Tokenize(strength);
        for (var i = 0; i + 1 < tokens.Count; i++)
        {
            if (tokens[i].IsNumber && tokens[i + 1].IsWord && From(ValueOf(tokens[i]), tokens[i + 1].Text) is { } found)
            {
                return found;
            }
        }

        return null;
    }

    public static DrugStrength? From(double amount, string unit) => unit switch
    {
        "mg" => new DrugStrength(amount, "mg"),
        "g" or "gr" or "gramme" or "grammes" => new DrugStrength(amount * 1000, "mg"),
        "ug" or "mcg" => new DrugStrength(amount / 1000, "mg"),
        "mui" => new DrugStrength(amount, "mui"),
        "ui" => new DrugStrength(amount, "ui"),
        _ => null,
    };

    public static double ValueOf(FicheToken number) =>
        number.Value >= 0
            ? number.Value
            : double.Parse(number.Text, NumberStyles.Float, CultureInfo.InvariantCulture);
}

internal sealed record PreparedDrug(
    VocabularyDrug Drug,
    string[] BrandWords,
    string[][] DciWords,
    HashSet<string> DciKeys,
    string FormFolded,
    DrugStrength? Strength);

/// <summary>Which acts one written word can stand for, and how strongly.</summary>
internal sealed class ActWordMatch
{
    public static readonly ActWordMatch None = new();

    /// <summary>Per act: 1 when a strong word of its name was matched, 0.5 when only a weak one.</summary>
    public Dictionary<PreparedAct, double> Weights { get; } = new();

    /// <summary>Per act: the words of its name this word matched (for the qualifier tie-break).</summary>
    public Dictionary<PreparedAct, HashSet<string>> Matched { get; } = new();

    public bool IsStrong => Weights.Values.Any(w => w >= 1);

    /// <summary>The word was read as a slip for an act's word, not as that word.</summary>
    public bool Fuzzy { get; private set; }

    public ActWordMatch AsFuzzy()
    {
        Fuzzy = true;
        return this;
    }

    public IEnumerable<PreparedAct> StrongActs => Weights.Where(kv => kv.Value >= 1).Select(kv => kv.Key);

    public void Add(PreparedAct act, string nameWord)
    {
        var weight = IsWeak(nameWord) ? 0.5 : 1;
        Weights[act] = Math.Max(Weights.GetValueOrDefault(act), weight);
        if (!Matched.TryGetValue(act, out var words))
        {
            Matched[act] = words = new HashSet<string>(StringComparer.Ordinal);
        }

        words.Add(nameWord);
    }

    public static bool IsWeak(string nameWord) =>
        FicheLexicon.WeakWords.Contains(nameWord) || FicheLexicon.NoiseWords.Contains(nameWord);
}

/// <summary>The clinic's vocabulary, folded once per read.</summary>
internal sealed class FicheVocabularyIndex
{
    public IReadOnlyList<PreparedAct> Acts { get; }
    public IReadOnlyList<PreparedDrug> Drugs { get; }

    /// <summary>
    /// « collage », « réobturation »: the first word of a step's name when no other step and no act name has it — so
    /// that word alone says the séance. Keyed without a final « s ».
    /// </summary>
    public IReadOnlyDictionary<string, (PreparedAct Act, PreparedStep Step)> StepHeads { get; }

    private readonly Dictionary<string, ActWordMatch> _wordCache = new(StringComparer.Ordinal);

    public FicheVocabularyIndex(FicheVocabulary vocabulary)
    {
        Acts = vocabulary.Acts
            .Select(a =>
            {
                var words = Words(a.Name).Where(w => !FicheLexicon.StopWords.Contains(w) && w.Length > 1).Distinct().ToArray();
                var steps = (a.Steps ?? Array.Empty<string>())
                    .Select((label, i) =>
                    {
                        var units = PreparedStep.UnitsOf(label);
                        return new PreparedStep(i + 1, label, units)
                        {
                            Alternatives = PreparedStep.AlternativesOf(label, units, words),
                        };
                    })
                    .Where(step => step.Units.Length > 0
                                   && step.Units.Any(u => !words.Any(w => FicheTextReader.SameWord(u, w))))
                    .ToList();
                return new PreparedAct(a, words,
                    new HashSet<string>(words.Where(FicheLexicon.Qualifiers.Contains), StringComparer.Ordinal))
                {
                    Steps = steps,
                };
            })
            .Where(a => a.Words.Length > 0)
            .ToList();

        StepHeads = Acts
            .SelectMany(act => act.Steps.Select(step => (Act: act, Step: step)))
            .Where(s => s.Step.Units[0].Length >= 5 && s.Step.Units[0][0] != '#'
                        && !FicheLexicon.GenericStepWords.Contains(s.Step.Units[0]))
            .GroupBy(s => s.Step.Units[0].TrimEnd('s'), StringComparer.Ordinal)
            .Where(g => g.Count() == 1 && !Acts.Any(a => a.Words.Any(w => FicheTextReader.SameWord(w, g.Key)))
                        && !Acts.Any(a => a.Steps.Any(st => st.Units.Skip(1).Any(u => FicheTextReader.SameWord(u, g.Key)))))
            .ToDictionary(g => g.Key, g => g.Single(), StringComparer.Ordinal);

        Drugs = vocabulary.Drugs
            .Select(d =>
            {
                var dciWords = d.Dcis.Select(dci => Words(dci).ToArray()).Where(w => w.Length > 0).ToArray();
                return new PreparedDrug(
                    d,
                    Words(d.BrandName).ToArray(),
                    dciWords,
                    new HashSet<string>(dciWords.Select(w => string.Join(' ', w)), StringComparer.Ordinal),
                    FicheText.Fold(d.Form),
                    DrugStrength.Parse(d.Strength));
            })
            .Where(d => d.BrandWords.Length > 0 || d.DciWords.Length > 0)
            .ToList();
    }

    private static IEnumerable<string> Words(string value) =>
        FicheText.Tokenize(value).Where(t => t.IsWord).Select(t => t.Text);

    /// <summary>
    /// The acts one written word stands for, directly or through a synonym. Cached per word.
    ///
    /// <para>⚠️ A word that IS a word of the vocabulary is only ever itself: « retraitement » is the act of that name,
    /// never a slip for « traitement ». Fuzzy matching is for a word nothing recognises, and even then never for a
    /// word the lexicon knows: « préparation » is not « réparation ».</para>
    /// </summary>
    public ActWordMatch MatchWord(string word)
    {
        if (_wordCache.TryGetValue(word, out var cached))
        {
            return cached;
        }

        var match = ActWordMatch.None;
        if (word.Length > 1 && !FicheLexicon.StopWords.Contains(word))
        {
            match = Collect(word, exact: true);
            if (match.Weights.Count == 0 && !FicheLexicon.IsKnownWord(word))
            {
                match = Collect(word, exact: false).AsFuzzy();
            }
        }

        _wordCache[word] = match.Weights.Count == 0 ? ActWordMatch.None : match;
        return _wordCache[word];
    }

    private ActWordMatch Collect(string word, bool exact)
    {
        bool Matches(string known) => exact ? FicheTextReader.SameWord(word, known) : FicheText.Like(word, known);

        var match = new ActWordMatch();
        foreach (var act in Acts)
        {
            foreach (var nameWord in act.Words)
            {
                if (Matches(nameWord))
                {
                    match.Add(act, nameWord);
                }
            }
        }

        foreach (var synonym in FicheLexicon.ActSynonyms)
        {
            if (synonym.Words.Length == 1 && Matches(synonym.Words[0]))
            {
                AddCanonical(match, synonym.Canonical);
            }
        }

        return match;
    }

    /// <summary>The acts a multi-word synonym (« faux moignon ») stands for.</summary>
    public ActWordMatch MatchCanonical(string[] canonical)
    {
        var match = new ActWordMatch();
        AddCanonical(match, canonical);
        return match;
    }

    private void AddCanonical(ActWordMatch match, string[] canonical)
    {
        foreach (var act in Acts)
        {
            foreach (var nameWord in act.Words)
            {
                if (canonical.Any(c => FicheTextReader.SameWord(nameWord, c)))
                {
                    match.Add(act, nameWord);
                }
            }
        }
    }
}
