using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.Repositories;

/// <summary>
/// The console's « Utilisation » page (<c>console-usage-live</c>): every cabinet's use of one day, read when the page
/// opens. Projections only — counts, times and staff identities, never a patient, a document's content or an amount.
/// Rules (who counts as a person, what an action is) live in <c>PlatformUsageRules</c>, not here.
/// </summary>
public interface IPlatformUsageRepository
{
    /// <summary>Every cabinet's audit rows in <c>[fromUtc, toUtc]</c>, both ends inclusive, unfiltered by actor.</summary>
    Task<IReadOnlyList<PlatformUsageAuditRow>> GetAuditRowsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default);

    /// <summary>Every cabinet's appointments whose slot starts in <c>[fromUtc, toUtc]</c>, cancelled ones included.</summary>
    Task<IReadOnlyList<PlatformUsageAppointmentRow>> GetAppointmentsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default);

    /// <summary>Every appointment the salle d'attente has touched (arrivé, called in, left the chair or walk-in).</summary>
    Task<IReadOnlyList<PlatformUsageAppointmentRow>> GetWaitingRoomVisitsAsync(CancellationToken cancellationToken = default);

    /// <summary>Sessions last renewed in <c>[fromUtc, toUtc]</c>: who opened the app, and on what.</summary>
    Task<IReadOnlyList<PlatformUsageSessionRow>> GetSessionsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default);

    /// <summary>Every cabinet staff account.</summary>
    Task<IReadOnlyList<PlatformUsageStaffRow>> GetStaffAsync(CancellationToken cancellationToken = default);

    /// <summary>All-time record counts per cabinet; « upcoming » is measured against <paramref name="nowUtc"/>.</summary>
    Task<IReadOnlyList<PlatformUsageTotalsRow>> GetTotalsAsync(
        DateTime nowUtc, CancellationToken cancellationToken = default);
}

public sealed record PlatformUsageAuditRow(
    Guid ClinicId, string UserId, string? UserEmail, string EntityType, AuditAction Action, DateTime OccurredAt);

public sealed record PlatformUsageAppointmentRow(
    Guid ClinicId,
    DateTime AppointmentDateTime,
    AppointmentStatus Status,
    bool HasPatient,
    bool IsSetAside,
    bool HasFiche,
    DateTime? ArrivedAtUtc,
    DateTime? CalledInAtUtc,
    DateTime? LeftChairAtUtc,
    bool IsWalkIn);

public sealed record PlatformUsageSessionRow(string UserId, string? DeviceLabel, DateTime LastRotatedAt);

public sealed record PlatformUsageStaffRow(string UserId, Guid ClinicId, string? Email, string? FullName, string Role);

public sealed record PlatformUsageTotalsRow(
    Guid ClinicId,
    int Appointments,
    int UpcomingAppointments,
    int Fiches,
    int Devis,
    int Notes,
    int Documents,
    int Files);
