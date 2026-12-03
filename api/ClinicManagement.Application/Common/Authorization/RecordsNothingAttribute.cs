namespace ClinicManagement.Application.Common.Authorization;

/// <summary>
/// A POST that only asks a question: it records nothing, so the API's <c>IdempotencyMiddleware</c> neither claims its
/// key nor keeps its answer — « Remplir la fiche » answers with the doctor's own words, which must not sit 48 h in the
/// replay store. A file answer (an aperçu) is never kept anyway and needs no mark. The reason is mandatory, on
/// <see cref="AllowsWithoutSubscriptionAttribute"/>'s design, and <c>IdempotencyMiddlewareTests</c> holds the set.
/// </summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false, Inherited = true)]
public sealed class RecordsNothingAttribute : Attribute
{
    public RecordsNothingAttribute(string reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new ArgumentException("Une question qui n'enregistre rien doit indiquer sa raison.", nameof(reason));
        }

        Reason = reason;
    }

    /// <summary>Why nothing this action does can be recorded twice.</summary>
    public string Reason { get; }
}
