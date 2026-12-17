namespace ClinicManagement.Application.DTOs;

/// <summary>
/// A cabinet's « Parrainage » card (<c>clinic-referral</c>). The offer's numbers travel with it, so no client hard-codes
/// 20 % or 5.
/// </summary>
/// <param name="ShareUrl">
/// <c>{FrontendUrl}/signup?parrain=CODE</c>, built server-side so the link has one owner. Null when this deployment
/// has not been told its public address — a link to nowhere is worse than the code alone.
/// </param>
/// <param name="AvailablePercent">What the next payment would come off, stacked and capped at 100.</param>
/// <param name="ReferredByName">This cabinet's own parrain, if any.</param>
/// <param name="CanEnterCode">True while nobody invited it and it has not paid yet.</param>
public sealed record ReferralSummaryDto(
    string? Code,
    string? ShareUrl,
    int PercentPerReward,
    int MaxRewards,
    int UsedCount,
    int AvailableCount,
    int AvailablePercent,
    IReadOnlyList<ReferralItemDto> Items,
    string? ReferredByName,
    bool CanEnterCode);

/// <summary>One invited cabinet, as its referrer may see it: who, where, when, and where the remise stands.</summary>
/// <param name="Status"><c>Trial</c> · <c>Earned</c> · <c>Used</c> · <c>BeyondLimit</c>.</param>
public sealed record ReferralItemDto(
    string ClinicName,
    string? City,
    DateTime SignedUpOn,
    string Status,
    string StatusLabel,
    DateTime? UsedOn);

/// <summary>What the sign-up form shows under a typed code: who invited the visitor.</summary>
public sealed record ReferralCodeLookupDto(string ReferrerName);
