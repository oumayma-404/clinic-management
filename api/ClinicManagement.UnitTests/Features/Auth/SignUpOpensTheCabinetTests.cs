using ClinicManagement.Application.Features.Auth.Sessions;
using ClinicManagement.Application.Common.Email;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Auth.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Auth;

/// <summary>
/// [sign-in-without-authenticator] Clicking the sign-up link opens the new cabinet's session, so the visitor lands
/// on the dashboard instead of typing the password they chose a minute ago — and it does so with the MAILBOX proof.
/// </summary>
public class SignUpOpensTheCabinetTests
{
    private const string Oumayma = "benkhalifa.oumayma98@gmail.com";
    private const string Eya = "eyaboukadhaba@gmail.com";
    private const string Visitor = "dr.benali@cabinet.tn";

    [Fact]
    public async Task The_Link_Opens_The_New_Administrators_Session()
    {
        var opener = new Mock<ISessionOpener>();
        opener.Setup(o => o.StageAsync(
                It.IsAny<User>(), It.IsAny<SessionRequest>(), It.IsAny<SessionProof>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new LoginResultDto { AccessToken = "access-jwt", RefreshToken = "refresh-jwt" });

        const string rawToken = "raw-token-for-the-test";
        var signup = ClinicSignup.Create(
            "Cabinet Benali", "Dr Sami Benali", Visitor, "hashed",
            ClinicSignup.HashToken(rawToken), DateTime.UtcNow, phone: "+216 22 123 456");

        var signups = new Mock<IClinicSignupRepository>();
        signups.Setup(r => r.GetByTokenHashAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(signup);

        var users = new Mock<IUserRepository>();
        users.Setup(r => r.GetByEmailAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((User?)null);

        var appUrl = new Mock<IPublicAppUrlProvider>();
        appUrl.SetupGet(u => u.BaseUrl).Returns("https://app.example.tn");

        var sent = new List<(string To, string Subject)>();

        var handler = new VerifyClinicSignUpCommandHandler(
            signups.Object,
            new Mock<IClinicRepository>().Object,
            users.Object,
            new Mock<IDoctorRepository>().Object,
            new Mock<IProcedureTypeRepository>().Object,
            new Mock<IClinicCatalogSeeder>().Object,
            new Mock<IClinicSubscriptionRepository>().Object,
            new Mock<ISubscriptionPolicy>().Object,
            new Mock<IMessagingAllowanceRepository>().Object,
            new Mock<IMessagingAllowancePolicy>().Object,
            new Mock<IUnitOfWork>().Object,
            Sender(sent).Object,
            appUrl.Object,
            Accounts(Oumayma, Eya).Object,
            opener.Object,
            new Mock<ILogger<VerifyClinicSignUpCommandHandler>>().Object);

        var result = await handler.Handle(
            new VerifyClinicSignUpCommand { Token = rawToken, DeviceLabel = "Chrome — Windows" }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("refresh-jwt", result.Value!.Session!.RefreshToken);
        opener.Verify(o => o.StageAsync(
            It.Is<User>(u => u.Email == Visitor),
            It.Is<SessionRequest>(r => r.TrustDevice && r.DeviceLabel == "Chrome — Windows"),
            SessionProof.Mailbox,
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Session_That_Cannot_Be_Opened_Still_Reports_The_Cabinet_Created()
    {
        var opener = new Mock<ISessionOpener>();
        opener.Setup(o => o.StageAsync(
                It.IsAny<User>(), It.IsAny<SessionRequest>(), It.IsAny<SessionProof>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("db hiccup"));

        const string rawToken = "raw-token-for-the-test";
        var signup = ClinicSignup.Create(
            "Cabinet Benali", "Dr Sami Benali", Visitor, "hashed",
            ClinicSignup.HashToken(rawToken), DateTime.UtcNow, phone: "+216 22 123 456");

        var signups = new Mock<IClinicSignupRepository>();
        signups.Setup(r => r.GetByTokenHashAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(signup);

        var users = new Mock<IUserRepository>();
        users.Setup(r => r.GetByEmailAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((User?)null);

        var appUrl = new Mock<IPublicAppUrlProvider>();
        appUrl.SetupGet(u => u.BaseUrl).Returns("https://app.example.tn");

        var sent = new List<(string To, string Subject)>();

        var handler = new VerifyClinicSignUpCommandHandler(
            signups.Object,
            new Mock<IClinicRepository>().Object,
            users.Object,
            new Mock<IDoctorRepository>().Object,
            new Mock<IProcedureTypeRepository>().Object,
            new Mock<IClinicCatalogSeeder>().Object,
            new Mock<IClinicSubscriptionRepository>().Object,
            new Mock<ISubscriptionPolicy>().Object,
            new Mock<IMessagingAllowanceRepository>().Object,
            new Mock<IMessagingAllowancePolicy>().Object,
            new Mock<IUnitOfWork>().Object,
            Sender(sent).Object,
            appUrl.Object,
            Accounts(Oumayma, Eya).Object,
            opener.Object,
            new Mock<ILogger<VerifyClinicSignUpCommandHandler>>().Object);

        var result = await handler.Handle(new VerifyClinicSignUpCommand { Token = rawToken }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(result.Value!.Session);
        Assert.Equal("Cabinet Benali", result.Value.ClinicName);
    }

    private static Mock<IPlatformAccountRepository> Accounts(params string[] emails)
    {
        var accounts = new Mock<IPlatformAccountRepository>();
        accounts.Setup(r => r.GetActiveEmailsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(emails);
        return accounts;
    }

    private static Mock<ITransactionalEmailSender> Sender(List<(string To, string Subject)> sent)
    {
        var sender = new Mock<ITransactionalEmailSender>();
        sender.SetupGet(s => s.IsConfigured).Returns(true);
        sender.Setup(s => s.SendAsync(
                It.IsAny<string>(), It.IsAny<string>(), It.IsAny<EmailContent>(), It.IsAny<CancellationToken>()))
            .Callback<string, string, EmailContent, CancellationToken>((to, subject, _, _) => sent.Add((to, subject)))
            .ReturnsAsync(TransactionalEmailResult.Sent);
        return sender;
    }
}
