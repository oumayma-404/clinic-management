using System.Globalization;
using System.Text;
using ClinicManagement.Domain.Common;

namespace ClinicManagement.Application.Features.Patients.FicheReading;

internal enum FicheTokenKind { Word, Number, Punct }

/// <summary>One word, number or sign of the doctor's text. <see cref="Text"/> is folded (lower case, no accents);
/// <see cref="Start"/>/<see cref="End"/> index the ORIGINAL text, so a note keeps the doctor's own spelling.</summary>
internal readonly record struct FicheToken(
    FicheTokenKind Kind, string Text, int Start, int End, int Value = 0, bool AllUpper = false)
{
    public bool IsWord => Kind == FicheTokenKind.Word;
    public bool IsNumber => Kind == FicheTokenKind.Number;
    public bool IsPunct => Kind == FicheTokenKind.Punct;
    public bool Is(string folded) => Text == folded;
}

internal static class FicheText
{
    private static readonly Dictionary<string, int> Units = new(StringComparer.Ordinal)
    {
        ["un"] = 1, ["une"] = 1, ["deux"] = 2, ["trois"] = 3, ["quatre"] = 4, ["cinq"] = 5, ["six"] = 6,
        ["sept"] = 7, ["huit"] = 8, ["neuf"] = 9, ["dix"] = 10, ["onze"] = 11, ["douze"] = 12, ["treize"] = 13,
        ["quatorze"] = 14, ["quinze"] = 15, ["seize"] = 16,
    };

    private static readonly Dictionary<string, int> Tens = new(StringComparer.Ordinal)
    {
        ["vingt"] = 20, ["vingts"] = 20, ["trente"] = 30, ["quarante"] = 40, ["cinquante"] = 50, ["soixante"] = 60,
    };

    // « un » / « une » are articles unless a count follows: « une fois », « un comprimé ».
    private static readonly HashSet<string> CountedNouns = new(StringComparer.Ordinal)
    {
        "fois", "comprime", "comprimes", "cp", "gelule", "gelules", "sachet", "sachets", "jour", "jours", "semaine",
        "semaines", "mois", "cuillere", "cuilleres", "goutte", "gouttes", "application", "applications", "prise",
        "prises", "bain", "bains", "ampoule", "ampoules",
    };

    public static string Fold(string value)
    {
        var builder = new StringBuilder(value.Length);
        foreach (var c in value)
        {
            builder.Append(FoldChar(c));
        }

        return builder.ToString();
    }

    /// <summary>One char in, one char out — which is what keeps folded and original indices aligned.</summary>
    public static char FoldChar(char c)
    {
        if (c is '’' or '‘' or '`')
        {
            return '\'';
        }

        var lower = char.ToLowerInvariant(c);
        if (lower < 128)
        {
            return lower;
        }

        foreach (var part in lower.ToString().Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(part) != UnicodeCategory.NonSpacingMark)
            {
                return part;
            }
        }

        return lower;
    }

    public static List<FicheToken> Tokenize(string text)
    {
        var raw = new List<FicheToken>();
        var i = 0;
        while (i < text.Length)
        {
            var c = text[i];
            if (char.IsLetter(c))
            {
                var start = i;
                while (i < text.Length && char.IsLetter(text[i]))
                {
                    i++;
                }

                var original = text[start..i];
                raw.Add(new FicheToken(FicheTokenKind.Word, Fold(original), start, i,
                    AllUpper: original.All(char.IsUpper)));
            }
            else if (char.IsDigit(c))
            {
                var start = i;
                while (i < text.Length && char.IsDigit(text[i]))
                {
                    i++;
                }

                // « ٣٦ » is 36: every script's digits are read, as ASCII, so nothing downstream parses a foreign one.
                var digits = AsciiDigits(text[start..i]);
                var value = digits.Length <= 6 ? int.Parse(digits, CultureInfo.InvariantCulture) : 0;

                // « 62,5 mg » is one number; « 14,15 » is two teeth. A comma between two valid teeth is a list — unless
                // it is money: « total 11,25 », « 45,55 dt ».
                if (i + 1 < text.Length && text[i] is ',' or '.' && char.IsDigit(text[i + 1]))
                {
                    var fractionEnd = i + 1;
                    while (fractionEnd < text.Length && char.IsDigit(text[fractionEnd]))
                    {
                        fractionEnd++;
                    }

                    var fraction = AsciiDigits(text[(i + 1)..fractionEnd]);
                    var bothTeeth = fraction.Length <= 2
                                    && FdiTooth.IsValid(value)
                                    && FdiTooth.IsValid(int.Parse(fraction, CultureInfo.InvariantCulture))
                                    && !IsMoneyAround(raw, text, fractionEnd);
                    if (!bothTeeth)
                    {
                        raw.Add(new FicheToken(FicheTokenKind.Number, $"{digits}.{fraction}", start, fractionEnd, -1));
                        i = fractionEnd;
                        continue;
                    }
                }

                raw.Add(new FicheToken(FicheTokenKind.Number, digits, start, i, value));
            }
            else if (c == '\n')
            {
                raw.Add(new FicheToken(FicheTokenKind.Punct, "\n", i, i + 1));
                i++;
            }
            else if (char.IsWhiteSpace(c))
            {
                i++;
            }
            else
            {
                raw.Add(new FicheToken(FicheTokenKind.Punct, FoldChar(c).ToString(), i, i + 1));
                i++;
            }
        }

        return ReadNumberWords(raw);
    }

    private static string AsciiDigits(string digits)
    {
        var builder = new StringBuilder(digits.Length);
        foreach (var d in digits)
        {
            builder.Append((char)('0' + (int)char.GetNumericValue(d)));
        }

        return builder.ToString();
    }

    /// <summary>Whether an amount is being said: a total or payment word just before, or a currency just after.</summary>
    private static bool IsMoneyAround(List<FicheToken> before, string text, int after)
    {
        var k = before.Count - 1;
        while (k >= 0 && (before[k].Is(":") || (before[k].IsWord && (FicheLexicon.StopWords.Contains(before[k].Text)
                                                                    || FicheLexicon.MoneyFillers.Contains(before[k].Text)))))
        {
            k--;
        }

        if (k >= 0 && before[k].IsWord && FicheLexicon.AmountWords.Contains(before[k].Text))
        {
            return true;
        }

        var start = after;
        while (start < text.Length && char.IsWhiteSpace(text[start]))
        {
            start++;
        }

        var end = start;
        while (end < text.Length && char.IsLetter(text[end]))
        {
            end++;
        }

        return end > start && FicheLexicon.MoneyUnits.Contains(Fold(text[start..end]));
    }

    /// <summary>« trente-six » → 36, « trois fois » → 3 fois. Teeth and posology are dictated as words.</summary>
    private static List<FicheToken> ReadNumberWords(List<FicheToken> tokens)
    {
        var result = new List<FicheToken>(tokens.Count);
        var i = 0;
        while (i < tokens.Count)
        {
            if (tokens[i].IsWord && TryReadNumber(tokens, i, out var value, out var next))
            {
                result.Add(new FicheToken(FicheTokenKind.Number,
                    value.ToString(CultureInfo.InvariantCulture), tokens[i].Start, tokens[next - 1].End, value));
                i = next;
                continue;
            }

            result.Add(tokens[i]);
            i++;
        }

        return result;
    }

    /// <summary>« mille cinq cents » → 1500, « deux cents » → 200: amounts and strengths are dictated too.</summary>
    private static bool TryReadNumber(List<FicheToken> tokens, int at, out int value, out int next)
    {
        if (tokens[at].Is("mille"))
        {
            value = 1000;
            next = at + 1;
            if (NextWord(tokens, next, out var restAt) && TryReadHundreds(tokens, restAt, out var rest, out var restNext))
            {
                value += rest;
                next = restNext;
            }

            return true;
        }

        if (!TryReadHundreds(tokens, at, out value, out next))
        {
            return false;
        }

        if (value is >= 2 and <= 999 && NextWord(tokens, next, out var milleAt) && tokens[milleAt].Is("mille"))
        {
            value *= 1000;
            next = milleAt + 1;
            if (NextWord(tokens, next, out var restAt) && TryReadHundreds(tokens, restAt, out var rest, out var restNext))
            {
                value += rest;
                next = restNext;
            }
        }

        return true;
    }

    private static bool IsCent(FicheToken token) => token.Is("cent") || token.Is("cents");

    private static bool TryReadHundreds(List<FicheToken> tokens, int at, out int value, out int next)
    {
        if (IsCent(tokens[at]))
        {
            value = 100;
            next = at + 1;
        }
        else if (!TryReadBelowHundred(tokens, at, out value, out next))
        {
            return false;
        }
        else if (value is >= 2 and <= 9 && NextWord(tokens, next, out var centAt) && IsCent(tokens[centAt]))
        {
            value *= 100;
            next = centAt + 1;
        }
        else
        {
            return true;
        }

        if (NextWord(tokens, next, out var restAt) && TryReadBelowHundred(tokens, restAt, out var rest, out var restNext))
        {
            value += rest;
            next = restNext;
        }

        return true;
    }

    private static bool TryReadBelowHundred(List<FicheToken> tokens, int at, out int value, out int next)
    {
        value = 0;
        next = at;
        var first = tokens[at].Text;

        if (first == "quatre" && NextWord(tokens, at + 1, out var vingtAt) && tokens[vingtAt].Text is "vingt" or "vingts")
        {
            value = 80;
            next = vingtAt + 1;
        }
        else if (Tens.TryGetValue(first, out var tens))
        {
            value = tens;
            next = at + 1;
        }
        else if (Units.TryGetValue(first, out var unit))
        {
            if (unit == 1 && !(at + 1 < tokens.Count && tokens[at + 1].IsWord && CountedNouns.Contains(tokens[at + 1].Text)))
            {
                return false;
            }

            value = unit;
            next = at + 1;
            if (unit == 10 && NextWord(tokens, at + 1, out var teenAt) && Units.TryGetValue(tokens[teenAt].Text, out var teen)
                && teen is >= 7 and <= 9)
            {
                value = 10 + teen;
                next = teenAt + 1;
            }

            return true;
        }
        else
        {
            return false;
        }

        // After a ten: « -six », « et un », « -dix-sept » (soixante-dix-sept, quatre-vingt-dix-neuf).
        var cursor = next;
        if (cursor < tokens.Count && tokens[cursor].IsPunct && tokens[cursor].Text == "-")
        {
            cursor++;
        }
        else if (cursor < tokens.Count && tokens[cursor].Is("et"))
        {
            cursor++;
        }

        if (cursor < tokens.Count && tokens[cursor].IsWord && Units.TryGetValue(tokens[cursor].Text, out var add))
        {
            var end = cursor + 1;
            if (add == 10 && NextWord(tokens, end, out var teenAt) && Units.TryGetValue(tokens[teenAt].Text, out var teen)
                && teen is >= 7 and <= 9)
            {
                add = 10 + teen;
                end = teenAt + 1;
            }

            var allowed = value is 60 or 80 ? add is >= 1 and <= 19 : add is >= 1 and <= 9;
            if (allowed)
            {
                value += add;
                next = end;
            }
        }

        return true;
    }

    private static bool NextWord(List<FicheToken> tokens, int from, out int at)
    {
        at = from;
        if (at < tokens.Count && tokens[at].IsPunct && tokens[at].Text == "-")
        {
            at++;
        }

        return at < tokens.Count && tokens[at].IsWord;
    }

    /// <summary>The doctor's own words for a span, trimmed, first letter up — what a note shows.</summary>
    public static string Phrase(string text, IReadOnlyList<FicheToken> tokens, int from, int to)
    {
        if (from >= to)
        {
            return string.Empty;
        }

        var phrase = text[tokens[from].Start..tokens[to - 1].End].Trim().Trim(',', ';', ':', '+', '-', '.', ' ').Trim();
        return phrase.Length == 0 ? phrase : char.ToUpper(phrase[0], CultureInfo.GetCultureInfo("fr-FR")) + phrase[1..];
    }

    /// <summary>Damerau-free Levenshtein with an early exit; the lists it compares are a few dozen words.</summary>
    public static int Distance(string a, string b, int cap)
    {
        if (Math.Abs(a.Length - b.Length) > cap)
        {
            return cap + 1;
        }

        var previous = new int[b.Length + 1];
        var current = new int[b.Length + 1];
        for (var j = 0; j <= b.Length; j++)
        {
            previous[j] = j;
        }

        for (var i = 1; i <= a.Length; i++)
        {
            current[0] = i;
            var rowMin = current[0];
            for (var j = 1; j <= b.Length; j++)
            {
                var cost = a[i - 1] == b[j - 1] ? 0 : 1;
                current[j] = Math.Min(Math.Min(current[j - 1] + 1, previous[j] + 1), previous[j - 1] + cost);
                rowMin = Math.Min(rowMin, current[j]);
            }

            if (rowMin > cap)
            {
                return cap + 1;
            }

            (previous, current) = (current, previous);
        }

        return previous[b.Length];
    }

    /// <summary>A letter typed several times in a row, once: « doliprannne » → « doliprane ».</summary>
    public static string Squeeze(string word)
    {
        var builder = new System.Text.StringBuilder(word.Length);
        foreach (var c in word)
        {
            if (builder.Length == 0 || builder[^1] != c)
            {
                builder.Append(c);
            }
        }

        return builder.ToString();
    }

    /// <summary>
    /// The one fuzzy rule: exact, singular/plural, then one slip from 5 letters and two from 10. Two slips at 8
    /// letters made « inclusion » read as « incision », i.e. a dent incluse billed as a drained abscess.
    /// </summary>
    public static bool Like(string word, string known)
    {
        if (word == known)
        {
            return true;
        }

        var w = word.TrimEnd('s', 'x');
        var k = known.TrimEnd('s', 'x');
        if (w == k)
        {
            return true;
        }

        if (Math.Min(w.Length, k.Length) < 5)
        {
            return false;
        }

        var cap = k.Length >= 10 ? 2 : 1;
        return Distance(w, k, cap) <= cap;
    }
}
