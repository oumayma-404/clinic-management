using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Infrastructure.Services;

/// <summary>
/// Shared HTTP plumbing for reminder senders: serializes a JSON payload, POSTs it with a bearer token and
/// a bounded timeout, and maps the response to a <see cref="ReminderSendResult"/> — 2xx → Sent, an exception →
/// transient failure, and anything else through <see cref="Classify"/>, which a channel overrides to tell a
/// throttle and a stopped sender apart from an ordinary failure (FR-8). Subclasses supply the channel, config
/// check, endpoint and payload.
///
/// <para>
/// ⚠️ <b>The gateway's response body never reaches the returned result.</b> It used to, truncated to 200 bytes,
/// and that string is persisted on the outbox row and served back to the clinic by
/// <c>GET /api/clinics/reminder-status</c> and <c>reminder-log</c> — the latter readable by <i>any</i> clinic
/// role. Since the endpoint URL is itself tenant-supplied, that turned a settings field into a read primitive:
/// point it at an internal address and read back whatever answered. The body now goes to the log, where the
/// operator needs it, and only the status code is reported to the tenant.
/// </para>
/// </summary>
public abstract class HttpReminderChannelSender
{
    private static readonly TimeSpan SendTimeout = TimeSpan.FromSeconds(15);
    private const int MaxBodyLogLength = 200;

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger _logger;

    protected HttpReminderChannelSender(IHttpClientFactory httpClientFactory, ILogger logger)
    {
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    protected Task<ReminderSendResult> PostJsonAsync(
        string url, object payload, string bearerToken, string channelLabel, CancellationToken cancellationToken)
    {
        var json = JsonSerializer.Serialize(payload);
        return SendAsync(
            () =>
            {
                var request = new HttpRequestMessage(HttpMethod.Post, url)
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json"),
                };
                request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {bearerToken}");
                return request;
            },
            channelLabel,
            clientName: null,
            cancellationToken);
    }

    /// <summary>
    /// A provider whose whole request is the URL (Tunisie SMS: the key travels in the query string).
    ///
    /// <para>⚠️ <paramref name="clientName"/> must name a client registered with <b>no logging handlers</b>: the
    /// factory's default logging writes the full request URI at Information, which here is the account's key.</para>
    /// </summary>
    protected Task<ReminderSendResult> GetAsync(
        string url, string channelLabel, string clientName, CancellationToken cancellationToken) =>
        SendAsync(() => new HttpRequestMessage(HttpMethod.Get, url), channelLabel, clientName, cancellationToken);

    private async Task<ReminderSendResult> SendAsync(
        Func<HttpRequestMessage> buildRequest, string channelLabel, string? clientName, CancellationToken cancellationToken)
    {
        try
        {
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeoutCts.CancelAfter(SendTimeout);

            var client = clientName is null ? _httpClientFactory.CreateClient() : _httpClientFactory.CreateClient(clientName);
            using var request = buildRequest();

            using var response = await client.SendAsync(request, timeoutCts.Token);
            if (response.IsSuccessStatusCode)
            {
                // A gateway may answer 200 and refuse inside the body (no credit, sender not approved), so a channel
                // that knows its provider's codes reads them here. The default is Sent, unchanged for WhatsApp.
                var successBody = await ReadBodyAsync(response, timeoutCts.Token);
                var outcome = ClassifySuccess(successBody, channelLabel);
                if (outcome.Outcome != ReminderSendOutcome.Sent)
                {
                    _logger.LogWarning(
                        "{Channel} gateway answered {StatusCode} but refused the send. Response body: {Body}",
                        channelLabel, (int)response.StatusCode, Truncate(successBody));
                }

                return outcome;
            }

            // ⚠️ Read the body ONCE and IN FULL, classify on that, and truncate only the copy the logger gets.
            // Meta's error envelope puts a long `message` (plus error_user_title/error_user_msg) *before* `code`, so
            // a classifier fed the 200-char log copy finds no code at all and falls through to transient — FR-8
            // reading as implemented at every layer while being inert (step 37).
            var body = await ReadBodyAsync(response, timeoutCts.Token);

            // Body to the log, status code to the tenant. See the type note: the URL is tenant-controlled, so
            // anything echoed back here is whatever the tenant chose to point this at.
            _logger.LogWarning(
                "{Channel} gateway returned {StatusCode}. Response body: {Body}",
                channelLabel, (int)response.StatusCode, Truncate(body));

            return Classify(body, (int)response.StatusCode, channelLabel);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return ReminderSendResult.Transient($"{channelLabel} send timed out");
        }
        catch (Exception ex)
        {
            // The exception message can carry the resolved host and socket detail of a tenant-chosen target;
            // same reasoning as the response body above.
            _logger.LogWarning(ex, "{Channel} send failed.", channelLabel);
            return ReminderSendResult.Transient($"{channelLabel} send failed");
        }
    }

    /// <summary>
    /// How a non-2xx response is classified (FR-8). The default keeps the behaviour every channel had before —
    /// an ordinary transient failure naming the status code and nothing else — so a channel that does not override
    /// this is byte-for-byte unchanged, and only WhatsApp reads Meta's error codes.
    /// </summary>
    /// <param name="body">
    /// The <b>full</b> response body. It must never reach the returned result: see the ⚠️ on the type.
    /// </param>
    protected virtual ReminderSendResult Classify(string body, int statusCode, string channelLabel) =>
        ReminderSendResult.Transient($"{channelLabel} gateway returned {statusCode}");

    /// <summary>
    /// How a <b>2xx</b> response is classified. A provider that reports its refusals inside a 200 overrides this; the
    /// default trusts the status, which is what every channel did before. Same ⚠️ as <see cref="Classify"/>: nothing
    /// from <paramref name="body"/> reaches the result.
    /// </summary>
    protected virtual ReminderSendResult ClassifySuccess(string body, string channelLabel) => ReminderSendResult.Sent;

    private static async Task<string> ReadBodyAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        try
        {
            return await response.Content.ReadAsStringAsync(cancellationToken);
        }
        catch
        {
            return "(no response body)";
        }
    }

    private static string Truncate(string body) =>
        body.Length > MaxBodyLogLength ? body[..MaxBodyLogLength] : body;
}
