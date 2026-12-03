using ClinicManagement.Application.Features.Patients.FicheReading;

namespace ClinicManagement.UnitTests.Features.Patients.FicheReading;

/// <summary>
/// A prescribed line's posology in the ordonnance's own fields. A week is written as days — the ordonnance knows
/// only jours and mois — and anything not said stays null rather than guessed.
/// </summary>
public class PosologyParserTests
{
    [Theory]
    [InlineData("1 cp 3 fois par jour pendant 7 jours", "1 comprimé", "3", "7", "jours")]
    [InlineData("2 comprimés matin et soir", "2 comprimés", "2", null, null)]
    [InlineData("1/2 comprimé le soir", "1/2 comprimé", "1", null, null)]
    [InlineData("1 bain de bouche 3 fois par jour", "1 bain de bouche", "3", null, null)]
    [InlineData("2x/j pendant 5 jours", null, "2", "5", "jours")]
    [InlineData("3/j 7j", null, "3", "7", "jours")]
    [InlineData("toutes les 8 h", null, "3", null, null)]
    [InlineData("pendant une semaine", null, null, "7", "jours")]
    [InlineData("pendant 2 semaines", null, null, "14", "jours")]
    [InlineData("pendant 1 mois", null, null, "1", "mois")]
    public void Reads_Each_Field_The_Doctor_Said(
        string text, string? dose, string? times, string? duration, string? unit)
    {
        Assert.Equal(new Posology(dose, times, duration, unit), PosologyParser.Parse(text));
    }

    [Theory]
    [InlineData("")]
    [InlineData("si douleur")]
    [InlineData("après les repas")]
    public void Says_Nothing_When_Nothing_Was_Said(string text)
    {
        Assert.Equal(new Posology(null, null, null, null), PosologyParser.Parse(text));
    }
}
