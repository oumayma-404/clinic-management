using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Clinics.Commands;
using ClinicManagement.Application.Features.Clinics.Queries;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Moq;

namespace ClinicManagement.UnitTests.Features.Messaging;

/// <summary>
/// The reminder's new wording and the cabinet's name as the SMS states it (owner, 2026-12-01: « more professional,
/// no patient name by default, the act if there is one, and let them change the cabinet's name »).
/// </summary>
public class ReminderSmsClinicNameTests
{
    private static readonly Guid ClinicId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly DateTime Moment = new(2026, 10, 21, 13, 30, 0, DateTimeKind.Utc); // 14:30 in Tunis

    private static string Render(string? template, string clinic, params string[] acts) =>
        ReminderText.Render(new ReminderTextInput(template, "Sami", "Ben Ali", Moment, acts, clinic)).Text;

    // ── the wording ──────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void The_Default_Wording_Does_Not_Name_The_Patient()
    {
        Assert.DoesNotContain(ReminderText.PatientVariable, ReminderText.DefaultTemplate);
        Assert.DoesNotContain("Sami", Render(null, "Cabinet El Menzah", "Détartrage"));
    }

    [Fact]
    public void The_Default_Wording_Names_The_Act_When_The_Visit_Has_One()
    {
        Assert.Equal(
            "Rappel : Bonjour, n'oubliez pas votre rendez-vous pour Détartrage le 21/10/2026 à 14:30 chez Cabinet El Menzah.",
            Render(null, "Cabinet El Menzah", "Détartrage"));
    }

    [Fact]
    public void A_Visit_With_No_Act_Drops_The_Pour_With_It()
    {
        Assert.Equal(
            "Rappel : Bonjour, n'oubliez pas votre rendez-vous le 21/10/2026 à 14:30 chez Cabinet El Menzah.",
            Render(null, "Cabinet El Menzah"));
    }

    [Theory]
    [InlineData("Votre rendez-vous de {acte} le {date}.", "Votre rendez-vous le 21/10/2026 à 14:30.")]
    [InlineData("Votre rendez-vous d'{acte} le {date}.", "Votre rendez-vous le 21/10/2026 à 14:30.")]
    [InlineData("Rendez-vous ({acte}) le {date}.", "Rendez-vous le 21/10/2026 à 14:30.")]
    [InlineData("Votre rendez-vous : {acte}, le {date}.", "Votre rendez-vous, le 21/10/2026 à 14:30.")]
    [InlineData("Votre rendez-vous POUR {acte} le {date}.", "Votre rendez-vous le 21/10/2026 à 14:30.")]
    public void A_Cabinet_Wording_Reads_Cleanly_When_There_Is_No_Act(string template, string expected)
    {
        Assert.Equal(expected, Render(template, "Cabinet"));
    }

    [Fact]
    public void A_Word_That_Merely_Ends_In_De_Is_Not_Taken_With_The_Act()
    {
        // « de » is taken with an empty act only as a word of its own: « commande{acte} » keeps « commande ».
        Assert.Equal("Votre commande le 21/10/2026 à 14:30.", Render("Votre commande{acte} le {date}.", "Cabinet"));
    }

    [Fact]
    public void The_New_Default_Is_Accepted_And_Fits_One_Sms_With_A_Long_Name_And_A_Long_Act()
    {
        var longName = new string('C', ClinicReminderSettings.SmsClinicNameMaxLength);
        Assert.Null(ReminderTemplateRules.CheckTemplate(ReminderText.DefaultTemplate, longName));
        var text = Render(null, longName, "Couronne / bridge (par élément)", "Détartrage");
        Assert.True(text.Length <= ReminderText.SmsMaxLength, text);
    }

    // ── the entity ───────────────────────────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("  Cabinet   Dr  Sellami ", "Cabinet Dr Sellami")]
    [InlineData("   ", null)]
    [InlineData(null, null)]
    public void The_Sms_Name_Is_Tidied_And_Blank_Means_The_Cabinet_Own(string? input, string? stored)
    {
        var settings = new ClinicReminderSettings(ClinicId);
        settings.SetSmsClinicName(input);
        Assert.Equal(stored, settings.SmsClinicName);
    }

    [Fact]
    public void A_Sms_Name_Over_The_Limit_Is_Refused()
    {
        var settings = new ClinicReminderSettings(ClinicId);
        Assert.Throws<ArgumentException>(() =>
            settings.SetSmsClinicName(new string('x', ClinicReminderSettings.SmsClinicNameMaxLength + 1)));
    }

    // ── the save ─────────────────────────────────────────────────────────────────────────────────────────────────

    private sealed class SaveHarness
    {
        public readonly ClinicReminderSettings Stored = new(ClinicId);
        private readonly Mock<IClinicReminderSettingsRepository> _settings = new();
        private readonly Mock<IUserRepository> _users = new();
        private readonly Mock<IClinicContext> _context = new();
        private readonly Mock<IClinicRepository> _clinics = new();
        private readonly Mock<IReminderSettingsProvider> _provider = new();

        public SaveHarness(string clinicName = "Cabinet El Menzah")
        {
            var admin = User.CreateLocalUser(ClinicId, "admin", "admin@cabinet.tn", "HASH", "Admin");
            _users.Setup(r => r.GetByAuth0SubAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(admin);
            _context.Setup(c => c.GetUserId()).Returns(admin.Id);
            _settings.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(Stored);
            _clinics.Setup(r => r.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new Clinic(ClinicId, clinicName));
            _provider.Setup(p => p.ResolveAsync(It.IsAny<Guid?>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new ResolvedReminderSettings { EnabledChannels = Array.Empty<NotificationType>() });
        }

        public Task<Result<ReminderSettingsDto>> Save(UpdateReminderSettingsRequest request) =>
            new UpdateClinicReminderSettingsCommandHandler(
                    _settings.Object, _users.Object, _clinics.Object, _context.Object,
                    Mock.Of<IReminderSecretProtector>(), _provider.Object, Mock.Of<IOutboundEndpointPolicy>(),
                    Mock.Of<IVendorMessagingAvailability>(), Mock.Of<IUnitOfWork>(), Mock.Of<IReminderScheduler>())
                .Handle(new UpdateClinicReminderSettingsCommand { Settings = request }, CancellationToken.None);
    }

    [Fact]
    public async Task Saving_A_Name_Stores_It_And_Answers_The_Cabinet_Own_Beside_It()
    {
        var h = new SaveHarness();

        var result = await h.Save(new UpdateReminderSettingsRequest { SmsClinicName = "Dr Sellami" });

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("Dr Sellami", h.Stored.SmsClinicName);
        Assert.Equal("Dr Sellami", result.Value!.SmsClinicName);
        Assert.Equal("Cabinet El Menzah", result.Value.ClinicName);
    }

    [Fact]
    public async Task A_Cabinet_With_No_Name_Is_Shown_As_The_Sms_States_It()
    {
        // The editor prefills with what is sent, so a cabinet with no name reads « votre cabinet », not a blank.
        var result = await new SaveHarness(clinicName: "").Save(new UpdateReminderSettingsRequest());

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(ReminderText.FallbackClinicName, result.Value!.ClinicName);
    }

    [Fact]
    public async Task A_Save_That_Does_Not_Send_The_Name_Leaves_It_Alone()
    {
        // The channels sheet never sends it: its save must not clear what « Message de rappel » set.
        var h = new SaveHarness();
        h.Stored.SetSmsClinicName("Dr Sellami");

        var result = await h.Save(new UpdateReminderSettingsRequest { SmsEnabled = true });

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("Dr Sellami", h.Stored.SmsClinicName);
    }

    [Fact]
    public async Task A_Blank_Name_Goes_Back_To_The_Cabinet_Own()
    {
        var h = new SaveHarness();
        h.Stored.SetSmsClinicName("Dr Sellami");

        var result = await h.Save(new UpdateReminderSettingsRequest { SmsClinicName = "" });

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(h.Stored.SmsClinicName);
    }

    [Fact]
    public async Task The_Wording_Is_Judged_Against_The_Name_The_Sms_Will_State()
    {
        // 118 characters of wording: fits beside « Dr S », not beside a 60-character name.
        var wording = "{date} " + new string('a', 100) + " {clinic}.";
        var h = new SaveHarness(clinicName: "Dr S");

        var refused = await h.Save(new UpdateReminderSettingsRequest
        {
            MessageTemplateBody = wording,
            SmsClinicName = new string('N', ClinicReminderSettings.SmsClinicNameMaxLength),
        });

        Assert.True(refused.IsFailure);
        Assert.Equal(ReminderTemplateRules.TooLongCode, refused.Code);
        Assert.True((await h.Save(new UpdateReminderSettingsRequest { MessageTemplateBody = wording })).IsSuccess);
    }

    [Fact]
    public async Task A_Name_Over_The_Limit_Is_Refused_By_Its_Own_Sentence()
    {
        var h = new SaveHarness();

        var result = await h.Save(new UpdateReminderSettingsRequest
        {
            SmsClinicName = new string('x', ClinicReminderSettings.SmsClinicNameMaxLength + 1),
        });

        Assert.True(result.IsFailure);
        Assert.Equal(ReminderTemplateRules.ClinicNameTooLongCode, result.Code);
        Assert.Null(h.Stored.SmsClinicName);
    }

    // ── the preview ──────────────────────────────────────────────────────────────────────────────────────────────

    private static async Task<string> Preview(string? draftName, string? storedName)
    {
        var stored = new ClinicReminderSettings(ClinicId);
        stored.SetSmsClinicName(storedName);
        var resolver = new Mock<ICurrentClinicResolver>();
        resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));
        var clinics = new Mock<IClinicRepository>();
        clinics.Setup(r => r.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Clinic(ClinicId, "Cabinet El Menzah"));
        var settings = new Mock<IClinicReminderSettingsRepository>();
        settings.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(stored);

        var result = await new PreviewReminderTextQueryHandler(resolver.Object, clinics.Object, settings.Object)
            .Handle(new PreviewReminderTextQuery { Template = null, ClinicName = draftName }, CancellationToken.None);
        Assert.True(result.IsSuccess, result.Error);
        return result.Value!.Text;
    }

    [Fact]
    public async Task The_Preview_Follows_The_Name_Being_Typed()
    {
        Assert.EndsWith("chez Dr Sellami.", await Preview("Dr Sellami", storedName: "Ancien nom"));
    }

    [Fact]
    public async Task With_No_Draft_The_Preview_Shows_The_Saved_Name_Else_The_Cabinet_Own()
    {
        Assert.EndsWith("chez Ancien nom.", await Preview(null, storedName: "Ancien nom"));
        Assert.EndsWith("chez Cabinet El Menzah.", await Preview(null, storedName: null));
        Assert.EndsWith("chez Cabinet El Menzah.", await Preview("  ", storedName: "Ancien nom"));
    }
}
