using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ClinicManagement.Infrastructure.Repositories;

/// <summary>
/// The reads behind the console's « Utilisation » page. Every one is a narrow projection bounded by a day or two
/// weeks, except the salle d'attente and the totals, which are counts. Only meaningful under <c>UseSystemWide</c>.
/// </summary>
public class PlatformUsageRepository : IPlatformUsageRepository
{
    private readonly ApplicationDbContext _context;

    public PlatformUsageRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<IReadOnlyList<PlatformUsageAuditRow>> GetAuditRowsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default) =>
        await _context.AuditEntries
            .AsNoTracking()
            .Where(a => a.ClinicId != null && a.OccurredAt >= fromUtc && a.OccurredAt <= toUtc)
            .Select(a => new PlatformUsageAuditRow(
                a.ClinicId!.Value, a.UserId, a.UserEmail, a.EntityType, a.Action, a.OccurredAt))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageAppointmentRow>> GetAppointmentsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default) =>
        await AppointmentRows(_context.Appointments
                .AsNoTracking()
                .Where(a => a.AppointmentDateTime >= fromUtc && a.AppointmentDateTime <= toUtc))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageAppointmentRow>> GetWaitingRoomVisitsAsync(
        CancellationToken cancellationToken = default) =>
        await AppointmentRows(_context.Appointments
                .AsNoTracking()
                .Where(a => a.ArrivedAtUtc != null || a.CalledInAtUtc != null || a.LeftChairAtUtc != null || a.IsWalkIn))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageSessionRow>> GetSessionsAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default) =>
        await _context.SessionFamilies
            .AsNoTracking()
            .Where(s => s.LastRotatedAt >= fromUtc && s.LastRotatedAt <= toUtc)
            .Select(s => new PlatformUsageSessionRow(s.UserId, s.DeviceLabel, s.LastRotatedAt))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageStaffRow>> GetStaffAsync(CancellationToken cancellationToken = default) =>
        await _context.Users
            .AsNoTracking()
            .Select(u => new PlatformUsageStaffRow(u.Id, u.ClinicId, u.Email, u.FullName, u.Role))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformUsageTotalsRow>> GetTotalsAsync(
        DateTime nowUtc, CancellationToken cancellationToken = default)
    {
        var appointments = await CountByClinic(
            _context.Appointments.Where(a => a.Status != AppointmentStatus.Cancelled).Select(a => a.ClinicId),
            cancellationToken);
        var upcoming = await CountByClinic(
            _context.Appointments
                .Where(a => a.AppointmentDateTime > nowUtc
                            && a.Status != AppointmentStatus.Completed
                            && a.Status != AppointmentStatus.Cancelled
                            && a.Status != AppointmentStatus.NoShow)
                .Select(a => a.ClinicId),
            cancellationToken);
        var fiches = await CountByClinic(_context.DentalRecords.Select(d => d.ClinicId), cancellationToken);
        var devis = await CountByClinic(_context.TreatmentPlans.Select(p => p.ClinicId), cancellationToken);
        var notes = await CountByClinic(
            _context.Invoices.Where(i => i.Status != InvoiceStatus.Cancelled).Select(i => i.ClinicId),
            cancellationToken);
        var documents = await CountByClinic(
            _context.MedicalDocuments.Where(d => !d.IsDraft).Select(d => d.ClinicId), cancellationToken);
        var files = await CountByClinic(_context.PatientFiles.Select(f => f.ClinicId), cancellationToken);

        return appointments.Keys
            .Concat(upcoming.Keys).Concat(fiches.Keys).Concat(devis.Keys)
            .Concat(notes.Keys).Concat(documents.Keys).Concat(files.Keys)
            .Distinct()
            .Select(id => new PlatformUsageTotalsRow(
                id,
                appointments.GetValueOrDefault(id),
                upcoming.GetValueOrDefault(id),
                fiches.GetValueOrDefault(id),
                devis.GetValueOrDefault(id),
                notes.GetValueOrDefault(id),
                documents.GetValueOrDefault(id),
                files.GetValueOrDefault(id)))
            .ToList();
    }

    private IQueryable<PlatformUsageAppointmentRow> AppointmentRows(IQueryable<Domain.Entities.Appointment> query) =>
        query.Select(a => new PlatformUsageAppointmentRow(
            a.ClinicId,
            a.AppointmentDateTime,
            a.Status,
            a.PatientId != null,
            a.DisregardedAtUtc != null,
            _context.DentalRecords.Any(d => d.AppointmentId == a.Id),
            a.ArrivedAtUtc,
            a.CalledInAtUtc,
            a.LeftChairAtUtc,
            a.IsWalkIn));

    private static async Task<Dictionary<Guid, int>> CountByClinic(
        IQueryable<Guid> clinicIds, CancellationToken cancellationToken) =>
        await clinicIds
            .GroupBy(id => id)
            .Select(g => new { ClinicId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.ClinicId, x => x.Count, cancellationToken);
}
