namespace ClinicManagement.Domain.Enums;

/// <summary>
/// Why an indicative CNAM reimbursement estimate could not be computed. Three causes that look identical on
/// screen (« — ») and need different sentences: a gap in the act catalogue the admin can close, a lettre clé the
/// convention itself settles no value for, and an act CNAM's own list does not carry.
/// </summary>
/// <remarks>
/// Carried as the member's own <b>name</b> on <c>ReimbursementEstimateDto</c>, never as a French sentence —
/// recovering an outcome by matching prose is how rewording a message once changed behaviour in this solution.
/// </remarks>
public enum ReimbursementUnavailability
{
    /// <summary>The act carries no cotation (a row still « à vérifier », or a hand-typed code with none).</summary>
    MissingCoefficient,

    /// <summary>The lettre clé has no valeur (Rd — the convention settles none), so there is nothing to multiply.</summary>
    NoLetterValue,

    /// <summary>The act's code is in the dentists' nomenclature but not on CNAM's « Liste des actes ». Appended.</summary>
    NotOnCnamList,
}
