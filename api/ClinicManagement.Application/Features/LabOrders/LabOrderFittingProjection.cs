using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.LabOrders;

/// <summary>
/// The « RDV de pose » read-back of every <see cref="LabWorkOrderDto"/> (<c>lab-order-fitting-booking</c>): where
/// the pose stands, when it is, and the patient's next visit « Rattacher au RDV du … » can offer. Two batched reads
/// per request, never one per bon — <c>TreatmentPlanWorkflowProjection</c>'s shape.
/// <para>
/// ⚠️ <b>Every producer of a <see cref="LabWorkOrderDto"/> goes through <see cref="ApplyAsync"/>.</b> One that does
/// not serves « À planifier » for a booked bon, and the screen repaints the row from that response.
/// <c>LabOrderFittingProjectionCoverageTests</c> fails on a producer that forgets.
/// </para>
/// </summary>
public static class LabOrderFittingProjection
{
    public static async Task ApplyAsync(
        IReadOnlyCollection<(LabWorkOrder Order, LabWorkOrderDto Dto)> rows,
        Guid clinicId,
        IAppointmentRepository appointments,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        if (rows.Count == 0)
            return;

        var linkedIds = rows
            .Where(r => r.Order.AppointmentId.HasValue)
            .Select(r => r.Order.AppointmentId!.Value)
            .Distinct()
            .ToList();
        var linked = linkedIds.Count == 0
            ? new Dictionary<Guid, LinkedVisit>()
            : (await appointments.GetByIdsAsync(clinicId, linkedIds, cancellationToken))
                .ToDictionary(a => a.Id, LinkedVisit.Of);

        var states = rows.ToDictionary(
            r => r.Dto,
            r => LabOrderFitting.StateOf(
                r.Order.Status,
                r.Order.AppointmentId is { } id && linked.TryGetValue(id, out var visit) ? visit : null,
                nowUtc));

        // « Rattacher au RDV du … » is offered only where there is something to book.
        var patientIds = rows
            .Where(r => states[r.Dto] is LabFittingState.ToSchedule or LabFittingState.Passed)
            .Select(r => r.Order.PatientId)
            .Distinct()
            .ToList();
        var nextByPatient = patientIds.Count == 0
            ? new Dictionary<Guid, NextBooking>()
            : await appointments.GetNextBookingDetailsByPatientAsync(clinicId, patientIds, nowUtc, cancellationToken);

        foreach (var (order, dto) in rows)
        {
            var state = states[dto];
            dto.FittingState = state.ToString();
            dto.FittingAppointmentAt = state is LabFittingState.Booked or LabFittingState.Passed
                && order.AppointmentId is { } id && linked.TryGetValue(id, out var visit)
                    ? visit.StartUtc
                    : null;

            if (state is LabFittingState.ToSchedule or LabFittingState.Passed
                && nextByPatient.TryGetValue(order.PatientId, out var next)
                && next.AppointmentId != order.AppointmentId)
            {
                dto.PatientNextAppointmentId = next.AppointmentId;
                dto.PatientNextAppointmentAt = next.StartUtc;
            }
        }
    }

    /// <summary>One bon's read-back — the commands' convenience over <see cref="ApplyAsync"/>.</summary>
    public static async Task<LabWorkOrderDto> ApplyAsync(
        LabWorkOrder order,
        LabWorkOrderDto dto,
        Guid clinicId,
        IAppointmentRepository appointments,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        await ApplyAsync(new[] { (order, dto) }, clinicId, appointments, nowUtc, cancellationToken);
        return dto;
    }
}
