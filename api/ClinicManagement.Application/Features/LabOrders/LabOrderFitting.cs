using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.TreatmentPlans;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Application.Features.LabOrders;

/// <summary>The appointment a bon's « RDV de pose » points at, as much of it as the fitting rule reads.</summary>
public sealed record LinkedVisit(Guid AppointmentId, Guid? PatientId, AppointmentStatus Status, DateTime StartUtc, DateTime EndUtc)
{
    public static LinkedVisit Of(Appointment appointment) => new(
        appointment.Id, appointment.PatientId, appointment.Status, appointment.AppointmentDateTime, appointment.ExpectedEndUtc);
}

/// <summary>
/// <b>The one rule</b> for « does this bon have a pose booked, and where does it stand? »
/// (<c>lab-order-fitting-booking</c>). Read by the bon's projection, the « À planifier » filter's twin in SQL
/// (<see cref="LiveAppointmentStatuses"/>), the booking dialog's save and « Rattacher au RDV ».
/// <para>
/// ⚠️ « Live » is <see cref="TreatmentPlanWorkflowProjection.IsLive"/>, never a hand-written status list: a visit
/// awaiting closure or completed still speaks for the pose, a cancelled one or a no-show does not.
/// </para>
/// </summary>
public static class LabOrderFitting
{
    /// <summary>A second upcoming pose for one bon. The sentence names the date already booked.</summary>
    public const string AlreadyBookedCode = "lab_order_already_booked";

    /// <summary>The bon is « Posé »: there is nothing left to book.</summary>
    public const string FittedCode = "lab_order_fitted";

    /// <summary>The visit is cancelled or a no-show: it cannot be the pose.</summary>
    public const string VisitNotLiveCode = "lab_order_visit_not_live";

    /// <summary>A busy slot with no patient cannot be a prothèse's pose.</summary>
    public const string NoPatientCode = "lab_order_no_patient";

    /// <summary>The live set, as a collection a SQL filter can carry — <see cref="TreatmentPlanWorkflowProjection"/>'s own.</summary>
    public static IReadOnlyCollection<AppointmentStatus> LiveAppointmentStatuses =>
        TreatmentPlanWorkflowProjection.LiveAppointmentStatuses;

    public static LabFittingState StateOf(LabOrderStatus status, LinkedVisit? visit, DateTime nowUtc)
    {
        if (status == LabOrderStatus.Fitted)
            return LabFittingState.Fitted;

        if (visit is null || !TreatmentPlanWorkflowProjection.IsLive(visit.Status))
            return LabFittingState.ToSchedule;

        // « Séance passée » / « Terminé » or simply over: the slot happened. Still not « Posé » — a human says so.
        return visit.Status is AppointmentStatus.Completed or AppointmentStatus.AwaitingClosure || visit.EndUtc <= nowUtc
            ? LabFittingState.Passed
            : LabFittingState.Booked;
    }

    /// <summary>
    /// May <paramref name="order"/> be pointed at <paramref name="target"/>? <paramref name="current"/> is the
    /// visit the bon points at today (null when none, or when it is <paramref name="target"/> itself).
    /// The tenant and patient halves stay <see cref="LabOrderAppointmentLink"/>'s.
    /// </summary>
    public static Result CanSchedule(LabWorkOrder order, LinkedVisit target, LinkedVisit? current, DateTime nowUtc)
    {
        if (order.Status == LabOrderStatus.Fitted)
            return Result.Failure(
                "Cette prothèse est déjà posée : aucun rendez-vous de pose ne peut lui être rattaché.", FittedCode);

        if (target.PatientId is null)
            return Result.Failure(
                "Un créneau sans patient ne peut pas être le rendez-vous de pose d'une prothèse.", NoPatientCode);

        if (!TreatmentPlanWorkflowProjection.IsLive(target.Status))
            return Result.Failure(
                "Ce rendez-vous est annulé ou le patient était absent : il ne peut pas être le rendez-vous de pose.",
                VisitNotLiveCode);

        // One upcoming pose at a time. A PAST one (an essai done, the piece back to the lab) is replaced freely.
        if (current is not null
            && current.AppointmentId != target.AppointmentId
            && StateOf(order.Status, current, nowUtc) == LabFittingState.Booked)
        {
            var when = Common.ClinicClock.ToClinicLocal(current.StartUtc);
            return Result.Failure(
                $"Cette prothèse a déjà un rendez-vous de pose le {when:dd/MM/yyyy} à {when:HH:mm}. " +
                "Reportez ce rendez-vous plutôt que d'en prendre un second.",
                AlreadyBookedCode);
        }

        return Result.Success();
    }
}
