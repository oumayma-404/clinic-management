namespace ClinicManagement.Domain.Services;

/// <summary>
/// What a referral code looks like, and the one place a typed code is cleaned up (<c>clinic-referral</c>).
///
/// <para>⚠️ <b>Not the staff join code</b> (<c>Clinic.Code</c>): that one is a credential, an admin can regenerate it,
/// and it is redacted from archives. A referral code is shared on WhatsApp on purpose and must stay the same for the
/// life of the cabinet, or links already sent stop working.</para>
///
/// <para>The alphabet drops 0/O and 1/I so a code read aloud or copied from a phone cannot be mistyped into another,
/// and it has 32 symbols so a CSPRNG draw over it has no modulo bias.</para>
/// </summary>
public static class ReferralCodeFormat
{
    public const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    public const int Length = 6;

    /// <summary>The column width — room above <see cref="Length"/> without a migration.</summary>
    public const int MaxStoredLength = 8;

    /// <summary>
    /// Upper-cases and drops spaces and dashes, so « k7m4-qx » and « K7M4QX » are the same code. Returns null for
    /// blank input. Does not validate — see <see cref="IsWellFormed"/>.
    /// </summary>
    public static string? Normalize(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var kept = raw.Where(c => !char.IsWhiteSpace(c) && c != '-').Select(char.ToUpperInvariant).ToArray();
        return kept.Length == 0 ? null : new string(kept);
    }

    /// <summary>Exactly <see cref="Length"/> characters, every one from <see cref="Alphabet"/>.</summary>
    public static bool IsWellFormed(string? code) =>
        code is { Length: Length } && code.All(c => Alphabet.Contains(c));
}
