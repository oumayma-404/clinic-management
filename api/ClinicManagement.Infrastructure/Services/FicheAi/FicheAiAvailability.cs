using ClinicManagement.Application.Common.Interfaces;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;

namespace ClinicManagement.Infrastructure.Services.FicheAi;

/// <summary>
/// « Can this installation make suggestions now? » — a worker address exists, and its <c>/health</c> answers 200
/// (llama-server answers 503 while the model is still loading). Singleton; the answer is cached a few seconds so a
/// morning of fills costs one probe every quarter minute.
/// </summary>
public sealed class FicheAiAvailability : IFicheAiAvailability
{
    private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(2);
    private const string CacheKey = "fiche-ai-worker-reachable";

    private readonly IConfiguration _configuration;
    private readonly IHttpClientFactory _httpClients;
    private readonly IMemoryCache _cache;

    public FicheAiAvailability(IConfiguration configuration, IHttpClientFactory httpClients, IMemoryCache cache)
    {
        _configuration = configuration;
        _httpClients = httpClients;
        _cache = cache;
    }

    public bool IsConfigured => FicheAiConfig.WorkerUrl(_configuration) is not null;

    public async Task<bool> IsReachableAsync(CancellationToken cancellationToken)
    {
        var worker = FicheAiConfig.WorkerUrl(_configuration);
        if (worker is null)
        {
            return false;
        }

        if (_cache.TryGetValue(CacheKey, out bool cached))
        {
            return cached;
        }

        bool reachable;
        try
        {
            var client = _httpClients.CreateClient(LlamaServerFicheRewriter.HttpClientName);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(ProbeTimeout);
            using var response = await client.GetAsync(
                new Uri(worker, "health"), HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            reachable = response.IsSuccessStatusCode;
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            reachable = false;
        }

        _cache.Set(CacheKey, reachable, CacheFor);
        return reachable;
    }
}
