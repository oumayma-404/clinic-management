namespace ClinicManagement.Application.DTOs;

/// <summary>
/// What « Remplir la fiche » read from the doctor's words. Nothing is saved: the browser puts it on the open fiche,
/// where the doctor checks it and saves as usual.
/// </summary>
public class FicheReadingDto
{
    public List<FicheReadActDto> Acts { get; set; } = new();

    /// <summary>The ordonnance's médicament lines, in the fiche's own <c>PrescriptionLine</c> shape.</summary>
    public List<FicheReadPrescriptionLineDto> Medications { get; set; } = new();

    public List<string> Examens { get; set; } = new();

    /// <summary>Everything else, in the doctor's own words — plans, remarks, and what could not be read.</summary>
    public List<string> Notes { get; set; } = new();

    public List<string> ImportantNotes { get; set; } = new();

    /// <summary>The notes the reader could not place: each one is also in <see cref="Notes"/>.</summary>
    public List<string> Unread { get; set; } = new();
}

public class FicheReadActDto
{
    public Guid ProcedureTypeId { get; set; }

    public string ProcedureName { get; set; } = string.Empty;

    public List<int> Teeth { get; set; } = new();

    public List<int> PonticTeeth { get; set; } = new();

    /// <summary>« MOD », or null when no face was said.</summary>
    public string? Surfaces { get; set; }

    public bool IsUnfinished { get; set; }

    /// <summary>The doctor's words this act was read from.</summary>
    public string Evidence { get; set; } = string.Empty;
}

/// <summary>
/// ⚠️ The property names are the fiche's <c>PrescriptionLine</c> (<c>web/lib/documents.ts</c>), so a line goes onto
/// the ordonnance as it is: <c>timesPerDay</c> and <c>duration</c> are "" when not said, never null.
/// </summary>
public class FicheReadPrescriptionLineDto
{
    /// <summary>Always <c>medicament</c>: an examen is read into <see cref="FicheReadingDto.Examens"/>.</summary>
    public string Kind { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string Dosage { get; set; } = string.Empty;

    public string? Dose { get; set; }

    public string TimesPerDay { get; set; } = string.Empty;

    public string? Route { get; set; }

    public string Duration { get; set; } = string.Empty;

    public string? DurationUnit { get; set; }

    /// <summary>The catalogue entry, or null for a drug the cabinet does not list.</summary>
    public Guid? MedicationId { get; set; }

    public List<string>? Dci { get; set; }

    public string Evidence { get; set; } = string.Empty;
}
