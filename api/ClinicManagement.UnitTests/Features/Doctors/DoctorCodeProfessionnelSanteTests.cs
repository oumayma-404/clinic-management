using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Doctors.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Doctors;

/// <summary>
/// cnam-official-nomenclature (2026-12-09): the code professionnel de santé typed on a CNAM form is saved to the
/// practitioner's profile — anyone in the cabinet fills a blank one; changing one on file is own-or-runs-the-clinic.
/// </summary>
public class DoctorCodeProfessionnelSanteTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");

    private readonly Mock<IDoctorRepository> _doctors = new();
    private readonly Mock<IUserRepository> _users = new();
    private readonly Mock<IClinicContext> _context = new();
    private readonly Mock<IUnitOfWork> _uow = new();

    private SetDoctorCodeProfessionnelSanteCommandHandler Handler() =>
        new(_doctors.Object, _users.Object, _context.Object, _uow.Object,
            NullLogger<SetDoctorCodeProfessionnelSanteCommandHandler>.Instance);

    private User SignIn(string role)
    {
        var user = User.CreateLocalUser(ClinicId, role, $"{role}@clinic.com", "HASH", role);
        _context.Setup(c => c.GetUserId()).Returns(user.Id);
        _users.Setup(r => r.GetByAuth0SubAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        return user;
    }

    private Doctor Dentist(string? code = null, string? linkedUserId = null, Guid? clinicId = null)
    {
        var doctor = new Doctor(Guid.NewGuid(), clinicId ?? ClinicId, "Amine", "Test", "Chirurgien-dentiste",
            phone: "+21671000000", email: "amine@clinic.com", codeProfessionnelSante: code);
        if (linkedUserId != null) doctor.LinkToUser(linkedUserId);
        _doctors.Setup(r => r.GetByIdAsync(doctor.Id, It.IsAny<CancellationToken>())).ReturnsAsync(doctor);
        return doctor;
    }

    private Task<Result<DoctorCodeProfessionnelSanteDto>> Set(Doctor doctor, string? code) =>
        Handler().Handle(new SetDoctorCodeProfessionnelSanteCommand { DoctorId = doctor.Id, Code = code }, CancellationToken.None);

    private void AssertNothingSaved() =>
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);

    [Theory]
    [InlineData("secretary")]
    [InlineData("doctor")]
    [InlineData("admin")]
    public async Task Anyone_In_The_Cabinet_Fills_A_Blank_Code(string role)
    {
        SignIn(role);
        var dentist = Dentist(linkedUserId: "local|someone-else");

        var result = await Set(dentist, "  12345678 ");

        Assert.True(result.IsSuccess);
        Assert.Equal("12345678", dentist.CodeProfessionnelSante);
        Assert.Equal("12345678", result.Value!.CodeProfessionnelSante);
        _doctors.Verify(r => r.Update(dentist), Times.Once);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Theory]
    [InlineData("secretary")]
    [InlineData("doctor")]
    public async Task A_Colleague_Cannot_Replace_A_Code_On_File(string role)
    {
        SignIn(role);
        var dentist = Dentist(code: "11111111", linkedUserId: "local|someone-else");

        var result = await Set(dentist, "22222222");

        Assert.True(result.IsFailure);
        Assert.Equal(SetDoctorCodeProfessionnelSanteCommand.LockedCode, result.Code);
        Assert.Equal("11111111", dentist.CodeProfessionnelSante);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Colleague_Cannot_Clear_A_Code_On_File()
    {
        SignIn("secretary");
        var dentist = Dentist(code: "11111111");

        var result = await Set(dentist, "   ");

        Assert.Equal(SetDoctorCodeProfessionnelSanteCommand.LockedCode, result.Code);
        Assert.Equal("11111111", dentist.CodeProfessionnelSante);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Doctor_Replaces_Their_Own_Code()
    {
        var user = SignIn("doctor");
        var own = Dentist(code: "11111111", linkedUserId: user.Id);

        var result = await Set(own, "22222222");

        Assert.True(result.IsSuccess);
        Assert.Equal("22222222", own.CodeProfessionnelSante);
    }

    [Theory]
    [InlineData("admin")]
    [InlineData("manager")]
    public async Task An_Account_That_Runs_The_Clinic_Replaces_Any_Code(string role)
    {
        SignIn(role);
        var dentist = Dentist(code: "11111111", linkedUserId: "local|someone-else");

        var result = await Set(dentist, "22222222");

        Assert.True(result.IsSuccess);
        Assert.Equal("22222222", dentist.CodeProfessionnelSante);
    }

    [Fact]
    public async Task The_Same_Code_Again_Writes_Nothing_Whoever_Sends_It()
    {
        SignIn("secretary");
        var dentist = Dentist(code: "11111111");

        var result = await Set(dentist, " 11111111");

        Assert.True(result.IsSuccess);
        Assert.Equal("11111111", result.Value!.CodeProfessionnelSante);
        AssertNothingSaved();
    }

    [Fact]
    public async Task A_Code_Longer_Than_The_Column_Is_Refused()
    {
        SignIn("admin");
        var dentist = Dentist();

        var result = await Set(dentist, new string('1', SetDoctorCodeProfessionnelSanteCommand.MaxLength + 1));

        Assert.Equal(SetDoctorCodeProfessionnelSanteCommand.TooLongCode, result.Code);
        Assert.Null(dentist.CodeProfessionnelSante);
        AssertNothingSaved();
    }

    [Fact]
    public async Task Another_Clinics_Practitioner_Reads_As_Not_Found()
    {
        SignIn("admin");
        var foreign = Dentist(clinicId: Guid.NewGuid());

        var result = await Set(foreign, "12345678");

        Assert.Equal(SetDoctorCodeProfessionnelSanteCommand.NotFoundCode, result.Code);
        Assert.Null(foreign.CodeProfessionnelSante);
        AssertNothingSaved();
    }

    [Fact]
    public async Task Every_Other_Field_Of_The_Profile_Is_Left_As_It_Was()
    {
        SignIn("secretary");
        var dentist = Dentist();
        dentist.SetOrdreNumber("ORD-7");

        await Set(dentist, "12345678");

        Assert.Equal(("Amine", "Test", "Chirurgien-dentiste", "+21671000000", "amine@clinic.com", "ORD-7"),
            (dentist.FirstName, dentist.LastName, dentist.Specialty, dentist.Phone, dentist.Email, dentist.OrdreNumberCnomdt));
    }
}
