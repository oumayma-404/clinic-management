namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Acts that were NOT done today: « pas d'extraction », « extraction 36 annulée », « ancienne couronne 26 »,
/// « extraction 36 faite hier ». They are a note, never a line of the fiche.
///
/// <para>⚠️ Only the act the words are about is held — the act right after « pas de », the act right before
/// « annulée » — so « détartrage pas d'extraction » keeps the détartrage and « pas de douleur, extraction 36 » keeps
/// the extraction. « extraction sans complication » holds nothing: « sans » holds an act only when one follows it.</para>
/// </summary>
internal sealed partial class FicheTextRun
{
    /// <summary>The first act of a clause that was not done today, with the words saying so; or null.</summary>
    private Span? HeldSpan(int from, int to, List<Head> heads)
    {
        var targets = heads.Where(h => h.Kind is HeadKind.Act or HeadKind.Examen).ToList();
        if (targets.Count == 0)
        {
            return null;
        }

        var held = new List<Span>();
        foreach (var marker in AfterMarkers(from, to))
        {
            if (HeadRightBefore(marker.Start, from, targets) is { } head)
            {
                held.Add(new Span(head.Kind == HeadKind.Act ? ActStart(head, from, heads) : head.Start, marker.End));
            }
        }

        foreach (var marker in FindPhrases(from, to, FicheLexicon.ActNegationsBefore)
                     .Concat(FindPhrases(from, to, FicheLexicon.PastBefore)))
        {
            if (held.Any(h => h.Start <= marker.Start && marker.Start < h.End))
            {
                continue;
            }

            if (HeadRightAfter(marker.End, to, targets) is { } head)
            {
                held.Add(new Span(marker.Start, HeldActEnd(head, heads, to)));
            }
        }

        return held.Count == 0 ? null : held.MinBy(h => h.Start);
    }

    /// <summary>
    /// Reads what is before the held act, notes the held act, then reads what is after it. Words around it that read
    /// nothing else are part of its note: « le patient a refusé l'extraction ».
    /// </summary>
    private bool ReadHeld(Span held, Clause clause, int sentenceTo, SentenceState state, List<Head> heads)
    {
        var (from, to) = (clause.From, clause.To);
        var start = heads.Any(h => h.End <= held.Start) || MoneyStart(from, held.Start) is not null ? held.Start : from;
        var end = heads.Any(h => h.Start >= held.End) || MoneyStart(held.End, to) is not null ? held.End : to;
        if (start > from && !ReadClause(new Clause { From = from, To = start }, sentenceTo, state))
        {
            return false;
        }

        AddNote(start, end);
        return end >= to || ReadClause(new Clause { From = end, To = to }, sentenceTo, state);
    }

    /// <summary>« non faite », « annulée », « hier », « il y a 2 ans », « en 2020 »: said after the act they hold.</summary>
    private List<Span> AfterMarkers(int from, int to)
    {
        var markers = FindPhrases(from, to, FicheLexicon.ActNegationsAfter)
            .Concat(FindPhrases(from, to, FicheLexicon.PastAfter)
                // « douleur depuis hier » is a complaint, not past work.
                .Where(m => !(m.Start > from && _t[m.Start - 1].Is("depuis"))))
            .ToList();

        for (var i = from; i < to; i++)
        {
            // « il y a 2 ans », « il y a quelques mois »
            if (MatchPhraseAt(i, to, new[] { "il", "y", "a" }) is var agoAt and > 0 && agoAt < to)
            {
                var k = agoAt;
                if (_t[k].IsNumber || (_t[k].IsWord && FicheLexicon.VagueCounts.Contains(_t[k].Text)))
                {
                    var end = k + 1 < to && _t[k + 1].IsWord && IsTimeUnit(_t[k + 1].Text) ? k + 2 : k + 1;
                    if (_t[k].IsWord || end == k + 2)
                    {
                        markers.Add(new Span(i, end));
                    }
                }
            }

            // « en 2020 »
            if (_t[i].Is("en") && i + 1 < to && _t[i + 1].IsNumber && !_isDate[i + 1]
                && _t[i + 1].Value >= 1950 && _t[i + 1].Value <= _seanceDay.Year)
            {
                markers.Add(new Span(i, i + 2));
            }
        }

        return markers.OrderBy(m => m.Start).ToList();
    }

    /// <summary>The act or examen just before <paramref name="at"/>, with only its teeth and little words between.</summary>
    private Head? HeadRightBefore(int at, int from, List<Head> targets)
    {
        for (var k = at - 1; k >= from; k--)
        {
            if (targets.FirstOrDefault(h => h.Start <= k && k < h.End) is { End: > 0 } head)
            {
                return head;
            }

            if (!Describes(k))
            {
                return null;
            }
        }

        return null;
    }

    /// <summary>The act or examen right after <paramref name="at"/>: « pas d'extraction », « refusé la radio ».</summary>
    private Head? HeadRightAfter(int at, int to, List<Head> targets)
    {
        var k = at;
        while (k < to && (_t[k].Is("'") || _t[k].Is("-") || (_t[k].IsWord && IsFiller(_t[k].Text))))
        {
            k++;
        }

        return targets.Where(h => h.Start == k).Select(h => (Head?)h).FirstOrDefault();
    }

    /// <summary>Where a held act's words end: its own words and teeth, up to the next thing said.</summary>
    private int HeldActEnd(Head head, List<Head> heads, int to)
    {
        var next = heads.Where(h => h.Start >= head.End).Select(h => h.Start).DefaultIfEmpty(to).Min();
        var end = head.End;
        for (var k = head.End; k < next; k++)
        {
            if (!Describes(k))
            {
                break;
            }

            if (!_t[k].IsPunct)
            {
                end = k + 1;
            }
        }

        return end;
    }

    /// <summary>A token that only completes the act beside it: a tooth, a face, an act's own word, a little word.</summary>
    private bool Describes(int k)
    {
        var token = _t[k];
        return (token.IsPunct && token.Text is "'" or "-" or "/")
               || _isDate[k]
               || ToothTextParser.IsToothNumber(_t, k)
               || (token.IsWord && (IsFiller(token.Text) || ActHitCovering(k) is not null
                                    || ToothTextParser.AnatomyWords.Contains(token.Text)));
    }

    /// <summary>Whether any words of the text say that an act was not done today.</summary>
    private bool HasHoldMarker(int from, int to) =>
        AfterMarkers(from, to).Count > 0
        || FindPhrases(from, to, FicheLexicon.ActNegationsBefore).Count > 0
        || FindPhrases(from, to, FicheLexicon.PastBefore).Count > 0;
}
