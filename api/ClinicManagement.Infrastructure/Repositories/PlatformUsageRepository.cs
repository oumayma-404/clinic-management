using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ClinicManagement.Infrastructure.Repositories;

/// <summary>The reads behind the console's « Utilisation » page; only meaningful under <c>UseSystemWide</c>.</summary>
public class PlatformUsageRepository : IPlatformUsageRepository
{
    private readonly ApplicationDbContext _context;

    public PlatformUsageRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<IReadOnlyList<PlatformUsageAuditRow>> GetAuditRowsAsync(
        PlatformUsageAuditCriteria criteria, CancellationToken cancellationToken = default) =>
        await AuditRowsQuery(_context, criteria).ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageAppointmentRow>> GetAppointmentsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default) =>
        await _context.Appointments
            .AsNoTracking()
            .Where(a => a.AppointmentDateTime >= fromUtc && a.AppointmentDateTime <= toUtc)
            .Select(a => new PlatformUsageAppointmentRow(
                a.ClinicId,
                a.Status,
                a.PatientId != null,
                a.DisregardedAtUtc != null,
                _context.DentalRecords.Any(d => d.AppointmentId == a.Id),
                a.ArrivedAtUtc,
                a.CalledInAtUtc,
                a.LeftChairAtUtc,
                a.IsWalkIn))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageWaitingRoomRow>> GetWaitingRoomAsync(
        CancellationToken cancellationToken = default) =>
        await WaitingRoomQuery(_context).ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageSessionRow>> GetSessionsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default) =>
        await _context.SessionFamilies
            .AsNoTracking()
            .Where(s => (s.CreatedAt >= fromUtc && s.CreatedAt <= toUtc)
                        || (s.LastRotatedAt >= fromUtc && s.LastRotatedAt <= toUtc))
            .Select(s => new PlatformUsageSessionRow(s.UserId, s.DeviceLabel, s.CreatedAt, s.LastRotatedAt))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageStaffRow>> GetStaffAsync(CancellationToken cancellationToken = default) =>
        await _context.Users
            .AsNoTracking()
            .Select(u => new PlatformUsageStaffRow(u.Id, u.ClinicId, u.Email, u.FullName, u.Role))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageTotalsRow>> GetTotalsAsync(
        PlatformUsageTotalsCriteria criteria, CancellationToken cancellationToken = default)
    {
        var nowUtc = criteria.NowUtc;
        var upcomingStatuses = criteria.UpcomingStatuses.ToList();
        var uncountedNotes = criteria.UncountedNoteStatuses.ToList();
        var uncountedDevis = criteria.UncountedDevisStatuses.ToList();
        var visits = _context.Appointments
            .Where(a => a.PatientId != null && a.DisregardedAtUtc == null && a.Status != AppointmentStatus.Cancelled);

        var patients = await CountByClinic(_context.Patients.Select(p => p.ClinicId), cancellationToken);
        var appointments = await CountByClinic(visits.Select(a => a.ClinicId), cancellationToken);
        var upcoming = await CountByClinic(
            visits.Where(a => a.AppointmentDateTime > nowUtc && upcomingStatuses.Contains(a.Status)).Select(a => a.ClinicId),
            cancellationToken);
        var fiches = await CountByClinic(_context.DentalRecords.Select(d => d.ClinicId), cancellationToken);
        var devis = await CountByClinic(
            _context.TreatmentPlans
                .Where(p => p.Number != null && !uncountedDevis.Contains(p.Status))
                .Select(p => p.ClinicId),
            cancellationToken);
        var notes = await CountByClinic(
            _context.Invoices.Where(i => !uncountedNotes.Contains(i.Status)).Select(i => i.ClinicId), cancellationToken);
        var documents = await CountByClinic(
            _context.MedicalDocuments.Where(d => !d.IsDraft).Select(d => d.ClinicId), cancellationToken);
        var files = await CountByClinic(_context.PatientFiles.Select(f => f.ClinicId), cancellationToken);

        return new[] { patients, appointments, upcoming, fiches, devis, notes, documents, files }
            .SelectMany(counts => counts.Keys)
            .Distinct()
            .Select(id => new PlatformUsageTotalsRow(
                id,
                patients.GetValueOrDefault(id),
                appointments.GetValueOrDefault(id),
                upcoming.GetValueOrDefault(id),
                fiches.GetValueOrDefault(id),
                devis.GetValueOrDefault(id),
                notes.GetValueOrDefault(id),
                documents.GetValueOrDefault(id),
                files.GetValueOrDefault(id)))
            .ToList();
    }

    /// <summary>Exposed for the translation test: the cabinet list, the actors and the entity types are filtered in SQL.</summary>
    public static IQueryable<PlatformUsageAuditRow> AuditRowsQuery(
        ApplicationDbContext context, PlatformUsageAuditCriteria criteria)
    {
        var clinicIds = criteria.ClinicIds.ToList();
        var excludedTypes = criteria.ExcludedEntityTypes.ToList();
        var fromUtc = criteria.FromUtc;
        var toUtc = criteria.ToUtc;

        var query = context.AuditEntries
            .AsNoTracking()
            .Where(a => a.ClinicId != null
                        && clinicIds.Contains(a.ClinicId.Value)
                        && a.OccurredAt >= fromUtc
                        && a.OccurredAt <= toUtc
                        && !excludedTypes.Contains(a.EntityType));

        foreach (var prefix in criteria.ExcludedActorPrefixes)
        {
            query = query.Where(a => !a.UserId.StartsWith(prefix));
        }

        return query.Select(a => new PlatformUsageAuditRow(
            a.ClinicId!.Value, a.UserId, a.UserEmail, a.EntityType, a.Action, a.OccurredAt));
    }

    /// <summary>Exposed for the translation test: one aggregated row per cabinet, no visit leaves the database.</summary>
    public static IQueryable<PlatformUsageWaitingRoomRow> WaitingRoomQuery(ApplicationDbContext context) =>
        context.Appointments
            .AsNoTracking()
            .Where(a => a.ArrivedAtUtc != null || a.CalledInAtUtc != null || a.LeftChairAtUtc != null || a.IsWalkIn)
            .GroupBy(a => a.ClinicId)
            .Select(g => new PlatformUsageWaitingRoomRow(
                g.Key,
                g.Count(a => a.ArrivedAtUtc != null),
                g.Count(a => a.CalledInAtUtc != null),
                g.Count(a => a.LeftChairAtUtc != null),
                g.Count(a => a.IsWalkIn),
                g.Where(a => a.ArrivedAtUtc != null && a.CalledInAtUtc != null && a.CalledInAtUtc >= a.ArrivedAtUtc)
                    .Average(a => (double?)(a.CalledInAtUtc!.Value - a.ArrivedAtUtc!.Value).TotalMinutes),
                g.Where(a => a.ArrivedAtUtc != null && a.CalledInAtUtc != null && a.CalledInAtUtc >= a.ArrivedAtUtc)
                    .Max(a => (double?)(a.CalledInAtUtc!.Value - a.ArrivedAtUtc!.Value).TotalMinutes)));

    private static async Task<Dictionary<Guid, int>> CountByClinic(
        IQueryable<Guid> clinicIds, CancellationToken cancellationToken) =>
        await clinicIds
            .GroupBy(id => id)
            .Select(g => new { ClinicId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.ClinicId, x => x.Count, cancellationToken);
}
