using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using ClinicManagement.Infrastructure;
using ClinicManagement.Infrastructure.Deployment;
using ClinicManagement.Infrastructure.Services.Speech;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Http;

/// <summary>
/// [seance-dictation] The speech worker lives on the deployment's internal network (`http://speech:8080`), and the
/// SSRF guard put on every client's default handler refuses any private address at connect time. Behind it, every
/// dictation failed to reach the worker on the very deployment it was built for — found by the first end-to-end walk,
/// with every unit test green. Both halves are asserted on the REAL `AddInfrastructure` container under the hosted
/// profile, because the defect lived in how two registrations combine, not in either one.
/// </summary>
public class SpeechWorkerEgressTests
{
    private static IHttpMessageHandlerFactory HostedHandlers()
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [DeploymentProfile.ProfileKey] = nameof(DeploymentKind.HostedMultiTenant),
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Database=clinic;Username=u;Password=p",
                ["DataProtection:KeyRingPath"] = Path.Combine(Path.GetTempPath(), "speech-egress-tests-keyring"),
                ["DataProtection:CertificateBase64"] = ThrowawayCertificate(),
                ["Dictation:WorkerUrl"] = "http://speech:8080",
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
    public void The_Speech_Worker_Client_Is_Not_Behind_The_Egress_Guard()
    {
        var handler = PrimaryHandler(HostedHandlers().CreateHandler(WhisperServerTranscriber.HttpClientName));

        Assert.Null(handler.ConnectCallback);
    }

    // The other half, and what keeps the first from passing vacuously: on this profile every other client still
    // carries the guard, so the exemption is the speech client's alone.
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
            "CN=speech-egress-tests", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        using var certificate = request.CreateSelfSigned(
            DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(3650));

        return Convert.ToBase64String(certificate.Export(X509ContentType.Pkcs12));
    }
}
