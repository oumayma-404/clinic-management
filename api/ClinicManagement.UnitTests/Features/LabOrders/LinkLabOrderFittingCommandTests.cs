using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.LabOrders;
using ClinicManagement.Application.Features.LabOrders.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.LabOrders;

/// <summary>
/// <c>lab-order-fitting-booking</c> — « Rattacher au RDV du … » / « Détacher le RDV »: a bon pointed at a visit that
/// already exists, or let go. Same tenant and patient halves as the bon's own form, the fitting rule on top, and the
/// bon's version round-tripped so a stale screen is a 409 rather than a silent overwrite.
/// </summary>
public class LinkLabOrderFittingCommandTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly Guid OtherPatientId = Guid.Parse("dddddddd-dddd-dddd-dddd-dddddddddddd");
    private static readonly DateTime Soon = DateTime.UtcNow.Date.AddDays(6).AddHours(9);

    private readonly Mock<ILabWorkOrderRepository> _labOrders = new();
    private readonly Mock<IAppointmentRepository> _appointments = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private readonly Dictionary<Guid, Appointment> _visits = new();

    public LinkLabOrderFittingCommandTests()
    {
        _appointments.Setup(r => r.GetByIdsAsync(ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid _, IReadOnlyCollection<Guid> ids, CancellationToken _) =>
                ids.Where(_visits.ContainsKey).Select(id => _visits[id]).ToList());
        _appointments.Setup(r => r.GetNextBookingDetailsByPatientAsync(
                ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, NextBooking>());
    }

    private LabWorkOrder Bon(Guid? clinicId = null, LabOrderStatus status = LabOrderStatus.Received)
    {
        var order = new LabWorkOrder(Guid.NewGuid(), clinicId ?? ClinicId, PatientId, "Labo Sfax", "Bridge 14-16");
        foreach (var step in new[] { LabOrderStatus.InProgress, LabOrderStatus.Received, LabOrderStatus.Fitted })
        {
            if (order.Status == status) break;
            order.SetStatus(step);
        }

        _labOrders.Setup(r => r.GetByIdAsync(order.Id, It.IsAny<CancellationToken>())).ReturnsAsync(order);
        return order;
    }

    private Appointment Visit(DateTime at, Guid? clinicId = null, Guid? patientId = null)
    {
        var visit = new Appointment(Guid.NewGuid(), clinicId ?? ClinicId, patientId ?? PatientId, null, at, TimeSpan.FromMinutes(45));
        _appointments.Setup(r => r.GetByIdAsync(visit.Id, It.IsAny<CancellationToken>())).ReturnsAsync(visit);
        _visits[visit.Id] = visit;
        return visit;
    }

    private LinkLabOrderFittingCommandHandler Handler()
    {
        var resolver = new Mock<ICurrentClinicResolver>();
        resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));
        return new LinkLabOrderFittingCommandHandler(
            _labOrders.Object, _appointments.Object, new Mock<ISupplierRepository>().Object, resolver.Object, _uow.Object,
            NullLogger<LinkLabOrderFittingCommandHandler>.Instance);
    }

    private void AssertNothingSaved()
    {
        _labOrders.Verify(r => r.UpdateAsync(It.IsAny<LabWorkOrder>(), It.IsAny<CancellationToken>()), Times.Never);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Bon_Is_Pointed_At_An_Existing_Visit_And_Reads_Booked()
    {
        var bon = Bon();
        var visit = Visit(Soon);

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = visit.Id, Version = 7 }, default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(visit.Id, bon.AppointmentId);
        Assert.Equal(nameof(LabFittingState.Booked), result.Value!.FittingState);
        Assert.Equal(Soon, result.Value.FittingAppointmentAt);
        _uow.Verify(u => u.SetExpectedVersion(bon, 7u), Times.Once);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Detaching_Hands_The_Bon_Back_To_To_Schedule()
    {
        var bon = Bon();
        bon.ScheduleFitting(Visit(Soon).Id);

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = null, Version = 3 }, default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(bon.AppointmentId);
        Assert.Equal(nameof(LabFittingState.ToSchedule), result.Value!.FittingState);
        Assert.Null(result.Value.FittingAppointmentAt);
        _uow.Verify(u => u.SetExpectedVersion(bon, 3u), Times.Once);
    }

    [Fact]
    public async Task A_Stale_Screen_Is_A_Conflict_Not_A_Silent_Overwrite()
    {
        var bon = Bon();
        var visit = Visit(Soon);
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new ConflictException("Cet enregistrement a été modifié par quelqu'un d'autre."));

        await Assert.ThrowsAsync<ConflictException>(() =>
            Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = visit.Id, Version = 1 }, default));
    }

    [Fact]
    public async Task Another_Patients_Visit_Is_Refused()
    {
        var bon = Bon();
        var visit = Visit(Soon, patientId: OtherPatientId);

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = visit.Id }, default);

        Assert.Equal(LabOrderAppointmentLink.OtherPatientCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task Another_Clinics_Visit_Reads_As_Not_Found()
    {
        var bon = Bon();
        var visit = Visit(Soon, clinicId: OtherClinicId);

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = visit.Id }, default);

        Assert.Equal(LabOrderAppointmentLink.AppointmentNotFoundCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task Another_Clinics_Bon_Reads_As_Not_Found()
    {
        var bon = Bon(clinicId: OtherClinicId);

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = null }, default);

        Assert.Equal(LabOrderAppointmentLink.OrderNotFoundCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Cancelled_Visit_Cannot_Be_The_Pose()
    {
        var bon = Bon();
        var visit = Visit(Soon);
        visit.Cancel();

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = visit.Id }, default);

        Assert.Equal(LabOrderFitting.VisitNotLiveCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task Moving_The_Pose_Onto_Another_Visit_While_One_Is_Still_Booked_Is_Refused()
    {
        var bon = Bon();
        var booked = Visit(Soon);
        bon.ScheduleFitting(booked.Id);
        var other = Visit(Soon.AddDays(4));

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = other.Id }, default);

        Assert.Equal(LabOrderFitting.AlreadyBookedCode, result.Code);
        Assert.Equal(booked.Id, bon.AppointmentId);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Fitted_Bon_Is_Refused_With_Its_Code()
    {
        var bon = Bon(status: LabOrderStatus.Fitted);
        var visit = Visit(Soon);

        var result = await Handler().Handle(new LinkLabOrderFittingCommand { LabWorkOrderId = bon.Id, AppointmentId = visit.Id }, default);

        Assert.Equal(LabOrderFitting.FittedCode, result.Code);
        AssertNothingSaved();
    }
}
