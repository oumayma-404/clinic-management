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

    public const string Empty = "Écrivez ou dictez la séance avant de remplir la fiche.";

    public static readonly string TooLong =
        $"Le texte dépasse {FicheTextReader.MaxLength} caractères. Remplissez la fiche en plusieurs fois.";

    /// <summary>A malformed day is refused, never replaced by today: the day decides whether a dated act was done.</summary>
    public const string DayInvalid = "La date de la séance est invalide.";
}
