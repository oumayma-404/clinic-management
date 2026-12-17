using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using ClinicManagement.Infrastructure;
using ClinicManagement.Infrastructure.Deployment;
using ClinicManagement.Infrastructure.Services.FicheAi;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Http;

/// <summary>
/// [fiche-from-text] The model worker lives on the deployment's internal network (<c>http://fiche-ai:8080</c>), and the
/// SSRF guard on every client's default handler refuses a private address at connect time — the trap the dictation
/// worker fell into first (5f4d7240). Asserted on the REAL <c>AddInfrastructure</c> container under the hosted profile,
/// because the defect lives in how two registrations combine, not in either one.
/// </summary>
public class FicheAiEgressTests
{
    private static IHttpMessageHandlerFactory HostedHandlers()
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [DeploymentProfile.ProfileKey] = nameof(DeploymentKind.HostedMultiTenant),
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Database=clinic;Username=u;Password=p",
                ["DataProtection:KeyRingPath"] = Path.Combine(Path.GetTempPath(), "fiche-ai-egress-tests-keyring"),
                ["DataProtection:CertificateBase64"] = ThrowawayCertificate(),
                ["FicheAi:WorkerUrl"] = "http://fiche-ai:8080",
                // Required by this profile to build at all; nothing here touches storage.
                ["MinIO:Endpoint"] = "localhost:9000",
                ["MinIO:AccessKey"] = "access",
                ["MinIO:SecretKey"] = "secret",
            })
            .Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddInfrastructure(configuration);
        return services.BuildServiceProvider().GetRequiredService<IHttpMessageHandlerFactory>();
    }

    private static SocketsHttpHandler PrimaryHandler(HttpMessageHandler handler)
    {
        while (handler is DelegatingHandler delegating)
        {
            handler = delegating.InnerHandler!;
        }

        return Assert.IsType<SocketsHttpHandler>(handler);
    }

    [Fact]
    public void The_Model_Worker_Client_Is_Not_Behind_The_Egress_Guard()
    {
        var handler = PrimaryHandler(HostedHandlers().CreateHandler(LlamaServerFicheRewriter.HttpClientName));

        Assert.Null(handler.ConnectCallback);
    }

    // The other half, and what keeps the first from passing vacuously: every other client still carries the guard.
    [Fact]
    public void Every_Other_Client_Keeps_The_Egress_Guard()
    {
        var handler = PrimaryHandler(HostedHandlers().CreateHandler(Options.DefaultName));

        Assert.NotNull(handler.ConnectCallback);
    }

    private static string ThrowawayCertificate()
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest(
            "CN=fiche-ai-egress-tests", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        using var certificate = request.CreateSelfSigned(
            DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(3650));

        return Convert.ToBase64String(certificate.Export(X509ContentType.Pkcs12));
    }
}
