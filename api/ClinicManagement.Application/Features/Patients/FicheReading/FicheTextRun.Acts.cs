namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Acts: which of the clinic's acts a run of words names, and which teeth, faces and « non terminé » go with it.
///
/// <para>⚠️ One act is ONE mention: « traitement de canal », « couronne provisoire », « extraction de la dent de
/// sagesse » are each a run of act words joined only by little words. A word that could belong to two acts (« carie »
/// after « compo 36 », before « 37 ») is not stretched over a tooth to reach one: it stops the act, and what follows it
/// goes to the note for the doctor to read.</para>
/// <para>⚠️ Two acts that tie are not a guess: the words go to the note, unread, and the doctor picks.</para>
/// </summary>
internal sealed partial class FicheTextRun
{
    /// <summary>An act word, or a phrase standing for one (« faux moignon »), at [Start, End). <see cref="Step"/>: the
    /// words are the name of one of the act's séances.</summary>
    private sealed record ActHit(int Start, int End, ActWordMatch Match, StepSaid? Step = null);

    /// <summary>Something the tooth scan found: a tooth (or a run of them), a pontique or a face, and its tokens.</summary>
    private sealed record ToothFound(ToothTextParser.ToothItemKind Kind, int Position, IReadOnlyList<int> Teeth,
        string Faces, List<int> Tokens)
    {
        public bool IsTooth => Kind != ToothTextParser.ToothItemKind.Face;
    }

    /// <summary>One act said once: its words, and what the clause says about it.</summary>
    private sealed class Mention
    {
        public Mention(ActHit first)
        {
            Hits.Add(first);
            StrongActs = new HashSet<PreparedAct>(first.Match.StrongActs);
            Own(first.Start, first.End);
        }

        public List<ActHit> Hits { get; } = new();

        /// <summary>The acts every strong word of this mention can name.</summary>
        public HashSet<PreparedAct> StrongActs { get; }

        public SortedSet<int> Owned { get; } = new();
        public List<int> Leftovers { get; } = new();
        public List<int> Teeth { get; } = new();
        public List<int> Pontics { get; } = new();
        public List<string> Faces { get; } = new();
        public bool Unfinished { get; set; }

        /// <summary>« 2e séance »: the séance said for this act.</summary>
        public int? Ordinal { get; set; }

        public PreparedAct? Act { get; set; }

        public int Start => Hits[0].Start;
        public int End => Hits[^1].End;

        public bool Accepts(ActHit hit) => hit.Match.IsStrong
            ? hit.Match.StrongActs.Any(StrongActs.Contains)
            : hit.Match.Weights.Keys.Any(StrongActs.Contains);

        public void Add(ActHit hit)
        {
            Hits.Add(hit);
            Hits.Sort((a, b) => a.Start.CompareTo(b.Start));
            if (hit.Match.IsStrong)
            {
                StrongActs.IntersectWith(hit.Match.StrongActs);
            }

            Own(hit.Start, hit.End);
        }

        public void Own(int from, int to)
        {
            for (var k = from; k < to; k++)
            {
                Owned.Add(k);
            }
        }

        public void Absorb(Mention other)
        {
            foreach (var hit in other.Hits)
            {
                Hits.Add(hit);
            }

            Hits.Sort((a, b) => a.Start.CompareTo(b.Start));
            Owned.UnionWith(other.Owned);
            Leftovers.AddRange(other.Leftovers);
            Teeth.AddRange(other.Teeth);
            Pontics.AddRange(other.Pontics);
            Faces.AddRange(other.Faces);
            Unfinished |= other.Unfinished;
            Ordinal ??= other.Ordinal;
        }
    }

    /// <summary>Per token, the act hit covering it — the longest phrase first, else the word.</summary>
    private readonly ActHit?[] _actHitAt;

    private ActHit?[] FindActHits()
    {
        var cover = new ActHit?[_t.Count];
        for (var i = 0; i < _t.Count; i++)
        {
            if (!_t[i].IsWord)
            {
                continue;
            }

            var hit = PhraseHitAt(i);
            if (hit is null)
            {
                var match = _vocabulary.MatchWord(_t[i].Text);
                hit = match.Weights.Count > 0 ? new ActHit(i, i + 1, match) : null;
            }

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

    /// <summary>The longest multi-word synonym read at <paramref name="at"/> that names one of this clinic's acts.</summary>
    private ActHit? PhraseHitAt(int at)
    {
        var bestEnd = -1;
        string[]? canonical = null;
        foreach (var synonym in FicheLexicon.ActSynonyms)
        {
            if (synonym.Words.Length < 2)
            {
                continue;
            }

            var end = MatchPhraseAt(at, _t.Count, synonym.Words);
            if (end > bestEnd)
            {
                bestEnd = end;
                canonical = synonym.Canonical;
            }
        }

        if (canonical is null)
        {
            return null;
        }

        var match = _vocabulary.MatchCanonical(canonical);
        return match.Weights.Count > 0 ? new ActHit(at, bestEnd, match) : null;
    }

    private List<ActHit> ActHitsIn(int from, int to)
    {
        var hits = new List<ActHit>();
        for (var i = from; i < to; i++)
        {
            if (_actHitAt[i] is { } hit && hit.Start == i && hit.End <= to && !_used[i])
            {
                hits.Add(hit);
            }
        }

        return hits;
    }

    private ActHit? ActHitCovering(int i) => i >= 0 && i < _actHitAt.Length ? _actHitAt[i] : null;

    // ── Reading an act part ─────────────────────────────────────────────────────────────────────────────────

    /// <summary>Reads the acts of a range; true when at least one act was read.</summary>
    private bool ReadActPart(int from, int to, SentenceState state)
    {
        // « 2e séance » is the act's séance, never a tooth nor the word of « Séance orthodontique ».
        var ordinals = SeanceOrdinals(from, to);
        foreach (var ordinal in ordinals)
        {
            Use(ordinal.Start, ordinal.End);
        }

        // Taken before the tooth scan, which may consume « dent de sagesse … » as a tooth and still be the act's words.
        var hits = ActHitsIn(from, to);
        var found = ReadTeeth(from, to);
        var markers = FindPhrases(from, to, FicheLexicon.UnfinishedMarkers).Where(m => !_used[m.Start]).ToList();
        foreach (var marker in markers)
        {
            Use(marker.Start, marker.End);
        }

        var mentions = BuildMentions(hits, found, to);
        if (mentions.Count == 0)
        {
            AddLeftover(from, to, state);
            return false;
        }

        var teeth = found.Where(f => f.IsTooth).ToList();
        var teethFirst = teeth.Count > 0 && teeth.Min(f => f.Position) < mentions[0].Start;
        var owner = new Dictionary<ToothFound, Mention>();

        foreach (var item in teeth)
        {
            var target = Target(mentions, item.Position, teethFirst);
            if (Barred(target, item.Tokens.Min(), item.Tokens.Max(), teethFirst, mentions))
            {
                continue;
            }

            owner[item] = target;
            target.Teeth.AddRange(item.Teeth);
            if (item.Kind == ToothTextParser.ToothItemKind.Pontic)
            {
                target.Pontics.AddRange(item.Teeth);
            }

            foreach (var k in item.Tokens)
            {
                target.Own(k, k + 1);
            }
        }

        // A face goes with the tooth it is written beside; one inside an act's own name (« gouttière occlusale ») is
        // that name, and one with no tooth stays in the note.
        foreach (var face in found.Where(f => !f.IsTooth))
        {
            if (mentions.Any(m => m.Hits.Any(h => h.Start <= face.Position && face.Position < h.End)))
            {
                continue;
            }

            var tooth = teeth.Where(t => owner.ContainsKey(t) && t.Position < face.Position).MaxBy(t => t.Position)
                        ?? teeth.Where(t => owner.ContainsKey(t)).MinBy(t => t.Position);
            if (tooth is null)
            {
                continue;
            }

            owner[tooth].Faces.Add(face.Faces);
            foreach (var k in face.Tokens)
            {
                owner[tooth].Own(k, k + 1);
            }
        }

        foreach (var marker in markers)
        {
            var target = Target(mentions, marker.Start, teethFirst);
            target.Unfinished = true;
            target.Own(marker.Start, marker.End);
        }

        foreach (var ordinal in ordinals)
        {
            var target = Target(mentions, ordinal.Start, teethFirst: false);
            target.Ordinal ??= ordinal.Rank;
            target.Own(ordinal.Start, ordinal.End);
        }

        // Every other word of the part goes to the note of the act it was written after.
        for (var k = from; k < to; k++)
        {
            if (mentions.Any(m => m.Owned.Contains(k)) || !IsMeaningful(k)
                || (_used[k] && !found.Any(f => f.Tokens.Contains(k))))
            {
                continue;
            }

            var leftoverOwner = mentions.LastOrDefault(m => m.Start <= k) ?? mentions[0];
            leftoverOwner.Leftovers.Add(k);
            leftoverOwner.Own(k, k + 1);
        }

        foreach (var mention in mentions)
        {
            mention.Act = Resolve(mention);
        }

        var readAny = false;
        foreach (var mention in MergeSameAct(mentions))
        {
            var evidence = Cap(Raw(mention.Owned.Min, mention.Owned.Max + 1));
            if (mention.Act is null)
            {
                state.Parts.Add(new NotePart(mention.Owned.Min, mention.Owned.Max + 1, evidence, true));
                continue;
            }

            var actTeeth = mention.Teeth.Distinct().Order().ToList();
            var surfaces = actTeeth.Count > 0 ? ToothTextParser.MergeFaces(mention.Faces) : null;
            var (stepRank, stepLabel) = StepOf(mention.Act, mention.Ordinal, mention.Hits);
            _acts.Add((mention.Owned.Min, new ReadAct(
                mention.Act.Act.Id,
                mention.Act.Act.Name,
                actTeeth,
                mention.Pontics.Distinct().Order().ToList(),
                surfaces,
                mention.Unfinished,
                evidence,
                stepRank,
                stepLabel)));
            readAny = true;

            if (mention.Leftovers.Count > 0)
            {
                state.Parts.Add(new NotePart(mention.Owned.Min, mention.Owned.Max + 1, evidence,
                    mention.Leftovers.Any(IsDentalToken)));
            }
        }

        Use(from, to);
        return readAny;
    }

    /// <summary>The tooth scan over a range, with each find's tokens in the full text's positions.</summary>
    private List<ToothFound> ReadTeeth(int from, int to)
    {
        var (slice, local) = Slice(from, to);
        var before = (bool[])local.Clone();
        var items = ToothTextParser.Scan(slice, local);
        Absorb(from, local);

        var found = items
            .Select(i => new ToothFound(i.Kind, from + i.Position, i.Teeth, i.Faces, new List<int>()))
            .ToList();
        for (var k = 0; k < local.Length; k++)
        {
            if (!local[k] || before[k] || found.Count == 0)
            {
                continue;
            }

            var tokenOwner = found.LastOrDefault(f => f.Position <= from + k) ?? found[0];
            tokenOwner.Tokens.Add(from + k);
        }

        foreach (var item in found.Where(f => f.Tokens.Count == 0))
        {
            item.Tokens.Add(item.Position);
        }

        return found;
    }

    /// <summary>Groups the hits of a part into mentions, each started by a strong word.</summary>
    private List<Mention> BuildMentions(List<ActHit> hits, List<ToothFound> found, int to)
    {
        var toothTokens = new HashSet<int>(found.Where(f => f.IsTooth).SelectMany(f => f.Tokens));
        var owner = new Mention?[hits.Count];
        var mentions = new List<Mention>();
        for (var h = 0; h < hits.Count; h++)
        {
            if (owner[h] is not null || !hits[h].Match.IsStrong)
            {
                continue;
            }

            var mention = new Mention(hits[h]);
            owner[h] = mention;

            for (var r = h + 1; r < hits.Count && owner[r] is null; r++)
            {
                if (!JoinsRight(mention.End, hits[r], to, toothTokens) || !mention.Accepts(hits[r]))
                {
                    break;
                }

                mention.Add(hits[r]);
                owner[r] = mention;
            }

            for (var l = h - 1; l >= 0 && owner[l] is null; l--)
            {
                if (!Joined(hits[l].End, mention.Start, crossUsed: false) || !mention.Accepts(hits[l]))
                {
                    break;
                }

                mention.Add(hits[l]);
                owner[l] = mention;
            }

            mentions.Add(mention);
        }

        mentions.Sort((a, b) => a.Start.CompareTo(b.Start));
        return mentions;
    }

    /// <summary>
    /// Whether a hit after a mention is still the same act. Little words and « ' - / ( ) » may sit between; a tooth
    /// already read may too, but only for a word that describes the act (« extraction 38 incluse », « couronne 36
    /// provisoire ») with no tooth after it, or one bound by a little word (« couronne 36 sur implant »).
    /// </summary>
    private bool JoinsRight(int mentionEnd, ActHit hit, int to, HashSet<int> toothTokens)
    {
        var bound = hit.Start - 1 >= mentionEnd && _t[hit.Start - 1].IsWord
                    && FicheLexicon.BridgeWords.Contains(_t[hit.Start - 1].Text);
        var describes = !hit.Match.IsStrong && !ToothRightAfter(hit.End, to, toothTokens);
        return Joined(mentionEnd, hit.Start, crossUsed: bound || describes);
    }

    private bool Joined(int from, int to, bool crossUsed)
    {
        for (var k = from; k < to; k++)
        {
            var token = _t[k];
            if (token.IsPunct && token.Text is "'" or "-" or "/" or "(" or ")")
            {
                continue;
            }

            if (token.IsWord && FicheLexicon.BridgeWords.Contains(token.Text))
            {
                continue;
            }

            if (crossUsed && _used[k])
            {
                continue;
            }

            return false;
        }

        return true;
    }

    private bool ToothRightAfter(int at, int to, HashSet<int> toothTokens)
    {
        var k = at;
        while (k < to && (_t[k].IsPunct || (_t[k].IsWord && IsFiller(_t[k].Text))))
        {
            k++;
        }

        return k < to && (toothTokens.Contains(k) || ToothTextParser.IsToothNumber(_t, k));
    }

    /// <summary>Teeth said first (« 36 compo ») go to the act after them; otherwise to the act before them.</summary>
    private static Mention Target(List<Mention> mentions, int position, bool teethFirst) => teethFirst
        ? mentions.FirstOrDefault(m => m.Start > position) ?? mentions[^1]
        : mentions.LastOrDefault(m => m.Start <= position) ?? mentions[0];

    /// <summary>
    /// Whether something unread stands between a tooth and its act: an act word that joined no act, or a finding
    /// (« compo 36 carie 37 »). Such a tooth is not given to the act — it stays in the note, unread.
    /// </summary>
    private bool Barred(Mention target, int itemStart, int itemEnd, bool teethFirst, List<Mention> mentions)
    {
        var (from, to) = teethFirst ? (itemEnd + 1, target.Start) : (target.Start, itemStart);
        for (var k = from; k < to; k++)
        {
            if (target.Owned.Contains(k))
            {
                continue;
            }

            // « dent(s) » only introduces the teeth (« soin de carie, dents 16 et 36 »): no act word, no finding.
            var token = _t[k];
            var hit = ActHitCovering(k);
            if (hit is not null && !mentions.Any(m => m.Hits.Contains(hit))
                && !(hit.End - hit.Start == 1 && token.IsWord && IsFiller(token.Text)))
            {
                return true;
            }

            if (!_used[k] && token.IsWord && !IsFiller(token.Text)
                && (FicheLexicon.DentalKeywords.Contains(token.Text)
                    || FicheLexicon.DentalKeywords.Contains(token.Text.TrimEnd('s'))))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Which act a mention names: the most weight, then the fewest of its specialising words left unsaid (« couronne »
    /// is the definitive crown, not « couronne provisoire »), then the fewest of its strong words left unsaid. A tie
    /// that survives both is no act at all.
    /// </summary>
    private static PreparedAct? Resolve(Mention mention)
    {
        var weights = new Dictionary<PreparedAct, double>();
        var matched = new Dictionary<PreparedAct, HashSet<string>>();
        var strong = new HashSet<PreparedAct>();
        foreach (var hit in mention.Hits)
        {
            foreach (var (act, weight) in hit.Match.Weights)
            {
                weights[act] = weights.GetValueOrDefault(act) + weight;
                if (!matched.TryGetValue(act, out var words))
                {
                    matched[act] = words = new HashSet<string>(StringComparer.Ordinal);
                }

                words.UnionWith(hit.Match.Matched[act]);
                if (weight >= 1)
                {
                    strong.Add(act);
                }
            }
        }

        var top = strong.ToList();
        if (top.Count == 0)
        {
            return null;
        }

        var best = top.Max(a => weights[a]);
        top = top.Where(a => Math.Abs(weights[a] - best) < 1e-9).ToList();
        if (top.Count > 1)
        {
            int Unsaid(PreparedAct act) => act.Qualifiers.Count(q => !matched[act].Contains(q));
            var fewest = top.Min(Unsaid);
            top = top.Where(a => Unsaid(a) == fewest).ToList();
        }

        if (top.Count > 1)
        {
            int UnsaidStrong(PreparedAct act) =>
                act.Words.Count(w => !ActWordMatch.IsWeak(w) && !matched[act].Contains(w));
            var fewest = top.Min(UnsaidStrong);
            top = top.Where(a => UnsaidStrong(a) == fewest).ToList();
        }

        return top.Count == 1 ? top[0] : null;
    }

    /// <summary>« couronne, couronne 36 »: the same act said twice, once without its teeth, is one act.</summary>
    private static List<Mention> MergeSameAct(List<Mention> mentions)
    {
        var merged = new List<Mention>();
        foreach (var mention in mentions)
        {
            var previous = merged.Count > 0 ? merged[^1] : null;
            if (previous?.Act is not null && previous.Act == mention.Act
                                         && (previous.Teeth.Count == 0 || mention.Teeth.Count == 0))
            {
                previous.Absorb(mention);
                continue;
            }

            merged.Add(mention);
        }

        return merged;
    }

    /// <summary>
    /// Folds acts read in different clauses of one sentence when one of them names no tooth: « dévitalisation 36,
    /// obturation canalaire » is one traitement de canal on 36, not a second one on no tooth.
    /// </summary>
    private void MergeSentenceActs(int firstAct)
    {
        for (var i = Math.Max(firstAct + 1, 1); i < _acts.Count; i++)
        {
            var (position, previous) = _acts[i - 1];
            var current = _acts[i].Act;
            if (i - 1 < firstAct || previous.ProcedureTypeId != current.ProcedureTypeId
                                 || (previous.Teeth.Count > 0 && current.Teeth.Count > 0))
            {
                continue;
            }

            var teeth = previous.Teeth.Concat(current.Teeth).Distinct().Order().ToList();
            var (stepRank, stepLabel) = MergeSteps(previous, current);
            _acts[i - 1] = (position, previous with
            {
                StepRank = stepRank,
                StepLabel = stepLabel,
                Teeth = teeth,
                PonticTeeth = previous.PonticTeeth.Concat(current.PonticTeeth).Distinct().Order().ToList(),
                Surfaces = teeth.Count > 0
                    ? ToothTextParser.MergeFaces(new[] { previous.Surfaces ?? string.Empty, current.Surfaces ?? string.Empty })
                    : null,
                IsUnfinished = previous.IsUnfinished || current.IsUnfinished,
                Evidence = $"{previous.Evidence}, {current.Evidence}",
            });
            _acts.RemoveAt(i);
            i--;
        }
    }
}
