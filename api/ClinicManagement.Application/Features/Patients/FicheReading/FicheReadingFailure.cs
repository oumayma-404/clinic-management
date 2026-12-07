namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// A failed read, logged without its message: a parser's message can quote the doctor's words (« The input string
/// '٣٦' was not in a correct format »), and the text is patient data. The type and the stack trace say where it broke.
/// </summary>
public sealed class FicheReadingFailure(Exception cause)
    : Exception($"The fiche reader failed with {cause.GetType().Name}.")
{
    public override string? StackTrace => cause.StackTrace;
}
