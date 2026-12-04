namespace ClinicManagement.Infrastructure.Persistence;

/// <summary>
/// The database objects behind « N° patient », declared by migration <c>AddPatientNumber</c>. The SQL that calls them
/// names them through these constants, and <c>PatientNumberPersistenceTests</c> holds each one to the migration.
/// </summary>
public static class PatientNumbering
{
    /// <summary><c>(clinic uuid, count integer, floor integer)</c> → the last number of a fresh block of <c>count</c>.</summary>
    public const string ReserveFunction = "fn_patients_reserve_numbers";

    /// <summary><c>(clinic uuid)</c> → the next number; the trigger's own call.</summary>
    public const string NextFunction = "fn_patients_next_number";

    /// <summary>One row per cabinet: the last number given. Not mapped in EF, so the archive, the relay and the purge never see it.</summary>
    public const string CounterTable = "PatientNumberCounters";

    /// <summary>The <c>DEFERRABLE</c> unique constraint, named like the model's index so <c>verify-schema</c> matches it.</summary>
    public const string UniqueConstraint = "IX_Patients_ClinicId_Number";

    /// <summary>The migration the three objects above come from; a later one must keep the constraint deferrable.</summary>
    public const string Migration = "20261204194522_AddPatientNumber";
}
