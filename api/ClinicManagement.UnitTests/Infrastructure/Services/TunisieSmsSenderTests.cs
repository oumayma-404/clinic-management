using System.Net;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Infrastructure.Services;
using System.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// Tunisie SMS states its verdict inside the body, under HTTP 200. Each published code is read, an account-level
/// refusal pauses the sends instead of hammering, and nothing from the body reaches the stored result (D-8).
/// </summary>
public class TunisieSmsSenderTests
{
    private static readonly ResolvedReminderSettings Configured = new()
    {
        EnabledChannels = [NotificationType.SMS],
        SmsApiUrl = "https://api.l2t.io/tn/v0/api/api.aspx",
        SmsSenderId = "APEXA",
        SmsApiKey = "key",
    };

    // The shape of a real key: slashes and « = » in it, which must survive the query string unchanged.
    private const string KeyWithSlashes = "aB3/-/Cd+e/f9==";

    private static string Xml(int code) =>
        $"<?xml version=\"1.0\"?><status><status_code>{code}</status_code><status_msg>secret-detail</status_msg><message_id>42</message_id></status>";

    private sealed class Gateway : HttpMessageHandler
    {
        private readonly Func<HttpResponseMessage> _respond;

        public Gateway(Func<HttpResponseMessage> respond) => _respond = respond;

        public int Calls { get; private set; }

        public HttpRequestMessage? LastRequest { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            LastRequest = request;
            return Task.FromResult(_respond());
        }
    }

    private static (TunisieSmsSender Sender, Gateway Gateway) Build(
        Func<HttpResponseMessage> respond, SmsProviderBreaker? breaker = null) =>
        Build(respond, out _, breaker);

    private static (TunisieSmsSender Sender, Gateway Gateway) Build(
        Func<HttpResponseMessage> respond, out Mock<IHttpClientFactory> factory, SmsProviderBreaker? breaker = null)
    {
        var gateway = new Gateway(respond);
        factory = new Mock<IHttpClientFactory>();
        factory.Setup(f => f.CreateClient(It.IsAny<string>())).Returns(() => new HttpClient(gateway, disposeHandler: false));
        return (new TunisieSmsSender(factory.Object, breaker ?? new SmsProviderBreaker(), NullLogger<TunisieSmsSender>.Instance), gateway);
    }

    // ---- the request: the provider's « Url 2 Sms » API (document received 2026-11-30) -------------------------------

    [Fact]
    public async Task The_Request_Is_One_Get_With_Every_Field_In_The_Query_String()
    {
        var (sender, gateway) = Build(() => Ok(Xml(200)), out var factory);
        var settings = Configured with { SmsApiKey = KeyWithSlashes };

        await sender.SendAsync("+21620123456", "Rappel : RDV demain à 09:30", settings);

        var request = gateway.LastRequest!;
        Assert.Equal(HttpMethod.Get, request.Method);
        Assert.Null(request.Content);
        Assert.False(request.Headers.Contains("Authorization"));
        Assert.Equal("https://api.l2t.io/tn/v0/api/api.aspx", request.RequestUri!.GetLeftPart(UriPartial.Path));

        var query = HttpUtility.ParseQueryString(request.RequestUri.Query);
        Assert.Equal("sms", query["fct"]);
        Assert.Equal(KeyWithSlashes, query["key"]);         // « / », « + » and « = » unchanged once decoded
        Assert.Equal("21620123456", query["mobile"]);       // international, without the « + »
        Assert.Equal("Rappel : RDV demain à 09:30", query["sms"]);
        Assert.Equal("APEXA", query["sender"]);

        // The send goes through the client registered without logging — the URL holds the key.
        factory.Verify(f => f.CreateClient(TunisieSmsSender.HttpClientName), Times.Once);
    }

    [Fact]
    public void A_Configured_Page_That_Already_Has_A_Query_Gets_The_Fields_Appended()
    {
        var uri = TunisieSmsSender.BuildRequestUri(
            "+21620123456", "x", Configured with { SmsApiUrl = "https://api.l2t.io/tn/v0/api/api.aspx?lang=fr" });

        Assert.StartsWith("https://api.l2t.io/tn/v0/api/api.aspx?lang=fr&fct=sms&", uri);
    }

    /// <summary>
    /// The key is in the URL, and the factory's default logging writes the full request URI at Information — so the
    /// registered client must log nothing. The control half proves the capture would have seen it.
    /// </summary>
    [Fact]
    public async Task The_Registered_Client_Never_Logs_The_Url_That_Holds_The_Key()
    {
        static async Task<List<string>> LogsOf(Action<IServiceCollection> register, string clientName)
        {
            var logs = new List<string>();
            var services = new ServiceCollection();
            services.AddLogging(b => b.SetMinimumLevel(LogLevel.Trace).AddProvider(new CapturingProvider(logs)));
            register(services);
            services.ConfigureHttpClientDefaults(h => h.ConfigurePrimaryHttpMessageHandler(() => new Gateway(() => Ok(Xml(200)))));
            using var provider = services.BuildServiceProvider();
            var client = provider.GetRequiredService<IHttpClientFactory>().CreateClient(clientName);
            await client.GetAsync($"https://api.l2t.io/tn/v0/api/api.aspx?fct=sms&key={Uri.EscapeDataString(KeyWithSlashes)}");
            return logs;
        }

        var registered = await LogsOf(s => s.AddTunisieSmsClient(), TunisieSmsSender.HttpClientName);
        var ordinary = await LogsOf(s => s.AddHttpClient("ordinary"), "ordinary");

        Assert.DoesNotContain(registered, line => line.Contains("key=", StringComparison.Ordinal));
        Assert.Contains(ordinary, line => line.Contains("key=", StringComparison.Ordinal)); // the capture works
    }

    private sealed class CapturingProvider(List<string> lines) : ILoggerProvider
    {
        public ILogger CreateLogger(string categoryName) => new Capturing(lines);

        public void Dispose() { }

        private sealed class Capturing(List<string> lines) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
                Func<TState, Exception?, string> formatter)
            {
                lock (lines)
                {
                    lines.Add(formatter(state, exception));
                }
            }
        }
    }

    private static HttpResponseMessage Ok(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body) };

    [Fact]
    public async Task A_200_Carrying_Code_200_Is_Sent()
    {
        var (sender, _) = Build(() => Ok(Xml(200)));

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.Sent, result.Outcome);
    }

    /// <summary>The defect the generic sender had: a 200 announcing « crédit insuffisant » was recorded « Envoyé ».</summary>
    [Fact]
    public async Task A_200_Carrying_No_Credit_Is_Not_Sent_And_Pauses_The_Sends()
    {
        var breaker = new SmsProviderBreaker();
        var (sender, gateway) = Build(() => Ok(Xml(402)), breaker);

        var first = await sender.SendAsync("+21620123456", "Rappel", Configured);
        var second = await sender.SendAsync("+21620123457", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.Throttled, first.Outcome);
        Assert.Equal(ReminderSendOutcome.Throttled, second.Outcome);
        Assert.Equal(1, gateway.Calls); // the second row did not reach the provider
        Assert.True(breaker.IsOpen(DateTime.UtcNow, out _));
    }

    [Theory]
    [InlineData(400)]
    [InlineData(401)]
    [InlineData(442)]
    public async Task An_Account_Refusal_Waits_Rather_Than_Failing_The_Reminder(int code)
    {
        var (sender, _) = Build(() => Ok(Xml(code)));

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.Throttled, result.Outcome);
    }

    [Fact]
    public async Task The_Daily_Quota_Waits_Too()
    {
        var (sender, _) = Build(() => Ok(Xml(420)));

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.Throttled, result.Outcome);
    }

    [Fact]
    public async Task A_Refused_Destination_Fails_Without_Retrying()
    {
        var (sender, _) = Build(() => Ok(Xml(441)));

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.RecipientUnreachable, result.Outcome);
    }

    [Theory]
    [InlineData(430)]
    [InlineData(431)]
    [InlineData(440)]
    public async Task A_Request_The_Provider_Rejects_Fails_Without_Retrying(int code)
    {
        var (sender, _) = Build(() => Ok(Xml(code)));

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.RecipientUnreachable, result.Outcome);
    }

    [Fact]
    public async Task A_Json_Body_Is_Read_Too()
    {
        var (sender, _) = Build(() => Ok("{\"status\":{\"status_code\":\"402\",\"status_msg\":\"x\"}}"));

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.Throttled, result.Outcome);
    }

    [Fact]
    public async Task A_Non_2xx_Carrying_A_Code_Is_Classified_By_That_Code()
    {
        var (sender, _) = Build(() => new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent(Xml(441)) });

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.RecipientUnreachable, result.Outcome);
    }

    [Fact]
    public async Task An_Unknown_Code_Is_Transient()
    {
        var (sender, _) = Build(() => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));

        var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

        Assert.Equal(ReminderSendOutcome.TransientFailure, result.Outcome);
    }

    [Fact]
    public async Task Nothing_From_The_Body_Reaches_The_Result()
    {
        foreach (var code in new[] { 400, 402, 420, 430, 441, 442, 499 })
        {
            var (sender, _) = Build(() => Ok(Xml(code)));

            var result = await sender.SendAsync("+21620123456", "Rappel", Configured);

            Assert.DoesNotContain("secret-detail", result.Error ?? string.Empty);
        }
    }

    [Fact]
    public async Task A_Message_Over_One_Sms_Is_Never_Sent()
    {
        var (sender, gateway) = Build(() => Ok(Xml(200)));

        var result = await sender.SendAsync("+21620123456", new string('x', ReminderText.SmsMaxLength + 1), Configured);

        Assert.Equal(ReminderSendOutcome.RecipientUnreachable, result.Outcome);
        Assert.Equal(0, gateway.Calls);
    }

    [Fact]
    public void The_Breaker_Never_Shortens_An_Open_Pause()
    {
        var breaker = new SmsProviderBreaker();
        var now = new DateTime(2026, 10, 20, 10, 0, 0, DateTimeKind.Utc);

        breaker.Trip(now, TimeSpan.FromHours(1), "quota");
        breaker.Trip(now, TimeSpan.FromMinutes(15), "credit");

        Assert.True(breaker.IsOpen(now.AddMinutes(30), out var reason));
        Assert.Equal("quota", reason);
        Assert.False(breaker.IsOpen(now.AddHours(1), out _));
    }
}
