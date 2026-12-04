namespace ClinicManagement.Domain.Enums;

/// <summary>
/// Where one « Dictée de séance » stands. Persisted through <c>HasConversion&lt;int&gt;()</c>: ⚠️ append a member,
/// never insert one, or every stored row is repointed.
/// </summary>
public enum DictationStatus
{
    /// <summary>The audio is stored and waiting for the speech worker.</summary>
    Queued = 0,

    /// <summary>The speech worker has it.</summary>
    Transcribing = 1,

    /// <summary>Written out: the draft waits for the dentist's « Ajouter aux notes » or « Ignorer ».</summary>
    Ready = 2,

    /// <summary>Its lines were added to a fiche the dentist then saved.</summary>
    Used = 3,

    /// <summary>The dentist chose « Ignorer ».</summary>
    Discarded = 4,

    /// <summary>Nothing came out of it, or the worker kept failing; <c>FailureCode</c> says which.</summary>
    Failed = 5,
}
