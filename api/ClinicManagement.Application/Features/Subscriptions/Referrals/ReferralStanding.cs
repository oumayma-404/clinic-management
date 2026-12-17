using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Application.Features.Subscriptions.Referrals;

/// <summary>One invitation, with what the referrer may know about the friend and where its remise stands.</summary>
public sealed record ReferralStandingItem(
    Referral Referral,
    ReferralCabinet? Friend,
    ReferralRewardStatus Status);

/// <summary>
/// Where one cabinet stands in the parrainage (<c>clinic-referral</c>): as a referrer (its code, its invitations and
/// what they add up to) and as a friend (who invited it, and whether it has paid yet).
/// </summary>
public sealed record ReferralStanding(
    Guid ClinicId,
    string? Code,
    IReadOnlyList<ReferralStandingItem> Items,
    ReferralFold Fold,
    Referral? ReferredBy,
    ReferralCabinet? Referrer,
    DateTime? OwnFirstPaymentAtUtc)
{
    /// <summary>The remises the next payment would spend, as tracked entities, oldest qualification first.</summary>
    public IReadOnlyList<Referral> Available =>
        Fold.AvailableReferralIds
            .Select(id => Items.First(i => i.Referral.Id == id).Referral)
            .ToList();

    /// <summary>
    /// The friend side's one question: may this cabinet still say who invited it? Only while nobody has, and before
    /// its first payment — after that, a remise would be earned retroactively for a payment already made.
    /// </summary>
    public bool CanEnterCode => ReferredBy is null && OwnFirstPaymentAtUtc is null;
}

/// <summary>
/// The <b>one</b> read behind every parrainage surface — the cabinet's « Parrainage » card, the vendor console's
/// section, the payment sheet's remises and the notice to the referrer — so none of them can count remises
/// differently. It reads facts and calls <see cref="ReferralRewards.Fold"/>; it decides nothing itself.
/// </summary>
public static class ReferralStandingReader
{
    /// <param name="assumeFriendPaidAt">
    /// For the notice only: a friend whose first payment is being recorded right now — staged, so invisible to the
    /// read — counted as qualified at that instant, so the fold can say whether it lands as « gagnée » or past the
    /// limit.
    /// </param>
    public static async Task<ReferralStanding> ReadAsync(
        Guid clinicId,
        IReferralRepository referrals,
        CancellationToken cancellationToken,
        (Guid FriendClinicId, DateTime PaidAtUtc)? assumeFriendPaidAt = null)
    {
        var made = await referrals.GetForReferrerAsync(clinicId, cancellationToken);
        var referredBy = await referrals.GetByReferredClinicAsync(clinicId, cancellationToken);

        var cabinetIds = made.Select(r => r.ReferredClinicId).Append(clinicId).ToList();
        if (referredBy is not null)
        {
            cabinetIds.Add(referredBy.ClinicId);
        }

        var cabinets = await referrals.GetCabinetsAsync(cabinetIds, cancellationToken);

        var spentOn = made.Where(r => r.RewardPeriodId is not null).Select(r => r.RewardPeriodId!.Value).ToList();
        var livePeriods = await referrals.GetLivePeriodIdsAsync(clinicId, spentOn, cancellationToken);

        var facts = made.Select(r =>
        {
            cabinets.TryGetValue(r.ReferredClinicId, out var friend);
            var qualifiedAt = friend?.FirstPaymentAtUtc;
            if (qualifiedAt is null && assumeFriendPaidAt is { } assumed && assumed.FriendClinicId == r.ReferredClinicId)
            {
                qualifiedAt = assumed.PaidAtUtc;
            }

            return new ReferralFacts(
                r.Id,
                r.CreatedAtUtc,
                r.RewardPercent,
                qualifiedAt,
                r.RewardPeriodId,
                r.RewardPeriodId is { } periodId && livePeriods.Contains(periodId));
        }).ToList();

        var fold = ReferralRewards.Fold(facts);
        var status = fold.Lines.ToDictionary(l => l.ReferralId, l => l.Status);

        var items = made.Select(r => new ReferralStandingItem(
            r,
            cabinets.TryGetValue(r.ReferredClinicId, out var friend) ? friend : null,
            status[r.Id])).ToList();

        cabinets.TryGetValue(clinicId, out var own);
        ReferralCabinet? referrer = null;
        if (referredBy is not null)
        {
            cabinets.TryGetValue(referredBy.ClinicId, out referrer);
        }

        return new ReferralStanding(
            clinicId,
            own?.ReferralCode,
            items,
            fold,
            referredBy,
            referrer,
            own?.FirstPaymentAtUtc);
    }
}
