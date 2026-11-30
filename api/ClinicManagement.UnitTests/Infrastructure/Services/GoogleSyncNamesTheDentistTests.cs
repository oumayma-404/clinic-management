using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// cabinet-de-groupe round 2, C4 — the Google event names the RDV's dentist from the practitioner RECORD.
/// <c>Appointment.DoctorName</c> is a snapshot no booking fills, so every event named nobody; and the name is read on
/// each sync, so an RDV handed to another dentist rewrites its event.
/// </summary>
public class GoogleSyncNamesTheDentistTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly DateTime At = new(2026, 9, 10, 9, 0, 0, DateTimeKind.Utc);

    private readonly Mock<IGoogleCalendarService> _google = new();
    private readonly Mock<IAppointmentRepository> _appointments = new();
    private readonly Mock<IPatientRepository> _patients = new();
    private readonly Mock<IClinicRepository> _clinics = new();
    private readonly Mock<IDoctorRepository> _doctors = new();
    private readonly Mock<IGoogleTokenProtector> _protector = new();
    private readonly List<Doctor> _roster = new();

    private readonly Doctor _amine = new(Guid.NewGuid(), ClinicId, "Amine", "Trabelsi", "GeneralDentist");
    private readonly Doctor _nour = new(Guid.NewGuid(), ClinicId, "Nour", "Ben Ali", "GeneralDentist");

    public GoogleSyncNamesTheDentistTests()
    {
        _roster.AddRange(new[] { _amine, _nour });
        _doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(() => _roster);
        _patients.Setup(r => r.GetByIdAsync(PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Patient(
                PatientId, ClinicId, "Jean", "Dupont", new DateTime(1990, 1, 1, 0, 0, 0, DateTimeKind.Utc), "M"));

        var clinic = new Clinic(ClinicId, "Cabinet Test", code: "CODE01");
        clinic.SetGoogleCalendarConnection("protected-blob", calendarId: "primary");
        _clinics.Setup(r => r.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(clinic);
        var token = "refresh-token";
        _protector.Setup(p => p.TryUnprotect("protected-blob", out token)).Returns(true);
    }

    private Appointment Booked(Guid? doctorId)
    {
        var appointment = new Appointment(Guid.NewGuid(), ClinicId, PatientId, doctorId, At, TimeSpan.FromMinutes(45));
        appointment.SetGoogleCalendarEventId("event-1");
        _appointments.Setup(r => r.GetByIdAsync(appointment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(appointment);
        return appointment;
    }

    private GoogleCalendarSyncService Service() => new(
        _google.Object, _appointments.Object, _patients.Object, _clinics.Object, _doctors.Object,
        new Mock<IUnitOfWork>().Object, _protector.Object, new Mock<IRealtimeNotifier>().Object,
        NullLogger<GoogleCalendarSyncService>.Instance);

    private (string Description, string? Location) LastUpdate()
    {
        var call = _google.Invocations.Last(i => i.Method.Name == nameof(IGoogleCalendarService.UpdateEventAsync));
        return ((string)call.Arguments[3], (string?)call.Arguments[6]);
    }

    [Fact]
    public async Task The_Event_Names_The_Dentist_From_The_Record()
    {
        var appointment = Booked(_amine.Id);

        await Service().SyncAppointmentToGoogleCalendarAsync(appointment.Id, CancellationToken.None);

        var (description, location) = LastUpdate();
        Assert.Equal("Doctor: Amine Trabelsi", location);
        Assert.Contains("Doctor: Amine Trabelsi", description);
    }

    [Fact]
    public async Task A_Reassigned_Rdv_Rewrites_Its_Event_With_The_New_Dentist()
    {
        var appointment = Booked(_amine.Id);
        await Service().SyncAppointmentToGoogleCalendarAsync(appointment.Id, CancellationToken.None);

        appointment.SetDoctorId(_nour.Id);
        await Service().SyncAppointmentToGoogleCalendarAsync(appointment.Id, CancellationToken.None);

        var (description, location) = LastUpdate();
        Assert.Equal("Doctor: Nour Ben Ali", location);
        Assert.DoesNotContain("Trabelsi", description);
    }

    [Fact]
    public async Task An_Rdv_With_No_Dentist_Names_Nobody()
    {
        var appointment = Booked(null);

        await Service().SyncAppointmentToGoogleCalendarAsync(appointment.Id, CancellationToken.None);

        var (description, location) = LastUpdate();
        Assert.Null(location);
        Assert.DoesNotContain("Doctor:", description);
    }
}
