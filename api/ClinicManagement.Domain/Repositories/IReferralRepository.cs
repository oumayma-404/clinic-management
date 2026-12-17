using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Domain.Repositories;

/// <summary>
/// Parrainage reads and writes (<c>clinic-referral</c>).
///
/// <para>⚠️ <b>A referral joins two cabinets, so most of these reads cross the tenant filter</b> — the referrer's
/// screen names the friends it invited, and the friend's payment decides the referrer's reward. Every such method
/// takes the cabinet ids it may read <b>as parameters</b> and filters on them explicitly; none of them reads « all
/// cabinets ». What crosses is a name, a city, a sign-up date and the instant of a first payment — never an amount,
/// a patient or an activity figure.</para>
/// </summary>
public interface IReferralRepository
{
    /// <summary>Every referral this cabinet made, as referrer. Explicit on <paramref name="referrerClinicId"/>.</summary>
    Task<IReadOnlyList<Referral>> GetForReferrerAsync(Guid referrerClinicId, CancellationToken cancellationToken = default);

    /// <summary>Who invited this cabinet, if anybody. Explicit on <paramref name="referredClinicId"/>.</summary>
    Task<Referral?> GetByReferredClinicAsync(Guid referredClinicId, CancellationToken cancellationToken = default);

    /// <summary>The cabinet a code belongs to, or null. <paramref name="normalizedCode"/> is already normalised.</summary>
    Task<ReferralCabinet?> FindByCodeAsync(string normalizedCode, CancellationToken cancellationToken = default);

    /// <summary>Name, city, creation day, referral code and first live payment of each cabinet asked for.</summary>
    Task<IReadOnlyDictionary<Guid, ReferralCabinet>> GetCabinetsAsync(
        IReadOnlyCollection<Guid> clinicIds, CancellationToken cancellationToken = default);

    /// <summary>
    /// Which of <paramref name="periodIds"/> are payments of <paramref name="clinicId"/> that still stand (not
    /// cancelled). A remise spent on a payment since cancelled is not spent.
    /// </summary>
    Task<IReadOnlySet<Guid>> GetLivePeriodIdsAsync(
        Guid clinicId, IReadOnlyCollection<Guid> periodIds, CancellationToken cancellationToken = default);

    Task AddAsync(Referral referral, CancellationToken cancellationToken = default);
}

/// <summary>
/// What one side of a referral may know about the other cabinet.
/// </summary>
/// <param name="FirstPaymentAtUtc">
/// The cabinet's first live payment — <c>Kind == Paid</c>, an amount above zero, not cancelled — or null. That is the
/// moment a referral earns its remise.
/// </param>
public sealed record ReferralCabinet(
    Guid ClinicId,
    string Name,
    string? City,
    DateTime CreatedAtUtc,
    string? ReferralCode,
    DateTime? FirstPaymentAtUtc);
