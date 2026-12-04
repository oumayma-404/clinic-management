using ClinicManagement.Application.Common;
using Xunit;

namespace ClinicManagement.UnitTests.Common;

/// <summary>
/// Which search terms name a patient number (« N° 247 »): the list's search matches that number exactly, and only a
/// term that is nothing but a number may do so — a name or a telephone must never turn into a number match.
/// </summary>
public class SearchTermPatientNumberTests
{
    [Theory]
    [InlineData("247")]
    [InlineData("  247  ")]
    [InlineData("N° 247")]
    [InlineData("n°247")]
    [InlineData("Nº 247")]
    [InlineData("N 247")]
    [InlineData("n247")]
    [InlineData("#247")]
    [InlineData("No. 247")]
    [InlineData("no247")]
    [InlineData("0247")]
    [InlineData("000247")]
    public void A_Term_That_Is_Only_A_Number_Names_That_Patient_Number(string term)
    {
        Assert.Equal(247, SearchTerm.ToPatientNumber(term));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("N°")]
    [InlineData("#")]
    [InlineData("0")]
    [InlineData("N° 0")]
    [InlineData("-247")]
    [InlineData("24a")]
    [InlineData("2 47")]
    [InlineData("247 ben")]
    [InlineData("ben 247")]
    [InlineData("98 765 432")]
    [InlineData("+21698765432")]
    [InlineData("98765432")]
    [InlineData("1234567")]
    [InlineData("1234567890")]
    public void A_Name_A_Telephone_Or_An_Empty_Term_Names_No_Number(string? term)
    {
        Assert.Null(SearchTerm.ToPatientNumber(term));
    }
}
