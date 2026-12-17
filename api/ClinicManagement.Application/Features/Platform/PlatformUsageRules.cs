using System.Globalization;
using ClinicManagement.Application.Common.Maintenance;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Application.Features.Team;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Platform;

/// <summary>What the console's « Utilisation » page counts: a real action, its kind, a device, a cover sentence.</summary>
public static class PlatformUsageRules
{
    public const string OtherKindLabel = "Autres";

    public const string ReadKindLabel = "Consultations";

    public const string DeletedAccountName = "Compte supprimé";

    public const string UnnamedAccount = "Compte sans nom";

    public const string UnnamedClinic = "Cabinet sans nom";

    public const string BlankDevice = "Navigateur";

    public const string UnknownDevice = "Autre appareil";

    /// <summary>The first day the page will compute: anything older is a typo, and would read the whole ledger for nothing.</summary>
    public static readonly DateTime FirstUsageDay = new(2020, 1, 1);

    /// <summary>Rows a person causes without doing cabinet work: the pointage's set, plus notifications, relay pings, imports and upload mechanics.</summary>
    public static readonly IReadOnlySet<string> AutomaticEntityTypes = new HashSet<string>(
        AttendanceLockRules.NotWorkInTheJournal.Concat(
        [
            nameof(StaffNotification),
            nameof(PushDelivery),
            nameof(ClinicRelay),
            nameof(PatientLegacyHistoryEntry),
            nameof(FileUploadSession),
        ]),
        StringComparer.Ordinal);

    /// <summary>The chips under each cabinet, in display order; a read is « Consultations », anything else « Autres ».</summary>
    public static readonly IReadOnlyList<(string Label, string EntityType, AuditAction[] Actions)> Kinds =
    [
        ("RDV créés", nameof(Appointment), [AuditAction.Insert]),
        ("RDV modifiés ou clôturés", nameof(Appointment), [AuditAction.Update, AuditAction.Delete]),
        ("Nouveaux patients", nameof(Patient), [AuditAction.Insert]),
        ("Fiches", nameof(DentalRecord), [AuditAction.Insert]),
        ("Notes d'honoraires", nameof(Invoice), [AuditAction.Insert]),
        ("Devis et traitements", nameof(TreatmentPlan), [AuditAction.Insert]),
        ("Documents", nameof(MedicalDocument), [AuditAction.Insert]),
        ("Fichiers", nameof(PatientFile), [AuditAction.Insert]),
        ("Bons de labo", nameof(LabWorkOrder), [AuditAction.Insert]),
        ("Liste d'attente", nameof(WaitingListEntry), [AuditAction.Insert]),
        ("Stock", nameof(StockMovement), [AuditAction.Insert]),
        ("Congés", nameof(DoctorLeave), [AuditAction.Insert]),
    ];

    private static readonly List<string> KindOrder =
        Kinds.Select(k => k.Label).Append(ReadKindLabel).Append(OtherKindLabel).ToList();

    /// <summary>Booked visits still to come: the day card's « À venir » and the totals' « À venir » read this one set.</summary>
    public static readonly IReadOnlyList<AppointmentStatus> UpcomingStatuses =
        [AppointmentStatus.Scheduled, AppointmentStatus.Confirmed, AppointmentStatus.InProgress];

    private static readonly IReadOnlyList<InvoiceStatus> UncountedNoteStatuses = [InvoiceStatus.Draft, InvoiceStatus.Cancelled];

    private static readonly IReadOnlyList<TreatmentPlanStatus> UncountedDevisStatuses = [TreatmentPlanStatus.Cancelled];

    private static readonly IReadOnlyDictionary<string, string> ShellDevices = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["Application Windows"] = "Application Windows",
        ["Application android"] = "Application Android",
        ["Application ios"] = "Application iOS",
    };

    // The words web/lib/auth/device-name.ts can produce; anything else is client text and never reaches the console.
    private static readonly string[] Browsers = ["Edge", "Opera", "Firefox", "Chrome", "Safari"];

    private static readonly string[] Systems = ["Windows", "Android", "tablette Android", "iPad", "iOS", "Mac", "Linux"];

    private static readonly IReadOnlySet<string> BrowserDevices = new HashSet<string>(
        Browsers.Concat(Systems).Concat(Browsers.SelectMany(b => Systems.Select(s => $"{b} sur {s}"))),
        StringComparer.Ordinal);

    private static readonly CultureInfo French = CultureInfo.GetCultureInfo("fr-FR");

    /// <summary>A person at the cabinet did work: the counter pass's actor rule, minus the automatic rows.</summary>
    public static bool IsRealAction(string? userId, string entityType) =>
        PlatformCounterPass.CountsAsCabinetActivity(userId) && !AutomaticEntityTypes.Contains(entityType);

    public static string KindOf(string entityType, AuditAction action)
    {
        if (action == AuditAction.Read)
        {
            return ReadKindLabel;
        }

        foreach (var kind in Kinds)
        {
            if (kind.EntityType == entityType && kind.Actions.Contains(action))
            {
                return kind.Label;
            }
        }

        return OtherKindLabel;
    }

    /// <summary>A chip's place in display order.</summary>
    public static int KindRank(string label) => KindOrder.IndexOf(label);

    /// <summary>The audit read: the listed cabinets, the window, and the actors and types that are never a person's work.</summary>
    public static PlatformUsageAuditCriteria AuditCriteria(IReadOnlyCollection<Guid> clinicIds, DateTime fromUtc, DateTime toUtc) =>
        new(clinicIds, fromUtc, toUtc, PlatformCounterPass.NonCabinetActorPrefixes, AutomaticEntityTypes);

    public static PlatformUsageTotalsCriteria TotalsCriteria(DateTime nowUtc) =>
        new(nowUtc, UpcomingStatuses, UncountedNoteStatuses, UncountedDevisStatuses);

    /// <summary>A session's device, from a fixed vocabulary: the label is client text, so only the words our own app writes are shown.</summary>
    public static string DeviceLabel(string? stored)
    {
        var label = stored?.Trim();
        if (string.IsNullOrEmpty(label))
        {
            return BlankDevice;
        }

        return ShellDevices.TryGetValue(label, out var shell) ? shell
            : BrowserDevices.Contains(label) ? label
            : UnknownDevice;
    }

    /// <summary>« Payé jusqu'au 02/01/2028 », « Essai jusqu'au 19/12/2026 », « Suspendu »… — never an amount.</summary>
    public static string CoverLabel(PlatformClinicRow row, DateTime clinicToday)
    {
        ArgumentNullException.ThrowIfNull(row);

        if (PlatformClinicRowMapper.StatusOf(row, clinicToday) is not { } status)
        {
            return PlatformClinicRowMapper.NoEntitlementLabel;
        }

        var until = status.EndsOn?.ToString(SubscriptionRefusals.DateFormat, CultureInfo.InvariantCulture);
        var stateLabel = SubscriptionLabels.State(status.State);

        return status.State switch
        {
            SubscriptionState.Suspended => stateLabel,
            SubscriptionState.Expired => until is null ? stateLabel : $"{stateLabel} le {until}",
            _ when until is null => $"{stateLabel}, sans échéance",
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
}
