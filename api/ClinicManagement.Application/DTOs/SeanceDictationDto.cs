using ClinicManagement.Application.Features.Dictations;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Application.DTOs;

/// <summary>
/// One « Dictée de séance » as the fiche shows it. <c>Status</c> travels as the enum's name (« Queued », « Ready »…),
/// so the browser branches on a stable key; <c>FailureMessage</c> is the French sentence beside its code.
/// </summary>
public sealed record SeanceDictationDto(
    Guid Id,
    Guid PatientId,
    string Status,
    DateTime CreatedAt,
    int DurationSeconds,
    IReadOnlyList<string>? Lines,
    string? FailureCode,
    string? FailureMessage)
{
    public static SeanceDictationDto From(SeanceDictation dictation) => new(
        dictation.Id,
        dictation.PatientId,
        dictation.Status.ToString(),
        dictation.CreatedAt,
        dictation.DurationSeconds,
        dictation.Status == DictationStatus.Ready ? DictationText.Split(dictation.Text) : null,
        dictation.FailureCode,
        dictation.Status == DictationStatus.Failed ? DictationRefusals.SentenceFor(dictation.FailureCode) : null);
}

/// <summary>Whether the « Dicter » button is drawn, and whether the worker answers right now.</summary>
public sealed record DictationAvailabilityDto(bool Available, bool Reachable, int MaxDurationSeconds);
