using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Platform;

public class PlatformUsageRulesTests
{
    private static readonly DateTime Today = new(2026, 12, 17);

    private static PlatformClinicRow Row(
        bool entitled = true, DateTime? endsOn = null, bool suspended = false, SubscriptionPeriodKind? kind = null) =>
        new(Guid.NewGuid(), "Cabinet", "Tunis", new DateTime(2026, 11, 1), entitled, null, endsOn, suspended, kind,
            0, 0, 0, 0, 0, 0, null, null, null);

    [Theory]
    [InlineData(SubscriptionPeriodKind.Paid, "Payé jusqu'au 31/12/2027")]
    [InlineData(SubscriptionPeriodKind.Complimentary, "Offert jusqu'au 31/12/2027")]
    [InlineData(SubscriptionPeriodKind.Grandfathered, "Actif jusqu'au 31/12/2027")]
    [InlineData(SubscriptionPeriodKind.Trial, "Essai jusqu'au 31/12/2027")]
    public void Cover_Label_Names_Where_The_Cover_Comes_From(SubscriptionPeriodKind kind, string expected)
    {
        Assert.Equal(expected, PlatformUsageRules.CoverLabel(Row(endsOn: new DateTime(2027, 12, 31), kind: kind), Today));
    }

    [Fact]
    public void Cover_Label_States_Expiry_Suspension_Absence_And_No_End_Date()
    {
        Assert.Equal("Expiré le 16/12/2026",
            PlatformUsageRules.CoverLabel(Row(endsOn: new DateTime(2026, 12, 16), kind: SubscriptionPeriodKind.Trial), Today));
        Assert.Equal("Suspendu",
            PlatformUsageRules.CoverLabel(Row(endsOn: new DateTime(2027, 12, 31), suspended: true, kind: SubscriptionPeriodKind.Paid), Today));
        Assert.Equal(PlatformClinicRowMapper.NoEntitlementLabel, PlatformUsageRules.CoverLabel(Row(entitled: false), Today));
        Assert.Equal("Actif, sans échéance", PlatformUsageRules.CoverLabel(Row(kind: SubscriptionPeriodKind.Grandfathered), Today));
    }

    [Fact]
    public void Cover_Label_Never_Carries_An_Amount()
    {
        var label = PlatformUsageRules.CoverLabel(Row(endsOn: new DateTime(2027, 12, 31), kind: SubscriptionPeriodKind.Paid), Today);

        Assert.DoesNotContain("DT", label);
    }

    [Theory]
    [InlineData(2026, 12, 14, 2026, 12, 14)]
    [InlineData(2026, 12, 17, 2026, 12, 14)]
    [InlineData(2026, 12, 20, 2026, 12, 14)]
    [InlineData(2027, 1, 1, 2026, 12, 28)]
    public void A_Week_Starts_On_Monday_Even_From_A_Sunday(int y, int m, int d, int ey, int em, int ed)
    {
        Assert.Equal(new DateTime(ey, em, ed), PlatformUsageRules.WeekStart(new DateTime(y, m, d)));
    }

    [Fact]
    public void Day_Labels_Capitalise_Only_The_Weekday()
    {
        Assert.Equal("Jeudi 17 décembre 2026", PlatformUsageRules.DayLabel(Today));
        Assert.Equal("jeu. 17", PlatformUsageRules.ShortDayLabel(Today));
    }

    [Theory]
    [InlineData("Appointment", AuditAction.Delete, "RDV modifiés")]
    [InlineData("DentalRecord", AuditAction.Insert, "Fiches")]
    [InlineData("DentalRecord", AuditAction.Update, "Autres")]
    [InlineData("Payment", AuditAction.Insert, "Autres")]
    [InlineData("StockMovement", AuditAction.Insert, "Stock")]
    public void Kind_Of_An_Audit_Row(string entityType, AuditAction action, string expected)
    {
        Assert.Equal(expected, PlatformUsageRules.KindOf(entityType, action));
    }

    [Fact]
    public void A_Real_Action_Keeps_The_Counter_Pass_Actor_Rule()
    {
        Assert.True(PlatformUsageRules.IsRealAction("local|1", "Appointment"));
        Assert.False(PlatformUsageRules.IsRealAction(null, "Appointment"));
        Assert.False(PlatformUsageRules.IsRealAction("job|backup", "Appointment"));
        Assert.False(PlatformUsageRules.IsRealAction("local|1", "PushDelivery"));
    }
}
