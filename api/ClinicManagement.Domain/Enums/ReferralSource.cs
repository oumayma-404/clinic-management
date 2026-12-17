namespace ClinicManagement.Domain.Enums;

/// <summary>
/// Where a cabinet said who invited it (<c>clinic-referral</c>). Stored as <c>int</c> — append only, never insert.
/// </summary>
public enum ReferralSource
{
    /// <summary>Typed (or carried by the link) on the public sign-up form.</summary>
    Signup = 1,

    /// <summary>Typed later on « Abonnement », before the cabinet's first payment.</summary>
    EnteredLater = 2
}
