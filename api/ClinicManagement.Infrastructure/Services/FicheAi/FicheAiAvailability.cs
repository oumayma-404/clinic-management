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
    private readonly IConfiguration _configuration;
    private readonly WorkerProbe _probe;

    public FicheAiAvailability(IConfiguration configuration, IHttpClientFactory httpClients, IMemoryCache cache)
    {
        _configuration = configuration;
        _probe = new WorkerProbe(
            httpClients, cache, LlamaServerFicheRewriter.HttpClientName, "fiche-ai-worker-reachable", TimeSpan.FromSeconds(2),
            // llama-server answers 503 on /health while the model is still loading.
            status => (int)status is >= 200 and < 300);
    }

    public bool IsConfigured => FicheAiConfig.WorkerUrl(_configuration) is not null;

    public async Task<bool> IsReachableAsync(CancellationToken cancellationToken)
    {
        var worker = FicheAiConfig.WorkerUrl(_configuration);
        return worker is not null && await _probe.IsReachableAsync(new Uri(worker, "health"), cancellationToken);
    }
}
