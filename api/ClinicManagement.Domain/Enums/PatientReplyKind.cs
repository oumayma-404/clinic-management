namespace ClinicManagement.Domain.Enums;

/// <summary>What a patient answered from the link in the reminder SMS. Persisted as an int: append, never insert.</summary>
public enum PatientReplyKind
{
    /// <summary>« Je confirme » — a badge on the agenda, nothing rings.</summary>
    Confirmed = 0,

    /// <summary>« Je serai en retard de … min » — announced, never written onto the appointment.</summary>
    Late = 1,

    /// <summary>« J'annule » — a REQUEST: the desk frees the slot with its own cancel, or keeps the visit.</summary>
    CancelRequested = 2,
}
