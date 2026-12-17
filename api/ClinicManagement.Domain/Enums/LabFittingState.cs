namespace ClinicManagement.Domain.Enums;

/// <summary>
/// Where a bon de prothèse stands with its « RDV de pose » — <b>derived, never stored</b>, from the bon's own
/// stage and the appointment <c>LabWorkOrder.AppointmentId</c> points at (<c>lab-order-fitting-booking</c>).
/// <para>
/// ⚠️ <see cref="Passed"/> is not « Posé »: the slot is over and nobody has said whether the piece went in. A pose
/// can fail (the piece goes back to the lab), so only a human moves the bon to <see cref="LabOrderStatus.Fitted"/>.
/// </para>
/// </summary>
public enum LabFittingState
{
    /// <summary>No live pose booked from today on.</summary>
    ToSchedule = 0,

    /// <summary>A live appointment is booked and has not ended yet.</summary>
    Booked = 1,

    /// <summary>The linked appointment has ended (or was completed) and the bon is not « Posé » yet.</summary>
    Passed = 2,

    /// <summary>The bon is « Posé ».</summary>
    Fitted = 3,
}
