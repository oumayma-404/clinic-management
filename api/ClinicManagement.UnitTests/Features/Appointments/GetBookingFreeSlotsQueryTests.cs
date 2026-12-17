using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Appointments.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Appointments;

/// <summary>
/// <c>lab-order-fitting-booking</c> — the booking dialog's slot strip: « Reporter »'s free starts for a visit that does
/// not exist yet. The finder's own rules are <c>FreeSlotFinderTests</c>' business; this holds what the query adds.
/// </summary>
public class GetBookingFreeSlotsQueryTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid Salma = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid Foreign = Guid.Parse("33333333-3333-3333-3333-333333333333");

    /// <summary>Mon–Sat 09:00–17:00 with a 12:30–13:30 break; Sunday closed.</summary>
    private const string ClinicHours = """
        [{"Day":"Monday","Enabled":true,"From":"09:00","To":"17:00","BreakFrom":"12:30","BreakTo":"13:30"},
         {"Day":"Tuesday","Enabled":true,"From":"09:00","To":"17:00","BreakFrom":"12:30","BreakTo":"13:30"},
         {"Day":"Wednesday","Enabled":true,"From":"09:00","To":"17:00","BreakFrom":"12:30","BreakTo":"13:30"},
         {"Day":"Thursday","Enabled":true,"From":"09:00","To":"17:00","BreakFrom":"12:30","BreakTo":"13:30"},
         {"Day":"Friday","Enabled":true,"From":"09:00","To":"17:00","BreakFrom":"12:30","BreakTo":"13:30"},
         {"Day":"Saturday","Enabled":true,"From":"09:00","To":"17:00","BreakFrom":"12:30","BreakTo":"13:30"},
         {"Day":"Sunday","Enabled":false,"From":"09:00","To":"17:00"}]
        """;

    // The query reads the real clock and never offers a past start, so its Monday must still be to come.
    private static readonly DateOnly Monday = NextMonday(DateOnly.FromDateTime(ClinicClock.ClinicToday()));

    private static DateOnly NextMonday(DateOnly today)
    {
        var day = today.AddDays(1);
        while (day.DayOfWeek != DayOfWeek.Monday) day = day.AddDays(1);
        return day;
    }

    /// <summary>Tunis is UTC+1 all year.</summary>
    private static DateTime At(DateOnly day, string hhmm) => day.ToDateTime(TimeOnly.Parse(hhmm), DateTimeKind.Utc).AddHours(-1);

    private readonly Mock<IAppointmentRepository> _appointments = new();
    private readonly List<Appointment> _booked = new();

    private GetBookingFreeSlotsQueryHandler Handler()
    {
        var clinic = new Clinic(ClinicId, "Cabinet Test", code: "CODE01");
        clinic.SetWorkingHours(ClinicHours);
        _appointments.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<DateTime?>(), It.IsAny<DateTime?>(), null, null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => _booked.ToArray());
        var doctors = new Mock<IDoctorRepository>();
        doctors.Setup(r => r.GetByIdAsync(Salma, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Doctor(Salma, ClinicId, "Salma", "Ben Youssef", "General"));
        doctors.Setup(r => r.GetByIdAsync(Foreign, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Doctor(Foreign, OtherClinicId, "Karim", "Hamdi", "General"));
        var clinics = new Mock<IClinicRepository>();
        clinics.Setup(r => r.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(clinic);
        var leaves = new Mock<IDoctorLeaveRepository>();
        leaves.Setup(r => r.GetOverlappingAsync(ClinicId, It.IsAny<DateOnly>(), It.IsAny<DateOnly>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<DoctorLeave>());
        var resolver = new Mock<ICurrentClinicResolver>();
        resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));

        return new GetBookingFreeSlotsQueryHandler(_appointments.Object, doctors.Object, clinics.Object, leaves.Object, resolver.Object);
    }

    [Fact]
    public async Task The_Strip_Lists_The_Practitioners_Free_Starts_For_The_Asked_Length()
    {
        _booked.Add(new Appointment(Guid.NewGuid(), ClinicId, Guid.NewGuid(), Salma, At(Monday, "10:00"), TimeSpan.FromMinutes(60)));

        var result = await Handler().Handle(
            new GetBookingFreeSlotsQuery { DoctorId = Salma, DurationMinutes = 60, From = Monday, Days = 1 }, default);

        Assert.True(result.IsSuccess, result.Error);
        var day = Assert.Single(result.Value!.Days);
        Assert.Equal(Monday.ToString("yyyy-MM-dd"), day.Date);
        Assert.Equal("Open", day.State);
        Assert.Contains("09:00", day.Starts);
        Assert.DoesNotContain("10:00", day.Starts);  // taken — nothing is excluded for a booking that has no id yet
        Assert.DoesNotContain("09:30", day.Starts);  // 60 min would run into it
        Assert.Contains("11:00", day.Starts);
        Assert.DoesNotContain("12:00", day.Starts);  // 60 min would run into the break
    }

    [Fact]
    public async Task Another_Clinics_Practitioner_Reads_As_Not_Found()
    {
        var result = await Handler().Handle(
            new GetBookingFreeSlotsQuery { DoctorId = Foreign, DurationMinutes = 30, From = Monday, Days = 1 }, default);

        Assert.True(result.IsFailure);
        Assert.Equal("Praticien introuvable.", result.Error);
    }

    [Fact]
    public async Task No_Practitioner_Means_The_Cabinets_Own_Hours()
    {
        var result = await Handler().Handle(
            new GetBookingFreeSlotsQuery { DoctorId = null, DurationMinutes = 30, From = Monday, Days = 1 }, default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Contains("16:30", Assert.Single(result.Value!.Days).Starts);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(4)]
    [InlineData(481)]
    public async Task A_Length_Outside_The_Booking_Range_Is_Refused(int minutes)
    {
        var result = await Handler().Handle(new GetBookingFreeSlotsQuery { DurationMinutes = minutes, From = Monday }, default);

        Assert.True(result.IsFailure);
        Assert.Contains("La durée doit être comprise entre 5 et 480 minutes.", result.Error);
    }
}
