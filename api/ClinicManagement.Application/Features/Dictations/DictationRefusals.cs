using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Application.Features.Dictations;

/// <summary>
/// Every « Dictée de séance » refusal: the code the browser branches on beside the French sentence it shows, in one
/// place so a reworded sentence cannot drift from its code (<c>SubscriptionRefusals</c>' shape and reason).
/// </summary>
public static class DictationRefusals
{
    public const string UnavailableCode = "dictation_unavailable";
    public const string WorkerUnreachableCode = "dictation_worker_unreachable";
    public const string TooLongCode = "dictation_too_long";
    public const string NothingHeardCode = "dictation_nothing_heard";
    public const string WorkerFailedCode = "dictation_worker_failed";
    public const string NotFoundCode = "dictation_not_found";
    public const string NotReadyCode = "dictation_not_ready";

    public const string Unavailable = "La dictée n'est pas disponible sur cette installation.";
    public const string WorkerUnreachable =
        "Le service de dictée ne répond pas pour le moment. Réessayez dans quelques minutes, ou saisissez la note à la main.";
    public static readonly string TooLong =
        $"Une dictée dure au plus {SeanceDictation.MaxDurationSeconds / 60} minutes.";
    public const string NothingHeard = "Aucune parole n'a été reconnue dans cet enregistrement.";
    public const string WorkerFailed =
        "La dictée n'a pas pu être transcrite. Réessayez, ou saisissez la note à la main.";
    public const string NotFound = "Dictée introuvable.";
    public const string NotReady = "Cette dictée n'est pas encore prête.";

    /// <summary>The sentence a stored failure code is shown with. An unknown code reads as the generic failure.</summary>
    public static string SentenceFor(string? code) => code switch
    {
        NothingHeardCode => NothingHeard,
        _ => WorkerFailed,
    };
}
