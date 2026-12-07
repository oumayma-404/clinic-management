namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Séances: « première séance d'implant », « 2e séance de couronne », « bilan pré-implantaire 36 ». Which séance of a
/// multi-séance act this fiche records, so the fill can pick that step of the patient's treatment — never the whole
/// act, which would chart an implant on the day of its bilan.
///
/// <para>⚠️ A step's name never changes which act is read: it is taken only for an act the sentence names, or that
/// its own words name (« pré-implantaire »), or for the one act that has such a step. « Pose de la couronne » after
/// a crown stays the crown, not « Couronne sur implant » whose last step is called that.</para>
/// </summary>
internal sealed partial class FicheTextRun
{
    /// <summary>A step's name read in the text, for one act.</summary>
    private sealed record StepSaid(PreparedAct Act, int Rank, string Label);

    /// <summary>« première séance », « 2e séance », « séance 3 » at [Start, End).</summary>
    private readonly record struct SeanceOrdinal(int Start, int End, int Rank);

    /// <summary>« dernière séance »: the act's last séance, whatever its number.</summary>
    private const int LastSeance = -1;

    private List<SeanceOrdinal> SeanceOrdinals(int from, int to)
    {
        var found = new List<SeanceOrdinal>();
        for (var i = from; i < to; i++)
        {
            if (_used[i])
            {
                continue;
            }

            // « première séance », « 1re séance », « 1 ère séance », « 1° séance », « dernière séance », « premier rdv »
            if (OrdinalAt(i, to, spaced: true) is { } ordinal
                && SeanceWordEnd(ordinal.End, to, appointment: ordinal.Rank != LastSeance) is { } wordEnd)
            {
                found.Add(new SeanceOrdinal(i, wordEnd, ordinal.Rank));
                i = wordEnd - 1;
                continue;
            }

            // « séance 2 », « séance n° 2 », « étape 2 », « séance une »
            if (IsSeanceWord(i, to))
            {
                var k = i + 1;
                while (k < to && (_t[k].Is("n") || _t[k].Is("no") || _t[k].Is("numero") || _t[k].Is("°")))
                {
                    k++;
                }

                if (k < to && _t[k].IsNumber && !_isDate[k] && _t[k].Value is >= 1 and <= 12
                    && !(k + 1 < to && _t[k + 1].IsWord && FicheLexicon.UnitWords.Contains(_t[k + 1].Text)))
                {
                    found.Add(new SeanceOrdinal(i, k + 1, _t[k].Value));
                    i = k;
                }
                else if (k < to && (_t[k].Is("un") || _t[k].Is("une"))
                         && (k + 1 >= to || !_t[k + 1].IsWord || ActHitCovering(k + 1) is { Match.IsStrong: true }))
                {
                    found.Add(new SeanceOrdinal(i, k + 1, 1));
                    i = k;
                }
            }
        }

        return found;
    }

    private bool IsSeanceWord(int at, int to) =>
        at < to && !_used[at] && _t[at].IsWord
        && (FicheTextReader.SameWord(_t[at].Text, "seance") || FicheTextReader.SameWord(_t[at].Text, "etape"));

    /// <summary>Where « séance », « étape » — or, after a count, « rdv » / « rendez-vous » — ends, or null.</summary>
    private int? SeanceWordEnd(int at, int to, bool appointment)
    {
        if (IsSeanceWord(at, to))
        {
            return at + 1;
        }

        if (!appointment || at >= to || _used[at])
        {
            return null;
        }

        if (_t[at].Is("rdv"))
        {
            return at + 1;
        }

        var end = MatchPhraseAt(at, to, new[] { "rendez", "vous" });
        return end > at ? end : null;
    }

    /// <summary>« première », « 2e », « 3ème », « 1°», « dernière » at <paramref name="at"/>: the rank and the token after
    /// it. <paramref name="spaced"/>: « 1 ère » written apart still counts.</summary>
    private (int Rank, int End)? OrdinalAt(int at, int to, bool spaced = false)
    {
        var token = _t[at];
        if (token.IsWord && FicheLexicon.SeanceOrdinals.TryGetValue(token.Text, out var rank))
        {
            return (rank, at + 1);
        }

        if (spaced && token.IsWord && FicheLexicon.LastSeanceWords.Contains(token.Text))
        {
            return (LastSeance, at + 1);
        }

        if (token.IsNumber && token.Value is >= 1 and <= 12 && at + 1 < to)
        {
            var next = _t[at + 1];
            if (next.IsWord && FicheLexicon.OrdinalSuffixes.Contains(next.Text) && (spaced || next.Start == token.End))
            {
                return (token.Value, at + 2);
            }

            if (spaced && next.Is("°"))
            {
                return (token.Value, at + 2);
            }
        }

        return null;
    }

    // ── Step names ──────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>A step name found at [Start, End), with every act that has a step of that name.</summary>
    private sealed record StepLabelFound(int Start, int End, List<StepSaid> Owners, bool HeadOnly = false);

    /// <summary>
    /// Puts the sentence's step names in place of the act words inside them, for the one act they are about — so
    /// « contrôle post-opératoire de l'implant » is the implant's last séance, not a « Contrôle / suivi » beside it.
    /// </summary>
    private void MarkStepLabels(int from, int to)
    {
        var labels = StepLabelsIn(from, to);
        if (labels.Count == 0)
        {
            return;
        }

        var hits = ActHitsIn(from, to);
        var clauses = Clauses(from, to);
        foreach (var label in labels)
        {
            // A phrase of act words running across the step's edge is something else.
            if (hits.Any(h => h.Start < label.End && label.Start < h.End && (h.Start < label.Start || h.End > label.End)))
            {
                continue;
            }

            var owners = label.Owners.Select(o => o.Act).ToHashSet();
            var outside = hits.Where(h => h.End <= label.Start || h.Start >= label.End).ToList();
            var inside = hits.Where(h => h.Start >= label.Start && h.End <= label.End).ToList();

            // « scellement de sillons »: a step's name that is part of another act's name is that act's word.
            if (BuildMentions(hits, new List<ToothFound>(), to).Any(m =>
                    m.Hits.Any(inside.Contains) && m.Hits.Any(outside.Contains)
                    && (Resolve(m) is not { } act || !owners.Contains(act))))
            {
                continue;
            }

            var clause = clauses.FirstOrDefault(c => c.From <= label.Start && label.Start < c.To);
            var otherActInClause = clause is not null && outside.Any(h =>
                h.Match.IsStrong && clause.From <= h.Start && h.End <= clause.To);
            var labelWords = Words(label.Start, label.End).Count(w => !FicheLexicon.StopWords.Contains(w));

            var named = new HashSet<PreparedAct>();
            foreach (var mention in BuildMentions(outside, new List<ToothFound>(), to))
            {
                if (Resolve(mention) is { } act && owners.Contains(act))
                {
                    named.Add(act);
                }
            }

            var innerMentions = BuildMentions(inside, new List<ToothFound>(), to);
            if (innerMentions.Count == 1 && Resolve(innerMentions[0]) is { } inner && owners.Contains(inner))
            {
                named.Add(inner);
            }

            // « Désenfouissement 36 », « essai de l'armature »: the step of one act only, said with no act word — but a
            // one-word name (« Empreinte », « Scellement ») beside another act (« empreinte gouttière ») is that act's.
            if (named.Count == 0 && !inside.Any(h => h.Match.IsStrong) && owners.Count == 1
                && (labelWords >= 2 || !otherActInClause) && (!label.HeadOnly || ToothFollows(label.End, to)))
            {
                named.Add(owners.First());
            }

            // « réobturation canalaire »: a word only the step's name has outweighs the act words inside it, as long as
            // each of those could name the same act (or is only a near word, or a generic « contrôle »).
            if (named.Count == 0 && owners.Count == 1 && labelWords >= 2 && HasOwnWord(label.Start, label.End)
                && inside.Where(h => h.Match.IsStrong).All(h =>
                    h.Match.StrongActs.Contains(owners.First()) || h.Match.Fuzzy
                    || Words(h.Start, h.End).All(FicheLexicon.GenericStepWords.Contains)))
            {
                named.Add(owners.First());
            }

            if (named.Count != 1)
            {
                continue;
            }

            var chosen = named.First();
            var match = new ActWordMatch();
            foreach (var word in chosen.Words)
            {
                match.Add(chosen, word);
            }

            var hit = new ActHit(label.Start, label.End, match, label.Owners.First(o => o.Act == chosen));
            for (var k = label.Start; k < label.End; k++)
            {
                _actHitAt[k] = hit;
            }
        }
    }

    /// <summary>« réobturation 46 »: a tooth after the word, with only little words between — not « remise de l'ordonnance ».</summary>
    private bool ToothFollows(int at, int to)
    {
        while (at < to && (_t[at].IsPunct || (_t[at].IsWord && IsFiller(_t[at].Text))))
        {
            at++;
        }

        return at < to && ToothTextParser.IsToothNumber(_t, at);
    }

    /// <summary>A word of a step's name that is no act's word: « bilan », « réobturation », « retrait ».</summary>
    private bool HasOwnWord(int from, int to) =>
        Enumerable.Range(from, to - from).Any(k =>
            _t[k].IsWord && _t[k].Text.Length > 1 && !IsFiller(_t[k].Text) && ActHitCovering(k) is null);

    /// <summary>
    /// « contrôle implant 36 », « contrôle de la gouttière »: « contrôle » beside an act whose protocol has one control
    /// séance is that séance — not a « Contrôle / suivi » beside it.
    /// </summary>
    private void MarkControlSteps(int from, int to)
    {
        foreach (var clause in Clauses(from, to))
        {
            for (var i = clause.From; i < clause.To; i++)
            {
                if (!_t[i].IsWord || _t[i].Text.TrimEnd('s') != "controle" || _used[i] || _actHitAt[i]?.Step is not null)
                {
                    continue;
                }

                var others = ActHitsIn(clause.From, clause.To).Where(h => h.Start > i || h.End <= i).ToList();
                var nearest = BuildMentions(others, new List<ToothFound>(), clause.To)
                    .Where(m => Beside(i, m))
                    .OrderBy(m => Math.Abs(m.Start - i))
                    .FirstOrDefault();
                if (nearest is null || Resolve(nearest) is not { } act)
                {
                    continue;
                }

                var controls = act.Steps.Where(step => step.Units[0] == "controle").ToList();
                if (controls.Count != 1)
                {
                    continue;
                }

                var match = new ActWordMatch();
                foreach (var word in act.Words)
                {
                    match.Add(act, word);
                }

                _actHitAt[i] = new ActHit(i, i + 1, match, new StepSaid(act, controls[0].Rank, controls[0].Label));
            }
        }
    }

    /// <summary>Whether only an act's teeth and little words stand between a word and the act.</summary>
    private bool Beside(int at, Mention mention)
    {
        var (from, to) = at < mention.Start ? (at + 1, mention.Start) : (mention.End, at);
        return Enumerable.Range(from, Math.Max(0, to - from)).All(Describes);
    }

    private List<StepLabelFound> StepLabelsIn(int from, int to)
    {
        var found = new List<StepLabelFound>();
        for (var i = from; i < to; i++)
        {
            if ((!_t[i].IsWord && !_t[i].IsNumber) || _used[i])
            {
                continue;
            }

            var bestEnd = -1;
            var owners = new List<StepSaid>();
            foreach (var act in _vocabulary.Acts)
            {
                foreach (var (step, units) in act.Steps.SelectMany(step => step.Alternatives.Select(u => (step, u))))
                {
                    var end = MatchStepAt(i, to, units);
                    if (end < 0 || end < bestEnd)
                    {
                        continue;
                    }

                    if (end > bestEnd)
                    {
                        bestEnd = end;
                        owners.Clear();
                    }

                    if (owners.All(o => o.Act != act))
                    {
                        owners.Add(new StepSaid(act, step.Rank, step.Label));
                    }
                }
            }

            if (bestEnd > i)
            {
                found.Add(new StepLabelFound(i, bestEnd, owners));
                i = bestEnd - 1;
            }
            else if (_t[i].IsWord && _vocabulary.StepHeads.TryGetValue(_t[i].Text.TrimEnd('s'), out var head))
            {
                found.Add(new StepLabelFound(i, i + 1, [new StepSaid(head.Act, head.Step.Rank, head.Step.Label)], HeadOnly: true));
            }
        }

        return found;
    }

    /// <summary>
    /// The end of a step's words read at <paramref name="at"/>, or -1. Little words, « ' - + / » may sit between;
    /// « pré-implantaire » may be written in one word; an ordinal in any of its spellings.
    /// </summary>
    private int MatchStepAt(int at, int to, string[] units)
    {
        var cursor = at;
        var j = 0;
        while (j < units.Length)
        {
            if (j > 0)
            {
                while (cursor < to && !_used[cursor]
                                    && ((_t[cursor].IsPunct && _t[cursor].Text is "'" or "-" or "+" or "/")
                                        || (_t[cursor].IsWord && FicheLexicon.StopWords.Contains(_t[cursor].Text))))
                {
                    cursor++;
                }
            }

            if (cursor >= to || _used[cursor])
            {
                return -1;
            }

            var unit = units[j];
            if (unit[0] == '#')
            {
                if (OrdinalAt(cursor, to) is not { } ordinal || "#" + ordinal.Rank != unit)
                {
                    return -1;
                }

                cursor = ordinal.End;
                j++;
                continue;
            }

            var token = _t[cursor];
            if (token.IsNumber && token.Text == unit)
            {
                cursor++;
                j++;
            }
            else if (token.IsWord && FicheText.Like(token.Text, unit))
            {
                cursor++;
                j++;
            }
            else if (token.IsWord && j + 1 < units.Length && units[j + 1][0] != '#'
                     && FicheText.Like(token.Text, unit + units[j + 1]))
            {
                cursor++;
                j += 2;
            }
            else
            {
                return -1;
            }
        }

        return cursor;
    }

    /// <summary>The séance a mention says: the number said wins; a step name agreeing with it is kept.</summary>
    private static (int? Rank, string? Label) StepOf(PreparedAct act, int? ordinal, IEnumerable<ActHit> hits)
    {
        var said = hits.Select(h => h.Step).FirstOrDefault(s => s is not null && s.Act == act);
        if (ordinal == LastSeance)
        {
            var protocol = act.Act.Steps ?? Array.Empty<string>();
            return protocol.Count > 0 ? (protocol.Count, protocol[^1])
                : said is null ? (null, null) : (said.Rank, said.Label);
        }

        if (ordinal is { } rank)
        {
            return (rank, said is not null && said.Rank == rank ? said.Label : null);
        }

        return said is null ? (null, null) : (said.Rank, said.Label);
    }

    /// <summary>Two readings of one act in a sentence: the same rule — the number said wins.</summary>
    private static (int? Rank, string? Label) MergeSteps(ReadAct first, ReadAct second)
    {
        var rank = first.StepRank ?? second.StepRank;
        var label = first.StepLabel ?? second.StepLabel;
        if (label is not null && rank is not null
            && (first.StepLabel == label ? first.StepRank : second.StepRank) != rank)
        {
            label = null;
        }

        return (rank, label);
    }
}
