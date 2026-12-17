using System.Security.Cryptography;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Application.Features.Subscriptions.Referrals;

/// <summary>
/// Gives a new cabinet its parrainage code (<c>clinic-referral</c>). Called by <b>every</b> clinic construction door —
/// <c>ClinicCreationReferralCodeTests</c> derives the doors from the sources and fails on one that forgets.
///
/// <para>CSPRNG over a 32-symbol alphabet (no modulo bias), and a <b>bounded</b> retry: the join code's loop is
/// uncapped, and a loop that can never end is a hung sign-up rather than an error somebody can read. With ~10⁹ codes
/// ten collisions in a row means something is wrong with the generator, not with luck.</para>
/// </summary>
public static class ReferralCodeMinter
{
    public const int MaxAttempts = 10;

    public static string Generate()
    {
        Span<char> code = stackalloc char[ReferralCodeFormat.Length];
        for (var i = 0; i < code.Length; i++)
        {
            code[i] = ReferralCodeFormat.Alphabet[RandomNumberGenerator.GetInt32(ReferralCodeFormat.Alphabet.Length)];
        }

        return new string(code);
    }

    /// <summary>Mints a code no cabinet holds and assigns it. Stages only — the caller's save commits it.</summary>
    public static async Task AssignAsync(
        Clinic clinic, IClinicRepository clinics, CancellationToken cancellationToken = default)
    {
        for (var attempt = 0; attempt < MaxAttempts; attempt++)
        {
            var code = Generate();
            if (!await clinics.ReferralCodeExistsAsync(code, cancellationToken))
            {
                clinic.AssignReferralCode(code);
                return;
            }
        }

        throw new InvalidOperationException(
            $"No free referral code after {MaxAttempts} attempts — the generator, not chance, is at fault.");
    }
}
