namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// The refusals of « Remplir la fiche », French sentence and code together: the browser branches on the code, never
/// on the sentence.
/// </summary>
public static class FicheReadingRefusals
{
    public const string EmptyCode = "fiche_text_empty";
    public const string TooLongCode = "fiche_text_too_long";
    public const string DayInvalidCode = "fiche_day_invalid";

    /// <summary>No model on this installation, or it does not answer. The fill itself is untouched.</summary>
    public const string AiUnavailableCode = "fiche_ai_unavailable";

    /// <summary>Another doctor's suggestions hold the model and the wait ran out.</summary>
    public const string AiBusyCode = "fiche_ai_busy";

    /// <summary>The model answered late, wrongly or not at all.</summary>
    public const string AiFailedCode = "fiche_ai_failed";

    public const string Empty = "Écrivez ou dictez la séance avant de remplir la fiche.";

    public static readonly string TooLong =
        $"Le texte dépasse {FicheTextReader.MaxLength} caractères. Remplissez la fiche en plusieurs fois.";

    /// <summary>A malformed day is refused, never replaced by today: the day decides whether a dated act was done.</summary>
    public const string DayInvalid = "La date de la séance est invalide.";

    public const string AiUnavailable = "Les suggestions ne sont pas disponibles sur cette installation.";

    public const string AiBusy = "Les suggestions sont occupées. Réessayez dans un instant.";

    public const string AiFailed = "Les suggestions n'ont pas pu être faites. La fiche garde ce qui a été lu.";
}
