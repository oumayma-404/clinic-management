namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Médicaments: a drug of the clinic's catalogue, its strength, its posology.
///
/// <para>⚠️ A line names a catalogue entry only when exactly ONE entry fits what was said — brand, strength, form and,
/// for a molecule written alone, the exact molecules. Otherwise it is a free line in the doctor's words, which the
/// ordonnance already treats as a first-class line: a guessed strength on an antibiotic is a dose nobody chose.</para>
/// <para>⚠️ A drug the patient already takes (« sous Kardégic ») is history, and a drug beside a stop (« arrêt
/// Kardégic », « pas d'AINS ») is a note: neither is ever a line.</para>
/// </summary>
internal sealed partial class FicheTextRun
{
    /// <summary>A brand, or a molecule, of the clinic's catalogue at [Start, End).</summary>
    private sealed record DrugHit(int Start, int End, IReadOnlyList<PreparedDrug> Drugs, bool ByBrand,
        IReadOnlyCollection<string> DciKeys);

    /// <summary>One drug said once: « Augmentin », « amoxicilline + acide clavulanique ».</summary>
    private sealed class DrugMention
    {
        public DrugMention(DrugHit hit)
        {
            Start = hit.Start;
            End = hit.End;
            Drugs = hit.Drugs.ToList();
            ByBrand = hit.ByBrand;
            DciKeys = new HashSet<string>(hit.DciKeys, StringComparer.Ordinal);
        }

        public int Start { get; }
        public int End { get; private set; }
        public List<PreparedDrug> Drugs { get; private set; }
        public bool ByBrand { get; private set; }
        public HashSet<string> DciKeys { get; }

        public bool Shares(DrugHit hit) => Drugs.Any(hit.Drugs.Contains);

        public void Add(DrugHit hit)
        {
            End = hit.End;
            Drugs = Drugs.Where(hit.Drugs.Contains).ToList();
            ByBrand |= hit.ByBrand;
            DciKeys.UnionWith(hit.DciKeys);
        }
    }

    private sealed record StrengthRead(DrugStrength Amount, string Text);

    private sealed record FormRead(IReadOnlyList<string> Keys, string? Text);

    /// <summary>Words that say how to take a drug: a clause made of them belongs to the drug before it.</summary>
    private static readonly HashSet<string> DrugDetailWords = new(StringComparer.Ordinal)
    {
        "si", "besoin", "douleur", "douleurs", "fievre", "repas", "jeun", "voie", "orale", "os", "max", "maximum",
        "renouveler", "renouvelable", "qsp", "matin", "midi", "soir", "coucher", "rincer", "rincage", "bain", "bains",
        "gargarisme", "gargarismes", "sucer", "croquer", "dissoudre", "avaler", "eau", "verre", "prise", "prises", "cure",
        "boite", "boites", "flacon", "flacons",
    };

    /// <summary>A form word as written → the folded word the catalogue's form must contain.</summary>
    private static readonly Dictionary<string, string> FormWords = new(StringComparer.Ordinal)
    {
        ["comprime"] = "comprime", ["comprimes"] = "comprime", ["cp"] = "comprime", ["cps"] = "comprime",
        ["cpr"] = "comprime", ["comp"] = "comprime", ["gelule"] = "gelule", ["gelules"] = "gelule",
        ["sachet"] = "sachet", ["sachets"] = "sachet", ["effervescent"] = "effervescent",
        ["effervescente"] = "effervescent", ["effervescents"] = "effervescent", ["effervescentes"] = "effervescent",
        ["orodispersible"] = "orodispersible", ["orodispersibles"] = "orodispersible", ["sirop"] = "sirop",
        ["suspension"] = "suspension", ["solution"] = "solution", ["suppositoire"] = "suppositoire",
        ["suppositoires"] = "suppositoire", ["suppo"] = "suppositoire", ["ampoule"] = "ampoule",
        ["ampoules"] = "ampoule", ["injectable"] = "injectable", ["pommade"] = "pommade", ["creme"] = "creme",
        ["collutoire"] = "collutoire", ["pastille"] = "pastille", ["pastilles"] = "pastille",
    };

    /// <summary>The form a dose names (« 2 gélules »), for when no form word is written.</summary>
    private static readonly string[] DoseForms =
    {
        "comprime", "gelule", "sachet", "bain de bouche", "suppositoire", "ampoule", "pastille",
    };

    private static readonly (string[] Words, string Route)[] Routes =
    {
        (new[] { "par", "voie", "orale" }, "par voie orale"),
        (new[] { "voie", "orale" }, "par voie orale"),
        (new[] { "per", "os" }, "par voie orale"),
        (new[] { "par", "la", "bouche" }, "par voie orale"),
        (new[] { "en", "application", "locale" }, "en application locale"),
        (new[] { "application", "locale" }, "en application locale"),
        (new[] { "voie", "locale" }, "en application locale"),
    };

    private static readonly HashSet<string> BeforeStrength = new(StringComparer.Ordinal) { "dose", "dosee", "dosage", "a", "de" };

    /// <summary>Stops that may be written AFTER the drug (« Kardégic : arrêt »); « sans » after it is posology.</summary>
    private static readonly HashSet<string> NegationAfterExcluded = new(StringComparer.Ordinal) { "sans", "pas de", "pas d" };

    /// <summary>Per token, the drug hit covering it.</summary>
    private readonly DrugHit?[] _drugHitAt;

    /// <summary>« Ordonnance : » or « Prescrire : » opens a list in which a molecule alone is a line.</summary>
    private bool _prescriptionContext;

    private DrugHit?[] FindDrugHits()
    {
        var cover = new DrugHit?[_t.Count];
        for (var i = 0; i < _t.Count; i++)
        {
            if (!_t[i].IsWord || _t[i].Text.Length < 3)
            {
                continue;
            }

            var hit = BrandAt(i) ?? DciAt(i);
            if (hit is null)
            {
                continue;
            }

            for (var k = hit.Start; k < hit.End; k++)
            {
                cover[k] = hit;
            }

            i = hit.End - 1;
        }

        return cover;
    }

    private DrugHit? BrandAt(int at)
    {
        var end = -1;
        var drugs = new List<PreparedDrug>();
        foreach (var drug in _vocabulary.Drugs.Where(d => d.BrandWords.Length > 0))
        {
            var e = MatchPhraseAt(at, _t.Count, drug.BrandWords, DrugWordLike);
            if (e < 0 || e < end)
            {
                continue;
            }

            if (e > end)
            {
                end = e;
                drugs.Clear();
            }

            drugs.Add(drug);
        }

        return drugs.Count == 0 ? null : new DrugHit(at, end, drugs, true, Array.Empty<string>());
    }

    private DrugHit? DciAt(int at)
    {
        var end = -1;
        string? key = null;
        foreach (var drug in _vocabulary.Drugs)
        {
            foreach (var dci in drug.DciWords)
            {
                var e = MatchPhraseAt(at, _t.Count, dci, DrugWordLike);
                if (e > end)
                {
                    end = e;
                    key = string.Join(' ', dci);
                }
            }
        }

        if (key is null)
        {
            return null;
        }

        var drugs = _vocabulary.Drugs.Where(d => d.DciKeys.Contains(key)).ToList();
        return new DrugHit(at, end, drugs, false, new[] { key });
    }

    /// <summary>
    /// The same word, its plural, or — for a word nothing else knows, of six letters or more — one slip, a held key
    /// aside (« doliprannne »).
    /// </summary>
    private static bool DrugWordLike(string written, string known) =>
        FicheTextReader.SameWord(written, known)
        || (written.Length >= 6 && !FicheLexicon.IsKnownWord(written)
            && (FicheText.Like(written, known) || FicheText.Like(FicheText.Squeeze(written), FicheText.Squeeze(known))));

    private List<DrugHit> DrugHitsIn(int from, int to)
    {
        var hits = new List<DrugHit>();
        for (var i = from; i < to; i++)
        {
            if (_drugHitAt[i] is { } hit && hit.Start == i && hit.End <= to && !_used[i])
            {
                hits.Add(hit);
            }
        }

        return hits;
    }

    private DrugHit? DrugHitCovering(int i) => i >= 0 && i < _drugHitAt.Length ? _drugHitAt[i] : null;

    /// <summary>« 3 fois par jour pendant 5 jours », « si douleur », « 500 mg »: a clause that only says how to take the
    /// drug of the clause before it.</summary>
    private bool AttachesToDrug(Clause clause)
    {
        var (from, to) = (clause.From, clause.To);
        if (DrugHitsIn(from, to).Count > 0 || ActHitsIn(from, to).Any(h => h.Match.IsStrong)
            || ExamenNouns(from, to).Count > 0)
        {
            return false;
        }

        for (var i = from; i < to; i++)
        {
            if (ToothTextParser.IsToothNumber(_t, i))
            {
                return false;
            }
        }

        var (slice, local) = Slice(from, to);
        var posology = PosologyParser.Read(slice, local);
        if (posology.Dose is not null || posology.TimesPerDay is not null || posology.Duration is not null)
        {
            return true;
        }

        for (var i = from; i + 1 < to; i++)
        {
            if (_t[i].IsNumber && _t[i + 1].IsWord && DrugStrength.From(1, _t[i + 1].Text) is not null)
            {
                return true;
            }
        }

        return Words(from, to).Any(DrugDetailWords.Contains);
    }

    // ── Reading a drug part ─────────────────────────────────────────────────────────────────────────────────

    private void ReadDrugPart(int from, int to, SentenceState state)
    {
        var mentions = DrugMentions(from, to);
        if (mentions.Count == 0)
        {
            AddLeftover(from, to, state);
            return;
        }

        // Where each drug's words begin: the first at the part's start, the next at its own name — or at the
        // « sous » before it, so « patient sous Kardégic » is not the previous line's posology.
        var history = mentions.Select(m => HistoryMarkerBefore(m)).ToList();
        var starts = new int[mentions.Count];
        for (var m = 0; m < mentions.Count; m++)
        {
            starts[m] = m == 0 ? from : history[m] is { } marker ? PullBack(marker, starts[m - 1]) : mentions[m].Start;
        }

        var historyEnd = -1;
        for (var m = 0; m < mentions.Count; m++)
        {
            var mention = mentions[m];
            var segFrom = starts[m];
            var segTo = m + 1 < mentions.Count ? starts[m + 1] : to;

            var chained = historyEnd >= 0 && OnlyJoiners(historyEnd, mention.Start);
            if (history[m] is not null || chained)
            {
                if (chained && state.ImportantMode)
                {
                    ExtendImportant(state, segFrom, segTo);
                }
                else
                {
                    AddImportant(state, segFrom, segTo);
                }

                historyEnd = mention.End;
                continue;
            }

            historyEnd = -1;
            if (IsNegated(mention, segFrom, segTo))
            {
                AddNote(segFrom, segTo);
                continue;
            }

            ReadLine(mention, segFrom, segTo, state);
        }
    }

    /// <summary>Hits joined only by « et », « avec », « + », « / », « - » and naming a drug in common are one drug.</summary>
    private List<DrugMention> DrugMentions(int from, int to)
    {
        var mentions = new List<DrugMention>();
        foreach (var hit in DrugHitsIn(from, to))
        {
            var last = mentions.Count > 0 ? mentions[^1] : null;
            if (last is not null && OnlyJoiners(last.End, hit.Start) && last.Shares(hit))
            {
                last.Add(hit);
                continue;
            }

            mentions.Add(new DrugMention(hit));
        }

        return mentions;
    }

    private bool OnlyJoiners(int from, int to)
    {
        for (var k = from; k < to; k++)
        {
            var token = _t[k];
            if (!(token.IsPunct && token.Text is "+" or "-" or "/" or "(" or ")" or ",")
                && !(token.IsWord && token.Text is "et" or "avec"))
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>The start of « sous », « prend », « traité par » written right before the drug, little words aside.</summary>
    private int? HistoryMarkerBefore(DrugMention mention)
    {
        var end = mention.Start;
        while (true)
        {
            foreach (var phrase in FicheLexicon.CurrentMedicationMarkers)
            {
                var start = end - phrase.Length;
                if (start >= _clause.Start && MatchPhraseAt(start, end, phrase) == end)
                {
                    return start;
                }
            }

            if (end <= _clause.Start || !_t[end - 1].IsWord || !FicheLexicon.StopWords.Contains(_t[end - 1].Text)
                || _t[end - 1].Is("et"))
            {
                return null;
            }

            end--;
        }
    }

    /// <summary>A stop written before the drug (« pas de », « sans », « arrêt »), or a stop verb after it.</summary>
    private bool IsNegated(DrugMention mention, int before, int segTo)
    {
        foreach (var span in FindPhrases(before, segTo, FicheLexicon.NegationMarkers))
        {
            if (span.End <= mention.Start)
            {
                return true;
            }

            if (span.Start >= mention.End && !NegationAfterExcluded.Contains(Key(span)))
            {
                return true;
            }
        }

        return false;
    }

    private void ReadLine(DrugMention mention, int segFrom, int segTo, SentenceState state)
    {
        var before = new bool[segTo - segFrom];
        Array.Copy(_used, segFrom, before, 0, before.Length);

        Use(mention.Start, mention.End);
        var strength = ReadStrength(mention.End, segTo);
        var (slice, local) = Slice(segFrom, segTo);
        var posology = PosologyParser.Read(slice, local);
        Absorb(segFrom, local);

        var candidates = mention.Drugs.ToList();
        var bare = strength is null ? ReadBareStrength(mention.End, segTo, candidates) : null;
        var said = strength ?? bare;
        var form = ReadForm(segFrom, segTo, posology.Dose);
        var route = ReadRoute(segFrom, segTo);

        // A molecule written alone, with nothing saying it is prescribed, is the chair's (« irrigation
        // chlorhexidine »), not the patient's.
        var prescribed = mention.ByBrand || said is not null || form.Keys.Count > 0 || route is not null
                         || posology.Dose is not null || posology.TimesPerDay is not null
                         || posology.Duration is not null || _prescriptionContext;
        if (!prescribed)
        {
            Array.Copy(before, 0, _used, segFrom, before.Length);
            state.Parts.Add(new NotePart(segFrom, segTo, Raw(segFrom, segTo), false));
            Use(segFrom, segTo);
            return;
        }

        if (said is not null)
        {
            candidates = candidates.Where(d => d.Strength is { } c && c.SameAs(said.Amount)).ToList();
        }

        if (form.Keys.Count > 0)
        {
            candidates = candidates
                .Where(d => form.Keys.All(k => d.FormFolded.Contains(k, StringComparison.Ordinal)))
                .ToList();
        }

        if (!mention.ByBrand)
        {
            candidates = candidates.Where(d => d.DciKeys.SetEquals(mention.DciKeys)).ToList();
        }

        var evidence = LineEvidence(before, segFrom, segTo);
        ReadPrescriptionLine line;
        if (candidates.Count == 1)
        {
            var drug = candidates[0].Drug;
            line = new ReadPrescriptionLine(drug.Id, Label(drug.BrandName, drug.Form), drug.Strength, posology.Dose,
                posology.TimesPerDay, posology.Duration, posology.DurationUnit, route, drug.Dcis, evidence);
        }
        else
        {
            var brands = mention.Drugs.Select(d => d.Drug.BrandName).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            var name = mention.ByBrand && brands.Count == 1 ? brands[0] : Cap(Raw(mention.Start, mention.End));
            if (form.Text is { } formText)
            {
                name = $"{name} {formText}";
            }

            line = new ReadPrescriptionLine(null, name, said?.Text ?? string.Empty, posology.Dose,
                posology.TimesPerDay, posology.Duration, posology.DurationUnit, route, null, evidence);
        }

        _medications.Add((mention.Start, line));

        var leftover = LeftoverText(segFrom, segTo);
        if (leftover.Length > 0)
        {
            _notes.Add((mention.Start, $"{Cap(Raw(mention.Start, mention.End))} : {leftover}", false));
        }

        Use(segFrom, segTo);
    }

    private static string Label(string brand, string form) =>
        string.Join(' ', new[] { brand, form }.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()));

    /// <summary>The doctor's words for a line: from the first to the last word it used.</summary>
    private string LineEvidence(bool[] before, int segFrom, int segTo)
    {
        var first = -1;
        var last = -1;
        for (var k = segFrom; k < segTo; k++)
        {
            if (_used[k] && !before[k - segFrom])
            {
                first = first < 0 ? k : first;
                last = k;
            }
        }

        return first < 0 ? string.Empty : Cap(Raw(first, last + 1));
    }

    /// <summary>The runs of words a line did not read, joined: « si douleur, max 4 par jour ».</summary>
    private string LeftoverText(int from, int to)
    {
        var runs = new List<string>();
        var k = from;
        while (k < to)
        {
            if (_used[k])
            {
                k++;
                continue;
            }

            var start = k;
            while (k < to && !_used[k])
            {
                k++;
            }

            if (Meaningful(start, k))
            {
                runs.Add(Raw(start, k));
            }
        }

        return string.Join(", ", runs.Where(r => r.Length > 0));
    }

    /// <summary>Where a strength may stand: right after the name, a form word or « dosé à » aside.</summary>
    private int StrengthAt(int at, int to)
    {
        var k = at;
        var skipped = 0;
        while (k < to && skipped < 4
                      && ((_t[k].IsPunct && _t[k].Text is "(" or "-" or "/")
                          || (_t[k].IsWord && (FormWords.ContainsKey(_t[k].Text) || BeforeStrength.Contains(_t[k].Text)))))
        {
            k++;
            skipped++;
        }

        return k;
    }

    /// <summary>« 1 g », « 500 mg », « 500 mg/62,5 mg », « 3 MUI » right after the name.</summary>
    private StrengthRead? ReadStrength(int at, int to)
    {
        var k = StrengthAt(at, to);
        if (k + 1 >= to || _used[k] || !_t[k].IsNumber || !_t[k + 1].IsWord
            || DrugStrength.From(DrugStrength.ValueOf(_t[k]), _t[k + 1].Text) is not { } amount)
        {
            return null;
        }

        var end = k + 2;
        if (end + 2 < to && _t[end].Is("/") && _t[end + 1].IsNumber && _t[end + 2].IsWord
            && DrugStrength.From(1, _t[end + 2].Text) is not null)
        {
            end += 3;
        }

        Use(k, end);
        return new StrengthRead(amount, Raw(k, end));
    }

    /// <summary>
    /// « Dalacine 300 », « Doliprane 1 »: a number with no unit is a strength only when exactly that strength is in the
    /// catalogue for this drug — read as mg from 10, as g, mg or MUI below.
    /// </summary>
    private StrengthRead? ReadBareStrength(int at, int to, List<PreparedDrug> candidates)
    {
        var k = StrengthAt(at, to);
        if (k >= to || _used[k] || !_t[k].IsNumber)
        {
            return null;
        }

        var n = DrugStrength.ValueOf(_t[k]);
        var options = n >= 10
            ? new[] { new DrugStrength(n, "mg") }
            : new[] { new DrugStrength(n * 1000, "mg"), new DrugStrength(n, "mg"), new DrugStrength(n, "mui") };
        foreach (var option in options)
        {
            if (candidates.Any(d => d.Strength is { } c && c.SameAs(option)))
            {
                Use(k, k + 1);
                return new StrengthRead(option, Raw(k, k + 1));
            }
        }

        return null;
    }

    /// <summary>The form words written in the segment (« sachet », « bain de bouche »), else the dose's form.</summary>
    private FormRead ReadForm(int from, int to, string? dose)
    {
        var keys = new List<string>();
        var text = new List<string>();
        for (var k = from; k < to; k++)
        {
            if (!_t[k].IsWord)
            {
                continue;
            }

            if (_t[k].Text is "bain" or "bains" && k + 2 < to && _t[k + 1].Is("de") && _t[k + 2].Is("bouche"))
            {
                keys.Add("bain de bouche");
                if (!_used[k])
                {
                    text.Add(Raw(k, k + 3));
                }

                Use(k, k + 3);
                k += 2;
                continue;
            }

            if (FormWords.TryGetValue(_t[k].Text, out var key))
            {
                if (!keys.Contains(key))
                {
                    keys.Add(key);
                }

                if (!_used[k])
                {
                    text.Add(Raw(k, k + 1));
                }

                Use(k, k + 1);
            }
        }

        if (keys.Count == 0 && dose is not null)
        {
            var folded = FicheText.Fold(dose);
            keys.AddRange(DoseForms.Where(f => folded.Contains(f, StringComparison.Ordinal)).Take(1));
        }

        return new FormRead(keys, text.Count > 0 ? string.Join(' ', text) : null);
    }

    private string? ReadRoute(int from, int to)
    {
        for (var k = from; k < to; k++)
        {
            foreach (var (words, route) in Routes)
            {
                var end = MatchPhraseAt(k, to, words);
                if (end > k && Enumerable.Range(k, end - k).All(i => !_used[i]))
                {
                    Use(k, end);
                    return route;
                }
            }
        }

        return null;
    }
}
