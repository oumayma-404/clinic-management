using System.Globalization;
using System.Text;
using ClinicManagement.Domain.Common;

namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// One read of one text. Sentences end at « . ; ! ? » and a new line, clauses at « , : • » and a spaced « - ».
/// A clause is sorted by its markers BEFORE anything in it is read as an act or a drug — a warning, money and a
/// plan are notes first — so a fee, a past treatment or an act to come never becomes a line of the fiche.
/// </summary>
internal sealed partial class FicheTextRun
{
    private enum HeadKind { None, Act, Drug, Examen }

    /// <summary>A word that starts something: an act, a drug, an examen.</summary>
    private readonly record struct Head(int Start, int End, HeadKind Kind);

    private readonly record struct Span(int Start, int End);

    private sealed class Clause
    {
        public int From { get; set; }
        public int To { get; set; }
    }

    /// <summary>What one sentence has collected so far.</summary>
    private sealed class SentenceState
    {
        public List<NotePart> Parts { get; } = new();
        public bool ImportantMode { get; set; }
        public int ImportantIndex { get; set; } = -1;
        public int ImportantFrom { get; set; }
    }

    /// <summary>A piece of a sentence's note, the words [Position, End). <see cref="Dental"/>: it names a tooth, an act
    /// or a drug unread.</summary>
    private readonly record struct NotePart(int Position, int End, string Text, bool Dental);

    private static readonly CultureInfo French = CultureInfo.GetCultureInfo("fr-FR");

    private static readonly HashSet<string> HardStops = new(StringComparer.Ordinal) { ".", ";", "!", "?", "\n", "…" };
    private static readonly HashSet<string> SoftStops = new(StringComparer.Ordinal) { ",", ":", "–", "—", "•", "*" };

    /// <summary>« 1 cp. 3 fois par jour »: the dot of an abbreviation does not end the sentence.</summary>
    private static readonly HashSet<string> Abbreviations = new(StringComparer.Ordinal)
    {
        "cp", "cps", "cpr", "comp", "amp", "gtt", "sem", "j", "jr", "jrs", "mg", "g", "ml", "dr", "pr",
    };

    private readonly string _text;
    private readonly List<FicheToken> _t;
    private readonly bool[] _used;
    private readonly FicheVocabularyIndex _vocabulary;
    private readonly DateOnly _seanceDay;
    private readonly List<DateMention> _dates;

    /// <summary>The tokens of a date: never a tooth, never a note on their own.</summary>
    private readonly bool[] _isDate;

    private readonly List<(int Position, ReadAct Act)> _acts = new();
    private readonly List<(int Position, ReadPrescriptionLine Line)> _medications = new();
    private readonly List<(int Position, string Text)> _examens = new();
    private readonly List<(int Position, string Text, bool Unread)> _notes = new();
    private readonly List<(int Position, string Text)> _important = new();

    /// <summary>« Examens : » or « Prescrire : » opens a list in which a radio is asked for, not taken.</summary>
    private bool _examenContext;

    /// <summary>The clause being read: a negation anywhere in it keeps its drugs off the ordonnance.</summary>
    private Span _clause;

    public FicheTextRun(string text, FicheVocabularyIndex vocabulary, DateOnly seanceDay)
    {
        _text = text;
        _t = FicheText.Tokenize(text);
        _used = new bool[_t.Count];
        _vocabulary = vocabulary;
        _seanceDay = seanceDay;
        _isDate = new bool[_t.Count];
        _dates = FindDates();
        foreach (var date in _dates)
        {
            for (var k = date.Start; k < date.End; k++)
            {
                _isDate[k] = true;
                _used[k] = true;
            }
        }

        _actHitAt = FindActHits();
        _drugHitAt = FindDrugHits();
    }

    public FicheTextReading Read()
    {
        foreach (var (from, to) in Sentences())
        {
            ReadSentence(from, to);

            // « Examens : » carries over a line break (a list), never over a full stop or a blank line.
            var listGoesOn = to < _t.Count && _t[to].Is("\n") && !(to + 1 < _t.Count && _t[to + 1].Is("\n"));
            if (!listGoesOn)
            {
                _examenContext = false;
                _prescriptionContext = false;
            }
        }

        var money = DecideMoney();
        return new FicheTextReading(
            _acts.OrderBy(a => a.Position).Select(a => a.Act).ToList(),
            _medications.OrderBy(m => m.Position).Select(m => m.Line).ToList(),
            _examens.OrderBy(e => e.Position).Select(e => e.Text).ToList(),
            _notes.OrderBy(n => n.Position).Select(n => n.Text).ToList(),
            _important.OrderBy(n => n.Position).Select(n => n.Text).ToList(),
            _notes.Where(n => n.Unread).OrderBy(n => n.Position).Select(n => n.Text).ToList(),
            money);
    }

    // ── Sentences and clauses ───────────────────────────────────────────────────────────────────────────────

    private IEnumerable<(int From, int To)> Sentences()
    {
        var start = 0;
        for (var i = 0; i < _t.Count; i++)
        {
            if (_t[i].IsPunct && HardStops.Contains(_t[i].Text) && !IsAbbreviationDot(i))
            {
                if (i > start)
                {
                    yield return (start, i);
                }

                start = i + 1;
            }
        }

        if (start < _t.Count)
        {
            yield return (start, _t.Count);
        }
    }

    private bool IsAbbreviationDot(int i)
    {
        if (!_t[i].Is(".") || i == 0 || i + 1 >= _t.Count)
        {
            return false;
        }

        var before = _t[i - 1];
        var next = _t[i + 1];
        return before.IsWord && before.End == _t[i].Start && Abbreviations.Contains(before.Text)
               && (next.IsNumber || (next.IsWord && char.IsLower(_text[next.Start])));
    }

    private List<Clause> Clauses(int from, int to)
    {
        var clauses = new List<Clause>();
        var start = from;
        for (var i = from; i < to; i++)
        {
            // « bilan sanguin (NFS, VS, CRP) » is one thing.
            if (IsSoftStop(i, from) && !InsideParentheses(i, from))
            {
                if (i > start)
                {
                    clauses.Add(new Clause { From = start, To = i });
                }

                start = i + 1;
            }
        }

        if (start < to)
        {
            clauses.Add(new Clause { From = start, To = to });
        }

        return clauses;
    }

    private bool IsSoftStop(int i, int sentenceFrom)
    {
        var token = _t[i];
        if (!token.IsPunct)
        {
            return false;
        }

        // « 3*7 » is a posology (3 a day, 7 days), never two statements.
        if (token.Text == "*" && i > sentenceFrom && _t[i - 1].IsNumber && i + 1 < _t.Count && _t[i + 1].IsNumber)
        {
            return false;
        }

        if (SoftStops.Contains(token.Text))
        {
            return true;
        }

        // A bullet (« - compo 36 ») or a dash between two statements; never « 36-37 » nor « 36 - 37 ».
        if (token.Text != "-")
        {
            return false;
        }

        var spacedBefore = i == sentenceFrom || _t[i - 1].End < token.Start;
        var spacedAfter = i + 1 >= _t.Count || _t[i + 1].Start > token.End;
        var betweenNumbers = i > sentenceFrom && _t[i - 1].IsNumber && i + 1 < _t.Count && _t[i + 1].IsNumber;
        return spacedBefore && spacedAfter && !betweenNumbers;
    }

    /// <summary>
    /// « compo 36, 37 » and « Doliprane 1g, 3 fois par jour »: a clause made only of teeth (or only of posology)
    /// belongs to the act (or the drug) of the clause next to it, not to the notes.
    /// </summary>
    private List<Clause> Merge(List<Clause> clauses)
    {
        var result = new List<Clause>();
        var waiting = new List<Clause>();
        foreach (var clause in clauses)
        {
            var previous = result.Count > 0 && waiting.Count == 0 ? result[^1] : null;

            // « soin de carie, dents 16 et 36 patient anxieux »: the teeth are the act's, the rest is the next thing said.
            if (previous is not null && HasActHead(previous) && TeethLeadEnd(clause) is { } teethEnd)
            {
                previous.To = teethEnd;
                clause.From = teethEnd;
            }

            // « Total : 120 DT », « payé : 50 », « détartrage total : 120 »
            if (previous is not null && (IsMoneyWordOnly(previous) || EndsWithMoneyWord(previous)) && IsAmountOnly(clause))
            {
                previous.To = clause.To;
                continue;
            }

            var toAct = AttachesToAct(clause);

            // « couronne 36 : à prévoir » — a plan that describes the act before it is about that act.
            if (previous is not null && HasActHead(previous) && StartsWithDescribingPlan(clause))
            {
                previous.To = clause.To;
                continue;
            }

            if (previous is not null && toAct && HasActHead(previous))
            {
                previous.To = clause.To;
                continue;
            }

            if (previous is not null && !toAct && HasDrugHead(previous) && AttachesToDrug(clause))
            {
                previous.To = clause.To;
                continue;
            }

            if (toAct)
            {
                waiting.Add(clause);
                continue;
            }

            if (waiting.Count > 0)
            {
                if (HasActHead(clause))
                {
                    clause.From = waiting[0].From;
                }
                else
                {
                    result.AddRange(waiting);
                }

                waiting.Clear();
            }

            result.Add(clause);
        }

        result.AddRange(waiting);
        return result;
    }

    private bool AttachesToAct(Clause clause)
    {
        var (slice, local) = Slice(clause.From, clause.To);
        var items = ToothTextParser.Scan(slice, local);
        var markers = FindPhrases(clause.From, clause.To, FicheLexicon.UnfinishedMarkers)
            .Concat(SeanceOrdinals(clause.From, clause.To).Select(o => new Span(o.Start, o.End)))
            .ToList();
        foreach (var marker in markers)
        {
            for (var k = marker.Start; k < marker.End; k++)
            {
                local[k - clause.From] = true;
            }
        }

        if (items.Count == 0 && markers.Count == 0)
        {
            return false;
        }

        for (var k = 0; k < slice.Count; k++)
        {
            if (!local[k] && !slice[k].IsPunct && (slice[k].IsNumber || !IsFiller(slice[k].Text)))
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>
    /// Where the teeth end in a clause opened by « dent(s) » that goes on with something else — « dents 16 et 36
    /// patient anxieux » — or null. Only after « dent(s) »: « 46 douleur » is a complaint about 46, not its act.
    /// </summary>
    private int? TeethLeadEnd(Clause clause)
    {
        var (from, to) = (clause.From, clause.To);
        if (!_t[from].IsWord || _t[from].Text is not ("dent" or "dents") || HasActHead(clause) || HasDrugHead(clause)
            || ExamenNouns(from, to).Count > 0)
        {
            return null;
        }

        var (slice, local) = Slice(from, to);
        if (!ToothTextParser.Scan(slice, local).Any(item => item.Kind != ToothTextParser.ToothItemKind.Face))
        {
            return null;
        }

        var end = -1;
        for (var k = from + 1; k < to; k++)
        {
            if (local[k - from] && !_used[k])
            {
                end = k + 1;
            }
            else if (!_t[k].IsPunct && !(_t[k].IsWord && IsFiller(_t[k].Text)))
            {
                break;
            }
        }

        return end > from && Meaningful(end, to) ? end : null;
    }

    private bool HasActHead(Clause clause) => ActHitsIn(clause.From, clause.To).Any(h => h.Match.IsStrong);

    private bool IsMoneyWordOnly(Clause clause)
    {
        var markers = FindPhrases(clause.From, clause.To, FicheLexicon.TotalMarkers)
            .Concat(FindPhrases(clause.From, clause.To, FicheLexicon.PaidMarkers))
            .ToList();
        return markers.Count == 1 && Enumerable.Range(clause.From, clause.To - clause.From).All(k =>
            markers.Any(m => m.Start <= k && k < m.End) || _t[k].IsPunct
            || (_t[k].IsWord && (IsFiller(_t[k].Text) || FicheLexicon.MoneyFillers.Contains(_t[k].Text))));
    }

    /// <summary>« détartrage total » before « : 120 »: the clause's last words are one money word.</summary>
    private bool EndsWithMoneyWord(Clause clause)
    {
        var ends = FindPhrases(clause.From, clause.To, FicheLexicon.TotalMarkers)
            .Concat(FindPhrases(clause.From, clause.To, FicheLexicon.PaidMarkers))
            .Select(m => m.End)
            .ToList();
        var lastEnd = ends.Count > 0 ? ends.Max() : -1;
        return lastEnd > 0 && Enumerable.Range(lastEnd, clause.To - lastEnd).All(k =>
            _t[k].IsPunct || (_t[k].IsWord && (IsFiller(_t[k].Text) || FicheLexicon.MoneyFillers.Contains(_t[k].Text))));
    }

    private bool IsAmountOnly(Clause clause)
    {
        var numbers = 0;
        for (var k = clause.From; k < clause.To; k++)
        {
            var token = _t[k];
            if (token.IsNumber && !_isDate[k])
            {
                numbers++;
            }
            else if (!token.IsPunct && !(token.IsWord && (FicheLexicon.MoneyUnits.Contains(token.Text) || IsFiller(token.Text))))
            {
                return false;
            }
        }

        return numbers is 1 or 2;
    }

    private bool StartsWithDescribingPlan(Clause clause)
    {
        if (FirstPlan(clause.From, clause.To, HasDrugHead(clause)) is not { Starting: false } plan)
        {
            return false;
        }

        for (var i = clause.From; i < plan.Start; i++)
        {
            if (IsMeaningful(i))
            {
                return false;
            }
        }

        return true;
    }

    private bool HasDrugHead(Clause clause) => DrugHitsIn(clause.From, clause.To).Count > 0;

    // ── Reading a sentence ──────────────────────────────────────────────────────────────────────────────────

    private void ReadSentence(int from, int to)
    {
        MarkStepLabels(from, to);
        MarkControlSteps(from, to);
        var state = new SentenceState();
        var firstAct = _acts.Count;
        foreach (var clause in Merge(Clauses(from, to)))
        {
            if (!ReadClause(clause, to, state))
            {
                break;
            }
        }

        MergeSentenceActs(firstAct);
        if (state.Parts.Count > 0)
        {
            _notes.Add((state.Parts[0].Position, Cap(JoinParts(state.Parts)), state.Parts.Any(p => p.Dental)));
        }
    }

    /// <summary>
    /// The pieces of a sentence's note. Pieces with only punctuation between them are quoted as written (« 3*7 »,
    /// « anxieux : tendu »); a « , » joins pieces something else was read between.
    /// </summary>
    private string JoinParts(List<NotePart> parts)
    {
        var pieces = new List<string>();
        var runStart = parts[0].Position;
        var runEnd = parts[0].End;
        var runText = parts[0].Text;
        foreach (var part in parts.Skip(1))
        {
            if (runEnd <= part.Position && Enumerable.Range(runEnd, part.Position - runEnd).All(k => _t[k].IsPunct))
            {
                runEnd = part.End;
                runText = Raw(runStart, runEnd);
                continue;
            }

            pieces.Add(runText);
            (runStart, runEnd, runText) = (part.Position, part.End, part.Text);
        }

        pieces.Add(runText);
        return string.Join(", ", pieces);
    }

    /// <summary>Reads one clause; false when a plan took the rest of the sentence.</summary>
    private bool ReadClause(Clause clause, int sentenceTo, SentenceState state)
    {
        var (from, to) = (clause.From, clause.To);
        _clause = new Span(from, to);

        if (IsExamenVerbOnly(from, to))
        {
            _examenContext = true;
            _prescriptionContext = true;
            Use(from, to);
            return true;
        }

        if (IsHeaderOnly(from, to))
        {
            _examenContext = Words(from, to).Any(w => w is "examen" or "examens");
            _prescriptionContext = Words(from, to).Any(w => w is "ordonnance" or "prescription" or "rx" or "traitement");
            state.ImportantMode = false;
            Use(from, to);
            return true;
        }

        var heads = Heads(from, to);
        var drugNamed = heads.Any(h => h.Kind == HeadKind.Drug);

        // « Allergie : pénicilline, amoxicilline » — the warning goes on until something is actually done.
        if (state.ImportantMode)
        {
            if (heads.All(h => h.Kind == HeadKind.Drug) && !(drugNamed && HasDosage(from, to)))
            {
                ExtendImportant(state, from, to);
                return true;
            }

            state.ImportantMode = false;
        }

        var warning = FindPhrases(from, to, FicheLexicon.ImportantMarkers).Select(s => (int?)s.Start).FirstOrDefault();
        var money = MoneyStart(from, to);
        var plan = FirstPlan(from, to, drugNamed);
        var planAt = plan?.Start ?? int.MaxValue;

        if (warning is { } warningAt && warningAt <= (money ?? int.MaxValue) && warningAt <= planAt)
        {
            var start = PullBack(warningAt, from);
            if (drugNamed || LastHeadBefore(heads, start) is null)
            {
                AddImportant(state, from, to);
            }
            else
            {
                ReadBody(from, start, state);
                AddImportant(state, start, to);
            }

            return true;
        }

        if (HeldSpan(from, to, heads) is { } held && held.Start < Math.Min(money ?? int.MaxValue, planAt))
        {
            return ReadHeld(held, clause, sentenceTo, state, heads);
        }

        if (money is { } moneyAt && moneyAt <= planAt)
        {
            var start = PullBack(moneyAt, from);
            if (LastHeadBefore(heads, start) is null)
            {
                start = from;
            }
            else
            {
                ReadBody(from, start, state);
            }

            // « payé 50 extraction 46 »: the money ends where the next act or drug starts, unless « pour » binds it.
            var end = heads.Where(h => h.Start > moneyAt && !BoundToMoney(h.Start, moneyAt))
                .Select(h => (int?)h.Start).FirstOrDefault() ?? to;
            while (end < to && end - 1 > start && ToothTextParser.IsToothNumber(_t, end - 1))
            {
                end--;
            }

            ReadMoneyPart(start, end);
            return end >= to || ReadClause(new Clause { From = end, To = to }, sentenceTo, state);
        }

        if (plan is { } planned)
        {
            // « TR 26 non terminé, revoir dans 1 semaine » in one breath: the act is read, flagged, and the plan kept.
            if (heads.Any(h => h.Kind == HeadKind.Act) && FindPhrases(from, to, FicheLexicon.UnfinishedMarkers).Count > 0)
            {
                // The whole clause is the note, once: the words the act left over are inside it already.
                var words = Raw(from, to);
                var partsBefore = state.Parts.Count;
                ReadBody(from, to, state);
                var unread = state.Parts.Skip(partsBefore).Any(p => p.Dental);
                state.Parts.RemoveRange(partsBefore, state.Parts.Count - partsBefore);
                if (words.Length > 0)
                {
                    _notes.Add((from, Cap(words), unread));
                }

                return true;
            }

            var before = LastHeadBefore(heads, planned.Start);
            var cut = before is not { } head
                ? from
                : planned.Starting || head.Kind != HeadKind.Act
                    ? PullBack(planned.Start, from)
                    : ActStart(head, from, heads);
            if (cut > from)
            {
                ReadBody(from, cut, state);
            }

            AddNote(cut, sentenceTo);
            return false;
        }

        ReadBody(from, to, state);
        return true;
    }

    private void ReadBody(int from, int to, SentenceState state)
    {
        if (from >= to)
        {
            return;
        }

        var readAnAct = false;
        foreach (var (start, end, kind) in Parts(Heads(from, to), from, to))
        {
            switch (kind)
            {
                case HeadKind.Act:
                    readAnAct |= ReadActPart(start, end, state);
                    break;
                case HeadKind.Drug:
                    ReadDrugPart(start, end, state);
                    break;
                case HeadKind.Examen:
                    ReadExamenPart(start, end, state);
                    break;
                default:
                    AddLeftover(start, end, state);
                    break;
            }
        }

        if (readAnAct)
        {
            _examenContext = false;
        }
    }

    /// <summary>Every act, drug and examen that starts in the range, in order.</summary>
    private List<Head> Heads(int from, int to)
    {
        var heads = new List<Head>();
        var blocked = new HashSet<int>();
        var drugs = DrugHitsIn(from, to);
        foreach (var hit in drugs.Where(h => h.ByBrand))
        {
            Block(blocked, hit.Start, hit.End);
        }

        foreach (var examen in ExamenEvents(from, to))
        {
            heads.Add(new Head(examen.Start, examen.End, HeadKind.Examen));
            if (examen.IsNoun)
            {
                Block(blocked, examen.Start, examen.End);
            }
        }

        var acts = ActHitsIn(from, to)
            .Where(h => h.Match.IsStrong && !Enumerable.Range(h.Start, h.End - h.Start).Any(blocked.Contains))
            .ToList();
        heads.AddRange(acts.Select(h => new Head(h.Start, h.End, HeadKind.Act)));

        // A molecule that is also an act's word (« fluor ») is the act; a brand never is.
        heads.AddRange(drugs
            .Where(d => d.ByBrand || !acts.Any(a => a.Start < d.End && d.Start < a.End))
            .Select(d => new Head(d.Start, d.End, HeadKind.Drug)));

        heads.Sort((a, b) => a.Start.CompareTo(b.Start));
        return heads;
    }

    private static void Block(HashSet<int> blocked, int start, int end)
    {
        for (var k = start; k < end; k++)
        {
            blocked.Add(k);
        }
    }

    /// <summary>Cuts a range where the kind of thing changes; teeth said just before an act go with it.</summary>
    private List<(int Start, int End, HeadKind Kind)> Parts(List<Head> heads, int from, int to)
    {
        var parts = new List<(int, int, HeadKind)>();
        if (heads.Count == 0)
        {
            parts.Add((from, to, HeadKind.None));
            return parts;
        }

        var kind = heads[0].Kind;
        var start = from;
        foreach (var head in heads.Skip(1))
        {
            if (head.Kind == kind)
            {
                continue;
            }

            var cut = head.Start;
            while (head.Kind == HeadKind.Act && cut - 1 > start && ToothTextParser.IsToothNumber(_t, cut - 1))
            {
                cut--;
            }

            parts.Add((start, cut, kind));
            kind = head.Kind;
            start = cut;
        }

        parts.Add((start, to, kind));
        return parts;
    }

    private static Head? LastHeadBefore(List<Head> heads, int at) =>
        heads.Where(h => h.Start < at).Select(h => (Head?)h).LastOrDefault();

    /// <summary>« total 120 pour la couronne »: an act bound to the amount by a little word is what it was paid for.</summary>
    private bool BoundToMoney(int head, int moneyAt)
    {
        var k = head - 1;
        while (k > moneyAt && (_t[k].Is("'") || (_t[k].IsWord && FicheLexicon.StopWords.Contains(_t[k].Text)
                                                && !_t[k].Is("et"))))
        {
            if (_t[k].Is("pour") || _t[k].Is("de") || _t[k].Is("du") || _t[k].Is("des") || _t[k].Is("d"))
            {
                return true;
            }

            k--;
        }

        return false;
    }

    // ── Markers ─────────────────────────────────────────────────────────────────────────────────────────────

    private int? MoneyStart(int from, int to)
    {
        var starts = FindPhrases(from, to, FicheLexicon.MoneyMarkers).Select(s => s.Start)
            .Concat(MoneyVerbsBeforeAnAmount(from, to))
            .ToList();
        if (starts.Count == 0)
        {
            return null;
        }

        // « 50 dt », « 300 payé »: the amount goes with its marker — but « extraction 46 réglé » is a tooth, then money,
        // and « 3x7 payé 30 » is a posology, then money.
        var at = starts.Min();
        var amountBefore = at > from && _t[at - 1].IsNumber
                           && (FicheLexicon.UnitWords.Contains(_t[at].Text) || !FdiTooth.IsValid(_t[at - 1].Value))
                           && !(at - 2 >= from && (_t[at - 2].Is("x") || _t[at - 2].Is("*") || _t[at - 2].Is("/")));
        return amountBefore ? at - 1 : at;
    }

    /// <summary>« il a donné 50 »: a verb that is money only when an amount follows it.</summary>
    private IEnumerable<int> MoneyVerbsBeforeAnAmount(int from, int to)
    {
        for (var i = from; i < to; i++)
        {
            if (!_t[i].IsWord || !FicheLexicon.MoneyVerbsWithAmount.Contains(_t[i].Text))
            {
                continue;
            }

            var k = i + 1;
            while (k < to && _t[k].IsWord && IsFiller(_t[k].Text))
            {
                k++;
            }

            if (k < to && _t[k].IsNumber && !_isDate[k]
                && !(k + 1 < to && _t[k + 1].IsWord && FicheLexicon.UnitWords.Contains(_t[k + 1].Text)
                     && !FicheLexicon.MoneyUnits.Contains(_t[k + 1].Text)))
            {
                yield return i;
            }
        }
    }

    /// <summary>The first plan of the clause, and whether it opens a new statement (see StartingPlanPhrases).</summary>
    private (int Start, bool Starting)? FirstPlan(int from, int to, bool drugNamed)
    {
        (int Start, bool Starting)? first = null;
        void Take(int start, bool starting)
        {
            if (first is null || start < first.Value.Start)
            {
                first = (start, starting);
            }
        }

        foreach (var span in FindPhrases(from, to, FicheLexicon.PlanMarkers))
        {
            // « premier rendez-vous implant 36 » is today's séance.
            if (SeanceOrdinals(from, to).Any(o => o.Start < span.Start && span.Start < o.End))
            {
                continue;
            }

            var afterA = span.Start > from && _t[span.Start - 1].Is("a");
            Take(span.Start, !afterA && FicheLexicon.StartingPlanPhrases.Contains(Key(span)));
            break;
        }

        if (drugNamed)
        {
            return first;
        }

        // « à refaire », « à extraire »
        for (var i = from; i + 1 < to; i++)
        {
            if (_t[i].Is("a") && IsPlannedInfinitive(_t[i + 1]))
            {
                Take(i, false);
                break;
            }
        }

        // « dans 15 jours », « dans 6 mois »
        for (var i = from; i + 2 < to; i++)
        {
            if (_t[i].Is("dans") && _t[i + 1].IsNumber && _t[i + 2].IsWord && IsTimeUnit(_t[i + 2].Text))
            {
                Take(i, false);
                break;
            }
        }

        // « contrôle le 15/12 », « extraction 48 le 10/11 »: another day than the séance's.
        if (OtherDayStart(from, to) is { } dated)
        {
            Take(dated, false);
        }

        return first;
    }

    private static bool IsPlannedInfinitive(FicheToken token) =>
        token.IsWord && token.Text.Length >= 4
                     && (token.Text.EndsWith("er", StringComparison.Ordinal)
                         || token.Text.EndsWith("ir", StringComparison.Ordinal)
                         || token.Text.EndsWith("re", StringComparison.Ordinal))
                     && !FicheLexicon.ContinuationVerbs.Contains(token.Text)
                     && !FicheLexicon.NotInfinitives.Contains(token.Text)
                     && !FicheLexicon.PosologyVerbs.Contains(token.Text);

    private static bool IsTimeUnit(string word) =>
        FicheLexicon.DayUnits.Contains(word) || FicheLexicon.WeekUnits.Contains(word)
                                             || FicheLexicon.MonthUnits.Contains(word) || FicheLexicon.YearUnits.Contains(word);

    /// <summary>Back over the little words before a marker: « patient sous AVK », « a payé ».</summary>
    private int PullBack(int at, int from)
    {
        while (at > from && _t[at - 1].IsWord && !_used[at - 1] && IsFiller(_t[at - 1].Text)
               && _t[at - 1].Text is not ("et" or "ou")
               && !SeanceOrdinals(from, at).Any(o => o.End == at))
        {
            at--;
        }

        return at;
    }

    /// <summary>Where the act a describing plan is about begins: « traitement de canal », « 46 couronne ».</summary>
    private int ActStart(Head head, int from, List<Head> heads)
    {
        var at = head.Start;
        while (at > from && (IsBridge(at - 1) || ActHitCovering(at - 1) is not null))
        {
            at--;
        }

        var firstAct = heads.First(h => h.Kind == HeadKind.Act).Start;
        var teethFirst = Enumerable.Range(from, firstAct - from).Any(k => ToothTextParser.IsToothNumber(_t, k));
        while (teethFirst && at > from
               && (ToothTextParser.IsToothNumber(_t, at - 1) || _t[at - 1].Is("et") || _t[at - 1].Is("-")))
        {
            at--;
        }

        return at;
    }

    private bool IsBridge(int i) => _t[i].IsWord && FicheLexicon.BridgeWords.Contains(_t[i].Text);

    private bool HasDosage(int from, int to)
    {
        for (var i = from; i + 1 < to; i++)
        {
            if (_t[i].IsNumber && _t[i + 1].IsWord && DrugStrength.From(1, _t[i + 1].Text) is not null)
            {
                return true;
            }
        }

        var (slice, local) = Slice(from, to);
        var posology = PosologyParser.Read(slice, local);
        if (posology.Dose is not null || posology.TimesPerDay is not null || posology.Duration is not null)
        {
            return true;
        }

        // « Dalacine 300 »
        return DrugHitsIn(from, to).Any(h => h.End < to && _t[h.End].IsNumber);
    }

    private bool IsExamenVerbOnly(int from, int to)
    {
        var verbs = FindPhrases(from, to, FicheLexicon.ExamenVerbs);
        if (verbs.Count == 0)
        {
            return false;
        }

        for (var i = from; i < to; i++)
        {
            if (verbs.Any(v => v.Start <= i && i < v.End) || _t[i].IsPunct)
            {
                continue;
            }

            if (_t[i].IsNumber || !FicheLexicon.StopWords.Contains(_t[i].Text))
            {
                return false;
            }
        }

        return true;
    }

    private bool IsHeaderOnly(int from, int to)
    {
        var header = false;
        for (var i = from; i < to; i++)
        {
            var token = _t[i];
            if (token.IsPunct || _isDate[i])
            {
                continue;
            }

            if (token.IsNumber)
            {
                return false;
            }

            if (FicheLexicon.HeaderWords.Contains(token.Text))
            {
                header = true;
            }
            else if (!IsFiller(token.Text))
            {
                return false;
            }
        }

        return header;
    }

    // ── Writing the results ─────────────────────────────────────────────────────────────────────────────────

    private void AddLeftover(int from, int to, SentenceState state)
    {
        if (from < to && Meaningful(from, to))
        {
            state.Parts.Add(new NotePart(from, to, Raw(from, to), IsDental(from, to)));
        }

        Use(from, to);
    }

    /// <summary>A note of its own — a plan, money, a drug remark: never something to read again.</summary>
    private void AddNote(int from, int to)
    {
        if (from < to && Meaningful(from, to))
        {
            _notes.Add((from, Cap(Raw(from, to)), false));
        }

        Use(from, to);
    }

    private void AddImportant(SentenceState state, int from, int to)
    {
        _important.Add((from, Cap(Raw(from, to))));
        state.ImportantMode = true;
        state.ImportantIndex = _important.Count - 1;
        state.ImportantFrom = from;
        Use(from, to);
    }

    private void ExtendImportant(SentenceState state, int from, int to)
    {
        var (position, _) = _important[state.ImportantIndex];
        _important[state.ImportantIndex] = (position, Cap(Raw(state.ImportantFrom, to)));
        Use(from, to);
    }

    // ── Helpers ─────────────────────────────────────────────────────────────────────────────────────────────

    private bool Meaningful(int from, int to)
    {
        for (var i = from; i < to; i++)
        {
            if (IsMeaningful(i))
            {
                return true;
            }
        }

        return false;
    }

    private bool IsMeaningful(int i) =>
        !_isDate[i] && (_t[i].IsNumber || (_t[i].IsWord && _t[i].Text.Length > 1 && !IsFiller(_t[i].Text)));

    private bool IsDental(int from, int to)
    {
        for (var i = from; i < to; i++)
        {
            if (IsDentalToken(i))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>A tooth, a dental word, an act or a drug: worth a second reading.</summary>
    private bool IsDentalToken(int i)
    {
        var token = _t[i];
        if (_isDate[i])
        {
            return false;
        }

        if (token.IsNumber)
        {
            return ToothTextParser.IsToothNumber(_t, i);
        }

        return token.IsWord
               && (FicheLexicon.DentalKeywords.Contains(token.Text)
                   || FicheLexicon.DentalKeywords.Contains(token.Text.TrimEnd('s'))
                   || ActHitCovering(i) is { Match.IsStrong: true }
                   || DrugHitCovering(i) is not null
                   || WrittenAsADrug(i));
    }

    /// <summary>
    /// « Ogmentin 1g », « amoxi 500 mg »: a word nothing knows, followed by a strength — a drug the catalogue may hold
    /// under another spelling, which is what a dictated brand name often comes back as.
    /// </summary>
    private bool WrittenAsADrug(int i)
    {
        var word = _t[i].Text;
        if (word.Length < 4 || FicheLexicon.IsKnownWord(word)
            || ToothTextParser.AnatomyWords.Contains(word) || PosologyParser.PosologyWords.Contains(word))
        {
            return false;
        }

        var k = StrengthAt(i + 1, _t.Count);
        return k + 1 < _t.Count && _t[k].IsNumber && !_isDate[k] && _t[k + 1].IsWord
               && DrugStrength.From(DrugStrength.ValueOf(_t[k]), _t[k + 1].Text) is not null;
    }

    private static bool IsFiller(string word) =>
        FicheLexicon.StopWords.Contains(word) || FicheLexicon.NoiseWords.Contains(word);

    private IEnumerable<string> Words(int from, int to)
    {
        for (var i = from; i < to; i++)
        {
            if (_t[i].IsWord)
            {
                yield return _t[i].Text;
            }
        }
    }

    private string Key(Span span) => string.Join(' ', Words(span.Start, span.End));

    private void Use(int from, int to)
    {
        for (var k = Math.Max(0, from); k < to && k < _used.Length; k++)
        {
            _used[k] = true;
        }
    }

    /// <summary>A copy of the range for the sub-parsers, with what is already used marked.</summary>
    private (List<FicheToken> Slice, bool[] Local) Slice(int from, int to)
    {
        var local = new bool[to - from];
        Array.Copy(_used, from, local, 0, to - from);
        return (_t.GetRange(from, to - from), local);
    }

    private void Absorb(int from, bool[] local)
    {
        for (var k = 0; k < local.Length; k++)
        {
            _used[from + k] |= local[k];
        }
    }

    /// <summary>Every phrase of the list found in the range, longest first at each position, in order.</summary>
    private List<Span> FindPhrases(int from, int to, string[][] phrases)
    {
        var found = new List<Span>();
        for (var i = from; i < to; i++)
        {
            var best = -1;
            foreach (var phrase in phrases)
            {
                best = Math.Max(best, MatchPhraseAt(i, to, phrase));
            }

            if (best > i)
            {
                found.Add(new Span(i, best));
                i = best - 1;
            }
        }

        return found;
    }

    /// <summary>The end of <paramref name="words"/> read at <paramref name="at"/>, or -1. « ' » and « - » may sit between.</summary>
    private int MatchPhraseAt(int at, int to, string[] words, Func<string, string, bool>? same = null)
    {
        same ??= FicheTextReader.SameWord;
        var cursor = at;
        for (var w = 0; w < words.Length; w++)
        {
            if (w > 0)
            {
                while (cursor < to && _t[cursor].IsPunct && _t[cursor].Text is "'" or "-")
                {
                    cursor++;
                }
            }

            if (cursor >= to || !_t[cursor].IsWord || !same(_t[cursor].Text, words[w]))
            {
                return -1;
            }

            cursor++;
        }

        return cursor;
    }

    /// <summary>The doctor's words for a range, as written: trimmed, spaces collapsed, never re-cased.</summary>
    private string Raw(int from, int to)
    {
        if (from >= to)
        {
            return string.Empty;
        }

        var builder = new StringBuilder();
        var space = false;
        foreach (var c in _text[_t[from].Start.._t[to - 1].End])
        {
            if (char.IsWhiteSpace(c))
            {
                space = true;
                continue;
            }

            if (space && builder.Length > 0)
            {
                builder.Append(' ');
            }

            space = false;
            builder.Append(c);
        }

        return builder.ToString().Trim(',', ';', ':', '+', '-', '.', ' ');
    }

    private static string Cap(string value) =>
        value.Length == 0 ? value : char.ToUpper(value[0], French) + value[1..];
}
