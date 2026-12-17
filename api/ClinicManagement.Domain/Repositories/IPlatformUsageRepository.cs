using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.Repositories;

/// <summary>The console's « Utilisation » reads: counts, times and staff accounts — never a patient or an amount; the rules arrive as arguments.</summary>
public interface IPlatformUsageRepository
{
    /// <summary>The listed cabinets' audit rows in <c>[fromUtc, toUtc]</c>, minus the excluded actors and entity types.</summary>
    Task<IReadOnlyList<PlatformUsageAuditRow>> GetAuditRowsAsync(
        PlatformUsageAuditCriteria criteria, CancellationToken cancellationToken = default);

    /// <summary>Every cabinet's appointments whose slot starts in <c>[fromUtc, toUtc]</c>, cancelled ones included.</summary>
    Task<IReadOnlyList<PlatformUsageAppointmentRow>> GetAppointmentsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default);

    /// <summary>The salle d'attente since its first use, one aggregated row per cabinet.</summary>
    Task<IReadOnlyList<PlatformUsageWaitingRoomRow>> GetWaitingRoomAsync(CancellationToken cancellationToken = default);

    /// <summary>Sessions opened or renewed in <c>[fromUtc, toUtc]</c>: who opened the app, and on what.</summary>
    Task<IReadOnlyList<PlatformUsageSessionRow>> GetSessionsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default);

    /// <summary>Every cabinet staff account.</summary>
    Task<IReadOnlyList<PlatformUsageStaffRow>> GetStaffAsync(CancellationToken cancellationToken = default);

    /// <summary>All-time record counts per cabinet: patient-bearing visits not set aside, numbered devis.</summary>
    Task<IReadOnlyList<PlatformUsageTotalsRow>> GetTotalsAsync(
        PlatformUsageTotalsCriteria criteria, CancellationToken cancellationToken = default);
}

public sealed record PlatformUsageAuditCriteria(
    IReadOnlyCollection<Guid> ClinicIds,
    DateTime FromUtc,
    DateTime ToUtc,
    IReadOnlyCollection<string> ExcludedActorPrefixes,
    IReadOnlyCollection<string> ExcludedEntityTypes);

public sealed record PlatformUsageTotalsCriteria(
    DateTime NowUtc,
    IReadOnlyCollection<AppointmentStatus> UpcomingStatuses,
    IReadOnlyCollection<InvoiceStatus> UncountedNoteStatuses,
    IReadOnlyCollection<TreatmentPlanStatus> UncountedDevisStatuses);

public sealed record PlatformUsageAuditRow(
    Guid ClinicId, string UserId, string? UserEmail, string EntityType, AuditAction Action, DateTime OccurredAt);

public sealed record PlatformUsageAppointmentRow(
    Guid ClinicId,
    AppointmentStatus Status,
    bool HasPatient,
    bool IsSetAside,
    bool HasFiche,
    DateTime? ArrivedAtUtc,
    DateTime? CalledInAtUtc,
    DateTime? LeftChairAtUtc,
    bool IsWalkIn);

/// <summary>Waits are in minutes, over visits called in at or after their arrival; null when there is none.</summary>
public sealed record PlatformUsageWaitingRoomRow(
    Guid ClinicId,
    int Arrived,
    int CalledIn,
    int Finished,
    int WalkIns,
    double? AverageWaitMinutes,
    double? LongestWaitMinutes);

public sealed record PlatformUsageSessionRow(string UserId, string? DeviceLabel, DateTime CreatedAt, DateTime LastRotatedAt);

public sealed record PlatformUsageStaffRow(string UserId, Guid ClinicId, string? Email, string? FullName, string Role);

public sealed record PlatformUsageTotalsRow(
    Guid ClinicId,
    int Patients,
    int Appointments,
    int UpcomingAppointments,
    int Fiches,
    int Devis,
    int Notes,
    int Documents,
    int Files);
