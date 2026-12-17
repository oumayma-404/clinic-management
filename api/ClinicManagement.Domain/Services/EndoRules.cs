using System.Globalization;
using ClinicManagement.Domain.ValueObjects;

namespace ClinicManagement.Domain.Services;

/// <summary>The one owner of the endo ranges: the parser returns the sentence as a refusal, the act's ctor throws it as a backstop.</summary>
public static class EndoRules
{
    public const decimal MinWorkingLengthMm = 5m;
    public const decimal MaxWorkingLengthMm = 40m;
    public const int MinIso = 6;
    public const int MaxIso = 140;
    public const int MinTaperPercent = 2;
    public const int MaxTaperPercent = 12;
    public const int MaxCanalsPerTooth = 6;
    public const int MaxCanalNameLength = 6;
    public const int MaxReferencePointLength = 40;
    public const int MaxSealerLength = 60;

    /// <summary>The first thing wrong with a NORMALISED record, as a French sentence; null when it may be stored.</summary>
    public static string? FirstRefusal(EndoRecord? record)
    {
        if (record is null)
        {
            return null;
        }

        foreach (var tooth in record.Teeth)
        {
            if (tooth.Canals.Count > MaxCanalsPerTooth)
            {
                return $"Dent {tooth.Tooth} : {MaxCanalsPerTooth} canaux au plus.";
            }

            foreach (var canal in tooth.Canals)
            {
                var refusal = CanalRefusal(tooth.Tooth, canal);
                if (refusal is not null)
                {
                    return refusal;
                }
            }
        }

        if (record.Session?.Sealer is { Length: > MaxSealerLength })
        {
            return $"Ciment d'obturation : {MaxSealerLength} caractères au plus.";
        }

        return null;
    }

    private static string? CanalRefusal(int tooth, EndoCanal canal)
    {
        if (canal.Name.Length == 0)
        {
            return $"Nom de canal vide (dent {tooth}).";
        }

        if (canal.Name.Length > MaxCanalNameLength)
        {
            return $"Nom de canal « {canal.Name} » (dent {tooth}) : {MaxCanalNameLength} caractères au plus.";
        }

        var where = $"du canal {canal.Name} (dent {tooth})";
        if (canal.WorkingLengthMm is { } mm && (mm < MinWorkingLengthMm || mm > MaxWorkingLengthMm))
        {
            return $"Longueur de travail {where} : entre {Mm(MinWorkingLengthMm)} et {Mm(MaxWorkingLengthMm)} mm.";
        }

        if (canal.ReferencePoint is { Length: > MaxReferencePointLength })
        {
            return $"Point de référence {where} : {MaxReferencePointLength} caractères au plus.";
        }

        if (canal.MasterFileIso is { } file && (file < MinIso || file > MaxIso))
        {
            return $"Lime finale {where} : taille ISO entre {MinIso} et {MaxIso}.";
        }

        if (canal.TaperPercent is { } taper && (taper < MinTaperPercent || taper > MaxTaperPercent))
        {
            return $"Conicité {where} : entre {MinTaperPercent} et {MaxTaperPercent} %.";
        }

        if (canal.MasterConeIso is { } cone && (cone < MinIso || cone > MaxIso))
        {
            return $"Cône maître {where} : taille ISO entre {MinIso} et {MaxIso}.";
        }

        return null;
    }

    private static string Mm(decimal value) => value.ToString("0.#", CultureInfo.GetCultureInfo("fr-FR"));
}
