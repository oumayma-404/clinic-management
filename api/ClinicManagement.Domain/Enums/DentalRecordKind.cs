namespace ClinicManagement.Domain.Enums;

/// <summary>
/// What a <see cref="Entities.DentalRecord"/> is: a full fiche de soins (acts, teeth, prescription) or a
/// « saisie libre » — a date, a note and what was collected, with no act (owner, 2026-12-15).
///
/// <para>⚠️ Persisted with <c>HasConversion&lt;int&gt;()</c>: append members, never insert.</para>
/// </summary>
public enum DentalRecordKind
{
    Fiche = 0,
    Libre = 1
}
