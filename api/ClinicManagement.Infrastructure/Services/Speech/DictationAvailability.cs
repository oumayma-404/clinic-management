using ClinicManagement.Application.Common.Interfaces;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;

namespace ClinicManagement.Infrastructure.Services.Speech;

/// <summary>
/// « Can this installation take a dictation? » — configured (a worker address exists) and reachable (it answers now).
/// Two questions on purpose: LEARNINGS « Distinguish "not configured" from "network unavailable" ». Registered as a
/// singleton; the reachability answer is cached a few seconds so a page of open fiches costs one probe.
/// </summary>
public sealed class DictationAvailability : IDictationAvailability
{
    private readonly IConfiguration _configuration;
    private readonly WorkerProbe _probe;

    public DictationAvailability(IConfiguration configuration, IHttpClientFactory httpClients, IMemoryCache cache)
    {
        _configuration = configuration;
        _probe = new WorkerProbe(
            httpClients, cache, WhisperServerTranscriber.HttpClientName, "dictation-worker-reachable", TimeSpan.FromSeconds(3),
            // whisper-server has no health route; its root page answering is the honest « it is up ».
            status => (int)status < 500);
    }

    public bool IsConfigured => DictationConfig.WorkerUrl(_configuration) is not null;

    public async Task<bool> IsReachableAsync(CancellationToken cancellationToken)
    {
        var worker = DictationConfig.WorkerUrl(_configuration);
        return worker is not null && await _probe.IsReachableAsync(worker, cancellationToken);
    }
}
