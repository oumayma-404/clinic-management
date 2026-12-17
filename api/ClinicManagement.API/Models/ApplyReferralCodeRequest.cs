namespace ClinicManagement.API.Models;

/// <summary>The body of « Vous avez un code de parrainage ? » (<c>clinic-referral</c>).</summary>
public sealed record ApplyReferralCodeRequest(string? Code);
