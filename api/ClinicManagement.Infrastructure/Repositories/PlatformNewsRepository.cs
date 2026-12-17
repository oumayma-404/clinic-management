using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ClinicManagement.Infrastructure.Repositories;

public class PlatformNewsRepository : IPlatformNewsRepository
{
    private readonly ApplicationDbContext _context;

    public PlatformNewsRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task AddAsync(PlatformNewsBroadcast broadcast, CancellationToken cancellationToken = default) =>
        await _context.PlatformNewsBroadcasts.AddAsync(broadcast, cancellationToken);

    public async Task<PlatformNewsBroadcast?> GetByRequestIdAsync(
        Guid requestId, CancellationToken cancellationToken = default) =>
        await _context.PlatformNewsBroadcasts
            .Include(b => b.Recipients)
            .FirstOrDefaultAsync(b => b.RequestId == requestId, cancellationToken);

    public async Task<PlatformNewsBroadcast?> GetWithRecipientsAsync(
        Guid id, CancellationToken cancellationToken = default) =>
        await _context.PlatformNewsBroadcasts
            .Include(b => b.Recipients)
            .FirstOrDefaultAsync(b => b.Id == id, cancellationToken);

    public async Task<IReadOnlyList<Guid>> ListUnfinishedIdsAsync(
        DateTime createdBefore, CancellationToken cancellationToken = default) =>
        await _context.PlatformNewsBroadcasts
            .AsNoTracking()
            .Where(b => b.CompletedAtUtc == null && b.CreatedAtUtc < createdBefore)
            .OrderBy(b => b.CreatedAtUtc)
            .ThenBy(b => b.Id)
            .Select(b => b.Id)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PlatformNewsSummaryRow>> ListAllAsync(CancellationToken cancellationToken = default)
    {
        var broadcasts = await _context.PlatformNewsBroadcasts
            .AsNoTracking()
            .Where(b => b.AudienceClinicId == null)
            .OrderByDescending(b => b.CreatedAtUtc)
            .ThenBy(b => b.Id)
            .Select(b => new
            {
                b.Id,
                b.Subject,
                b.CreatedAtUtc,
                b.CompletedAtUtc,
                b.SentByName,
                b.HiddenFromAppAtUtc,
                Clinics = b.Recipients.Select(r => r.ClinicId).Distinct().Count(),
                Recipients = b.Recipients.Count,
                Sent = b.Recipients.Count(r => r.Status == PlatformNewsDeliveryStatus.Sent),
                Failed = b.Recipients.Count(r => r.Status == PlatformNewsDeliveryStatus.Failed),
            })
            .ToListAsync(cancellationToken);

        var ids = broadcasts.Select(b => b.Id).ToList();

        var failedClinics = await _context.PlatformNewsRecipients
            .AsNoTracking()
            .Where(r => ids.Contains(r.BroadcastId) && r.Status == PlatformNewsDeliveryStatus.Failed)
            .Select(r => new { r.BroadcastId, r.ClinicName })
            .Distinct()
            .ToListAsync(cancellationToken);

        var failedByBroadcast = failedClinics
            .GroupBy(f => f.BroadcastId)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<string>)g.Select(f => f.ClinicName).OrderBy(n => n).ToList());

        return broadcasts
            .Select(b => new PlatformNewsSummaryRow(
                b.Id,
                b.Subject,
                b.CreatedAtUtc,
                b.CompletedAtUtc,
                b.SentByName,
                b.HiddenFromAppAtUtc == null,
                b.Clinics,
                b.Recipients,
                b.Sent,
                b.Failed,
                failedByBroadcast.TryGetValue(b.Id, out var names) ? names : []))
            .ToList();
    }

    public async Task<PlatformNewsBroadcast?> GetWithoutRecipientsAsync(
        Guid id, CancellationToken cancellationToken = default) =>
        await _context.PlatformNewsBroadcasts.FirstOrDefaultAsync(b => b.Id == id, cancellationToken);

    public async Task<IReadOnlyList<PlatformNewsAppRow>> ListVisibleInAppAsync(
        Guid clinicId, CancellationToken cancellationToken = default)
    {
        var broadcasts = await VisibleInApp(clinicId)
            .OrderByDescending(b => b.CreatedAtUtc)
            .ThenBy(b => b.Id)
            .ToListAsync(cancellationToken);

        return broadcasts
            .Select(b => new PlatformNewsAppRow(
                b.Id,
                b.Subject,
                b.CreatedAtUtc,
                b.OrderedItems().Select(i => new PlatformNewsAppItem(i.Emoji, i.Text, i.Description, i.Steps.ToList())).ToList()))
            .ToList();
    }

    public async Task<int> CountVisibleInAppAfterAsync(
        Guid clinicId, DateTime after, CancellationToken cancellationToken = default) =>
        await VisibleInApp(clinicId).CountAsync(b => b.CreatedAtUtc > after, cancellationToken);

    public async Task<DateTime?> GetNewestVisibleInAppAtAsync(Guid clinicId, CancellationToken cancellationToken = default) =>
        await VisibleInApp(clinicId).MaxAsync(b => (DateTime?)b.CreatedAtUtc, cancellationToken);

    public async Task<PlatformNewsClinicAnnouncementRow?> GetLatestClinicAnnouncementAsync(
        Guid clinicId, PlatformNewsTopic topic, CancellationToken cancellationToken = default) =>
        await _context.PlatformNewsBroadcasts
            .AsNoTracking()
            .Where(b => b.AudienceClinicId == clinicId && b.Topic == topic)
            .OrderByDescending(b => b.CreatedAtUtc)
            .ThenByDescending(b => b.Id)
            .Select(b => new PlatformNewsClinicAnnouncementRow(
                b.Id,
                b.CreatedAtUtc,
                b.CompletedAtUtc,
                b.Recipients.Count,
                b.Recipients.Count(r => r.Status == PlatformNewsDeliveryStatus.Sent),
                b.Recipients.Count(r => r.Status == PlatformNewsDeliveryStatus.Failed)))
            .FirstOrDefaultAsync(cancellationToken);

    public async Task<PlatformNewsReadMarker?> GetReadMarkerAsync(
        string userId, CancellationToken cancellationToken = default) =>
        await _context.PlatformNewsReadMarkers
            .AsNoTracking()
            .FirstOrDefaultAsync(m => m.UserId == userId, cancellationToken);

    // Keyed on "UserId" (unique): an account that changed cabinet moves its marker instead of colliding with it.
    public async Task AdvanceReadMarkerAsync(
        Guid clinicId, string userId, DateTime readUpToUtc, CancellationToken cancellationToken = default) =>
        await _context.Database.ExecuteSqlInterpolatedAsync(
            $@"INSERT INTO ""PlatformNewsReadMarkers"" (""ClinicId"", ""UserId"", ""ReadUpToUtc"")
               VALUES ({clinicId}, {userId}, {DateTime.SpecifyKind(readUpToUtc, DateTimeKind.Utc)})
               ON CONFLICT (""UserId"") DO UPDATE SET
                   ""ClinicId"" = EXCLUDED.""ClinicId"",
                   ""ReadUpToUtc"" = GREATEST(""PlatformNewsReadMarkers"".""ReadUpToUtc"", EXCLUDED.""ReadUpToUtc"")",
            cancellationToken);

    // The one « what does this cabinet's page show » rule — the list, the badge and « marquer lu » all read it.
    private IQueryable<PlatformNewsBroadcast> VisibleInApp(Guid clinicId) =>
        _context.PlatformNewsBroadcasts.AsNoTracking().Where(b =>
            b.HiddenFromAppAtUtc == null && (b.AudienceClinicId == null || b.AudienceClinicId == clinicId));
}
