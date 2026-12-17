using ClinicManagement.Application.Common;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Application.Features.Subscriptions.Referrals;

/// <summary>The French words for a referral's state, server-side like <c>SubscriptionLabels</c> — one list, not two.</summary>
public static class ReferralLabels
{
    public static string Status(ReferralRewardStatus status) => status switch
    {
        ReferralRewardStatus.Trial => "En essai",
        ReferralRewardStatus.Earned => "Abonné · remise gagnée",
        ReferralRewardStatus.Used => "Remise utilisée",
        ReferralRewardStatus.BeyondLimit => "Abonné",
        _ => throw new ArgumentOutOfRangeException(nameof(status), status, "État de parrainage sans libellé.")
    };

    /// <summary>A UTC instant as the Tunisian calendar day it fell on.</summary>
    public static DateTime Day(DateTime utc) => ClinicClock.ToClinicLocal(utc).Date;
}
