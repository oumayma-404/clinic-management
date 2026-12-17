using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ClinicManagement.Infrastructure.Repositories;

public class SeanceDictationRepository : ISeanceDictationRepository
{
    private static readonly DictationStatus[] Pending =
    {
        DictationStatus.Queued, DictationStatus.Transcribing, DictationStatus.Ready, DictationStatus.Failed,
    };

    private readonly ApplicationDbContext _context;

    public SeanceDictationRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<SeanceDictation?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) =>
        await _context.SeanceDictations.FirstOrDefaultAsync(d => d.Id == id, cancellationToken);

    public async Task<Guid?> GetOwningClinicIdAsync(Guid id, CancellationToken cancellationToken = default) =>
        await _context.SeanceDictations
            .IgnoreQueryFilters()
            .Where(d => d.Id == id)
            .Select(d => (Guid?)d.ClinicId)
            .FirstOrDefaultAsync(cancellationToken);

    public async Task<IReadOnlyList<SeanceDictation>> GetPendingForPatientAsync(
        Guid patientId, DateTime sinceUtc, CancellationToken cancellationToken = default) =>
        await _context.SeanceDictations
            .Where(d => d.PatientId == patientId && d.CreatedAt >= sinceUtc && Pending.Contains(d.Status))
            .OrderByDescending(d => d.CreatedAt)
            .ThenBy(d => d.Id)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<SeanceDictation>> GetStalledAsync(
        DateTime? queuedBeforeUtc, DateTime takenBeforeUtc, int take, CancellationToken cancellationToken = default) =>
        await _context.SeanceDictations
            .Where(d =>
                (queuedBeforeUtc != null && d.Status == DictationStatus.Queued
                                         && (d.AttemptStartedAt ?? d.CreatedAt) < queuedBeforeUtc)
                || (d.Status == DictationStatus.Transcribing && d.AttemptStartedAt < takenBeforeUtc))
            .OrderBy(d => d.CreatedAt)
            .ThenBy(d => d.Id)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task<bool> IsAnyBeingTranscribedAsync(DateTime takenSinceUtc, CancellationToken cancellationToken = default) =>
        await _context.SeanceDictations
            .AnyAsync(d => d.Status == DictationStatus.Transcribing && d.AttemptStartedAt >= takenSinceUtc, cancellationToken);

    public async Task<IReadOnlyList<SeanceDictation>> GetPurgeableAsync(
        DateTime olderThanUtc, int take, CancellationToken cancellationToken = default) =>
        await _context.SeanceDictations
            .Where(d => d.CreatedAt < olderThanUtc && (d.Text != null || d.AudioStorageKey != null))
            .OrderBy(d => d.CreatedAt)
            .ThenBy(d => d.Id)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task AddAsync(SeanceDictation dictation, CancellationToken cancellationToken = default) =>
        await _context.SeanceDictations.AddAsync(dictation, cancellationToken);
}
