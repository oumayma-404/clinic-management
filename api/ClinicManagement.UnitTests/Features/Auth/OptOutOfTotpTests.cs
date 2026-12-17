using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Auth.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Auth;

/// <summary>
/// « Désactiver le second facteur » (<c>sign-in-without-authenticator</c>, owner's call 2026-11-29: « if user wants
/// to opt out, he just opts out »): no code is asked, and nobody is signed out.
/// </summary>
public class OptOutOfTotpTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private const string Subject = "local|someone";

    private readonly Mock<IClinicContext> _context = new();
    private readonly Mock<IUserRepository> _users = new();
    private readonly Mock<ITotpService> _totp = new();
    private readonly Mock<IUserSecretProtector> _secrets = new();
    private readonly Mock<ISecondFactorPolicy> _policy = new();
    private readonly Mock<ITotpReplayGuard> _replay = new();
    private readonly Mock<IUnitOfWork> _uow = new();

    public OptOutOfTotpTests()
    {
        _context.Setup(c => c.GetUserId()).Returns(Subject);
    }

    private ManageTotpCommandHandler Handler() => new(
        _context.Object, _users.Object, _totp.Object, _secrets.Object, _policy.Object, _replay.Object, _uow.Object);

    private User Account(string role, bool enrolled = true)
    {
        var user = User.CreateLocalUser(ClinicId, role, "someone@clinic.com", "STORED-HASH", "Someone");
        if (enrolled)
        {
            user.IssueTotpSecret("protected:JBSWY3DPEHPK3PXP");
            user.CompleteTotpEnrolment(Enumerable.Range(0, 8).Select(_ => UserRecoveryCode.NewCode()).ToList());
        }

        _users.Setup(r => r.GetByAuth0SubAsync(Subject, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        return user;
    }

    [Theory]
    [InlineData(User.RoleAdmin)]
    [InlineData(User.RoleDoctor)]
    public async Task Turns_The_Factor_Off_Without_A_Code_And_Keeps_Every_Session(string role)
    {
        var user = Account(role);
        var versionBefore = user.TokenVersion;

        var result = await Handler().Handle(new DisableTotpCommand(), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.False(user.IsTotpEnrolled);
        Assert.Equal(0, user.UnusedRecoveryCodeCount);
        Assert.Equal(versionBefore, user.TokenVersion);
        _totp.Verify(t => t.VerifyCode(It.IsAny<string>(), It.IsAny<string>()), Times.Never);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task An_Account_Without_A_Factor_Is_Told_So_And_Nothing_Is_Saved()
    {
        Account(User.RoleDoctor, enrolled: false);

        var result = await Handler().Handle(new DisableTotpCommand(), CancellationToken.None);

        Assert.False(result.IsSuccess);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task An_Administrator_Is_Still_Refused_Where_The_Deployment_Requires_The_Factor()
    {
        var user = Account(User.RoleAdmin);
        _policy.Setup(p => p.RequiresAdminSecondFactor).Returns(true);

        var result = await Handler().Handle(new DisableTotpCommand(), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.True(user.IsTotpEnrolled);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public void An_Administrator_Clearing_Somebody_Else_Still_Ends_Their_Sessions()
    {
        var user = Account(User.RoleDoctor);
        var versionBefore = user.TokenVersion;

        user.DisableTotp();

        Assert.False(user.IsTotpEnrolled);
        Assert.Equal(versionBefore + 1, user.TokenVersion);
    }
}
