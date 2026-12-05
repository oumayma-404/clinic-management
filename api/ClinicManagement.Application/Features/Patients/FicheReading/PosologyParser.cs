using System.Globalization;

namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// A prescribed line's posology, in the fields the ordonnance prints: « {Dose} * {TimesPerDay} / jour pendant
/// {Duration} {DurationUnit} ». Each is null when the doctor did not say it.
/// </summary>
public sealed record Posology(string? Dose, string? TimesPerDay, string? Duration, string? DurationUnit);

/// <summary>
/// « 1 cp 3 fois par jour pendant 7 jours », « 2x/j », « 3/j », « matin et soir », « toutes les 8 h », « 7j »,
/// « une semaine », « 1 mois », « 3*7 ».
///
/// <para>⚠️ A week is written as days (« 1 semaine » → 7 jours): the ordonnance knows only jours and mois.</para>
/// <para>⚠️ One time-of-day word (« le soir ») gives 1 / jour but stays in the note: « 1 / jour » alone would lose
/// WHEN, which is the half the patient needs.</para>
/// </summary>
public static class PosologyParser
{
    private static readonly Dictionary<string, (string One, string Many)> DoseUnits = new(StringComparer.Ordinal)
    {
        ["comprime"] = ("comprimé", "comprimés"), ["comprimes"] = ("comprimé", "comprimés"),
        ["cp"] = ("comprimé", "comprimés"), ["cps"] = ("comprimé", "comprimés"), ["cpr"] = ("comprimé", "comprimés"),
        ["gelule"] = ("gélule", "gélules"), ["gelules"] = ("gélule", "gélules"), ["gel"] = ("gélule", "gélules"),
        ["sachet"] = ("sachet", "sachets"), ["sachets"] = ("sachet", "sachets"),
        ["cuillere"] = ("cuillère", "cuillères"), ["cuilleres"] = ("cuillère", "cuillères"),
        ["cac"] = ("cuillère à café", "cuillères à café"), ["cas"] = ("cuillère à soupe", "cuillères à soupe"),
        ["goutte"] = ("goutte", "gouttes"), ["gouttes"] = ("goutte", "gouttes"), ["gtt"] = ("goutte", "gouttes"),
        ["bain"] = ("bain de bouche", "bains de bouche"), ["bains"] = ("bain de bouche", "bains de bouche"),
        ["application"] = ("application", "applications"), ["applications"] = ("application", "applications"),
        ["suppositoire"] = ("suppositoire", "suppositoires"), ["suppositoires"] = ("suppositoire", "suppositoires"),
        ["suppo"] = ("suppositoire", "suppositoires"),
        ["ampoule"] = ("ampoule", "ampoules"), ["ampoules"] = ("ampoule", "ampoules"), ["amp"] = ("ampoule", "ampoules"),
        ["dose"] = ("dose", "doses"), ["doses"] = ("dose", "doses"),
        ["mesure"] = ("mesure", "mesures"), ["mesures"] = ("mesure", "mesures"),
        ["pulverisation"] = ("pulvérisation", "pulvérisations"), ["pulverisations"] = ("pulvérisation", "pulvérisations"),
        ["pastille"] = ("pastille", "pastilles"), ["pastilles"] = ("pastille", "pastilles"),
        ["injection"] = ("injection", "injections"), ["injections"] = ("injection", "injections"),
    };

    private static readonly HashSet<string> TimesOfDay = new(StringComparer.Ordinal) { "matin", "midi", "soir", "coucher" };
    private static readonly HashSet<string> DurationLeads = new(StringComparer.Ordinal)
    {
        "pendant", "pdt", "durant", "sur", "x", "qsp", "pour",
    };

    private static readonly HashSet<string> PerDayWords = new(StringComparer.Ordinal) { "j", "jour", "jr", "24h" };

    /// <summary>Every word this parser reads.</summary>
    internal static IReadOnlyCollection<string> PosologyWords { get; } = DoseUnits.Keys.Concat(TimesOfDay)
        .Concat(DurationLeads).Concat(PerDayWords)
        .Concat(new[] { "fois", "par", "prise", "prises", "toutes", "tous", "heures", "heure", "h", "bouche", "cafe", "soupe" })
        .ToArray();

    /// <summary>Reads a whole text — the entry point the tests use.</summary>
    public static Posology Parse(string text)
    {
        var tokens = FicheText.Tokenize(text);
        return Read(tokens, new bool[tokens.Count]);
    }

    /// <summary>Reads a drug's segment, marking what it used as consumed.</summary>
    internal static Posology Read(IReadOnlyList<FicheToken> t, bool[] consumed)
    {
        string? dose = null;
        string? times = null;
        string? duration = null;
        string? unit = null;

        for (var i = 0; i < t.Count; i++)
        {
            if (consumed[i])
            {
                continue;
            }

            dose ??= TryDose(t, i, consumed);
            if (!consumed[i] && times is null && duration is null
                && TryTimesForDays(t, i, consumed, dose is not null) is { } perDayForDays)
            {
                (times, duration, unit) = (perDayForDays.Times, perDayForDays.Days, "jours");
            }

            if (!consumed[i])
            {
                times ??= TryTimes(t, i, consumed);
            }

            if (!consumed[i] && duration is null && TryDuration(t, i, consumed) is { } found)
            {
                (duration, unit) = found;
            }
        }

        times ??= TimesOfDayCount(t, consumed);
        return new Posology(dose, times, duration, unit);
    }

    private static string? TryDose(IReadOnlyList<FicheToken> t, int i, bool[] consumed)
    {
        if (!t[i].IsNumber)
        {
            return null;
        }

        // « 1/2 cp »
        var numberEnd = i;
        var amount = Display(t[i]);
        if (i + 2 < t.Count && t[i + 1].Is("/") && t[i + 2].IsNumber && t[i + 2].Value > 0)
        {
            numberEnd = i + 2;
            amount = $"{t[i].Text}/{t[i + 2].Text}";
        }

        var unitAt = numberEnd + 1;
        if (unitAt >= t.Count || !t[unitAt].IsWord || consumed[unitAt]
            || !DoseUnits.TryGetValue(t[unitAt].Text, out var words))
        {
            return null;
        }

        var many = numberEnd == i && t[i].Value > 1;
        var label = many ? words.Many : words.One;
        var end = unitAt;

        // « bain de bouche », « cuillère à café »
        if (words.One == "bain de bouche" && end + 2 < t.Count && t[end + 1].Is("de") && t[end + 2].Is("bouche"))
        {
            end += 2;
        }
        else if (words.One == "cuillère" && end + 2 < t.Count && t[end + 1].Is("a")
                 && t[end + 2].Text is "cafe" or "soupe")
        {
            label = $"{label} à {(t[end + 2].Is("cafe") ? "café" : "soupe")}";
            end += 2;
        }

        Consume(consumed, i, end);
        return $"{amount} {label}";
    }

    private static string? TryTimes(IReadOnlyList<FicheToken> t, int i, bool[] consumed)
    {
        // « toutes les 8 h »
        if (t[i].Is("toutes") && i + 3 < t.Count && t[i + 1].Is("les") && t[i + 2].IsNumber
            && t[i + 3].Text is "h" or "heures" or "heure" && t[i + 2].Value is > 0 and <= 24 && 24 % t[i + 2].Value == 0)
        {
            Consume(consumed, i, i + 3);
            return (24 / t[i + 2].Value).ToString(CultureInfo.InvariantCulture);
        }

        // « x2/j », « x 3 par jour »
        if (t[i].Is("x") && i + 1 < t.Count && t[i + 1].IsNumber && PerDayAfter(t, i + 2) is { } xEnd)
        {
            Consume(consumed, i, xEnd);
            return Display(t[i + 1]);
        }

        if (!t[i].IsNumber || t[i].Value <= 0 || t[i].Value > 12 || i + 1 >= t.Count)
        {
            return null;
        }

        var next = t[i + 1];
        var count = Display(t[i]);

        // « 3 fois (par jour) », « 2x(/j) », « 2 prises par jour »
        if (next.Text is "fois" or "x" or "prise" or "prises")
        {
            var end = PerDayAfter(t, i + 2) ?? i + 1;
            if (next.Text is "prise" or "prises" && end == i + 1)
            {
                return null;
            }

            // « 1 g x 7 jours » is a duration; « 2x 7j » (glued) is twice a day.
            var glued = t[i].End == next.Start;
            if (next.Is("x") && end == i + 1 && !glued && i + 2 < t.Count && t[i + 2].IsNumber)
            {
                return null;
            }

            Consume(consumed, i, end);
            return count;
        }

        // « 3/j », « 3 par jour »
        if (PerDayAfter(t, i + 1) is { } perDayEnd)
        {
            Consume(consumed, i, perDayEnd);
            return count;
        }

        return null;
    }

    /// <summary>
    /// « 3*7 », « 3x7 », « 3*7j »: so many a day for so many days. Without a dose said, a second number of 6 or less is
    /// left alone — « 1*3 » may be one comprimé three times a day.
    /// </summary>
    private static (string Times, string Days)? TryTimesForDays(
        IReadOnlyList<FicheToken> t, int i, bool[] consumed, bool doseSaid)
    {
        if (!t[i].IsNumber || t[i].Value is < 1 or > 6 || i + 2 >= t.Count || !(t[i + 1].Is("*") || t[i + 1].Is("x"))
            || !t[i + 2].IsNumber || t[i + 2].Value is < 1 or > 90 || consumed[i + 2]
            || (i >= 1 && (t[i - 1].Is("*") || t[i - 1].Is("x") || t[i - 1].Is("/"))))
        {
            return null;
        }

        var end = i + 2;
        if (i + 3 < t.Count && t[i + 3] is var after && (after.IsWord || after.IsPunct))
        {
            if (after.IsWord && FicheLexicon.DayUnits.Contains(after.Text))
            {
                end = i + 3;
            }
            else if (after.Is("/") || after.Is("*") || after.Is("x")
                     || (after.IsWord && (FicheLexicon.UnitWords.Contains(after.Text) || DoseUnits.ContainsKey(after.Text)
                                          || after.Text is "par" or "prise" or "prises")))
            {
                return null;
            }
        }

        if (end == i + 2 && !doseSaid && t[i + 2].Value <= 6)
        {
            return null;
        }

        Consume(consumed, i, end);
        return (Display(t[i]), Display(t[i + 2]));
    }

    /// <summary>The end of « /j », « / jour », « par jour », « par 24h » starting at <paramref name="at"/>.</summary>
    private static int? PerDayAfter(IReadOnlyList<FicheToken> t, int at)
    {
        if (at + 1 < t.Count && (t[at].Is("/") || t[at].Is("par")))
        {
            if (t[at + 1].IsWord && PerDayWords.Contains(t[at + 1].Text))
            {
                return at + 1;
            }

            // « par 24 h »
            if (t[at + 1].IsNumber && t[at + 1].Value == 24 && at + 2 < t.Count && t[at + 2].Text is "h" or "heures")
            {
                return at + 2;
            }
        }

        return null;
    }

    private static (string Duration, string Unit)? TryDuration(IReadOnlyList<FicheToken> t, int i, bool[] consumed)
    {
        var start = i;
        var numberAt = i;
        if (t[i].IsWord && DurationLeads.Contains(t[i].Text))
        {
            numberAt = i + 1;
        }
        else if (!t[i].IsNumber)
        {
            return null;
        }
        else if (i >= 1 && t[i - 1].IsWord && t[i - 1].Text is "dans" or "tous" or "toutes" or "les")
        {
            // « dans 15 jours » is a plan; « tous les 3 jours » is a rhythm.
            return null;
        }

        if (numberAt + 1 >= t.Count || !t[numberAt].IsNumber || t[numberAt].Value <= 0 || consumed[numberAt])
        {
            return null;
        }

        var unitWord = t[numberAt + 1];
        if (!unitWord.IsWord)
        {
            return null;
        }

        var n = t[numberAt].Value;
        (string, string)? found = unitWord.Text switch
        {
            var w when FicheLexicon.DayUnits.Contains(w) && !IsElision(t, numberAt + 1) =>
                (n.ToString(CultureInfo.InvariantCulture), "jours"),
            var w when FicheLexicon.WeekUnits.Contains(w) => ((n * 7).ToString(CultureInfo.InvariantCulture), "jours"),
            var w when FicheLexicon.MonthUnits.Contains(w) => (n.ToString(CultureInfo.InvariantCulture), "mois"),
            _ => null,
        };

        if (found is null)
        {
            return null;
        }

        Consume(consumed, start, numberAt + 1);
        return found;
    }

    private static bool IsElision(IReadOnlyList<FicheToken> t, int at) =>
        at + 1 < t.Count && t[at + 1].Is("'");

    /// <summary>« matin et soir » → 2; « matin, midi et soir » → 3. One word alone is left for the note.</summary>
    private static string? TimesOfDayCount(IReadOnlyList<FicheToken> t, bool[] consumed)
    {
        var at = new List<int>();
        for (var i = 0; i < t.Count; i++)
        {
            if (!consumed[i] && t[i].IsWord && TimesOfDay.Contains(t[i].Text)
                && !at.Any(k => t[k].Text == t[i].Text))
            {
                at.Add(i);
            }
        }

        if (at.Count == 0)
        {
            return null;
        }

        if (at.Count == 1)
        {
            return "1";
        }

        foreach (var k in at)
        {
            consumed[k] = true;
        }

        // The little words between them (« et », « au », « le ») go with them.
        for (var k = at.Min(); k <= at.Max(); k++)
        {
            if (t[k].IsWord && t[k].Text is "et" or "au" or "le" or "la" or "a")
            {
                consumed[k] = true;
            }
        }

        return at.Count.ToString(CultureInfo.InvariantCulture);
    }

    /// <summary>A number as the ordonnance prints it: « 0,5 », never « 0.5 ».</summary>
    private static string Display(FicheToken number) =>
        number.Value >= 0 ? number.Value.ToString(CultureInfo.InvariantCulture) : number.Text.Replace('.', ',');

    private static void Consume(bool[] consumed, int from, int to)
    {
        for (var k = from; k <= to && k < consumed.Length; k++)
        {
            consumed[k] = true;
        }
    }
}
