using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ClinicManagement.Infrastructure.Repositories;

/// <summary>
/// <c>clinic-referral</c>. ⚠️ Every read here that crosses cabinets calls <c>IgnoreQueryFilters()</c> AND filters on
/// the ids its caller passed — never one without the other. A referral joins two practices, so the filter alone would
/// hide the friend from the referrer (and the referrer from the friend's payment), while dropping it with no explicit
/// predicate would read every cabinet.
/// </summary>
public class ReferralRepository : IReferralRepository
{
    private readonly ApplicationDbContext _context;

    public ReferralRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<IReadOnlyList<Referral>> GetForReferrerAsync(
        Guid referrerClinicId, CancellationToken cancellationToken = default) =>
        await _context.Referrals
            .IgnoreQueryFilters()
            .Where(r => r.ClinicId == referrerClinicId)
            .OrderBy(r => r.CreatedAtUtc)
            .ThenBy(r => r.Id)
            .ToListAsync(cancellationToken);

    public async Task<Referral?> GetByReferredClinicAsync(
        Guid referredClinicId, CancellationToken cancellationToken = default) =>
        await _context.Referrals
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(r => r.ReferredClinicId == referredClinicId, cancellationToken);

    public async Task<ReferralCabinet?> FindByCodeAsync(
        string normalizedCode, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(normalizedCode))
        {
            return null;
        }

        var clinicId = await _context.Clinics
            .Where(c => c.ReferralCode == normalizedCode)
            .Select(c => (Guid?)c.Id)
            .FirstOrDefaultAsync(cancellationToken);

        if (clinicId is null)
        {
            return null;
        }

        var cabinets = await GetCabinetsAsync(new[] { clinicId.Value }, cancellationToken);
        return cabinets.TryGetValue(clinicId.Value, out var cabinet) ? cabinet : null;
    }

    public async Task<IReadOnlyDictionary<Guid, ReferralCabinet>> GetCabinetsAsync(
        IReadOnlyCollection<Guid> clinicIds, CancellationToken cancellationToken = default)
    {
        if (clinicIds.Count == 0)
        {
            return new Dictionary<Guid, ReferralCabinet>();
        }

        var ids = clinicIds.Distinct().ToList();

        // One query: the cabinet's identity plus the instant of its first live payment — the same three terms
        // ReferralRewardPolicy states (Paid, an amount above zero, not cancelled).
        var rows = await _context.Clinics
            .Where(c => ids.Contains(c.Id))
            .Select(c => new
            {
                c.Id,
                c.Name,
                c.City,
                c.CreatedAt,
                c.ReferralCode,
                FirstPaymentAtUtc = _context.SubscriptionPeriods
                    .IgnoreQueryFilters()
                    .Where(p => p.ClinicId == c.Id
                                && p.Kind == SubscriptionPeriodKind.Paid
                                && !p.IsCancelled
                                && p.Amount > 0)
                    .Min(p => (DateTime?)p.RecordedAtUtc)
            })
            .ToListAsync(cancellationToken);

        return rows.ToDictionary(
            r => r.Id,
            r => new ReferralCabinet(r.Id, r.Name, r.City, r.CreatedAt, r.ReferralCode, r.FirstPaymentAtUtc));
    }

    public async Task<IReadOnlySet<Guid>> GetLivePeriodIdsAsync(
        Guid clinicId, IReadOnlyCollection<Guid> periodIds, CancellationToken cancellationToken = default)
    {
        if (periodIds.Count == 0)
        {
            return new HashSet<Guid>();
        }

        var ids = periodIds.Distinct().ToList();

        var live = await _context.SubscriptionPeriods
            .IgnoreQueryFilters()
            .Where(p => p.ClinicId == clinicId && ids.Contains(p.Id) && !p.IsCancelled)
            .Select(p => p.Id)
            .ToListAsync(cancellationToken);

        return live.ToHashSet();
    }

    public async Task AddAsync(Referral referral, CancellationToken cancellationToken = default) =>
        await _context.Referrals.AddAsync(referral, cancellationToken);
}
