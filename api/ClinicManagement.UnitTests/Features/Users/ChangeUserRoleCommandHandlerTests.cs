using ClinicManagement.UnitTests.Common;
using ClinicManagement.Domain.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Users.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Users;

/// <summary>
/// [AC-P2.23–2.27] Changing a clinic user's role. No role could ever be changed before, so all five ACs are new
/// behaviour: the change itself, validation against the closed set (A-11), email/full name surviving it (A-11),
/// the only-active-admin self-lockout guard, and the <c>TokenVersion</c> bump without which the old role stays
/// live for the token's whole remaining lifetime.
/// </summary>
public class ChangeUserRoleCommandHandlerTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    private readonly Mock<IUserRepository> _users = new();
    /// <summary>
    /// Promoting to « Médecin » now links a practitioner record, exactly as the create path does. Permissive by
    /// default — `GetByUserIdAsync` answers null, so the promotion takes the « none yet, create one » branch —
    /// which is what every existing scenario here needs in order to keep asserting what it asserted before.
    /// </summary>
    private readonly Mock<IDoctorRepository> _doctors = new();
    private readonly Mock<IClinicContext> _context = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private readonly Mock<IStaffMessageRepository> _staffMessages = new();
    private readonly Mock<IClinicWriteFence> _fence = new();

    private ChangeUserRoleCommandHandler Handler() =>
        new(_users.Object, _doctors.Object, _staffMessages.Object, _fence.Object, _context.Object, _uow.Object,
            NullLogger<ChangeUserRoleCommandHandler>.Instance);

    private static User Local(string role, Guid clinicId) =>
        User.CreateLocalUser(clinicId, role, $"{role}@clinic.com", "HASH", $"{role} name");

    private void AsAdmin(User admin, params User[] clinicUsers)
    {
        _context.Setup(c => c.GetUserId()).Returns(admin.Id);
        _users.Setup(r => r.GetByAuth0SubAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(admin);
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
        _users.Setup(r => r.GetByClinicIdAsync(admin.ClinicId, It.IsAny<string?>(), It.IsAny<PageRequest?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((clinicUsers.Length > 0 ? clinicUsers : new[] { admin }).AsPage());
    }

    private Task<Application.Common.Models.Result<Application.DTOs.ClinicUserDto>> ChangeAsync(
        string targetId, string role) =>
        Handler().Handle(new ChangeUserRoleCommand { TargetUserId = targetId, Role = role }, CancellationToken.None);

    // [AC-P2.23] An admin moves a secretary to doctor.
    [Fact]
    public async Task Handle_Changes_The_Role()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var target = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await ChangeAsync(target.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        Assert.Equal(User.RoleDoctor, target.Role);
        Assert.Equal(User.RoleDoctor, result.Value!.Role);
        _users.Verify(r => r.Update(target), Times.Once);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // [AC-P2.25 / A-11] The old `User.Update(role)` defaulted email and fullName to null and assigned them, so
    // the natural one-argument call silently wiped both. A role change must touch the role and nothing else.
    [Fact]
    public async Task Handle_Keeps_Email_And_Full_Name()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var target = Local(User.RoleSecretary, ClinicId);
        var email = target.Email;
        var fullName = target.FullName;
        AsAdmin(admin, admin, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await ChangeAsync(target.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        Assert.Equal(email, target.Email);
        Assert.Equal(fullName, target.FullName);
        Assert.NotNull(target.Email);
        Assert.NotNull(target.FullName);
    }

    // [AC-P2.27] The JWT is stateless and carries the role, so the change only takes effect on the target's next
    // request if their existing tokens are revoked.
    [Fact]
    public async Task Handle_Bumps_TokenVersion()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var target = Local(User.RoleSecretary, ClinicId);
        var before = target.TokenVersion;
        AsAdmin(admin, admin, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        await ChangeAsync(target.Id, User.RoleDoctor);

        Assert.Equal(before + 1, target.TokenVersion);
    }

    // Re-selecting the role the user already holds is a no-op — bumping TokenVersion there would log a user out
    // for a change that never happened.
    [Fact]
    public async Task Handle_Is_A_No_Op_When_The_Role_Is_Unchanged()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var target = Local(User.RoleDoctor, ClinicId);
        var before = target.TokenVersion;
        AsAdmin(admin, admin, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await ChangeAsync(target.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        Assert.Equal(before, target.TokenVersion);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // [AC-P2.24 / A-11] Any string was accepted before, including empty — and an account whose role matches no
    // policy silently loses every surface.
    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("owner")]
    [InlineData("Administrateur")]
    [InlineData("admin ; drop")]
    public async Task Handle_Rejects_A_Role_Outside_The_Closed_Set(string role)
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var target = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await ChangeAsync(target.Id, role);

        Assert.True(result.IsFailure);
        Assert.Equal(User.RoleSecretary, target.Role);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // The closed set is matched case-insensitively and stored in its canonical spelling, so a client sending
    // « Doctor » cannot create a second, policy-invisible spelling of a real role.
    [Fact]
    public async Task Handle_Normalizes_The_Casing()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var target = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await ChangeAsync(target.Id, "  DoCtOr ");

        Assert.True(result.IsSuccess);
        Assert.Equal(User.RoleDoctor, target.Role);
    }

    // [AC-P2.26] The only active admin cannot demote themselves — nobody would be left able to manage users,
    // and the offline recovery utility resets a password, it does not grant a role.
    [Fact]
    public async Task Handle_Refuses_Self_Demotion_Of_The_Only_Active_Admin()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var secretary = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, secretary);
        _users.Setup(r => r.GetByIdAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(admin);

        var result = await ChangeAsync(admin.Id, User.RoleDoctor);

        Assert.True(result.IsFailure);
        Assert.Contains("seul administrateur actif", result.Error ?? string.Empty);
        Assert.Equal(User.RoleAdmin, admin.Role);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // The guard counts only ACTIVE admins: a deactivated one cannot log in, so it is not a way out of a lockout.
    [Fact]
    public async Task Handle_Refuses_Self_Demotion_When_The_Other_Admin_Is_Deactivated()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var dormantAdmin = Local(User.RoleAdmin, ClinicId);
        dormantAdmin.Deactivate();
        AsAdmin(admin, admin, dormantAdmin);
        _users.Setup(r => r.GetByIdAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(admin);

        var result = await ChangeAsync(admin.Id, User.RoleSecretary);

        Assert.True(result.IsFailure);
        Assert.Equal(User.RoleAdmin, admin.Role);
    }

    // With a second active admin in place, standing down is legitimate — the guard is about the clinic keeping
    // an administrator, not about forbidding self-demotion.
    [Fact]
    public async Task Handle_Allows_Self_Demotion_When_Another_Active_Admin_Remains()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var coAdmin = Local(User.RoleAdmin, ClinicId);
        AsAdmin(admin, admin, coAdmin);
        _users.Setup(r => r.GetByIdAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(admin);

        var result = await ChangeAsync(admin.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        Assert.Equal(User.RoleDoctor, admin.Role);
    }

    // Promoting oneself is not a lockout risk and must not be caught by the guard.
    [Fact]
    public async Task Handle_Allows_An_Admin_To_Reselect_Admin_For_Themselves()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        AsAdmin(admin, admin);
        _users.Setup(r => r.GetByIdAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(admin);

        var result = await ChangeAsync(admin.Id, User.RoleAdmin);

        Assert.True(result.IsSuccess);
        Assert.Equal(User.RoleAdmin, admin.Role);
    }

    // A non-admin caller is refused even though the controller policy would already have stopped them — the DB
    // role is the authoritative check, not the JWT claim.
    [Fact]
    public async Task Handle_Rejects_A_Non_Admin_Caller()
    {
        var secretary = Local(User.RoleSecretary, ClinicId);
        AsAdmin(secretary, secretary);

        var result = await ChangeAsync("local|whoever", User.RoleAdmin);

        Assert.True(result.IsFailure);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // [staff-chat EC-14] Becoming a secretary joins every dentist's secretariat thread with its history already read.
    [Fact]
    public async Task Handle_Marks_Every_Secretariat_Thread_Read_For_A_New_Secretary()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var dentist = Local(User.RoleDoctor, ClinicId);
        var secretary = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, dentist, secretary);
        _users.Setup(r => r.GetByIdAsync(dentist.Id, It.IsAny<CancellationToken>())).ReturnsAsync(dentist);
        var added = new List<StaffChatReadMarker>();
        _staffMessages.Setup(r => r.AddMarkerAsync(It.IsAny<StaffChatReadMarker>(), It.IsAny<CancellationToken>()))
            .Callback<StaffChatReadMarker, CancellationToken>((m, _) => added.Add(m))
            .Returns(Task.CompletedTask);
        var before = DateTime.UtcNow;

        var result = await ChangeAsync(dentist.Id, User.RoleSecretary);

        Assert.True(result.IsSuccess);
        // The admin is the only remaining non-secretary: one secretariat to join, never their own former one.
        var marker = Assert.Single(added);
        Assert.Equal(dentist.Id, marker.UserId);
        Assert.Equal(StaffConversation.Desk(admin.Id).Key, marker.ConversationKey);
        Assert.True(marker.LastReadAt >= before);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // [staff-chat EC-14 × clinic-pc-copy FR-11] While a PC de secours holds the saves the chat tables are refused, so
    // the role still changes and only the « already read » marks are skipped.
    [Fact]
    public async Task Handle_Still_Changes_The_Role_On_A_Fenced_Cloud_Without_Touching_The_Chat()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var dentist = Local(User.RoleDoctor, ClinicId);
        AsAdmin(admin, admin, dentist);
        _users.Setup(r => r.GetByIdAsync(dentist.Id, It.IsAny<CancellationToken>())).ReturnsAsync(dentist);
        _fence.Setup(f => f.RefusesAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        var result = await ChangeAsync(dentist.Id, User.RoleSecretary);

        Assert.True(result.IsSuccess);
        Assert.Equal(User.RoleSecretary, dentist.Role);
        _staffMessages.VerifyNoOtherCalls();
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // [staff-chat EC-14] Leaving the secretariat writes nothing: the threads simply stop listing them.
    [Fact]
    public async Task Handle_Writes_No_Read_Marker_When_A_Secretary_Becomes_A_Dentist()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var secretary = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, secretary);
        _users.Setup(r => r.GetByIdAsync(secretary.Id, It.IsAny<CancellationToken>())).ReturnsAsync(secretary);

        var result = await ChangeAsync(secretary.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        _staffMessages.Verify(r => r.AddMarkerAsync(It.IsAny<StaffChatReadMarker>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // [cabinet-de-groupe D12] A practitioner added in Paramètres with this e-mail IS the promoted person: linked, not
    // duplicated — a second record could never be merged and would split their cachet and history.
    [Fact]
    public async Task Promotion_Links_The_One_Unlinked_Practitioner_With_The_Same_Email()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var secretary = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, secretary);
        _users.Setup(r => r.GetByIdAsync(secretary.Id, It.IsAny<CancellationToken>())).ReturnsAsync(secretary);
        var onRoster = new Doctor(Guid.NewGuid(), ClinicId, "Karim", "Haddad", "General",
            email: secretary.Email.ToUpperInvariant());
        _doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync([onRoster]);

        var result = await ChangeAsync(secretary.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        Assert.Equal(secretary.Id, onRoster.UserId);
        _doctors.Verify(r => r.Update(onRoster), Times.Once);
        _doctors.Verify(r => r.AddAsync(It.IsAny<Doctor>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // Two unlinked records share the e-mail: picking one would be a guess, so a fresh record is created and neither
    // existing one is touched.
    [Fact]
    public async Task Promotion_Creates_A_Record_When_Two_Unlinked_Practitioners_Share_The_Email()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var secretary = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, secretary);
        _users.Setup(r => r.GetByIdAsync(secretary.Id, It.IsAny<CancellationToken>())).ReturnsAsync(secretary);
        var first = new Doctor(Guid.NewGuid(), ClinicId, "A", "One", "General", email: secretary.Email);
        var second = new Doctor(Guid.NewGuid(), ClinicId, "B", "Two", "General", email: secretary.Email);
        _doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync([first, second]);
        Doctor? created = null;
        _doctors.Setup(r => r.AddAsync(It.IsAny<Doctor>(), It.IsAny<CancellationToken>()))
            .Callback<Doctor, CancellationToken>((d, _) => created = d);

        var result = await ChangeAsync(secretary.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        Assert.Null(first.UserId);
        Assert.Null(second.UserId);
        Assert.NotNull(created);
        Assert.Equal(secretary.Id, created!.UserId);
    }

    // A colleague's linked record with the same e-mail is never taken over — linking is not a way to inherit
    // somebody else's cachet.
    [Fact]
    public async Task Promotion_Never_Takes_A_Record_Already_Linked_To_Another_Account()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var secretary = Local(User.RoleSecretary, ClinicId);
        AsAdmin(admin, admin, secretary);
        _users.Setup(r => r.GetByIdAsync(secretary.Id, It.IsAny<CancellationToken>())).ReturnsAsync(secretary);
        var colleagues = new Doctor(Guid.NewGuid(), ClinicId, "Nadia", "Trabelsi", "General", email: secretary.Email);
        colleagues.LinkToUser(admin.Id);
        _doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync([colleagues]);

        var result = await ChangeAsync(secretary.Id, User.RoleDoctor);

        Assert.True(result.IsSuccess);
        Assert.Equal(admin.Id, colleagues.UserId);
        _doctors.Verify(r => r.Update(colleagues), Times.Never);
        _doctors.Verify(r => r.AddAsync(It.Is<Doctor>(d => d.UserId == secretary.Id), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    // Tenant isolation: another clinic's user reads as not found and is not touched.
    [Fact]
    public async Task Handle_Does_Not_Touch_A_User_In_Another_Clinic()
    {
        var admin = Local(User.RoleAdmin, ClinicId);
        var foreign = Local(User.RoleSecretary, OtherClinicId);
        AsAdmin(admin, admin);
        _users.Setup(r => r.GetByIdAsync(foreign.Id, It.IsAny<CancellationToken>())).ReturnsAsync(foreign);

        var result = await ChangeAsync(foreign.Id, User.RoleAdmin);

        Assert.True(result.IsFailure);
        Assert.Equal(User.RoleSecretary, foreign.Role);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }
    // « Gestionnaire » (2026-11-27): changes everyone but an admin, and never hands out the admin role.
    [Fact]
    public async Task A_Manager_Changes_A_Secretary_Into_A_Manager()
    {
        var manager = Local(User.RoleManager, ClinicId);
        var target = Local(User.RoleSecretary, ClinicId);
        AsAdmin(manager, manager, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await ChangeAsync(target.Id, User.RoleManager);

        Assert.True(result.IsSuccess);
        Assert.Equal(User.RoleManager, target.Role);
    }

    [Fact]
    public async Task A_Manager_Cannot_Make_Anyone_Admin()
    {
        var manager = Local(User.RoleManager, ClinicId);
        var target = Local(User.RoleSecretary, ClinicId);
        AsAdmin(manager, manager, target);
        _users.Setup(r => r.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await ChangeAsync(target.Id, User.RoleAdmin);

        Assert.True(result.IsFailure);
        Assert.Equal(User.RoleSecretary, target.Role);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Manager_Cannot_Change_An_Admins_Role()
    {
        var manager = Local(User.RoleManager, ClinicId);
        var admin = Local(User.RoleAdmin, ClinicId);
        AsAdmin(manager, manager, admin);
        _users.Setup(r => r.GetByIdAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(admin);

        var result = await ChangeAsync(admin.Id, User.RoleSecretary);

        Assert.True(result.IsFailure);
        Assert.Equal(User.RoleAdmin, admin.Role);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }
}
