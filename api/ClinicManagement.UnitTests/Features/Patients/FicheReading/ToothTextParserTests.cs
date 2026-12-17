using ClinicManagement.Application.Features.Patients.FicheReading;

namespace ClinicManagement.UnitTests.Features.Patients.FicheReading;

/// <summary>
/// Teeth, faces and pontiques out of the doctor's words. Most cases here are numbers that must NOT become teeth —
/// a dose, a duration, an amount or a date read as a tooth puts an act on the wrong tooth, silently.
/// </summary>
public class ToothTextParserTests
{
    [Theory]
    [InlineData("36", new[] { 36 })]
    [InlineData("14 15 et 16", new[] { 14, 15, 16 })]
    [InlineData("14, 15, 16", new[] { 14, 15, 16 })]
    [InlineData("14-16", new[] { 14, 15, 16 })]
    [InlineData("36-37-38", new[] { 36, 37, 38 })]
    [InlineData("de 13 à 23", new[] { 11, 12, 13, 21, 22, 23 })]
    [InlineData("11/21", new[] { 11, 21 })]
    [InlineData("75", new[] { 75 })]
    [InlineData("la première molaire en bas à droite", new[] { 46 })]
    [InlineData("la dent de sagesse en bas à gauche", new[] { 38 })]
    public void Reads_The_Teeth_The_Doctor_Named(string text, int[] expected)
    {
        Assert.Equal(expected, ToothTextParser.Parse(text).Teeth);
    }

    [Theory]
    [InlineData("1 g")]
    [InlineData("3 fois par jour")]
    [InlineData("pendant 15 jours")]
    [InlineData("payé 46")]
    [InlineData("46 dt")]
    [InlineData("le 15/12")]
    [InlineData("à 38 °")]
    [InlineData("25 %")]
    [InlineData("19")]
    [InlineData("la molaire du bas")]
    public void A_Number_Something_Else_Claims_Is_Not_A_Tooth(string text)
    {
        Assert.Empty(ToothTextParser.Parse(text).Teeth);
    }

    [Theory]
    [InlineData("36 MOD", "MOD")]
    [InlineData("36 mod", "MOD")]
    [InlineData("16 occlusale", "O")]
    [InlineData("26 DO", "OD")]
    public void Reads_The_Faces_In_A_Fixed_Order(string text, string expected)
    {
        Assert.Equal(expected, ToothTextParser.Parse(text).Surfaces);
    }

    [Fact]
    public void A_Lower_Case_Face_Word_Away_From_Any_Tooth_Is_Not_A_Face()
    {
        Assert.Null(ToothTextParser.Parse("do").Surfaces);
    }

    [Theory]
    [InlineData("14 15 16, pontique 15", new[] { 15 })]
    [InlineData("34 35 36 avec 35 en intermédiaire", new[] { 35 })]
    public void Reads_The_Pontiques_As_Teeth_Of_The_Act(string text, int[] pontics)
    {
        var reading = ToothTextParser.Parse(text);

        Assert.Equal(pontics, reading.PonticTeeth);
        Assert.All(pontics, p => Assert.Contains(p, reading.Teeth));
    }
}
