using System.Text.Json;
using ClinicManagement.Application.Features.Documents;
using ClinicManagement.Domain.ValueObjects;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Documents;

/// <summary>
/// The <c>bulletin-cnam</c> write gate: only unreadable content and a bulletin with no act are refused.
/// </summary>
/// <remarks>
/// The patient's CNAM identity and the practitioner's code used to be mandatory; the owner removed that on
/// 2026-12-09 — the patient fills them by hand on the paper. These tests hold that they no longer block a save.
/// </remarks>
public class BulletinMandatoryFieldsTests
{
    private static Dictionary<string, string> ValidContent() => new()
    {
        ["identifiantUnique"] = "1234567890",
        ["regime"] = CnamInfo.RegimeCnss,
        ["maladeLien"] = CnamInfo.LienAssureLuiMeme,
        ["acts"] = "[{\"date\":\"2026-07-20\",\"codeActe\":\"DCH020030\",\"honoraires\":\"30\"}]",
        ["doctorCodeProfessionnel"] = "PS-001",
    };

    private static string? Validate(Dictionary<string, string> content) =>
        BulletinCnamValidation.Validate(JsonSerializer.Serialize(content));

    [Fact]
    public void A_Complete_Bulletin_Is_Accepted()
    {
        Assert.Null(Validate(ValidContent()));
    }

    [Theory] // The patient and practitioner fields are written by hand when absent.
    [InlineData("identifiantUnique")]
    [InlineData("regime")]
    [InlineData("maladeLien")]
    [InlineData("doctorCodeProfessionnel")]
    public void A_Missing_Identity_Field_Does_Not_Block(string key)
    {
        var content = ValidContent();
        content.Remove(key);

        Assert.Null(Validate(content));
    }

    [Fact]
    public void A_Bulletin_With_Only_Acts_Is_Accepted()
    {
        var content = new Dictionary<string, string> { ["acts"] = ValidContent()["acts"] };

        Assert.Null(Validate(content));
    }

    [Theory] // An over-long identifiant is printed blank by the renderer, not refused.
    [InlineData("12345678901")]
    [InlineData("12 34 56 78 90 12")]
    public void An_Over_Length_Identifiant_Does_Not_Block(string identifiant)
    {
        var content = ValidContent();
        content["identifiantUnique"] = identifiant;

        Assert.Null(Validate(content));
    }

    [Theory] // An empty or unreadable acts payload counts as no acts, and is refused.
    [InlineData("[]")]
    [InlineData("not json")]
    [InlineData("{\"date\":\"2026-07-20\"}")]
    [InlineData("")]
    public void A_Bulletin_With_No_Readable_Acts_Is_Refused(string actsJson)
    {
        var content = ValidContent();
        content["acts"] = actsJson;

        var problem = Validate(content);

        Assert.NotNull(problem);
        Assert.Contains("aucun acte", problem, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData("not json at all")]
    [InlineData("[1,2,3]")]
    public void Unreadable_Content_Is_Refused_As_Such(string contentJson)
    {
        var problem = BulletinCnamValidation.Validate(contentJson);

        Assert.NotNull(problem);
        Assert.Contains("illisible", problem, StringComparison.OrdinalIgnoreCase);
    }

    [Theory] // An empty payload is a bulletin with nothing filled in — refused for its acts, not as illisible.
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void Empty_Content_Is_Refused_For_Its_Acts(string? contentJson)
    {
        var problem = BulletinCnamValidation.Validate(contentJson);

        Assert.NotNull(problem);
        Assert.DoesNotContain("illisible", problem, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("aucun acte", problem, StringComparison.OrdinalIgnoreCase);
    }

    [Fact] // A non-string JSON value does not crash the gate.
    public void A_Non_String_Json_Value_Is_Tolerated()
    {
        var problem = BulletinCnamValidation.Validate(
            "{\"identifiantUnique\":1234567890,\"regime\":\"CNSS\",\"maladeLien\":\"Conjoint\"," +
            "\"acts\":\"[{\\\"date\\\":\\\"2026-07-20\\\"}]\",\"doctorCodeProfessionnel\":\"PS-001\"}");

        Assert.Null(problem);
    }
}
