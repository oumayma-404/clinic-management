using ClinicManagement.Application.Features.Dictations;
using ClinicManagement.Infrastructure.Services.Speech;
using Microsoft.Extensions.Configuration;

namespace ClinicManagement.UnitTests.Features.Dictations;

/// <summary>
/// [fiche-from-text Part 3] The words the speech model is primed with: the cabinet's acts first, its drugs after, under
/// Whisper's prompt limit — and the operator's own prompt, when set, over both.
/// </summary>
public class DictationVocabularyTests
{
    [Fact]
    public void The_Acts_Come_First_Then_The_Drugs()
    {
        var prompt = DictationVocabulary.Prompt(new[] { "Détartrage", "Inlay-core" }, new[] { "Augmentin", "Flagyl" });

        Assert.Equal("Séance dentaire. Détartrage, Inlay-core, Augmentin, Flagyl.", prompt);
    }

    [Fact]
    public void A_Name_Is_Given_Once_Whatever_Its_Case_Or_Spacing()
    {
        var prompt = DictationVocabulary.Prompt(new[] { "Détartrage", " détartrage ", "Soin  de carie" }, new[] { "  " });

        Assert.Equal("Séance dentaire. Détartrage, Soin de carie.", prompt);
    }

    [Fact]
    public void No_Names_Means_No_Cabinet_Prompt()
    {
        Assert.Null(DictationVocabulary.Prompt(Array.Empty<string>(), Array.Empty<string>()));
    }

    // Whisper drops the FIRST prompt tokens past its limit, so an overlong prompt would lose the lead and the acts.
    [Fact]
    public void A_Large_Catalogue_Stays_Under_The_Limit_And_Leaves_The_Drugs_Room()
    {
        var acts = Enumerable.Range(1, 200).Select(i => $"Acte numéro {i} de la nomenclature");
        var drugs = Enumerable.Range(1, 200).Select(i => $"Médicament {i}");

        var prompt = DictationVocabulary.Prompt(acts, drugs)!;

        Assert.True(prompt.Length <= DictationVocabulary.MaxChars, $"{prompt.Length} characters");
        Assert.StartsWith(DictationVocabulary.Lead, prompt);
        Assert.Contains("Acte numéro 1 de", prompt);
        Assert.Contains("Médicament 1,", prompt);
        Assert.EndsWith(".", prompt);
    }

    [Fact]
    public void A_Name_Too_Long_For_What_Is_Left_Is_Skipped_And_A_Shorter_One_Still_Fits()
    {
        var long_ = new string('x', DictationVocabulary.ActChars);

        var prompt = DictationVocabulary.Prompt(new[] { long_, "Détartrage" }, Array.Empty<string>());

        Assert.Equal("Séance dentaire. Détartrage.", prompt);
    }

    [Fact]
    public void The_Operators_Prompt_Wins_Then_The_Cabinets_Then_The_Default()
    {
        var none = new ConfigurationBuilder().Build();
        var set = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Dictation:Prompt"] = " Mots de l'opérateur. " })
            .Build();

        Assert.Equal("Mots de l'opérateur.", DictationConfig.Prompt(set, "Séance dentaire. Détartrage."));
        Assert.Equal("Séance dentaire. Détartrage.", DictationConfig.Prompt(none, "Séance dentaire. Détartrage."));
        Assert.Equal(DictationConfig.DefaultPrompt, DictationConfig.Prompt(none, null));
        Assert.Equal(DictationConfig.DefaultPrompt, DictationConfig.Prompt(none, "  "));
    }
}
