namespace ClinicManagement.Domain.Enums;

/// <summary>Why a patient asked to cancel. Persisted as an int: append, never insert.</summary>
public enum PatientCancelReason
{
    Sick = 0,
    Impediment = 1,
    AnotherDay = 2,
    Other = 3,
}
