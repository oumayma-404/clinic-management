using System.Net;
using Microsoft.Extensions.Caching.Memory;

namespace ClinicManagement.Infrastructure.Services;

/// <summary>
/// « Does this deployment's own worker answer right now? » — the one probe behind the dictation and the fiche
/// suggestions. The answer is cached <see cref="CacheFor"/>, and callers arriving while a probe is out share it
/// rather than each sending their own: a page of open fiches costs one request to the worker, not one per fiche.
///
/// <para>⚠️ The probe runs under its own timeout and no caller's token, so one caller leaving does not cancel the
/// answer the others are waiting for; each caller's own token still ends its own wait.</para>
/// </summary>
public sealed class WorkerProbe
{
    public static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(15);

    private readonly IHttpClientFactory _httpClients;
    private readonly IMemoryCache _cache;
    private readonly string _clientName;
    private readonly string _cacheKey;
    private readonly TimeSpan _timeout;
    private readonly Func<HttpStatusCode, bool> _answers;
    private readonly object _gate = new();
    private Task<bool>? _inFlight;

    /// <param name="answers">Which status means « up » — a worker's health route and a bare root page differ.</param>
    public WorkerProbe(
        IHttpClientFactory httpClients,
        IMemoryCache cache,
        string clientName,
        string cacheKey,
        TimeSpan timeout,
        Func<HttpStatusCode, bool> answers)
    {
        _httpClients = httpClients;
        _cache = cache;
        _clientName = clientName;
        _cacheKey = cacheKey;
        _timeout = timeout;
        _answers = answers;
    }

    public Task<bool> IsReachableAsync(Uri target, CancellationToken cancellationToken)
    {
        if (_cache.TryGetValue(_cacheKey, out bool cached)) return Task.FromResult(cached);

        Task<bool> probe;
        lock (_gate)
        {
            if (_cache.TryGetValue(_cacheKey, out cached)) return Task.FromResult(cached);

            // A completed probe is never reused: past the cache window the next caller asks again.
            if (_inFlight is not { IsCompleted: false }) _inFlight = ProbeAsync(target);
            probe = _inFlight;
        }

        return probe.WaitAsync(cancellationToken);
    }

    private async Task<bool> ProbeAsync(Uri target)
    {
        bool reachable;
        try
        {
            var client = _httpClients.CreateClient(_clientName);
            using var timeout = new CancellationTokenSource(_timeout);
            using var response = await client.GetAsync(target, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            reachable = _answers(response.StatusCode);
        }
        catch (Exception)
        {
            reachable = false;
        }

        _cache.Set(_cacheKey, reachable, CacheFor);
        return reachable;
    }
}
