using ClinicManagement.Application.Features.Dictations;

namespace ClinicManagement.UnitTests.Features.Dictations;

/// <summary>
/// What the speech model heard, turned into note lines. ⚠️ The property that matters most is the one a test can only
/// state by example: <b>nothing clinical is rewritten or reordered</b> — only whitespace, the model's own markers and
/// the closed list of subtitle credits Whisper invents on silence are touched.
/// </summary>
public class DictationTextTests
{
    [Fact]
    public void One_Sentence_Per_Line_In_The_Order_Heard()
    {
        var lines = DictationText.ToLines(
            " Dent 36, carie profonde distale. Coiffage MTA et obturation provisoire!  Revoir dans 3 semaines ? ");

        Assert.Equal(new[]
        {
            "Dent 36, carie profonde distale.",
            "Coiffage MTA et obturation provisoire!",
            "Revoir dans 3 semaines ?",
        }, lines);
    }

    [Fact]
    public void A_Dot_Inside_A_Number_Does_Not_Split_The_Sentence()
    {
        var lines = DictationText.ToLines("Lésion sur la 3.6 traitée.");

        Assert.Equal(new[] { "Lésion sur la 3.6 traitée." }, lines);
    }

    [Fact]
    public void The_Models_Own_Markers_Are_Removed()
    {
        var lines = DictationText.ToLines("[BLANK_AUDIO] Détartrage complet. [Musique] (musique)");

        Assert.Equal(new[] { "Détartrage complet." }, lines);
    }

    [Theory]
    [InlineData("Sous-titres réalisés par la communauté d'Amara.org")]
    [InlineData("Merci d'avoir regardé cette vidéo !")]
    [InlineData("Abonnez-vous.")]
    public void Subtitle_Credits_Invented_On_Silence_Are_Dropped(string credit)
    {
        var lines = DictationText.ToLines($"Extraction de la 48. {credit}");

        Assert.Equal(new[] { "Extraction de la 48." }, lines);
    }

    [Fact]
    public void Silence_Alone_Normalises_To_Nothing()
    {
        Assert.Equal(string.Empty, DictationText.Normalize("[BLANK_AUDIO]  "));
        Assert.Equal(string.Empty, DictationText.Normalize("Sous-titres réalisés par la communauté d'Amara.org"));
        Assert.Equal(string.Empty, DictationText.Normalize(null));
    }

    [Fact]
    public void Storage_And_Reading_Round_Trip()
    {
        var stored = DictationText.Normalize("Pulpite irréversible. Pulpectomie.");

        Assert.Equal("Pulpite irréversible.\nPulpectomie.", stored);
        Assert.Equal(new[] { "Pulpite irréversible.", "Pulpectomie." }, DictationText.Split(stored));
    }
}
