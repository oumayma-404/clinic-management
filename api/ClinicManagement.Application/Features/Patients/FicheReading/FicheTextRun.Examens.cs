namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Examens: what the doctor asks a laboratory or an imaging centre for.
///
/// <para>⚠️ An image is an examen only when it is ASKED for — after a verb (« demander une panoramique ») or under
/// « Examens : ». Otherwise « radio 36 » is the act done at the chair. A laboratory test is asked for unless a value
/// follows it: « INR 2,5 » is a result, and belongs with the « sous AVK » it was written beside.</para>
/// </summary>
internal sealed partial class FicheTextRun
{
    private readonly record struct ExamenNoun(int Start, int End, bool IsLab);

    /// <summary>A verb or a noun that makes a range an examen. Verbs count only with a noun after them.</summary>
    private readonly record struct ExamenEvent(int Start, int End, bool IsNoun);

    /// <summary>After a laboratory test, these say it is a result, not a request.</summary>
    private static readonly HashSet<string> ResultWords = new(StringComparer.Ordinal)
    {
        "normal", "normale", "normaux", "normales", "ok", "bon", "bonne", "correct", "correcte", "eleve", "elevee",
        "bas", "basse", "perturbe", "perturbee", "negatif", "negative", "positif", "positive", "stable", "equilibre",
        "equilibree", "limite",
    };

    private List<ExamenNoun> ExamenNouns(int from, int to)
    {
        var nouns = FindPhrases(from, to, FicheLexicon.LabNouns)
            .Select(s => new ExamenNoun(s.Start, s.End, true))
            .ToList();
        foreach (var span in FindPhrases(from, to, FicheLexicon.RadiographyNouns))
        {
            if (!nouns.Any(n => n.Start < span.End && span.Start < n.End))
            {
                nouns.Add(new ExamenNoun(span.Start, span.End, false));
            }
        }

        nouns.RemoveAll(n => _used[n.Start]);
        nouns.Sort((a, b) => a.Start.CompareTo(b.Start));
        return nouns;
    }

    /// <summary>The verbs and nouns of a range that ask for an examen.</summary>
    private List<ExamenEvent> ExamenEvents(int from, int to)
    {
        var nouns = ExamenNouns(from, to);
        var verbs = FindPhrases(from, to, FicheLexicon.ExamenVerbs)
            .Where(v => !_used[v.Start] && nouns.Any(n => n.Start >= v.End))
            .ToList();

        var events = verbs.Select(v => new ExamenEvent(v.Start, v.End, false)).ToList();
        foreach (var noun in nouns)
        {
            var asked = verbs.Any(v => v.End <= noun.Start)
                        || (noun.IsLab ? !IsResult(noun.End, to) : _examenContext);
            if (asked)
            {
                events.Add(new ExamenEvent(noun.Start, noun.End, true));
            }
        }

        events.Sort((a, b) => a.Start.CompareTo(b.Start));
        return events;
    }

    /// <summary>« INR 2,5 », « glycémie à 1,1 », « NFS normale ».</summary>
    private bool IsResult(int at, int to)
    {
        var k = at;
        while (k < to && (_t[k].IsPunct || (_t[k].IsWord && FicheLexicon.StopWords.Contains(_t[k].Text))))
        {
            if (_t[k].Is("=") || _t[k].Is(":"))
            {
                return true;
            }

            k++;
        }

        return k < to && (_t[k].IsNumber || (_t[k].IsWord && ResultWords.Contains(_t[k].Text)));
    }

    /// <summary>One examen per noun group: « une panoramique et un bilan sanguin » is two requests.</summary>
    private void ReadExamenPart(int from, int to, SentenceState state)
    {
        var nouns = ExamenEvents(_clause.Start, _clause.End)
            .Where(e => e.IsNoun && e.Start >= from && e.End <= to)
            .ToList();
        if (nouns.Count == 0)
        {
            AddLeftover(from, to, state);
            return;
        }

        var cuts = new List<int>();
        var pieceStart = from;
        for (var k = from; k < to; k++)
        {
            var token = _t[k];
            var joiner = (token.IsWord && token.Is("et")) || (token.IsPunct && token.Text is "+" or ",");
            if (joiner && !InsideParentheses(k, from)
                       && nouns.Any(n => n.Start >= pieceStart && n.End <= k) && nouns.Any(n => n.Start > k))
            {
                cuts.Add(k);
                pieceStart = k + 1;
            }
        }

        var start = from;
        foreach (var end in cuts.Append(to))
        {
            ReadExamenPiece(start, end, nouns, state);
            start = end + 1;
        }

        Use(from, to);
    }

    private void ReadExamenPiece(int from, int to, List<ExamenEvent> nouns, SentenceState state)
    {
        var first = nouns.Where(n => n.Start >= from && n.End <= to).Select(n => (int?)n.Start).FirstOrDefault();
        if (first is not { } firstNoun)
        {
            AddLeftover(from, to, state);
            return;
        }

        // « Demander une radio panoramique » is asked as « Radio panoramique ».
        var verbs = FindPhrases(from, to, FicheLexicon.ExamenVerbs);
        var start = from;
        while (start < firstNoun)
        {
            var verb = verbs.FirstOrDefault(v => v.Start == start);
            if (verb.End > verb.Start)
            {
                start = verb.End;
                continue;
            }

            var token = _t[start];
            if (token.IsPunct || (token.IsWord && (IsFiller(token.Text) || token.Is("faire"))))
            {
                start++;
                continue;
            }

            break;
        }

        var text = Raw(start, to);
        if (text.Length > 0)
        {
            _examens.Add((start, Cap(text)));
        }

        Use(from, to);
    }

    /// <summary>Whether token <paramref name="at"/> sits inside « ( … ) » opened at or after <paramref name="from"/>.</summary>
    private bool InsideParentheses(int at, int from)
    {
        var depth = 0;
        for (var k = from; k < at; k++)
        {
            if (_t[k].Is("("))
            {
                depth++;
            }
            else if (_t[k].Is(")") && depth > 0)
            {
                depth--;
            }
        }

        return depth > 0;
    }
}
