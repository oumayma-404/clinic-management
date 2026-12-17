namespace ClinicManagement.Domain.Services;

/// <summary>The parrainage offer, in one place (<c>clinic-referral</c>). Served to every client — none restates it.</summary>
public static class ReferralRewardPolicy
{
    /// <summary>What one paying friend earns: a remise on the referrer's next payment.</summary>
    public const int PercentPerReward = 20;

    /// <summary>How many remises one cabinet can ever earn. Any number of friends may use its code.</summary>
    public const int MaxRewards = 5;

    /// <summary>Remises stack on one payment, up to the whole of it (owner's call, 2026-11-19).</summary>
    public const int MaxStackedPercent = 100;
}

/// <summary>Where one invitation stands, as the referrer reads it.</summary>
public enum ReferralRewardStatus
{
    /// <summary>The friend has not paid yet. « En essai ».</summary>
    Trial = 1,

    /// <summary>The friend paid; the remise waits for the referrer's next payment. « Abonné · remise gagnée ».</summary>
    Earned = 2,

    /// <summary>The remise was spent on one of the referrer's payments. « Remise utilisée ».</summary>
    Used = 3,

    /// <summary>The friend paid after the referrer had already earned the maximum. « Abonné ».</summary>
    BeyondLimit = 4
}

/// <summary>
/// One referral, reduced to what the fold needs. <see cref="QualifiedAtUtc"/> is the friend's first live payment
/// (<c>Kind == Paid</c>, an amount above zero, not cancelled) or null; <see cref="RewardPeriodIsLive"/> says whether
/// the payment the remise was spent on still stands.
/// </summary>
public sealed record ReferralFacts(
    Guid ReferralId,
    DateTime CreatedAtUtc,
    int RewardPercent,
    DateTime? QualifiedAtUtc,
    Guid? RewardPeriodId,
    bool RewardPeriodIsLive);

public sealed record ReferralRewardLine(Guid ReferralId, ReferralRewardStatus Status);

/// <summary>What a referrer's invitations add up to.</summary>
/// <param name="Lines">One per referral, in the input's order.</param>
/// <param name="AvailableReferralIds">The remises the next payment would spend, oldest qualification first.</param>
public sealed record ReferralFold(
    IReadOnlyList<ReferralRewardLine> Lines,
    int UsedCount,
    int AvailableCount,
    int AvailablePercent,
    IReadOnlyList<Guid> AvailableReferralIds);

/// <summary>
/// Folds a referrer's invitations into what it has earned and what it can spend (<c>clinic-referral</c>).
///
/// <para>⚠️ <b>Pure and clock-free, and read every time</b> — the <c>SubscriptionLedger</c> shape. Nothing about a
/// reward is stored except where it was spent, so a mis-keyed payment cancelled on either side corrects the answer
/// with no extra write.</para>
///
/// <para>⚠️ <b>A spent remise counts toward the limit for good</b>, even if the friend's payment that earned it is
/// later cancelled: the money was already given, and the limit is about remises given. A remise whose payment was
/// cancelled is not spent, and comes back as available.</para>
///
/// <para>The order among qualified friends is the order they paid (then id), so the first five to pay are the five
/// that count — whatever order they signed up in.</para>
/// </summary>
public static class ReferralRewards
{
    public static ReferralFold Fold(IReadOnlyList<ReferralFacts> referrals)
    {
        ArgumentNullException.ThrowIfNull(referrals);

        var status = new Dictionary<Guid, ReferralRewardStatus>();

        var used = referrals.Where(r => r.RewardPeriodId is not null && r.RewardPeriodIsLive).ToList();
        foreach (var r in used)
        {
            status[r.ReferralId] = ReferralRewardStatus.Used;
        }

        var slots = Math.Max(0, ReferralRewardPolicy.MaxRewards - used.Count);

        var qualified = referrals
            .Where(r => !status.ContainsKey(r.ReferralId) && r.QualifiedAtUtc is not null)
            .OrderBy(r => r.QualifiedAtUtc)
            .ThenBy(r => r.ReferralId)
            .ToList();

        var available = qualified.Take(slots).ToList();
        foreach (var r in available)
        {
            status[r.ReferralId] = ReferralRewardStatus.Earned;
        }

        foreach (var r in qualified.Skip(slots))
        {
            status[r.ReferralId] = ReferralRewardStatus.BeyondLimit;
        }

        foreach (var r in referrals.Where(r => !status.ContainsKey(r.ReferralId)))
        {
            status[r.ReferralId] = ReferralRewardStatus.Trial;
        }

        var percent = Math.Min(ReferralRewardPolicy.MaxStackedPercent, available.Sum(r => r.RewardPercent));

        return new ReferralFold(
            referrals.Select(r => new ReferralRewardLine(r.ReferralId, status[r.ReferralId])).ToList(),
            used.Count,
            available.Count,
            percent,
            available.Select(r => r.ReferralId).ToList());
    }
}
