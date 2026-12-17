using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Appointments;
using ClinicManagement.Application.Features.Appointments.Commands;
using ClinicManagement.Application.Features.LabOrders;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Appointments;

/// <summary>
/// <c>lab-order-fitting-booking</c> — « Planifier la pose »: the ordinary booking dialog, opened from a bon, points
/// the bon at the new visit <b>in the visit's own save</b>. A refused booking links nothing; the « créer quand même »
/// retry links once; a caller that sends no bon is untouched.
/// </summary>
public class CreateAppointmentLabLinkTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly Guid OtherPatientId = Guid.Parse("dddddddd-dddd-dddd-dddd-dddddddddddd");
    private const string Auth0Sub = "auth0|lab-booking-user";

    // The guard compares with the real clock, so the pose is booked days ahead of whenever the suite runs.
    private static readonly DateTime PoseAt = DateTime.UtcNow.Date.AddDays(10).AddHours(9);

    private readonly Mock<IAppointmentRepository> _appointments = new();
    private readonly Mock<ILabWorkOrderRepository> _labOrders = NoLabOrders.Mock();
    private readonly Mock<IDoctorRepository> _doctors = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private readonly Doctor _doctor = new(Guid.NewGuid(), ClinicId, "Salma", "Ben Youssef", "General");
    private readonly List<Appointment> _existing = new();

    public CreateAppointmentLabLinkTests()
    {
        _doctors.Setup(r => r.GetByIdAsync(_doctor.Id, It.IsAny<CancellationToken>())).ReturnsAsync(_doctor);
        _appointments.Setup(r => r.GetByClinicIdAsync(
                ClinicId, It.IsAny<DateTime?>(), It.IsAny<DateTime?>(), It.IsAny<Guid?>(), It.IsAny<Guid?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => _existing.ToArray());
        _appointments.Setup(r => r.AddAsync(It.IsAny<Appointment>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Appointment a, CancellationToken _) => a);
    }

    private LabWorkOrder Bon(Guid? clinicId = null, Guid? patientId = null, LabOrderStatus status = LabOrderStatus.Received)
    {
        var order = new LabWorkOrder(Guid.NewGuid(), clinicId ?? ClinicId, patientId ?? PatientId, "Labo Sfax", "Couronne 16", toothNumber: 16);
        foreach (var step in new[] { LabOrderStatus.InProgress, LabOrderStatus.Received, LabOrderStatus.Fitted })
        {
            if (order.Status == status) break;
            order.SetStatus(step);
        }

        _labOrders.Setup(r => r.GetByIdAsync(order.Id, It.IsAny<CancellationToken>())).ReturnsAsync(order);
        return order;
    }

    private Appointment Visit(DateTime at, Guid? patientId = null)
    {
        var visit = new Appointment(Guid.NewGuid(), ClinicId, patientId ?? PatientId, _doctor.Id, at, TimeSpan.FromMinutes(30));
        _appointments.Setup(r => r.GetByIdAsync(visit.Id, It.IsAny<CancellationToken>())).ReturnsAsync(visit);
        return visit;
    }

    private CreateAppointmentCommandHandler Handler()
    {
        var context = new Mock<IClinicContext>();
        context.Setup(c => c.GetUserId()).Returns(Auth0Sub);
        var users = new Mock<IUserRepository>();
        users.Setup(r => r.GetByAuth0SubAsync(Auth0Sub, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new User(Auth0Sub, ClinicId, User.RoleSecretary));
        var patients = new Mock<IPatientRepository>();
        patients.Setup(r => r.GetByIdAsync(PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Patient(PatientId, ClinicId, "Amel", "Gharbi", new DateTime(1980, 1, 1, 0, 0, 0, DateTimeKind.Utc), "F"));
        var clinics = new Mock<IClinicRepository>();
        clinics.Setup(r => r.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync((Clinic?)null);

        return new CreateAppointmentCommandHandler(
            _appointments.Object, patients.Object, _doctors.Object, new Mock<IDoctorLeaveRepository>().Object, clinics.Object,
            new Mock<IProcedureTypeRepository>().Object, new Mock<ITreatmentPlanRepository>().Object, users.Object,
            context.Object, _uow.Object, new Mock<INotificationGenerator>().Object, new Mock<IReminderScheduler>().Object,
            new Mock<IAppointmentGoogleSyncDispatcher>().Object, _labOrders.Object, NullLogger<CreateAppointmentCommandHandler>.Instance);
    }

    private CreateAppointmentCommand Booking(params Guid[] bons) => new()
    {
        PatientId = PatientId,
        DoctorId = _doctor.Id,
        AppointmentDateTime = PoseAt,
        DurationMinutes = 30,
        LabWorkOrderIds = bons.Length == 0 ? null : bons.ToList(),
    };

    private void AssertNothingSaved()
    {
        _appointments.Verify(r => r.AddAsync(It.IsAny<Appointment>(), It.IsAny<CancellationToken>()), Times.Never);
        _labOrders.Verify(r => r.UpdateAsync(It.IsAny<LabWorkOrder>(), It.IsAny<CancellationToken>()), Times.Never);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task The_Bon_Is_Pointed_At_The_New_Visit_In_The_Same_Save()
    {
        var bon = Bon();
        Appointment? added = null;
        _appointments.Setup(r => r.AddAsync(It.IsAny<Appointment>(), It.IsAny<CancellationToken>()))
            .Callback((Appointment a, CancellationToken _) => added = a)
            .ReturnsAsync((Appointment a, CancellationToken _) => a);
        var savedAfterLink = false;
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .Callback(() => savedAfterLink = bon.AppointmentId is not null)
            .ReturnsAsync(1);

        var result = await Handler().Handle(Booking(bon.Id), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.NotNull(added);
        Assert.Equal(added!.Id, bon.AppointmentId);
        Assert.True(savedAfterLink, "The bon must be linked before the one SaveChanges, not after it.");
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
        var linked = Assert.Single(result.Value!.LabOrders);
        Assert.Equal(bon.Id, linked.Id);
        Assert.Equal("Couronne 16", linked.WorkDescription);
    }

    [Fact]
    public async Task A_Booking_That_Sends_No_Bon_Reads_No_Bon()
    {
        var result = await Handler().Handle(Booking(), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Empty(result.Value!.LabOrders);
        _labOrders.Verify(r => r.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
        _labOrders.Verify(r => r.UpdateAsync(It.IsAny<LabWorkOrder>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task The_Same_Bon_Sent_Twice_Is_Linked_Once()
    {
        var bon = Bon();

        var result = await Handler().Handle(Booking(bon.Id, bon.Id), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Single(result.Value!.LabOrders);
        _labOrders.Verify(r => r.UpdateAsync(bon, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Another_Patients_Bon_Is_Refused_And_Nothing_Is_Saved()
    {
        var bon = Bon(patientId: OtherPatientId);

        var result = await Handler().Handle(Booking(bon.Id), default);

        Assert.Equal(LabOrderAppointmentLink.OtherPatientCode, result.Code);
        AssertNothingSaved();
        Assert.Null(bon.AppointmentId);
    }

    [Fact]
    public async Task Another_Clinics_Bon_Reads_As_Not_Found()
    {
        var bon = Bon(clinicId: OtherClinicId);

        var result = await Handler().Handle(Booking(bon.Id), default);

        Assert.Equal(LabOrderAppointmentLink.OrderNotFoundCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task An_Unknown_Bon_Reads_As_Not_Found()
    {
        var result = await Handler().Handle(Booking(Guid.NewGuid()), default);

        Assert.Equal(LabOrderAppointmentLink.OrderNotFoundCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Fitted_Bon_Is_Refused()
    {
        var bon = Bon(status: LabOrderStatus.Fitted);

        var result = await Handler().Handle(Booking(bon.Id), default);

        Assert.Equal(LabOrderFitting.FittedCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Bon_With_An_Upcoming_Pose_Is_Refused_Rather_Than_Booked_Twice()
    {
        var bon = Bon();
        var upcoming = Visit(PoseAt.AddDays(-3));
        bon.ScheduleFitting(upcoming.Id);

        var result = await Handler().Handle(Booking(bon.Id), default);

        Assert.Equal(LabOrderFitting.AlreadyBookedCode, result.Code);
        AssertNothingSaved();
        Assert.Equal(upcoming.Id, bon.AppointmentId);
    }

    [Fact]
    public async Task A_Bon_Whose_Pose_Was_Cancelled_Is_Re_Booked()
    {
        var bon = Bon();
        var cancelled = Visit(PoseAt.AddDays(-3));
        cancelled.Cancel("Patient indisponible");
        bon.ScheduleFitting(cancelled.Id);

        var result = await Handler().Handle(Booking(bon.Id), default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.NotEqual(cancelled.Id, bon.AppointmentId);
    }

    [Fact]
    public async Task A_Slot_With_No_Patient_Cannot_Be_A_Pose()
    {
        var bon = Bon();
        var command = Booking(bon.Id);
        command.PatientId = null;

        var result = await Handler().Handle(command, default);

        Assert.Equal(LabOrderFitting.NoPatientCode, result.Code);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Bon_Refusal_Comes_Before_The_Slot_Prompt()
    {
        // « Continuer quand même » must never be offered for a booking the bon would then refuse.
        _existing.Add(new Appointment(Guid.NewGuid(), ClinicId, OtherPatientId, _doctor.Id, PoseAt, TimeSpan.FromMinutes(30)));
        var bon = Bon(status: LabOrderStatus.Fitted);

        var result = await Handler().Handle(Booking(bon.Id), default);

        Assert.Equal(LabOrderFitting.FittedCode, result.Code);
    }

    [Fact]
    public async Task A_Slot_Taken_Refusal_Links_Nothing_And_The_Confirmed_Retry_Links_Once()
    {
        _existing.Add(new Appointment(Guid.NewGuid(), ClinicId, OtherPatientId, _doctor.Id, PoseAt, TimeSpan.FromMinutes(30)));
        var bon = Bon();

        var refused = await Handler().Handle(Booking(bon.Id), default);
        Assert.Equal(AppointmentScheduling.SlotTakenCode, refused.Code);
        AssertNothingSaved();
        Assert.Null(bon.AppointmentId);

        var retry = Booking(bon.Id);
        retry.AllowOverlap = true;
        var confirmed = await Handler().Handle(retry, default);

        Assert.True(confirmed.IsSuccess, confirmed.Error);
        Assert.Equal(confirmed.Value!.Id, bon.AppointmentId);
        _labOrders.Verify(r => r.UpdateAsync(bon, It.IsAny<CancellationToken>()), Times.Once);
    }
}
