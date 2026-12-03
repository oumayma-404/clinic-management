using ClinicManagement.Application.Common;
using ClinicManagement.Application.Features.Messaging;

namespace ClinicManagement.UnitTests.Features.Messaging;

/// <summary>
/// patient-replies — the reply link a reminder SMS carries: on its own line, kept only when the reminder still fits in
/// ONE SMS with the cabinet's name whole, and recorded on the outbox row with its code masked.
/// </summary>
public class ReminderReplyLinkTextTests
{
    private const string Host = "app.apexa.tn";
    private const string Code = "Ab3dEf7h";

    // 14:30 in Tunis on 21 October 2026 (UTC+1).
    private static readonly DateTime Appointment = ClinicClock.ToUtc(new DateTime(2026, 10, 21, 14, 30, 0));

    private static ReminderTextInput Input(
        string? template = null,
        string first = "Sami",
        string last = "Ben Ali",
        string clinic = "Cabinet El Menzah",
        params string[] acts) =>
        new(template, first, last, Appointment, acts, clinic);

    [Fact]
    public void The_Default_Wording_Carries_The_Link_On_A_Line_Of_Its_Own()
    {
        var rendered = ReminderText.RenderWithLink(Input(acts: ["Détartrage"]), Host, Code);

        Assert.True(rendered.LinkIncluded);
        Assert.Equal(
            "Rappel : Bonjour, n'oubliez pas votre rendez-vous pour Détartrage le 21/10/2026 à 14:30 chez Cabinet El Menzah."
            + "\nRépondre : app.apexa.tn/r/Ab3dEf7h",
            rendered.Text);
        Assert.True(rendered.Text.Length <= ReminderText.SmsMaxLength);
    }

    [Fact]
    public void The_Row_Records_The_Same_Text_With_The_Code_Masked()
    {
        // The code is a credential and the outbox is read by every role: only the masked copy is stored.
        var rendered = ReminderText.RenderWithLink(Input(), Host, Code);

        Assert.DoesNotContain(Code, rendered.Recorded);
        Assert.EndsWith("/r/" + ReminderText.MaskedCode, rendered.Recorded);
        Assert.Equal(rendered.Text, rendered.Recorded.Replace(ReminderText.MaskedCode, Code));
    }

    [Fact]
    public void The_Text_Before_The_Link_Is_The_Reminder_Without_It()
    {
        var input = Input(acts: ["Détartrage"]);

        var rendered = ReminderText.RenderWithLink(input, Host, Code);

        Assert.Equal(
            ReminderText.Render(input).Text + "\n" + ReminderText.ReplyLinkLine(Host, Code),
            rendered.Text);
    }

    [Fact]
    public void A_Name_That_Would_Have_To_Be_Cut_Drops_The_Link_Instead()
    {
        // Fits whole without the link, not with it: the cabinet's name is never cut to make room for a link.
        var clinic = "Centre de Medecine Dentaire Esthetique et Implantologie du Lac";
        var input = Input(clinic: clinic);
        var plain = ReminderText.Render(input);
        Assert.True(plain.Fits);
        Assert.Contains(clinic, plain.Text);

        var rendered = ReminderText.RenderWithLink(input, Host, Code);

        Assert.False(rendered.LinkIncluded);
        Assert.Equal(plain.Text, rendered.Text);
        Assert.Equal(plain.Text, rendered.Recorded);
    }

    [Fact]
    public void The_Acts_Give_Way_Before_The_Link_Does()
    {
        var rendered = ReminderText.RenderWithLink(
            Input("{patient} : {acte} le {date} chez {clinic}.",
                acts: ["Couronne céramo-métallique", "Inlay-core", "Détartrage complet", "Obturation composite"]),
            Host,
            Code);

        Assert.True(rendered.LinkIncluded);
        Assert.Contains("chez Cabinet El Menzah.\n", rendered.Text);
        Assert.True(rendered.Text.Length <= ReminderText.SmsMaxLength);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("app apexa.tn")]
    [InlineData("àpp.apexa.tn")]
    [InlineData("app.apexa.tn/clinic")]
    [InlineData("a-very-long-host-name-that-eats-the-sms.example.tn")]
    public void An_Unusable_Host_Sends_No_Link(string? host)
    {
        var input = Input();

        var rendered = ReminderText.RenderWithLink(input, host, Code);

        Assert.False(rendered.LinkIncluded);
        Assert.Equal(ReminderText.Render(input).Text, rendered.Text);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Ab3dEf7")]
    [InlineData("Ab3dEf7h9")]
    [InlineData("Ab3dEf7!")]
    public void A_Malformed_Code_Sends_No_Link(string code)
    {
        var rendered = ReminderText.RenderWithLink(Input(), Host, code);

        Assert.False(rendered.LinkIncluded);
        Assert.DoesNotContain(ReminderText.ReplyLinkLead, rendered.Text);
    }

    [Fact]
    public void The_Link_Line_Is_Already_Gsm7_Clean()
    {
        // Normalising changes nothing: the link reaches the phone exactly as written, one SMS, autolinkable.
        var rendered = ReminderText.RenderWithLink(Input(), "localhost:3000", Code);

        Assert.True(rendered.LinkIncluded);
        Assert.Equal(rendered.Text, ReminderText.Normalise(rendered.Text));
    }

    [Fact]
    public void The_Suffix_Length_Is_What_The_Link_Line_Costs()
    {
        Assert.Equal(("\n" + ReminderText.ReplyLinkLine(Host, Code)).Length, ReminderText.ReplyLinkSuffixLength(Host));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("{patient} : {acte} le {date} chez {clinic}.")]
    [InlineData("Rappel {clinic} : RDV le {date}.")]
    public void When_The_Editor_Says_The_Link_Always_Fits_The_Worst_Send_Keeps_It(string? template)
    {
        // The editor's promise, checked against the send for every name length: long patient, many long acts.
        var promised = 0;
        for (var length = 1; length <= 80; length++)
        {
            var clinic = new string('N', length);
            if (!ReminderText.ReplyLinkAlwaysFits(template, clinic, Host))
            {
                continue;
            }

            promised++;
            var rendered = ReminderText.RenderWithLink(
                Input(template, "Mohamed-Amine", "Ben Abdallah El Mansouri", clinic,
                    "Couronne céramo-métallique", "Inlay-core", "Détartrage complet"),
                Host,
                Code);
            Assert.True(rendered.LinkIncluded, $"clinic name of {length} characters");
            Assert.True(rendered.Text.Length <= ReminderText.SmsMaxLength);
        }

        Assert.True(promised > 0, "no name length was promised the link — the check proved nothing");
    }

    [Fact]
    public void A_Wording_Too_Long_For_The_Link_Is_Not_Promised_It()
    {
        var wording = "{date} " + new string('a', 110) + " {clinic}.";

        Assert.False(ReminderText.ReplyLinkAlwaysFits(wording, "Cabinet El Menzah", Host));
    }
}
