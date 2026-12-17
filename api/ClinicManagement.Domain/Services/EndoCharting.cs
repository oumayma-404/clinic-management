using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.ValueObjects;

namespace ClinicManagement.Domain.Services;

/// <summary>Whether « Traitement de canal » may be charted on a tooth — only once its canals are closed (<c>ToothChartingRules</c>' rule).</summary>
public static class EndoCharting
{
    /// <summary>No endo record → as before (legacy rows); no canal listed → unless « non terminé »; else every canal closed and one Bouché.</summary>
    public static bool ChartsCanalTreatment(EndoRecord? endo, int tooth, bool actIsUnfinished)
    {
        if (endo is null)
        {
            return true;
        }

        var canals = endo.ForTooth(tooth)?.Canals;
        if (canals is null || canals.Count == 0)
        {
            return !actIsUnfinished;
        }

        return canals.All(IsClosed) && canals.Any(c => c.State == EndoCanalState.Bouche);
    }

    /// <summary>Filled or out of reach — the two states that end a canal's treatment.</summary>
    public static bool IsClosed(EndoCanal canal) => canal.State is EndoCanalState.Bouche or EndoCanalState.NonAccessible;
}
