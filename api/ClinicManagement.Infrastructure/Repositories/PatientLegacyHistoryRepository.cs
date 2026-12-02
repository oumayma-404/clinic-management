using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ClinicManagement.Infrastructure.Repositories;

public class PatientLegacyHistoryRepository : IPatientLegacyHistoryRepository
{
    private readonly ApplicationDbContext _context;

    public PatientLegacyHistoryRepository(ApplicationDbContext context) => _context = context;

    public async Task<IReadOnlyList<PatientLegacyHistoryEntry>> GetByPatientAsync(
        Guid patientId, CancellationToken cancellationToken = default)
    {
        // `Date == null` first in the key so undated lines land LAST under a descending date; `Id` last so two
        // lines with the same day and position never swap between renders.
        return await _context.PatientLegacyHistoryEntries
            .AsNoTracking()
            .Where(e => e.PatientId == patientId)
            .OrderBy(e => e.Date == null)
            .ThenByDescending(e => e.Date)
            .ThenBy(e => e.Position)
            .ThenBy(e => e.Id)
            .ToListAsync(cancellationToken);
    }

    public async Task AddRangeAsync(IEnumerable<PatientLegacyHistoryEntry> entries, CancellationToken cancellationToken = default)
    {
        await _context.PatientLegacyHistoryEntries.AddRangeAsync(entries, cancellationToken);
    }

    public async Task<IReadOnlyList<PatientLegacyHistoryEntry>> GetTrackedByIdsAsync(
        IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken = default)
    {
        if (ids.Count == 0) return Array.Empty<PatientLegacyHistoryEntry>();
        // Tracked (no AsNoTracking): the caller moves them. The clinic filter applies like every read here.
        return await _context.PatientLegacyHistoryEntries
            .Where(e => ids.Contains(e.Id))
            .OrderBy(e => e.Position)
            .ThenBy(e => e.Id)
            .ToListAsync(cancellationToken);
    }
}
