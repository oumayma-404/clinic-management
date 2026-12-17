using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Domain.Entities;

/// <summary>
/// One cabinet that said another invited it (<c>clinic-referral</c>, « parrainage »).
///
/// <para>⚠️ <b><see cref="ClinicId"/> is the REFERRER</b> — the cabinet that owns the reward — so the tenant filter
/// shows a practice its own invitations and nothing else. The invited cabinet is <see cref="ReferredClinicId"/>, and
/// every read from its side goes through a repository method that names it explicitly.</para>
///
/// <para>⚠️ <b>Whether the reward is earned is never stored.</b> It is a fold (<see cref="ReferralRewards"/>) over the
/// invited cabinet's subscription ledger and the referrer's own payments, re-read every time it is asked — so
/// cancelling a mis-keyed payment on either side corrects the reward with no extra write and nothing can drift. The
/// only reward fact recorded here is which of the referrer's payments the remise was spent on
/// (<see cref="RewardPeriodId"/>), because that is a decision the vendor made, not something the ledger implies.</para>
///
/// <para>An <see cref="AggregateRoot{TId}"/> so the audit interceptor records who attached and who spent it.</para>
/// </summary>
public class Referral : AggregateRoot<Guid>
{
    /// <summary>The referrer — the cabinet whose code was used and who earns the remise.</summary>
    public Guid ClinicId { get; private set; }

    /// <summary>The invited cabinet. Unique: a cabinet is referred once.</summary>
    public Guid ReferredClinicId { get; private set; }

    /// <summary>The code as it was used, normalised.</summary>
    public string CodeUsed { get; private set; } = string.Empty;

    /// <summary>
    /// The remise this referral promises, copied from <see cref="ReferralRewardPolicy"/> when it was made — so a later
    /// change of policy never alters a promise already made to a practice.
    /// </summary>
    public int RewardPercent { get; private set; }

    public ReferralSource Source { get; private set; }

    public DateTime CreatedAtUtc { get; private set; }

    /// <summary>
    /// The referrer's payment this remise was spent on. Soft link, no FK. A link to a payment since cancelled is
    /// treated as not spent — the remise comes back by itself.
    /// </summary>
    public Guid? RewardPeriodId { get; private set; }

    public DateTime? RewardAppliedAtUtc { get; private set; }

    /// <summary>
    /// When the referrer was told « votre filleul s'est abonné ». Set once and never cleared, so cancelling and
    /// re-recording the friend's payment does not ring the referrer's bell a second time.
    /// </summary>
    public DateTime? RewardNoticedAtUtc { get; private set; }

    private Referral() { } // For EF Core

    public static Referral Create(
        Guid referrerClinicId,
        Guid referredClinicId,
        string codeUsed,
        int rewardPercent,
        ReferralSource source,
        DateTime nowUtc)
    {
        if (referrerClinicId == Guid.Empty)
        {
            throw new ArgumentException("Le cabinet parrain est requis.", nameof(referrerClinicId));
        }

        if (referredClinicId == Guid.Empty)
        {
            throw new ArgumentException("Le cabinet parrainé est requis.", nameof(referredClinicId));
        }

        if (referrerClinicId == referredClinicId)
        {
            throw new ArgumentException("Un cabinet ne peut pas se parrainer lui-même.", nameof(referredClinicId));
        }

        if (!ReferralCodeFormat.IsWellFormed(codeUsed))
        {
            throw new ArgumentException("Ce code de parrainage n'est pas valide.", nameof(codeUsed));
        }

        if (rewardPercent is <= 0 or > ReferralRewardPolicy.MaxStackedPercent)
        {
            throw new ArgumentException("La remise doit être comprise entre 1 et 100 %.", nameof(rewardPercent));
        }

        return new Referral
        {
            Id = Guid.NewGuid(),
            ClinicId = referrerClinicId,
            ReferredClinicId = referredClinicId,
            CodeUsed = codeUsed,
            RewardPercent = rewardPercent,
            Source = source,
            CreatedAtUtc = nowUtc
        };
    }

    /// <summary>
    /// Spends this remise on one of the referrer's payments. The caller has already asked
    /// <see cref="ReferralRewards.Fold"/> whether it is available; this only records the decision.
    /// </summary>
    public void ApplyTo(Guid subscriptionPeriodId, DateTime nowUtc)
    {
        if (subscriptionPeriodId == Guid.Empty)
        {
            throw new ArgumentException("Le paiement est requis.", nameof(subscriptionPeriodId));
        }

        RewardPeriodId = subscriptionPeriodId;
        RewardAppliedAtUtc = nowUtc;
    }

    /// <summary>Records that the referrer was told. Idempotent: the first moment is kept.</summary>
    public void MarkRewardNoticed(DateTime nowUtc) => RewardNoticedAtUtc ??= nowUtc;
}
