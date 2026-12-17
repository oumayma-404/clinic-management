using ClinicManagement.Infrastructure.Deployment;
using ClinicManagement.Infrastructure.Services;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// Owner, 2026-11-30: « we will not support WhatsApp for now ». One switch, <c>Reminders:WhatsApp:Offered</c>, off
/// unless set — and off it also withdraws the guided connection, even where the Meta credentials are present.
/// </summary>
public class WhatsAppOfferedSwitchTests
{
    private static VendorMessagingAvailability Availability(params (string Key, string Value)[] settings) =>
        new(
            DeploymentProfile.For(DeploymentKind.HostedMultiTenant),
            new ConfigurationBuilder()
                .AddInMemoryCollection(settings.ToDictionary(s => s.Key, s => (string?)s.Value))
                .Build());

    private static readonly (string, string)[] MetaCredentials = [("Meta:AppId", "app"), ("Meta:AppSecret", "secret")];

    [Fact]
    public void WhatsApp_Is_Not_Offered_Unless_Set_And_Nothing_Can_Be_Connected()
    {
        var availability = Availability(MetaCredentials);

        Assert.False(availability.OffersWhatsApp);
        Assert.False(availability.CanOnboardCabinets);
        Assert.True(availability.SellsVendorMessaging); // the forfait and SMS are unaffected
    }

    [Fact]
    public void Setting_The_Switch_Brings_WhatsApp_Back()
    {
        var availability = Availability([.. MetaCredentials, ("Reminders:WhatsApp:Offered", "true")]);

        Assert.True(availability.OffersWhatsApp);
        Assert.True(availability.CanOnboardCabinets);
    }
}
