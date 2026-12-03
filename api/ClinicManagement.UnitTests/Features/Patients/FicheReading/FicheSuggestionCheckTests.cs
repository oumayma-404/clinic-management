using ClinicManagement.Application.Features.Patients.FicheReading;

namespace ClinicManagement.UnitTests.Features.Patients.FicheReading;

/// <summary>
/// A model's rewrite held against the doctor's words: the model may NAME an act or a drug, and every fact — a tooth,
/// a pontique, a face, « non terminé », a dose — has to be in the fragment itself. Read against the SEEDED catalogue.
/// </summary>
public class FicheSuggestionCheckTests
{
    private static readonly DateOnly Day = new(2026, 12, 3);
    private static readonly FicheVocabulary Vocabulary = FicheTextReaderCorpusTests.SeededVocabulary;

    private const string Canal = "Traitement de canal (dévitalisation)";
    private const string Obturation = "Soin de carie / obturation";
    private const string Bridge = "Couronne / bridge (par élément)";

    private readonly FicheSuggestionCheck _check = new(Vocabulary, Day);

    [Fact]
    public void The_Act_The_Model_Names_Keeps_The_Doctors_Tooth_And_Replaces_The_Note()
    {
        var suggestion = _check.Check("Traitement 36", $"{Canal} 36");

        Assert.NotNull(suggestion);
        var act = Assert.Single(suggestion!.Acts);
        Assert.Equal(ActId(Canal), act.ProcedureTypeId);
        Assert.Equal(new[] { 36 }, act.Teeth);
        Assert.Equal("Traitement 36", act.Evidence);
        Assert.Equal("Traitement 36", suggestion.Source);
        Assert.Empty(suggestion.Medications);
        Assert.True(suggestion.ReplacesSource);
    }

    [Fact]
    public void A_Tooth_Only_The_Model_Wrote_Is_Dropped_And_The_Note_Stays()
    {
        var suggestion = _check.Check("Traitement 36", $"{Canal} 36 et 37");

        var act = Assert.Single(suggestion!.Acts);
        Assert.Equal(new[] { 36 }, act.Teeth);
        Assert.False(suggestion.ReplacesSource);
    }

    [Fact]
    public void An_Act_Placed_On_Teeth_The_Doctor_Never_Named_Is_No_Suggestion()
    {
        Assert.Null(_check.Check("Gencive enflammée", "Détartrage 31 32"));
    }

    [Fact]
    public void A_Pontique_Only_The_Model_Wrote_Is_Dropped_And_One_It_Lost_Keeps_The_Note()
    {
        var moved = _check.Check("Bridge 14 15 16, pontique 15", $"{Bridge} 14 15 16, pontique 16");
        var lost = _check.Check("Bridge 14 15 16, pontique 15", $"{Bridge} 14 15 16");

        var act = Assert.Single(moved!.Acts);
        Assert.Equal(new[] { 14, 15, 16 }, act.Teeth);
        Assert.Empty(act.PonticTeeth);
        Assert.False(moved.ReplacesSource);
        Assert.False(lost!.ReplacesSource);
    }

    [Fact]
    public void A_Pontique_The_Doctor_Wrote_Is_Kept()
    {
        var suggestion = _check.Check("Bridge 14 15 16, pontique 15", $"{Bridge} 14 15 16, pontique 15");

        Assert.Equal(new[] { 15 }, Assert.Single(suggestion!.Acts).PonticTeeth);
    }

    [Fact]
    public void The_Model_May_Complete_The_Act_Her_Words_Name_But_Never_Swap_It()
    {
        // Measured on Qwen3-4B: « surfaçage » came back as a root canal.
        Assert.Null(_check.Check("Surfaçage du secteur 3", $"{Canal} du secteur 3"));

        var completed = _check.Check(
            "Petite carie sur la 25 face occlusale soignée au composite", $"{Obturation} 25 face occlusale");
        var act = Assert.Single(completed!.Acts);
        Assert.Equal(ActId(Obturation), act.ProcedureTypeId);
        Assert.Equal(new[] { 25 }, act.Teeth);
        Assert.Equal("O", act.Surfaces);
    }

    [Fact]
    public void Only_The_Faces_The_Doctor_Wrote_Are_Kept()
    {
        var suggestion = _check.Check("Carie 36 MO", $"{Obturation} 36 MOD");

        var act = Assert.Single(suggestion!.Acts);
        Assert.Equal("MO", act.Surfaces);
        Assert.False(suggestion.ReplacesSource);
    }

    [Fact]
    public void Non_Termine_Is_Kept_Only_Where_The_Doctor_Said_It()
    {
        var invented = _check.Check("Traitement 36", $"{Canal} 36 non terminé");
        var said = _check.Check("Traitement 36 en cours", $"{Canal} 36 en cours");

        Assert.False(Assert.Single(invented!.Acts).IsUnfinished);
        Assert.False(invented.ReplacesSource);
        Assert.True(Assert.Single(said!.Acts).IsUnfinished);
    }

    [Theory]
    [InlineData("Revoir 36 pour traitement")]
    [InlineData("Pas de traitement sur 36")]
    [InlineData("Traitement 36 réglé 80 dt")]
    [InlineData("Attention traitement 36")]
    public void A_Plan_A_Negation_Money_Or_A_Warning_Keeps_Every_Act_Out(string source)
    {
        Assert.False(_check.MaySuggest(source));
        Assert.Null(_check.Check(source, $"{Canal} 36"));
    }

    [Fact]
    public void A_Paraphrase_Keeps_The_Note()
    {
        var suggestion = _check.Check("Douleur à la mastication sur 36", $"{Canal} 36");

        Assert.Single(suggestion!.Acts);
        Assert.False(suggestion.ReplacesSource);
    }

    [Fact]
    public void An_Act_The_Cabinet_Does_Not_Have_Is_No_Suggestion()
    {
        Assert.Null(_check.Check("Traitement 36", "Hypnose 36"));
    }

    [Fact]
    public void A_Misspelled_Drug_Is_The_Readers_Own_Line_With_The_Name_Corrected()
    {
        const string source = "Ogmentin 1g 2 fois par jour pendant 6 jours";

        var suggestion = _check.Check(source, "Augmentin 1g 2 fois par jour pendant 6 jours");

        var line = Assert.Single(suggestion!.Medications);
        Assert.Equal(DrugId("Augmentin", "1 g"), line.MedicationId);
        Assert.Equal("2", line.TimesPerDay);
        Assert.Equal("6", line.Duration);
        Assert.Equal(source, line.Evidence);
        Assert.Empty(suggestion.Acts);
        Assert.True(suggestion.ReplacesSource);
    }

    [Fact]
    public void A_Dose_Only_The_Model_Wrote_Cannot_Survive()
    {
        var suggestion = _check.Check("Ogmentin 2 fois par jour", "Augmentin 1 g 2 fois par jour pendant 7 jours");

        var line = Assert.Single(suggestion!.Medications);
        Assert.Null(line.MedicationId);
        Assert.Equal("2", line.TimesPerDay);
        Assert.Null(line.Duration);
        Assert.DoesNotContain("1 g", line.Dosage);
        Assert.False(suggestion.ReplacesSource);
    }

    [Fact]
    public void A_Drug_The_Fragment_Never_Wrote_Is_No_Suggestion()
    {
        Assert.Null(_check.Check("Gencive enflammée", "Augmentin 1g 2 fois par jour"));
    }

    [Fact]
    public void A_Drug_Already_Taken_Keeps_Every_Line_Out()
    {
        Assert.Null(_check.Check("Sous Ogmentin 1g depuis lundi", "Sous Augmentin 1g depuis lundi"));
    }

    [Fact]
    public void The_Model_Is_Shown_Only_The_Drugs_The_Fragments_Come_Close_To_Writing()
    {
        var hints = _check.DrugHints(new[] { "Ogmentin 1g 2 fois par jour", "Gencive enflammée" }, 30);

        Assert.Contains("Augmentin", hints);
        Assert.DoesNotContain("Doliprane", hints);
        Assert.Equal(hints.Count, hints.Distinct(StringComparer.OrdinalIgnoreCase).Count());
    }

    [Fact]
    public void The_Drug_Hints_Stop_At_The_Cap()
    {
        var hints = _check.DrugHints(new[] { "Ogmentin Dolipran Brufene Flagile Amoxiciline" }, 2);

        Assert.Equal(2, hints.Count);
    }

    [Fact]
    public void A_Rewrite_That_Is_A_Copy_Gives_Nothing()
    {
        Assert.Null(_check.Check("Gencive enflammée", "Gencive enflammée"));
    }

    private static Guid ActId(string name) => Vocabulary.Acts.Single(a => a.Name == name).Id;

    private static Guid DrugId(string brand, string strength) =>
        Vocabulary.Drugs.Single(d => d.BrandName == brand && d.Strength == strength).Id;
}
