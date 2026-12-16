using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.LabOrders;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.LabOrders;

/// <summary>
/// <c>lab-order-fitting-booking</c> — the read-back every <see cref="LabWorkOrderDto"/> carries: where the pose stands,
/// when, and the patient's next visit « Rattacher au RDV du … » can offer. Two batched reads per page, never one per bon.
/// </summary>
public class LabOrderFittingProjectionTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly DateTime Now = new(2026, 12, 15, 10, 0, 0, DateTimeKind.Utc);

    private readonly Mock<IAppointmentRepository> _appointments = new();
    private readonly Dictionary<Guid, Appointment> _visits = new();
    private readonly Dictionary<Guid, NextBooking> _next = new();
    private readonly List<IReadOnlyCollection<Guid>> _nextAskedFor = new();

    public LabOrderFittingProjectionTests()
    {
        _appointments.Setup(r => r.GetByIdsAsync(ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid _, IReadOnlyCollection<Guid> ids, CancellationToken _) =>
                ids.Where(_visits.ContainsKey).Select(id => _visits[id]).ToList());
        _appointments.Setup(r => r.GetNextBookingDetailsByPatientAsync(
                ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), Now, It.IsAny<CancellationToken>()))
            .Callback((Guid _, IReadOnlyCollection<Guid> ids, DateTime _, CancellationToken _) => _nextAskedFor.Add(ids))
            .ReturnsAsync((Guid _, IReadOnlyCollection<Guid> ids, DateTime _, CancellationToken _) =>
                ids.Where(_next.ContainsKey).ToDictionary(id => id, id => _next[id]));
    }

    private static LabWorkOrder Bon(Guid patientId, LabOrderStatus status = LabOrderStatus.Received)
    {
        var order = new LabWorkOrder(Guid.NewGuid(), ClinicId, patientId, "Labo Sfax", "Couronne");
        foreach (var step in new[] { LabOrderStatus.InProgress, LabOrderStatus.Received, LabOrderStatus.Fitted })
        {
            if (order.Status == status) break;
            order.SetStatus(step);
        }

        return order;
    }

    private Appointment Visit(Guid patientId, DateTime at)
    {
        var visit = new Appointment(Guid.NewGuid(), ClinicId, patientId, null, at, TimeSpan.FromMinutes(30));
        _visits[visit.Id] = visit;
        return visit;
    }

    private async Task<List<LabWorkOrderDto>> Project(params LabWorkOrder[] orders)
    {
        var rows = orders.Select(o => (o, o.ToDto())).ToList();
        await LabOrderFittingProjection.ApplyAsync(rows, ClinicId, _appointments.Object, Now, default);
        return rows.Select(r => r.Item2).ToList();
    }

    [Fact]
    public async Task A_Page_Of_Bons_Costs_Two_Reads_Whatever_Its_Size()
    {
        var bons = Enumerable.Range(0, 8).Select(_ => Bon(Guid.NewGuid())).ToArray();
        foreach (var bon in bons.Take(4))
        {
            bon.ScheduleFitting(Visit(bon.PatientId, Now.AddDays(3)).Id);
        }

        await Project(bons);

        _appointments.Verify(r => r.GetByIdsAsync(ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()), Times.Once);
        _appointments.Verify(r => r.GetNextBookingDetailsByPatientAsync(
            ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), Now, It.IsAny<CancellationToken>()), Times.Once);
        _appointments.Verify(r => r.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Booked_Pose_Carries_Its_Time_And_No_Rattacher_Offer()
    {
        var patient = Guid.NewGuid();
        var bon = Bon(patient);
        var visit = Visit(patient, Now.AddDays(3));
        bon.ScheduleFitting(visit.Id);
        _next[patient] = new NextBooking(Guid.NewGuid(), Now.AddDays(1), null);

        var dto = Assert.Single(await Project(bon));

        Assert.Equal(nameof(LabFittingState.Booked), dto.FittingState);
        Assert.Equal(visit.AppointmentDateTime, dto.FittingAppointmentAt);
        Assert.Null(dto.PatientNextAppointmentId);
        Assert.DoesNotContain(_nextAskedFor.SelectMany(ids => ids), id => id == patient);
    }

    [Fact]
    public async Task A_Bon_To_Schedule_Offers_The_Patients_Next_Visit()
    {
        var patient = Guid.NewGuid();
        var bon = Bon(patient);
        var next = new NextBooking(Guid.NewGuid(), Now.AddDays(2), null);
        _next[patient] = next;

        var dto = Assert.Single(await Project(bon));

        Assert.Equal(nameof(LabFittingState.ToSchedule), dto.FittingState);
        Assert.Null(dto.FittingAppointmentAt);
        Assert.Equal(next.AppointmentId, dto.PatientNextAppointmentId);
        Assert.Equal(next.StartUtc, dto.PatientNextAppointmentAt);
    }

    [Fact]
    public async Task A_Passed_Pose_Keeps_Its_Time_And_Offers_The_Next_Visit()
    {
        var patient = Guid.NewGuid();
        var bon = Bon(patient);
        var visit = Visit(patient, Now.AddDays(-2));
        visit.Start();
        visit.MarkAwaitingClosure();
        bon.ScheduleFitting(visit.Id);
        var next = new NextBooking(Guid.NewGuid(), Now.AddDays(5), null);
        _next[patient] = next;

        var dto = Assert.Single(await Project(bon));

        Assert.Equal(nameof(LabFittingState.Passed), dto.FittingState);
        Assert.Equal(visit.AppointmentDateTime, dto.FittingAppointmentAt);
        Assert.Equal(next.AppointmentId, dto.PatientNextAppointmentId);
    }

    [Fact]
    public async Task The_Pose_Is_Never_Offered_As_Its_Own_Next_Visit()
    {
        var patient = Guid.NewGuid();
        var bon = Bon(patient);
        var visit = Visit(patient, Now.AddMinutes(-60));
        bon.ScheduleFitting(visit.Id);
        _next[patient] = new NextBooking(visit.Id, visit.AppointmentDateTime, null);

        var dto = Assert.Single(await Project(bon));

        Assert.Equal(nameof(LabFittingState.Passed), dto.FittingState);
        Assert.Null(dto.PatientNextAppointmentId);
    }

    [Fact]
    public async Task A_Fitted_Bon_Reads_Fitted_And_Asks_For_No_Next_Visit()
    {
        var bon = Bon(Guid.NewGuid(), LabOrderStatus.Fitted);

        var dto = Assert.Single(await Project(bon));

        Assert.Equal(nameof(LabFittingState.Fitted), dto.FittingState);
        Assert.Empty(_nextAskedFor);
    }

    [Fact]
    public async Task A_Link_To_A_Visit_The_Clinic_Cannot_See_Reads_To_Schedule()
    {
        // A visit deleted since (the FK is SetNull, but a row read mid-delete) or another clinic's: never « booked ».
        var bon = Bon(Guid.NewGuid());
        bon.ScheduleFitting(Guid.NewGuid());

        var dto = Assert.Single(await Project(bon));

        Assert.Equal(nameof(LabFittingState.ToSchedule), dto.FittingState);
    }
}
