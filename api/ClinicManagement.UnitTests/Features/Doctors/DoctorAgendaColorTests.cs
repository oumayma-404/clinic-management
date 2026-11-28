using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Appointments;
using ClinicManagement.Application.Features.Doctors;
using ClinicManagement.Application.Features.Doctors.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Doctors;

/// <summary>
/// cabinet-de-groupe round 2 (B1): each practitioner's agenda colour — chosen, else by order of arrival — and the
/// door that sets it (own record or an account that runs the clinic; a colour an active colleague wears is refused).
/// </summary>
public class DoctorAgendaColorTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly DateTime T0 = new(2026, 1, 1, 8, 0, 0, DateTimeKind.Utc);
    private static readonly IReadOnlyList<string> C = DoctorAgendaColor.Choices;

    private static Doctor Dentist(string first, int arrivedMinutes, Guid? id = null, string? linkedUserId = null)
    {
        var doctor = new Doctor(id ?? Guid.NewGuid(), ClinicId, first, "Test", "Chirurgien-dentiste");
        typeof(Doctor).GetProperty(nameof(Doctor.CreatedAt))!.SetValue(doctor, T0.AddMinutes(arrivedMinutes));
        if (linkedUserId != null) doctor.LinkToUser(linkedUserId);
        return doctor;
    }

    // ── the default ─────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Default_Follows_Order_Of_Arrival_Not_The_Roster_Order()
    {
        var third = Dentist("Sami", 30);
        var first = Dentist("Amine", 0);
        var second = Dentist("Sarra", 10);

        var colours = DoctorAgendaColor.Resolve(new[] { third, first, second });

        Assert.Equal(C[0], colours[first.Id]);
        Assert.Equal(C[1], colours[second.Id]);
        Assert.Equal(C[2], colours[third.Id]);
    }

    [Fact]
    public void Same_Arrival_Instant_Is_Ordered_By_Id()
    {
        var b = Dentist("B", 0, Guid.Parse("00000000-0000-0000-0000-000000000002"));
        var a = Dentist("A", 0, Guid.Parse("00000000-0000-0000-0000-000000000001"));

        var colours = DoctorAgendaColor.Resolve(new[] { b, a });

        Assert.Equal(C[0], colours[a.Id]);
        Assert.Equal(C[1], colours[b.Id]);
    }

    [Fact]
    public void Default_Skips_A_Colour_An_Active_Colleague_Chose()
    {
        var first = Dentist("Amine", 0);
        var second = Dentist("Sarra", 10);
        second.SetAgendaColor(C[0]);

        var colours = DoctorAgendaColor.Resolve(new[] { first, second });

        Assert.Equal(C[0], colours[second.Id]);
        Assert.Equal(C[1], colours[first.Id]);
    }

    [Fact]
    public void Picking_A_Free_Colour_Repaints_No_Colleague()
    {
        var a = Dentist("A", 0);
        var b = Dentist("B", 10);
        var c = Dentist("C", 20);
        var before = DoctorAgendaColor.Resolve(new[] { a, b, c });

        a.SetAgendaColor(C[5]);
        var after = DoctorAgendaColor.Resolve(new[] { a, b, c });

        Assert.Equal(C[5], after[a.Id]);
        Assert.Equal(before[b.Id], after[b.Id]);
        Assert.Equal(before[c.Id], after[c.Id]);
    }

    [Fact]
    public void Retired_Dentists_Keep_Their_Rank_So_Leaving_Or_Joining_Repaints_Nobody()
    {
        var a = Dentist("A", 0);
        var b = Dentist("B", 10);
        var c = Dentist("C", 20);
        var before = DoctorAgendaColor.Resolve(new[] { a, b, c });

        b.Retire();
        var newcomer = Dentist("D", 30);
        var after = DoctorAgendaColor.Resolve(new[] { a, b, c, newcomer });

        Assert.Equal(before[a.Id], after[a.Id]);
        Assert.Equal(before[c.Id], after[c.Id]);
        // The retired one keeps a colour for their history, and the newcomer takes the next one.
        Assert.Equal(before[b.Id], after[b.Id]);
        Assert.Equal(C[3], after[newcomer.Id]);
    }

    [Fact]
    public void A_Retired_Dentists_Chosen_Colour_Blocks_Nobody()
    {
        var retired = Dentist("A", 0);
        retired.SetAgendaColor(C[1]);
        retired.Retire();
        var active = Dentist("B", 10);

        var colours = DoctorAgendaColor.Resolve(new[] { retired, active });

        Assert.Equal(C[1], colours[retired.Id]);
        Assert.Equal(C[1], colours[active.Id]);
    }

    [Fact]
    public void The_Choices_Are_The_Palettes_Medium_Tones_Without_The_Neutral()
    {
        var medium = ColorHex.GetPalette()
            .Select(f => f.Tones.Single(t => t.ToneFr == "Moyen").Hex)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        const string neutral = "#6C757D"; // the agenda's « sans praticien » grey (appointment-hue.ts NO_DENTIST_HEX)

        Assert.Equal(C.Count, C.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        Assert.All(C, hex => Assert.Contains(hex, medium));
        Assert.DoesNotContain(neutral, C, StringComparer.OrdinalIgnoreCase);
        Assert.Equal(medium.Count - 1, C.Count);
    }

    // ── the door ────────────────────────────────────────────────────────────────────────────────────────────

    private readonly Mock<IDoctorRepository> _doctors = new();
    private readonly Mock<IUserRepository> _users = new();
    private readonly Mock<IClinicContext> _context = new();
    private readonly Mock<IUnitOfWork> _uow = new();

    private SetDoctorAgendaColorCommandHandler Handler() =>
        new(_doctors.Object, _users.Object, _context.Object, _uow.Object,
            NullLogger<SetDoctorAgendaColorCommandHandler>.Instance);

    private User SignIn(string role)
    {
        var user = User.CreateLocalUser(ClinicId, role, $"{role}@clinic.com", "HASH", role);
        _context.Setup(c => c.GetUserId()).Returns(user.Id);
        _users.Setup(r => r.GetByAuth0SubAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        return user;
    }

    private void Roster(params Doctor[] roster)
    {
        _doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(roster);
        foreach (var d in roster)
            _doctors.Setup(r => r.GetByIdAsync(d.Id, It.IsAny<CancellationToken>())).ReturnsAsync(d);
    }

    private Task<ClinicManagement.Application.Common.Models.Result<DoctorAgendaColorDto>> Set(Doctor doctor, string? hex) =>
        Handler().Handle(new SetDoctorAgendaColorCommand { DoctorId = doctor.Id, ColorHex = hex }, CancellationToken.None);

    [Fact]
    public async Task A_Doctor_Sets_Their_Own_Colour()
    {
        var user = SignIn("doctor");
        var own = Dentist("Amine", 0, linkedUserId: user.Id);
        var colleague = Dentist("Sarra", 10);
        Roster(own, colleague);

        var result = await Set(own, C[4].ToLowerInvariant().TrimStart('#'));

        Assert.True(result.IsSuccess);
        Assert.Equal(C[4], own.AgendaColorHex);
        Assert.Equal(C[4], result.Value!.AgendaColorHex);
        Assert.False(result.Value.IsAutomatic);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Doctor_Cannot_Set_A_Colleagues_Colour()
    {
        var user = SignIn("doctor");
        var own = Dentist("Amine", 0, linkedUserId: user.Id);
        var colleague = Dentist("Sarra", 10, linkedUserId: "local|someone-else");
        Roster(own, colleague);

        var result = await Set(colleague, C[4]);

        Assert.True(result.IsFailure);
        Assert.Null(colleague.AgendaColorHex);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [InlineData("admin")]
    [InlineData("manager")]
    public async Task An_Account_That_Runs_The_Clinic_Sets_Any_Colour(string role)
    {
        SignIn(role);
        var a = Dentist("Amine", 0, linkedUserId: "local|a");
        var b = Dentist("Sarra", 10, linkedUserId: "local|b");
        Roster(a, b);

        var result = await Set(b, C[6]);

        Assert.True(result.IsSuccess);
        Assert.Equal(C[6], b.AgendaColorHex);
    }

    [Fact]
    public async Task A_Colour_An_Active_Colleague_Wears_Is_Refused_Even_When_Automatic()
    {
        SignIn("admin");
        var a = Dentist("Amine", 0);
        var b = Dentist("Sarra", 10);
        Roster(a, b);

        // `a` wears C[0] by arrival, without ever having picked it.
        var result = await Set(b, C[0]);

        Assert.True(result.IsFailure);
        Assert.Equal(DoctorAgendaColor.TakenCode, result.Code);
        Assert.Null(b.AgendaColorHex);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Pinning_ones_own_automatic_colour_is_not_a_clash()
    {
        SignIn("admin");
        var a = Dentist("Amine", 0);
        var b = Dentist("Sarra", 10);
        Roster(a, b);

        var result = await Set(a, C[0]);

        Assert.True(result.IsSuccess);
        Assert.Equal(C[0], a.AgendaColorHex);
    }

    [Theory]
    [InlineData("#123456")] // not in the palette at all
    [InlineData("#6C757D")] // in the palette, but it is the « sans praticien » grey
    [InlineData("#B44A32")] // a palette colour, but not one of the agenda's « Moyen » tones
    [InlineData("rouge")]
    public async Task An_Off_Palette_Colour_Is_Refused(string hex)
    {
        SignIn("admin");
        var a = Dentist("Amine", 0);
        Roster(a, Dentist("Sarra", 10));

        var result = await Set(a, hex);

        Assert.True(result.IsFailure);
        Assert.Equal(DoctorAgendaColor.OffPaletteCode, result.Code);
        Assert.Null(a.AgendaColorHex);
    }

    [Fact]
    public async Task Null_Resets_To_Automatic()
    {
        SignIn("admin");
        var a = Dentist("Amine", 0);
        a.SetAgendaColor(C[7]);
        Roster(a, Dentist("Sarra", 10));

        var result = await Set(a, null);

        Assert.True(result.IsSuccess);
        Assert.Null(a.AgendaColorHex);
        Assert.True(result.Value!.IsAutomatic);
        Assert.Equal(C[0], result.Value.AgendaColorHex);
    }

    [Fact]
    public async Task Another_Clinics_Practitioner_Reads_As_Not_Found()
    {
        SignIn("admin");
        var foreign = new Doctor(Guid.NewGuid(), Guid.NewGuid(), "X", "Y", "Dentist");
        _doctors.Setup(r => r.GetByIdAsync(foreign.Id, It.IsAny<CancellationToken>())).ReturnsAsync(foreign);

        var result = await Set(foreign, C[0]);

        Assert.True(result.IsFailure);
        Assert.Null(foreign.AgendaColorHex);
    }

    [Fact]
    public void The_Roster_Projection_Fills_Every_Colour()
    {
        var a = Dentist("Amine", 0);
        var b = Dentist("Sarra", 10);
        b.SetAgendaColor(C[3]);

        var dtos = DoctorRosterProjection.ToDtos(new[] { b, a });

        Assert.All(dtos, d => Assert.False(string.IsNullOrEmpty(d.AgendaColorHex)));
        Assert.Equal(C[0], dtos.Single(d => d.Id == a.Id).AgendaColorHex);
        Assert.True(dtos.Single(d => d.Id == a.Id).AgendaColorIsAutomatic);
        Assert.False(dtos.Single(d => d.Id == b.Id).AgendaColorIsAutomatic);
    }

    // ── B5: the refusal names the clash the way the booking dialog does ──────────────────────────────────────

    private static Appointment Booked(Guid? doctorId) =>
        new(Guid.NewGuid(), ClinicId, Guid.NewGuid(), doctorId, T0, TimeSpan.FromMinutes(30));

    [Fact]
    public void Slot_Taken_Wording_Follows_Both_Sides()
    {
        var dentist = Guid.NewGuid();

        Assert.StartsWith("Ce créneau est déjà réservé pour ce praticien",
            AppointmentScheduling.SlotTakenMessage(Booked(dentist), dentist));
        // A « Tout le cabinet » block hitting a dentist's RDV chose no praticien, so « ce praticien » would be false.
        Assert.StartsWith("Un praticien a déjà un rendez-vous sur ce créneau",
            AppointmentScheduling.SlotTakenMessage(Booked(dentist), candidateDoctorId: null));
        Assert.StartsWith("Ce créneau est déjà occupé au cabinet",
            AppointmentScheduling.SlotTakenMessage(Booked(null), dentist));
        Assert.StartsWith("Ce créneau est déjà occupé au cabinet",
            AppointmentScheduling.SlotTakenMessage(Booked(null), candidateDoctorId: null));
    }
}
