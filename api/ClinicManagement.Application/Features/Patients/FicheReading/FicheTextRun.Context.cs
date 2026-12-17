namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// What a fragment says AROUND its acts and drugs, read with the reader's own markers.
/// </summary>
/// <param name="HoldsActs">A plan, another day than the séance's, money, a warning, a negation or past work: whatever
/// the words name was not done today, so no act may come out of them.</param>
/// <param name="HoldsDrugs">The same, or a drug already taken (« sous », « prend »): no ordonnance line either.</param>
/// <param name="Unfinished">« non terminé », « à continuer »… is written.</param>
/// <param name="Route">The route the words say, as the reader writes it; null when none is said.</param>
internal sealed record FicheFragmentContext(bool HoldsActs, bool HoldsDrugs, bool Unfinished, string? Route);

internal sealed partial class FicheTextRun
{
    /// <summary>
    /// The markers of the whole text, one clause: what the model's rewrite must not lose. A rewrite that drops
    /// « revoir » or « le 15/12 » reads as work done today, so the check asks the ORIGINAL, never the rewrite.
    /// </summary>
    internal FicheFragmentContext ReadContext()
    {
        var (from, to) = (0, _t.Count);
        _clause = new Span(from, to);
        var holdsActs = FirstPlan(from, to, drugNamed: false) is not null
                        || MoneyStart(from, to) is not null
                        || FindPhrases(from, to, FicheLexicon.ImportantMarkers).Count > 0
                        || FindPhrases(from, to, FicheLexicon.NegationMarkers).Count > 0
                        || HasHoldMarker(from, to);
        var holdsDrugs = holdsActs || FindPhrases(from, to, FicheLexicon.CurrentMedicationMarkers).Count > 0;
        var unfinished = FindPhrases(from, to, FicheLexicon.UnfinishedMarkers).Count > 0;
        return new FicheFragmentContext(holdsActs, holdsDrugs, unfinished, ReadRoute(from, to));
    }
}
