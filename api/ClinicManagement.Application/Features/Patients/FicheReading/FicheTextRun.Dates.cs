namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// Dates: « le 15/12 », « 15/12/2026 », « le 15 décembre », « en janvier ». A date is never a tooth.
///
/// <para>⚠️ Work written beside a date that is not the séance's own day was not done at this séance: « contrôle le
/// 15/12 » is the next appointment and « extraction 48 le 10/11 » is history, and either one on the fiche would be a
/// fee for work nobody did today. The séance's own date (« 03/12 : compo 36 ») is a heading and is skipped.</para>
/// <para>⚠️ A year left out is the one that puts the date closest to the séance: « 05/01 » written on 3 December is
/// next January.</para>
/// </summary>
internal sealed partial class FicheTextRun
{
    /// <summary>A date's tokens and the day it names; <c>null</c> for a month alone (« en janvier »).</summary>
    private readonly record struct DateMention(int Start, int End, DateOnly? Day);

    private static readonly Dictionary<string, int> MonthWords = new(StringComparer.Ordinal)
    {
        ["janvier"] = 1, ["janv"] = 1, ["fevrier"] = 2, ["fev"] = 2, ["fevr"] = 2, ["mars"] = 3, ["avril"] = 4,
        ["avr"] = 4, ["mai"] = 5, ["juin"] = 6, ["juillet"] = 7, ["juil"] = 7, ["aout"] = 8, ["septembre"] = 9,
        ["octobre"] = 10, ["oct"] = 10, ["novembre"] = 11, ["nov"] = 11, ["decembre"] = 12, ["dec"] = 12,
    };

    /// <summary>The little words that introduce a date; they go with it into the note.</summary>
    private static readonly HashSet<string> DateLeads = new(StringComparer.Ordinal)
    {
        "le", "l", "du", "au", "en", "des", "depuis", "pour", "avant", "apres", "vers", "debut", "fin", "mi",
        "courant", "jusqu", "jusque", "a", "partir", "d", "ce", "cette",
    };

    /// <summary>Words right before « 15/12 » that make it a date rather than a fraction (« 1/2 »).</summary>
    private static readonly HashSet<string> DateIntroductions = new(StringComparer.Ordinal)
    {
        "le", "du", "au", "depuis", "avant", "apres", "jusqu",
    };

    private List<DateMention> FindDates()
    {
        var dates = new List<DateMention>();
        for (var i = 0; i < _t.Count; i++)
        {
            if ((SlashDateAt(i) ?? NamedDateAt(i)) is { } date)
            {
                dates.Add(date);
                i = date.End - 1;
            }
        }

        return dates;
    }

    /// <summary>« 15/12 », « 15/12/2026 », « 3/1/27 »: numbers glued by slashes.</summary>
    private DateMention? SlashDateAt(int i)
    {
        if (!_t[i].IsNumber || _t[i].Value is < 1 or > 31 || !GluedAfter(i, "/") || !GluedNumberAfter(i + 1)
            || _t[i + 2].Value is < 1 or > 12)
        {
            return null;
        }

        var (day, month, end) = (_t[i].Value, _t[i + 2].Value, i + 3);
        int? year = null;
        if (GluedAfter(i + 2, "/"))
        {
            if (!GluedNumberAfter(i + 3) || FullYear(_t[i + 4].Value) is not { } full)
            {
                return null;
            }

            year = full;
            end = i + 5;
        }

        // « 1/2 cp », « 2/3 de la racine »: a dose or a fraction, unless « le » says it is a day.
        var unitAfter = end < _t.Count && _t[end].IsWord && FicheLexicon.UnitWords.Contains(_t[end].Text);
        var introduced = i > 0 && _t[i - 1].IsWord && DateIntroductions.Contains(_t[i - 1].Text);
        if (year is null && (unitAfter || (!introduced && day < month && month <= 4)))
        {
            return null;
        }

        return DayOf(day, month, year) is { } date ? new DateMention(i, end, date) : null;
    }

    /// <summary>« 15 décembre », « 1er décembre 2026 », « premier mars », « en janvier ».</summary>
    private DateMention? NamedDateAt(int i)
    {
        var dayNumber = _t[i].IsNumber && _t[i].Value is >= 1 and <= 31 ? _t[i].Value
            : _t[i].Is("premier") ? 1
            : 0;
        if (dayNumber > 0)
        {
            var k = i + 1;
            if (_t[i].IsNumber && k < _t.Count && _t[k].IsWord && _t[k].Text is "er" or "ere")
            {
                k++;
            }

            if (k < _t.Count && _t[k].IsWord && MonthWords.TryGetValue(_t[k].Text, out var month))
            {
                var end = k + 1;
                int? year = null;
                if (end < _t.Count && _t[end].IsNumber && _t[end].Value is >= 1900 and <= 2100)
                {
                    year = _t[end].Value;
                    end++;
                }

                return DayOf(dayNumber, month, year) is { } date ? new DateMention(i, end, date) : null;
            }
        }

        if (_t[i].IsWord && MonthWords.ContainsKey(_t[i].Text))
        {
            var end = i + 1;
            if (end < _t.Count && _t[end].IsNumber && _t[end].Value is >= 1900 and <= 2100)
            {
                end++;
            }

            return new DateMention(i, end, null);
        }

        return null;
    }

    private bool GluedAfter(int at, string punct) =>
        at + 1 < _t.Count && _t[at + 1].Is(punct) && _t[at + 1].Start == _t[at].End;

    private bool GluedNumberAfter(int at) =>
        at + 1 < _t.Count && _t[at + 1].IsNumber && _t[at + 1].Start == _t[at].End;

    /// <summary>« 2026 », « 26 » (this century unless that is in the future), « 1990 ».</summary>
    private int? FullYear(int written) => written switch
    {
        >= 1900 and <= 2100 => written,
        >= 0 and <= 99 => written <= _seanceDay.Year % 100 + 1 ? 2000 + written : 1900 + written,
        _ => null,
    };

    /// <summary>The day named, its year the written one or the one closest to the séance; null if no such day.</summary>
    private DateOnly? DayOf(int day, int month, int? year)
    {
        if (year is { } y)
        {
            return day <= DateTime.DaysInMonth(y, month) ? new DateOnly(y, month, day) : null;
        }

        DateOnly? best = null;
        foreach (var candidate in new[] { _seanceDay.Year - 1, _seanceDay.Year, _seanceDay.Year + 1 })
        {
            if (day > DateTime.DaysInMonth(candidate, month))
            {
                continue;
            }

            var date = new DateOnly(candidate, month, day);
            if (best is null || Gap(date) < Gap(best.Value))
            {
                best = date;
            }
        }

        return best;
    }

    private int Gap(DateOnly date) => Math.Abs(date.DayNumber - _seanceDay.DayNumber);

    /// <summary>The first date of the range that is not the séance's own day, or null.</summary>
    private int? OtherDayStart(int from, int to)
    {
        foreach (var date in _dates)
        {
            if (date.Start >= from && date.End <= to && date.Day != _seanceDay)
            {
                var at = date.Start;
                while (at > from && ((_t[at - 1].IsWord && DateLeads.Contains(_t[at - 1].Text))
                                     || _t[at - 1].Is("'") || _t[at - 1].Is("-")))
                {
                    at--;
                }

                return at;
            }
        }

        return null;
    }
}
