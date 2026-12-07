namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>The clinic's own words: its ACTIVE acts and drugs. Nothing outside these is ever proposed as one.</summary>
public sealed record FicheVocabulary(IReadOnlyList<VocabularyAct> Acts, IReadOnlyList<VocabularyDrug> Drugs);

/// <param name="Steps">The act's séances, in order (the catalogue's protocol); null or empty for a one-séance act.</param>
public sealed record VocabularyAct(Guid Id, string Name, IReadOnlyList<string>? Steps = null);

public sealed record VocabularyDrug(Guid Id, string BrandName, string Form, string Strength, IReadOnlyList<string> Dcis);

/// <summary>
/// What a text said, sorted into the fiche's fields. Nothing here is saved: the browser applies it to the open
/// fiche, and the doctor's « Enregistrer » is still the only write.
/// </summary>
/// <param name="Notes">Everything not read as an act, a drug or an examen, in the doctor's own words — plans
/// (« revoir dans 15 jours ») included. Nothing the doctor wrote is dropped.</param>
/// <param name="Unread">The notes that look dental and were not understood: what a second reading may try.
/// Each is one of <paramref name="Notes"/>, character for character, so the browser can remove it when a
/// suggestion made from it is accepted. Never a plan, money or an important note.</param>
public sealed record FicheTextReading(
    IReadOnlyList<ReadAct> Acts,
    IReadOnlyList<ReadPrescriptionLine> Medications,
    IReadOnlyList<string> Examens,
    IReadOnlyList<string> Notes,
    IReadOnlyList<string> ImportantNotes,
    IReadOnlyList<string> Unread,
    ReadMoney? Money = null);

/// <summary>
/// « total 1500 », « il a payé 500 »: one amount each, said once (or said again the same). Two different totals, or
/// a remainder (« reste à payer »), are not read: they stay notes.
/// </summary>
public sealed record ReadMoney(ReadAmount? Total, ReadAmount? Paid);

/// <param name="Evidence">The doctor's words the amount was read from: what goes back to the notes when the fiche
/// has no field for it.</param>
public sealed record ReadAmount(decimal Amount, string Evidence);

/// <param name="Evidence">The doctor's words this act was read from.</param>
/// <param name="StepRank">The séance of the act: the number said (« 2e séance »), else the rank of the step whose
/// name was said. Null when neither was said.</param>
/// <param name="StepLabel">The catalogue step whose name was said (« Bilan pré-implantaire »), when it agrees with
/// the number said, if any.</param>
public sealed record ReadAct(
    Guid ProcedureTypeId,
    string ProcedureName,
    IReadOnlyList<int> Teeth,
    IReadOnlyList<int> PonticTeeth,
    string? Surfaces,
    bool IsUnfinished,
    string Evidence,
    int? StepRank = null,
    string? StepLabel = null);

/// <summary>
/// One médicament line, in the fields of the fiche's prescription line. <see cref="MedicationId"/> is set only
/// when exactly one catalogue entry fits what was said; otherwise the line is free text, which the ordonnance
/// already treats as a first-class line, and the doctor picks the entry.
/// </summary>
public sealed record ReadPrescriptionLine(
    Guid? MedicationId,
    string Name,
    string Dosage,
    string? Dose,
    string? TimesPerDay,
    string? Duration,
    string? DurationUnit,
    string? Route,
    IReadOnlyList<string>? Dci,
    string Evidence);
