using System.Net;
using ClinicManagement.Infrastructure.Services.FicheAi;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// [fiche-from-text] « Can this installation make suggestions now? », asked by every fill that leaves text unread: a
/// worker is configured and its <c>/health</c> answers 200. A worker still loading, unreachable or silent is « no »
/// within two seconds — the fill must never wait on it.
/// </summary>
public class FicheAiAvailabilityTests
{
    private readonly StubHandler _handler = new();

    [Fact]
    public async Task No_Worker_Is_Not_Configured_And_Never_Probed()
    {
        var availability = Availability(worker: null);

        Assert.False(availability.IsConfigured);
        Assert.False(await availability.IsReachableAsync(default));
        Assert.Equal(0, _handler.Calls);
    }

    [Fact]
    public async Task A_Worker_Answering_Its_Health_Route_Is_Reachable()
    {
        _handler.Answer = _ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));

        var availability = Availability();

        Assert.True(availability.IsConfigured);
        Assert.True(await availability.IsReachableAsync(default));
        Assert.Equal(new Uri("http://fiche-ai:8080/health"), _handler.LastUri);
        Assert.Equal(HttpMethod.Get, _handler.LastMethod);
    }

    [Fact]
    public async Task A_Worker_Still_Loading_Its_Model_Is_Not_Reachable()
    {
        _handler.Answer = _ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));

        Assert.False(await Availability().IsReachableAsync(default));
    }

    [Fact]
    public async Task An_Unreachable_Worker_Is_Not_Reachable()
    {
        _handler.Answer = _ => throw new HttpRequestException("connection refused");

        Assert.False(await Availability().IsReachableAsync(default));
    }

    [Fact]
    public async Task A_Silent_Worker_Is_Given_Up_On_By_The_Probe_Itself()
    {
        var gaveUp = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _handler.Answer = async token =>
        {
            token.Register(() => gaveUp.TrySetResult());
            await Task.Delay(Timeout.Infinite, token);
            return new HttpResponseMessage(HttpStatusCode.OK);
        };

        // Off xUnit's scheduler: a loaded run can hold a continuation longer than the probe's own two seconds.
        var reachable = await Task.Run(() => Availability().IsReachableAsync(default)).WaitAsync(TimeSpan.FromSeconds(30));

        Assert.False(reachable);
        Assert.True(gaveUp.Task.IsCompleted);
    }

    [Fact]
    public async Task A_Morning_Of_Fills_Costs_One_Probe_Per_Quarter_Minute()
    {
        _handler.Answer = _ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        var availability = Availability();

        for (var i = 0; i < 5; i++)
        {
            Assert.True(await availability.IsReachableAsync(default));
        }

        Assert.Equal(1, _handler.Calls);
    }

    // Callers arriving while a probe is out wait for it rather than each sending their own.
    [Fact]
    public async Task Fills_Arriving_Together_Share_One_Probe()
    {
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _handler.Answer = async _ =>
        {
            await release.Task;
            return new HttpResponseMessage(HttpStatusCode.OK);
        };
        var availability = Availability();

        var asks = Enumerable.Range(0, 5).Select(_ => availability.IsReachableAsync(default)).ToArray();
        release.SetResult();
        var answers = await Task.WhenAll(asks).WaitAsync(TimeSpan.FromSeconds(30));

        Assert.All(answers, Assert.True);
        Assert.Equal(1, _handler.Calls);
    }

    // One fill leaving does not cancel the answer another is waiting for.
    [Fact]
    public async Task A_Caller_That_Leaves_Ends_Only_Its_Own_Wait()
    {
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _handler.Answer = async _ =>
        {
            await release.Task;
            return new HttpResponseMessage(HttpStatusCode.OK);
        };
        var availability = Availability();
        using var leaving = new CancellationTokenSource();

        var left = availability.IsReachableAsync(leaving.Token);
        var stayed = availability.IsReachableAsync(default);
        leaving.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => left);
        release.SetResult();

        Assert.True(await stayed.WaitAsync(TimeSpan.FromSeconds(30)));
        Assert.Equal(1, _handler.Calls);
    }

    private FicheAiAvailability Availability(string? worker = "http://fiche-ai:8080")
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["FicheAi:WorkerUrl"] = worker })
            .Build();

        return new FicheAiAvailability(configuration, _handler, new MemoryCache(new MemoryCacheOptions()));
    }

    private sealed class StubHandler : HttpMessageHandler, IHttpClientFactory
    {
        public Func<CancellationToken, Task<HttpResponseMessage>> Answer { get; set; } =
            _ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));

        public int Calls { get; private set; }

        public Uri? LastUri { get; private set; }

        public HttpMethod? LastMethod { get; private set; }

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            LastUri = request.RequestUri;
            LastMethod = request.Method;
            return Answer(cancellationToken);
        }
    }
}
