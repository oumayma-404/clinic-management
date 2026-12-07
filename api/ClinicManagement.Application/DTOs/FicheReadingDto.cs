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

    /// <summary>« total 1500 », « il a payé 500 »; null when no amount was read.</summary>
    public FicheReadMoneyDto? Money { get; set; }

    /// <summary>
    /// There is something unread AND this installation's own model answers now: the browser may ask
    /// <c>…/dental-records/suggest</c>. False on every installation without one, which is not a fault.
    /// </summary>
    public bool AiAvailable { get; set; }
}

/// <summary>What the cabinet's own model made of the unread notes. Nothing is applied until the doctor taps it.</summary>
public class FicheSuggestionsDto
{
    public List<FicheSuggestionDto> Suggestions { get; set; } = new();
}

public class FicheSuggestionDto
{
    /// <summary>The note it was made from, character for character as the reading answered it.</summary>
    public string Source { get; set; } = string.Empty;

    public List<FicheReadActDto> Acts { get; set; } = new();

    public List<FicheReadPrescriptionLineDto> Medications { get; set; } = new();

    /// <summary>It carries every word of <see cref="Source"/>: accepting it may take that note away.</summary>
    public bool ReplacesSource { get; set; }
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

    /// <summary>The séance of the act (« 2e séance », or the rank of the step named); null when none was said.</summary>
    public int? StepRank { get; set; }

    /// <summary>The catalogue step named (« Bilan pré-implantaire »); null when none was.</summary>
    public string? StepLabel { get; set; }
}

public class FicheReadMoneyDto
{
    public FicheReadAmountDto? Total { get; set; }

    public FicheReadAmountDto? Paid { get; set; }
}

public class FicheReadAmountDto
{
    public decimal Amount { get; set; }

    /// <summary>The doctor's words it was read from: back to the notes when the fiche has no field for it.</summary>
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
