using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Moq;

namespace ClinicManagement.UnitTests;

/// <summary>
/// A bon-de-laboratoire repository holding no bon pointed at any visit — for the appointment handlers' tests that
/// assert something else. A loose mock would hand back <c>null</c> for the list, not an empty one.
/// </summary>
public static class NoLabOrders
{
    public static ILabWorkOrderRepository Repository() => Mock().Object;

    public static Mock<ILabWorkOrderRepository> Mock()
    {
        var repo = new Mock<ILabWorkOrderRepository>();
        repo.Setup(r => r.GetByAppointmentIdsAsync(
                It.IsAny<Guid>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<LabWorkOrder>());
        return repo;
    }
}
