using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Application.Features.Subscriptions.Referrals;

/// <summary>
/// « Votre filleul s'est abonné » (<c>clinic-referral</c>): when a payment being recorded is a referred cabinet's
/// <b>first</b>, the referrer's admins are told the remise they earned.
///
/// <para>⚠️ <b>Called by both doors that record a payment</b> — the console's <c>RecordSubscriptionPeriodCommand</c> and
/// the <c>subscription-grant</c> verb's <c>GrantSubscriptionPeriodCommand</c> — before their single save, so the bell
/// row and the payment commit together. <c>ReferralCoverageTests</c> holds that every writer of a
/// <c>Paid</c> entry calls it.</para>
///
/// <para>⚠️ <b>Told once per referral, ever</b> (<see cref="Referral.RewardNoticedAtUtc"/>): a mis-keyed payment
/// cancelled and recorded again must not ring the bell twice. A friend past the referrer's limit is marked too and
/// rings nothing — there is no remise to announce.</para>
/// </summary>
public static class ReferralQualificationNotice
{
    public const string MessageTemplate = "Vous avez gagné −{0} % sur votre prochain paiement d'abonnement.";

    /// <summary>Stages the referrer's bell row if <paramref name="pendingEntry"/> qualifies its cabinet. Saves nothing.</summary>
    public static async Task StageAsync(
        Guid payingClinicId,
        SubscriptionPeriod pendingEntry,
        IReferralRepository referrals,
        IStaffNotificationRepository notifications,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        if (pendingEntry.Kind != SubscriptionPeriodKind.Paid || pendingEntry.Amount is not > 0m)
        {
            return;
        }

        var referral = await referrals.GetByReferredClinicAsync(payingClinicId, cancellationToken);
        if (referral is null || referral.RewardNoticedAtUtc is not null)
        {
            return;
        }

        var paying = await referrals.GetCabinetsAsync(new[] { payingClinicId }, cancellationToken);
        if (paying.TryGetValue(payingClinicId, out var friend) && friend.FirstPaymentAtUtc is not null)
        {
            // Already a paying cabinet: this is not the payment that earned anything.
            return;
        }

        var standing = await ReferralStandingReader.ReadAsync(
            referral.ClinicId, referrals, cancellationToken, (payingClinicId, nowUtc));

        var line = standing.Items.FirstOrDefault(i => i.Referral.Id == referral.Id);

        // The tracked instance from the standing read when it is the same row, so one entity carries the mark.
        var tracked = line?.Referral ?? referral;
        tracked.MarkRewardNoticed(nowUtc);

        if (line?.Status != ReferralRewardStatus.Earned)
        {
            return;
        }

        var friendName = friend?.Name ?? "Un cabinet que vous avez invité";
        await notifications.AddAsync(
            StaffNotification.ForReferralReward(
                Guid.NewGuid(),
                referral.ClinicId,
                $"{friendName} s'est abonné",
                string.Format(MessageTemplate, tracked.RewardPercent),
                nowUtc),
            cancellationToken);
    }
}
