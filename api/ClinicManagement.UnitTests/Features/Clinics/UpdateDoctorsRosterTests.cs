using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Clinics.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Clinics;

/// <summary>
/// cabinet-de-groupe round 2, C1 — « Paramètres › Praticiens » retires only the practitioners the screen loaded and
/// took off. A colleague invited from « Utilisateurs » while the page was open is not on its list and must survive.
/// </summary>
public class UpdateDoctorsRosterTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");

    private static (UpdateDoctorsCommandHandler Handler, Mock<IDoctorRepository> Doctors) Build(params Doctor[] roster)
    {
        var doctors = new Mock<IDoctorRepository>();
        doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(roster);
        var user = User.CreateLocalUser(ClinicId, User.RoleAdmin, "admin@test.tn", "hash", "Admin");
        var users = new Mock<IUserRepository>();
        users.Setup(r => r.GetByAuth0SubAsync("sub", It.IsAny<CancellationToken>())).ReturnsAsync(user);
        var context = new Mock<IClinicContext>();
        context.Setup(c => c.GetUserId()).Returns("sub");
        return (new UpdateDoctorsCommandHandler(doctors.Object, users.Object, context.Object, new Mock<IUnitOfWork>().Object), doctors);
    }

    private static DoctorDto Entry(Doctor d, string? phone = null) =>
        new() { Id = d.Id, FirstName = d.FirstName, LastName = d.LastName, Specialty = d.Specialty, Phone = phone };

    [Fact]
    public async Task A_Colleague_Added_Meanwhile_Is_Not_Retired_By_A_Save_That_Never_Listed_Him()
    {
        var a = new Doctor(Guid.NewGuid(), ClinicId, "Amel", "Hamdane", "GeneralDentist");
        var b = new Doctor(Guid.NewGuid(), ClinicId, "Sami", "Trabelsi", "Orthodontist"); // invited from another tab
        var (handler, _) = Build(a, b);

        var result = await handler.Handle(new UpdateDoctorsCommand
        {
            Doctors = new List<DoctorDto> { Entry(a, phone: "+21620000000") },
            RetiredDoctorIds = new List<Guid>(),
        }, CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(b.IsActive);
        Assert.Equal("+21620000000", a.Phone);
    }

    [Fact]
    public async Task An_Absent_List_Retires_Nobody()
    {
        var a = new Doctor(Guid.NewGuid(), ClinicId, "Amel", "Hamdane", "GeneralDentist");
        var b = new Doctor(Guid.NewGuid(), ClinicId, "Sami", "Trabelsi", "Orthodontist");
        var (handler, _) = Build(a, b);

        await handler.Handle(new UpdateDoctorsCommand { Doctors = new List<DoctorDto> { Entry(a) } }, CancellationToken.None);

        Assert.True(a.IsActive);
        Assert.True(b.IsActive);
    }

    [Fact]
    public async Task Only_The_Listed_Practitioner_Is_Retired_And_One_Sent_Back_Is_Never()
    {
        var a = new Doctor(Guid.NewGuid(), ClinicId, "Amel", "Hamdane", "GeneralDentist");
        var leaving = new Doctor(Guid.NewGuid(), ClinicId, "Sami", "Trabelsi", "Orthodontist");
        var other = new Doctor(Guid.NewGuid(), ClinicId, "Nour", "Ben Ali", "GeneralDentist");
        var (handler, doctors) = Build(a, leaving, other);

        await handler.Handle(new UpdateDoctorsCommand
        {
            Doctors = new List<DoctorDto> { Entry(a) },
            // `a` listed by mistake as well: on the roster wins. An unknown id is ignored.
            RetiredDoctorIds = new List<Guid> { leaving.Id, a.Id, Guid.NewGuid() },
        }, CancellationToken.None);

        Assert.False(leaving.IsActive);
        Assert.True(a.IsActive);
        Assert.True(other.IsActive);
        doctors.Verify(r => r.Remove(It.IsAny<Doctor>()), Times.Never);
    }
}
