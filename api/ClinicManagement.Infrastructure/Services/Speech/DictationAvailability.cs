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
    private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(3);
    private const string CacheKey = "dictation-worker-reachable";

    private readonly IConfiguration _configuration;
    private readonly IHttpClientFactory _httpClients;
    private readonly IMemoryCache _cache;

    public DictationAvailability(IConfiguration configuration, IHttpClientFactory httpClients, IMemoryCache cache)
    {
        _configuration = configuration;
        _httpClients = httpClients;
        _cache = cache;
    }

    public bool IsConfigured => DictationConfig.WorkerUrl(_configuration) is not null;

    public async Task<bool> IsReachableAsync(CancellationToken cancellationToken)
    {
        var worker = DictationConfig.WorkerUrl(_configuration);
        if (worker is null) return false;
        if (_cache.TryGetValue(CacheKey, out bool cached)) return cached;

        bool reachable;
        try
        {
            var client = _httpClients.CreateClient(WhisperServerTranscriber.HttpClientName);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(ProbeTimeout);
            // whisper-server has no health route; its root page answering is the honest « it is up ».
            using var response = await client.GetAsync(worker, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            reachable = (int)response.StatusCode < 500;
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            reachable = false;
        }

        _cache.Set(CacheKey, reachable, CacheFor);
        return reachable;
    }
}
