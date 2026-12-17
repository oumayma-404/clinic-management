using ClinicManagement.Application.Common.Maintenance;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Team;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Platform;

public class PlatformUsageRulesTests
{
    private static readonly DateTime Today = new(2026, 12, 17);

    private static PlatformClinicRow Row(
        bool entitled = true, DateTime? endsOn = null, bool suspended = false, SubscriptionPeriodKind? kind = null) =>
        new(Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001"), "Cabinet", "Tunis", new DateTime(2026, 11, 1), entitled,
            null, endsOn, suspended, kind, 0, 0, 0, 0, 0, 0, null, null, null);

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
    public void Day_Labels_Capitalise_Only_The_Weekday()
    {
        Assert.Equal("Jeudi 17 décembre 2026", PlatformUsageRules.DayLabel(Today));
        Assert.Equal("jeu. 17", PlatformUsageRules.ShortDayLabel(Today));
    }

    [Theory]
    [InlineData("Appointment", AuditAction.Delete, "RDV modifiés ou clôturés")]
    [InlineData("TreatmentPlan", AuditAction.Insert, "Devis et traitements")]
    [InlineData("DentalRecord", AuditAction.Insert, "Fiches")]
    [InlineData("DentalRecord", AuditAction.Update, "Autres")]
    [InlineData("PatientFile", AuditAction.Read, "Consultations")]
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
        Assert.False(PlatformUsageRules.IsRealAction("local|1", "FileUploadSession"));
        Assert.False(PlatformUsageRules.IsRealAction("local|1", "AttendanceEntry"));
    }

    [Fact]
    public void Whatever_The_Pointage_Calls_Not_Work_Is_Not_Work_Here_Either()
    {
        Assert.Empty(AttendanceLockRules.NotWorkInTheJournal.Where(t => !PlatformUsageRules.AutomaticEntityTypes.Contains(t)));
    }

    [Fact]
    public void Every_Actor_The_Counter_Pass_Refuses_Is_Filtered_Out_Of_The_Audit_Read()
    {
        var criteria = PlatformUsageRules.AuditCriteria([], DateTime.MinValue, DateTime.MaxValue);

        Assert.Equal(PlatformCounterPass.NonCabinetActorPrefixes, criteria.ExcludedActorPrefixes);
        Assert.All(criteria.ExcludedActorPrefixes, p => Assert.False(PlatformCounterPass.CountsAsCabinetActivity(p + "x")));
        Assert.Equal(PlatformUsageRules.AutomaticEntityTypes, criteria.ExcludedEntityTypes);
    }

    [Theory]
    [InlineData("Application Windows", "Application Windows")]
    [InlineData("Application android", "Application Android")]
    [InlineData("Application ios", "Application iOS")]
    [InlineData("Chrome sur Windows", "Chrome sur Windows")]
    [InlineData("Safari sur iPad", "Safari sur iPad")]
    [InlineData("Firefox", "Firefox")]
    [InlineData("tablette Android", "tablette Android")]
    [InlineData(null, PlatformUsageRules.BlankDevice)]
    [InlineData("  ", PlatformUsageRules.BlankDevice)]
    [InlineData("Mme Ben Salah, appelez le 22 000 000", PlatformUsageRules.UnknownDevice)]
    [InlineData("Support APEXA", PlatformUsageRules.UnknownDevice)]
    public void A_Device_Label_Comes_From_A_Fixed_Vocabulary(string? stored, string expected)
    {
        Assert.Equal(expected, PlatformUsageRules.DeviceLabel(stored));
    }

    [Fact]
    public void Totals_Count_Upcoming_Visits_With_The_Day_Cards_Set_And_Leave_Drafts_And_Cancellations_Out()
    {
        var criteria = PlatformUsageRules.TotalsCriteria(new DateTime(2026, 12, 17, 9, 0, 0, DateTimeKind.Utc));

        Assert.Equal(PlatformUsageRules.UpcomingStatuses, criteria.UpcomingStatuses);
        Assert.Equal(new[] { InvoiceStatus.Draft, InvoiceStatus.Cancelled }, criteria.UncountedNoteStatuses);
        Assert.Equal(new[] { TreatmentPlanStatus.Cancelled }, criteria.UncountedDevisStatuses);
    }
}
