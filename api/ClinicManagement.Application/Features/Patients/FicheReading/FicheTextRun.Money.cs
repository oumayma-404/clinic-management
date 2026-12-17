using System.Globalization;

namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Money: « le total c'est 120 », « il a payé 500 ». One marker and one amount, or a total and a payment with one
/// amount each — anything else (« reste à payer 100 », « payé 50 sur 120 », a tooth beside the amount) stays a note.
///
/// <para>⚠️ Read, never guessed: a total said twice with two amounts is no total, and every money clause that is not
/// read keeps the doctor's words in the notes exactly as before.</para>
/// </summary>
internal sealed partial class FicheTextRun
{
    private enum MoneyKind { Total, Paid }

    /// <summary>One amount read from a clause [From, To).</summary>
    private sealed record MoneyRead(int From, int To, MoneyKind Kind, decimal Amount);

    private readonly List<MoneyRead> _money = new();

    /// <summary>The money part of a clause: read into the total / the payment, or kept as a note.</summary>
    private void ReadMoneyPart(int from, int to)
    {
        var reads = MoneyIn(from, to);
        if (reads is null)
        {
            AddNote(from, to);
            return;
        }

        // « payé en espèces 50 » keeps « En espèces », never the amount a second time.
        foreach (var (start, end) in WordsBesidesMoney(from, to))
        {
            AddNote(start, end);
        }

        foreach (var (kind, amount) in reads)
        {
            _money.Add(new MoneyRead(from, to, kind, amount));
        }

        Use(from, to);
    }

    /// <summary>The amounts of a money part, or null when it is not one plain total and / or payment.</summary>
    private List<(MoneyKind Kind, decimal Amount)>? MoneyIn(int from, int to)
    {
        var markers = FindPhrases(from, to, FicheLexicon.TotalMarkers).Select(s => (s.Start, s.End, Kind: MoneyKind.Total))
            .Concat(FindPhrases(from, to, FicheLexicon.PaidMarkers).Select(s => (s.Start, s.End, Kind: MoneyKind.Paid)))
            .OrderBy(m => m.Start)
            .ToList();

        // « prix » inside « prix total » and « doit » in « le total doit être 120 » say what the total is.
        if (FindPhrases(from, to, FicheLexicon.MoneyBlockers).Any(b =>
                !markers.Any(m => m.Start <= b.Start && b.End <= m.End)
                && !(Key(b) == "doit" && b.End < to && FicheLexicon.DebtWordsThatDescribe.Contains(_t[b.End].Text)
                     && markers.Any(m => m.Kind == MoneyKind.Total))))
        {
            return null;
        }
        if (markers.Count is 0 or > 2 || markers.Select(m => m.Kind).Distinct().Count() != markers.Count)
        {
            return null;
        }

        // « il n'a pas payé 100 » — nothing was handed over.
        var paid = markers.FirstOrDefault(m => m.Kind == MoneyKind.Paid);
        if (markers.Any(m => m.Kind == MoneyKind.Paid)
            && Enumerable.Range(from, paid.Start - from).Any(k => _t[k].IsWord && FicheLexicon.MoneyNegations.Contains(_t[k].Text)))
        {
            return null;
        }

        var amounts = Amounts(from, to);
        if (amounts.Count != markers.Count)
        {
            return null;
        }

        return markers.Select((m, i) => (m.Kind, amounts[i].Value)).ToList();
    }

    /// <summary>
    /// The amounts of a range, in order: « 120 », « 1 500 », « 62,5 », « mille cinq cents ». A number followed by a
    /// unit that is not money (« 15 jours », « 500 mg ») is not one, nor is a tooth.
    /// </summary>
    private List<(int Start, int End, decimal Value)> Amounts(int from, int to)
    {
        var amounts = new List<(int, int, decimal)>();
        for (var i = from; i < to; i++)
        {
            var token = _t[i];
            if (!token.IsNumber || _isDate[i] || _used[i])
            {
                continue;
            }

            var end = i + 1;
            decimal value;
            if (token.Value >= 0)
            {
                value = token.Value;

                // « 1 500 »: a group of three digits after a short number is the same amount.
                if (token.Value is >= 1 and <= 999 && end < to && _t[end].IsNumber && _t[end].Value >= 0
                    && _t[end].Text.Length == 3 && !_isDate[end])
                {
                    value = token.Value * 1000 + _t[end].Value;
                    end++;
                }
            }
            else if (!decimal.TryParse(token.Text, NumberStyles.Float, CultureInfo.InvariantCulture, out value))
            {
                continue;
            }

            var unitAfter = end < to && _t[end].IsWord ? _t[end].Text : null;
            if (unitAfter is not null && FicheLexicon.UnitWords.Contains(unitAfter)
                                      && !FicheLexicon.MoneyUnits.Contains(unitAfter))
            {
                i = end - 1;
                continue;
            }

            if (value <= 0 || (ToothTextParser.IsToothNumber(_t, i) && unitAfter is null && !IsAmountAfterMarker(i, from)))
            {
                i = end - 1;
                continue;
            }

            amounts.Add((i, end, value));
            i = end - 1;
        }

        return amounts;
    }

    /// <summary>« payé 46 »: right after a money word, a number that could be a tooth is the amount.</summary>
    private bool IsAmountAfterMarker(int at, int from)
    {
        var k = at - 1;
        while (k >= from && _t[k].IsWord && (IsFiller(_t[k].Text) || FicheLexicon.MoneyFillers.Contains(_t[k].Text)))
        {
            k--;
        }

        return k >= from && _t[k].IsWord
                         && (FindPhrases(k, k + 1, FicheLexicon.PaidMarkers).Count > 0
                             || FindPhrases(k, k + 1, FicheLexicon.TotalMarkers).Count > 0);
    }

    /// <summary>The words of a money part that say more than its money, as the runs they were written in.</summary>
    private List<(int Start, int End)> WordsBesidesMoney(int from, int to)
    {
        var money = new HashSet<int>();
        foreach (var span in FindPhrases(from, to, FicheLexicon.TotalMarkers)
                     .Concat(FindPhrases(from, to, FicheLexicon.PaidMarkers)))
        {
            for (var k = span.Start; k < span.End; k++)
            {
                money.Add(k);
            }
        }

        foreach (var (start, end, _) in Amounts(from, to))
        {
            for (var k = start; k < end; k++)
            {
                money.Add(k);
            }
        }

        bool Besides(int i) => !money.Contains(i) && IsMeaningful(i)
                               && !(_t[i].IsWord && (FicheLexicon.MoneyUnits.Contains(_t[i].Text)
                                                     || FicheLexicon.MoneyFillers.Contains(_t[i].Text)));

        var runs = new List<(int Start, int End)>();
        for (var i = from; i < to; i++)
        {
            if (!Besides(i))
            {
                continue;
            }

            if (runs.Count > 0 && Enumerable.Range(runs[^1].End, i - runs[^1].End)
                    .All(g => !money.Contains(g) && (_t[g].IsPunct || !IsMeaningful(g))))
            {
                runs[^1] = (runs[^1].Start, i + 1);
                continue;
            }

            var start = i;
            while (start - 1 >= from && _t[start - 1].IsWord && FicheLexicon.StopWords.Contains(_t[start - 1].Text))
            {
                start--;
            }

            runs.Add((start, i + 1));
        }

        return runs;
    }

    /// <summary>
    /// The text's total and payment, each when every clause that said one agrees. A disagreeing one is read as
    /// nothing, and the clauses that said it become notes again.
    /// </summary>
    private ReadMoney? DecideMoney()
    {
        ReadAmount? Decide(MoneyKind kind)
        {
            var said = _money.Where(m => m.Kind == kind).ToList();
            if (said.Count == 0)
            {
                return null;
            }

            if (said.Select(m => m.Amount).Distinct().Count() == 1)
            {
                return new ReadAmount(said[0].Amount, string.Join(", ", said
                    .DistinctBy(m => m.From)
                    .OrderBy(m => m.From)
                    .Select(m => Cap(Raw(m.From, m.To)))));
            }

            foreach (var clause in said.DistinctBy(m => m.From))
            {
                _notes.RemoveAll(n => clause.From <= n.Position && n.Position < clause.To);
                _notes.Add((clause.From, Cap(Raw(clause.From, clause.To)), false));
            }

            return null;
        }

        var total = Decide(MoneyKind.Total);
        var paid = Decide(MoneyKind.Paid);
        return total is null && paid is null ? null : new ReadMoney(total, paid);
    }
}
