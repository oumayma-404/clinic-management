using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.UnitTests.Features.Subscriptions;

/// <summary>
/// An in-memory <see cref="IReferralRepository"/> (<c>clinic-referral</c>). The first payment of a cabinet is DERIVED
/// from <see cref="Periods"/> exactly as the SQL derives it — Paid, an amount above zero, not cancelled — so a test
/// that cancels a payment sees the referral un-qualify without restating the rule.
/// </summary>
internal sealed class FakeReferralRepository : IReferralRepository
{
    public List<Referral> Referrals { get; } = new();

    public Dictionary<Guid, ReferralCabinet> Cabinets { get; } = new();

    /// <summary>Committed payments of every cabinet, as the database would hold them.</summary>
    public List<SubscriptionPeriod> Periods { get; } = new();

    public ReferralCabinet AddCabinet(Guid id, string name, string code, string? city = "Sfax")
    {
        var cabinet = new ReferralCabinet(id, name, city, new DateTime(2026, 9, 1, 8, 0, 0, DateTimeKind.Utc), code, null);
        Cabinets[id] = cabinet;
        return cabinet;
    }

    /// <summary>A committed paid payment of <paramref name="clinicId"/>.</summary>
    public SubscriptionPeriod Pay(Guid clinicId, DateTime atUtc, decimal amount = 699m)
    {
        var period = SubscriptionPeriod.Create(
            clinicId, SubscriptionPeriodKind.Paid, atUtc.Date, atUtc, durationMonths: 12, amount: amount);
        Periods.Add(period);
        return period;
    }

    public Task<IReadOnlyList<Referral>> GetForReferrerAsync(Guid referrerClinicId, CancellationToken cancellationToken = default) =>
        Task.FromResult<IReadOnlyList<Referral>>(Referrals
            .Where(r => r.ClinicId == referrerClinicId)
            .OrderBy(r => r.CreatedAtUtc)
            .ThenBy(r => r.Id)
            .ToList());

    public Task<Referral?> GetByReferredClinicAsync(Guid referredClinicId, CancellationToken cancellationToken = default) =>
        Task.FromResult(Referrals.FirstOrDefault(r => r.ReferredClinicId == referredClinicId));

    public Task<ReferralCabinet?> FindByCodeAsync(string normalizedCode, CancellationToken cancellationToken = default)
    {
        var cabinet = Cabinets.Values.FirstOrDefault(c => c.ReferralCode == normalizedCode);
        return Task.FromResult(cabinet is null ? null : WithFirstPayment(cabinet));
    }

    public Task<IReadOnlyDictionary<Guid, ReferralCabinet>> GetCabinetsAsync(
        IReadOnlyCollection<Guid> clinicIds, CancellationToken cancellationToken = default) =>
        Task.FromResult<IReadOnlyDictionary<Guid, ReferralCabinet>>(clinicIds
            .Distinct()
            .Where(Cabinets.ContainsKey)
            .ToDictionary(id => id, id => WithFirstPayment(Cabinets[id])));

    public Task<IReadOnlySet<Guid>> GetLivePeriodIdsAsync(
        Guid clinicId, IReadOnlyCollection<Guid> periodIds, CancellationToken cancellationToken = default) =>
        Task.FromResult<IReadOnlySet<Guid>>(Periods
            .Where(p => p.ClinicId == clinicId && periodIds.Contains(p.Id) && !p.IsCancelled)
            .Select(p => p.Id)
            .ToHashSet());

    public Task AddAsync(Referral referral, CancellationToken cancellationToken = default)
    {
        Referrals.Add(referral);
        return Task.CompletedTask;
    }

    private ReferralCabinet WithFirstPayment(ReferralCabinet cabinet) => cabinet with
    {
        FirstPaymentAtUtc = Periods
            .Where(p => p.ClinicId == cabinet.ClinicId
                        && p.Kind == SubscriptionPeriodKind.Paid
                        && !p.IsCancelled
                        && p.Amount > 0)
            .Select(p => (DateTime?)p.RecordedAtUtc)
            .Min()
    };
}
