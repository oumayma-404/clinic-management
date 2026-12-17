using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Appointments;

/// <summary>
/// Which bons de prothèse are to be fitted at each visit — the appointment's side of <c>LabWorkOrder.AppointmentId</c>
/// (<c>lab-order-fitting-booking</c>). One batched read per request, <see cref="AppointmentInvoiceLinks"/>' shape.
/// <para>
/// ⚠️ <b>Every <see cref="AppointmentDto"/> build site fills <see cref="AppointmentDto.LabOrders"/> through this.</b>
/// A site that does not answers an empty list, and the agenda repaints the visit from that response — the
/// « Prothèse » line would vanish until the next refetch. <c>AppointmentLabOrderLinksCoverageTests</c> holds it.
/// </para>
/// </summary>
public static class AppointmentLabOrderLinks
{
    public static async Task<IReadOnlyDictionary<Guid, List<AppointmentLabOrderDto>>> ResolveAsync(
        ILabWorkOrderRepository labWorkOrders,
        Guid clinicId,
        IReadOnlyCollection<Guid> appointmentIds,
        CancellationToken cancellationToken = default)
    {
        if (appointmentIds.Count == 0)
        {
            return new Dictionary<Guid, List<AppointmentLabOrderDto>>();
        }

        var orders = await labWorkOrders.GetByAppointmentIdsAsync(clinicId, appointmentIds, cancellationToken);
        return orders
            .GroupBy(o => o.AppointmentId!.Value)
            .ToDictionary(g => g.Key, ToDtos);
    }

    /// <summary>The wire shape — also what the create command answers with the bons it has just linked.</summary>
    public static List<AppointmentLabOrderDto> ToDtos(IEnumerable<LabWorkOrder> orders) =>
        orders.Select(o => new AppointmentLabOrderDto
        {
            Id = o.Id,
            WorkDescription = o.WorkDescription,
            ToothNumber = o.ToothNumber,
            Status = o.Status.ToString(),
            Version = o.Version,
        }).ToList();

    /// <summary>The list for one visit, empty when none — the build sites' one-liner.</summary>
    public static List<AppointmentLabOrderDto> For(
        this IReadOnlyDictionary<Guid, List<AppointmentLabOrderDto>> links, Guid appointmentId) =>
        links.TryGetValue(appointmentId, out var list) ? list : new List<AppointmentLabOrderDto>();
}
