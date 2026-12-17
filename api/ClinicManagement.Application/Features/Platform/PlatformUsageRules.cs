using System.Globalization;
using ClinicManagement.Application.Common.Maintenance;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Platform;

/// <summary>
/// What the console's « Utilisation » page counts (<c>console-usage-live</c>). The one owner of « a real action »,
/// of the action kinds and of the cabinet's cover sentence; the repository returns raw rows and decides nothing.
/// </summary>
public static class PlatformUsageRules
{
    public const string OtherKindLabel = "Autres";

    public const string DeletedAccountName = "Compte supprimé";

    public const string UnnamedClinic = "Cabinet sans nom";

    /// <summary>Rows a person causes without doing work: notifications, push, sign-ins, relay pings, imported history.</summary>
    public static readonly IReadOnlySet<string> AutomaticEntityTypes = new HashSet<string>(StringComparer.Ordinal)
    {
        nameof(StaffNotification),
        nameof(PushDelivery),
        nameof(User),
        nameof(DeviceRegistration),
        nameof(ClinicRelay),
        nameof(PatientLegacyHistoryEntry),
    };

    /// <summary>The chips under each cabinet, in display order; anything else is « Autres ».</summary>
    public static readonly IReadOnlyList<(string Label, string EntityType, AuditAction[] Actions)> Kinds =
    [
        ("RDV créés", nameof(Appointment), [AuditAction.Insert]),
        ("RDV modifiés", nameof(Appointment), [AuditAction.Update, AuditAction.Delete]),
        ("Nouveaux patients", nameof(Patient), [AuditAction.Insert]),
        ("Fiches", nameof(DentalRecord), [AuditAction.Insert]),
        ("Notes d'honoraires", nameof(Invoice), [AuditAction.Insert]),
        ("Devis", nameof(TreatmentPlan), [AuditAction.Insert]),
        ("Documents", nameof(MedicalDocument), [AuditAction.Insert]),
        ("Fichiers", nameof(PatientFile), [AuditAction.Insert]),
        ("Bons de labo", nameof(LabWorkOrder), [AuditAction.Insert]),
        ("Liste d'attente", nameof(WaitingListEntry), [AuditAction.Insert]),
        ("Stock", nameof(StockMovement), [AuditAction.Insert]),
        ("Congés", nameof(DoctorLeave), [AuditAction.Insert]),
    ];

    private static readonly CultureInfo French = CultureInfo.GetCultureInfo("fr-FR");

    /// <summary>A person at the cabinet did work: the counter pass's actor rule, minus the automatic rows.</summary>
    public static bool IsRealAction(string? userId, string entityType) =>
        PlatformCounterPass.CountsAsCabinetActivity(userId) && !AutomaticEntityTypes.Contains(entityType);

    public static string KindOf(string entityType, AuditAction action)
    {
        foreach (var kind in Kinds)
        {
            if (kind.EntityType == entityType && kind.Actions.Contains(action))
            {
                return kind.Label;
            }
        }

        return OtherKindLabel;
    }

    /// <summary>« Payé jusqu'au 02/01/2028 », « Essai jusqu'au 19/12/2026 », « Suspendu »… — never an amount.</summary>
    public static string CoverLabel(PlatformClinicRow row, DateTime clinicToday)
    {
        ArgumentNullException.ThrowIfNull(row);

        if (!row.HasEntitlement)
        {
            return PlatformClinicRowMapper.NoEntitlementLabel;
        }

        var status = SubscriptionStateReader.Read(
            row.SubscriptionEndsOn, row.SubscriptionIsSuspended, clinicToday,
            row.LatestCoverKind == SubscriptionPeriodKind.Trial);
        var until = status.EndsOn is { } end ? end.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture) : null;

        return status.State switch
        {
            SubscriptionState.Suspended => SubscriptionLabels.State(SubscriptionState.Suspended),
            SubscriptionState.Expired => until is null ? "Expiré" : $"Expiré le {until}",
            _ when until is null => $"{SubscriptionLabels.State(status.State)}, sans échéance",
            SubscriptionState.Trial => $"Essai jusqu'au {until}",
            _ => row.LatestCoverKind switch
            {
                SubscriptionPeriodKind.Paid => $"Payé jusqu'au {until}",
                SubscriptionPeriodKind.Complimentary => $"Offert jusqu'au {until}",
                _ => $"Actif jusqu'au {until}",
            },
        };
    }

    /// <summary>« Mardi 8 septembre 2026 » — a capital on the weekday only, as French writes it.</summary>
    public static string DayLabel(DateTime clinicLocalDate)
    {
        var label = clinicLocalDate.ToString("dddd d MMMM yyyy", French);
        return label.Length == 0 ? label : char.ToUpper(label[0], French) + label[1..];
    }

    public static string ShortDayLabel(DateTime clinicLocalDate) => clinicLocalDate.ToString("ddd d", French);

    /// <summary>Monday of the clinic-local week holding <paramref name="clinicLocalDate"/>.</summary>
    public static DateTime WeekStart(DateTime clinicLocalDate) =>
        clinicLocalDate.Date.AddDays(-(((int)clinicLocalDate.DayOfWeek + 6) % 7));
}
