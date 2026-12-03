using System.Net;
using System.Text.Json.Nodes;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Infrastructure.Services.FicheAi;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// [fiche-from-text] The client of this deployment's own llama-server: the request it sends, the answer it accepts,
/// the refusal each failure becomes, one rewrite at a time — and that no word of a fragment or an answer is ever
/// logged, since both are patient data. No network: every request lands on a stub handler.
/// </summary>
public class LlamaServerFicheRewriterTests
{
    private const string Worker = "http://fiche-ai:8080";
    private const string Canal = "Traitement de canal (dévitalisation)";

    private static readonly FicheRewriteHints Hints = new(new[] { "Détartrage", Canal }, new[] { "Augmentin" });

    private readonly StubHandler _handler = new();
    private readonly CapturingLogger _logger = new();

    [Fact]
    public async Task No_Worker_Is_Unavailable_And_Nothing_Is_Sent()
    {
        var result = await Rewriter(worker: null).RewriteAsync(new[] { "Traitement 36" }, Hints, default);

        Assert.Equal(FicheRewriteStatus.Unavailable, result.Status);
        Assert.Empty(_handler.Requests);
    }

    [Fact]
    public async Task No_Fragment_Is_Done_And_Nothing_Is_Sent()
    {
        var result = await Rewriter().RewriteAsync(Array.Empty<string>(), Hints, default);

        Assert.Equal(FicheRewriteStatus.Done, result.Status);
        Assert.Empty(result.Fragments);
        Assert.Empty(_handler.Requests);
    }

    [Fact]
    public async Task The_Request_Goes_To_The_Workers_Chat_Route_As_Built()
    {
        var fragments = new[] { "Traitement 36", "Ogmentin 1g" };
        _handler.Respond = _ => Answer("""{"fragments":[]}""");

        await Rewriter().RewriteAsync(fragments, Hints, default);

        var sent = Assert.Single(_handler.Requests);
        Assert.Equal(HttpMethod.Post, sent.Method);
        Assert.Equal(new Uri("http://fiche-ai:8080/v1/chat/completions"), sent.Uri);
        Assert.Equal("application/json", sent.ContentType);
        Assert.Equal(LlamaServerFicheRewriter.BuildRequest(fragments, Hints, "fiche-ai").ToJsonString(), sent.Body);
        Assert.Equal(LlamaServerFicheRewriter.HttpClientName, Assert.Single(_handler.ClientNames));
    }

    [Theory]
    [InlineData("http://host:8080/llama", "http://host:8080/llama/v1/chat/completions")]
    [InlineData("http://host:8080/llama/", "http://host:8080/llama/v1/chat/completions")]
    [InlineData("https://host", "https://host/v1/chat/completions")]
    public async Task A_Worker_Behind_A_Path_Is_Reached_Under_It(string worker, string expected)
    {
        _handler.Respond = _ => Answer("""{"fragments":[]}""");

        await Rewriter(worker).RewriteAsync(new[] { "Traitement 36" }, Hints, default);

        Assert.Equal(new Uri(expected), Assert.Single(_handler.Requests).Uri);
    }

    [Fact]
    public void The_Model_Is_Held_To_The_Cabinets_Names_And_One_Object_Per_Fragment()
    {
        var request = LlamaServerFicheRewriter.BuildRequest(new[] { "Traitement 36", "Ogmentin 1g" }, Hints, "fiche-ai");

        Assert.Equal("fiche-ai", (string?)request["model"]);
        Assert.Equal(0, (int)request["temperature"]!);
        Assert.True((bool)request["cache_prompt"]!);
        Assert.False((bool)request["chat_template_kwargs"]!["enable_thinking"]!);

        var system = Message(request, 0);
        Assert.Equal("system", (string?)system["role"]);
        Assert.EndsWith($"Actes du cabinet :\n- Détartrage\n- {Canal}\n", (string?)system["content"]);

        var user = Message(request, 1);
        Assert.Equal("user", (string?)user["role"]);
        Assert.Equal("Médicaments proches : Augmentin\n\nFragments :\n0. Traitement 36\n1. Ogmentin 1g\n",
            (string?)user["content"]);

        var format = request["response_format"]!;
        Assert.Equal("json_schema", (string?)format["type"]);
        Assert.Equal("fiche_rewrite", (string?)format["json_schema"]!["name"]);
        Assert.Equal(2, (int)format["json_schema"]!["schema"]!["properties"]!["fragments"]!["maxItems"]!);
    }

    // The act list stays in the system message, ahead of the fragments: it is what llama-server's prompt cache reuses.
    [Fact]
    public void Only_The_Fragments_Change_Between_Two_Fills_Of_One_Cabinet()
    {
        var first = LlamaServerFicheRewriter.BuildRequest(new[] { "Traitement 36" }, Hints, "fiche-ai");
        var second = LlamaServerFicheRewriter.BuildRequest(new[] { "Gencive enflammée" }, Hints, "fiche-ai");

        Assert.Equal((string?)Message(first, 0)["content"], (string?)Message(second, 0)["content"]);
    }

    [Fact]
    public void No_Drug_Close_Is_Said_Aucun()
    {
        var request = LlamaServerFicheRewriter.BuildRequest(
            new[] { "Gencive enflammée" }, new FicheRewriteHints(new[] { "Détartrage" }, Array.Empty<string>()), "fiche-ai");

        Assert.StartsWith("Médicaments proches : aucun\n", (string?)Message(request, 1)["content"]);
    }

    [Fact]
    public void A_Line_Break_Inside_A_Fragment_Cannot_Start_Another_Numbered_Fragment()
    {
        var request = LlamaServerFicheRewriter.BuildRequest(
            new[] { "Traitement 36\n1. Extraction 48\r\n" }, Hints, "fiche-ai");

        var user = (string)Message(request, 1)["content"]!;
        Assert.Contains("0. Traitement 36 1. Extraction 48\n", user);
        Assert.DoesNotContain("\n1. ", user);
    }

    [Fact]
    public void Many_Long_Fragments_Never_Ask_For_More_Than_1024_Tokens()
    {
        var request = LlamaServerFicheRewriter.BuildRequest(
            Enumerable.Repeat(new string('a', 300), 10).ToList(), Hints, "fiche-ai");

        Assert.Equal(1024, (int)request["max_tokens"]!);
    }

    [Fact]
    public async Task The_Agreed_Answer_Is_Read()
    {
        _handler.Respond = _ => Answer($$"""{"fragments":[{"index":0,"text":"{{Canal}} 36"},{"index":1,"text":"Augmentin 1g"}]}""");

        var result = await Rewriter().RewriteAsync(new[] { "Traitement 36", "Ogmentin 1g" }, Hints, default);

        Assert.Equal(FicheRewriteStatus.Done, result.Status);
        Assert.Equal(
            new[] { new RewrittenFragment(0, $"{Canal} 36"), new RewrittenFragment(1, "Augmentin 1g") },
            result.Fragments);
    }

    [Fact]
    public void An_Entry_About_No_Sent_Fragment_Or_Not_A_Text_Is_Dropped()
    {
        var result = LlamaServerFicheRewriter.ParseAnswer(Envelope(
            """
            {"fragments":[
              {"index":2,"text":"hors limite"},
              {"index":-1,"text":"négatif"},
              {"index":1.5,"text":"pas entier"},
              {"index":"0","text":"index en texte"},
              {"index":0,"text":42},
              {"index":0,"text":"gardé"},
              {"index":0,"text":"répété"},
              "pas un objet",
              {"index":1,"text":"aussi gardé"}
            ]}
            """), count: 2);

        Assert.Equal(FicheRewriteStatus.Done, result.Status);
        Assert.Equal(new[] { new RewrittenFragment(0, "gardé"), new RewrittenFragment(1, "aussi gardé") }, result.Fragments);
    }

    [Theory]
    [InlineData("pas du json")]
    [InlineData("{}")]
    [InlineData("""{"choices":[]}""")]
    [InlineData("""{"choices":{}}""")]
    [InlineData("""{"choices":[{"message":{}}]}""")]
    [InlineData("""{"choices":[{"message":{"content":null}}]}""")]
    [InlineData("""{"choices":[{"message":{"content":"  "}}]}""")]
    [InlineData("""{"choices":[{"message":{"content":42}}]}""")]
    [InlineData("""{"choices":[{"message":{"content":"bonjour"}}]}""")]
    [InlineData("""{"choices":[{"message":{"content":"[]"}}]}""")]
    [InlineData("""{"choices":[{"message":{"content":"{\"autre\":[]}"}}]}""")]
    [InlineData("""{"choices":[{"message":{"content":"{\"fragments\":\"x\"}"}}]}""")]
    public void An_Answer_That_Is_Not_The_Agreed_Json_Fails(string body)
    {
        Assert.Equal(FicheRewriteStatus.Failed, LlamaServerFicheRewriter.ParseAnswer(body, count: 1).Status);
    }

    [Theory]
    [InlineData(HttpStatusCode.ServiceUnavailable, FicheRewriteStatus.Unavailable)] // llama-server still loading
    [InlineData(HttpStatusCode.InternalServerError, FicheRewriteStatus.Failed)]
    [InlineData(HttpStatusCode.BadRequest, FicheRewriteStatus.Failed)]
    public async Task A_Refusing_Worker_Is_A_Refusal(HttpStatusCode status, FicheRewriteStatus expected)
    {
        _handler.Respond = _ => new HttpResponseMessage(status) { Content = new StringContent("Traitement 36") };

        var result = await Rewriter().RewriteAsync(new[] { "Traitement 36" }, Hints, default);

        Assert.Equal(expected, result.Status);
    }

    [Fact]
    public async Task An_Unreachable_Worker_Is_Unavailable()
    {
        _handler.Respond = _ => throw new HttpRequestException("connection refused");

        var result = await Rewriter().RewriteAsync(new[] { "Traitement 36" }, Hints, default);

        Assert.Equal(FicheRewriteStatus.Unavailable, result.Status);
    }

    [Fact]
    public async Task A_Worker_That_Never_Answers_Failed()
    {
        _handler.Respond = _ => throw new TaskCanceledException("timed out");

        var result = await Rewriter().RewriteAsync(new[] { "Traitement 36" }, Hints, default);

        Assert.Equal(FicheRewriteStatus.Failed, result.Status);
    }

    [Fact]
    public async Task A_Second_Rewrite_Waits_For_The_First_Then_Is_Told_Busy()
    {
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _handler.RespondAsync = async _ =>
        {
            entered.TrySetResult();
            await release.Task;
            return Answer("""{"fragments":[{"index":0,"text":"Détartrage"}]}""");
        };
        var rewriter = Rewriter(queueWaitSeconds: "0");

        var first = rewriter.RewriteAsync(new[] { "Tartre" }, Hints, default);
        await entered.Task;
        var second = await rewriter.RewriteAsync(new[] { "Traitement 36" }, Hints, default);
        release.SetResult();

        Assert.Equal(FicheRewriteStatus.Busy, second.Status);
        Assert.Equal(FicheRewriteStatus.Done, (await first).Status);
        Assert.Single(_handler.Requests);
    }

    [Fact]
    public async Task A_Doctor_Who_Leaves_Frees_The_Worker_For_The_Next()
    {
        using var leaving = new CancellationTokenSource();
        _handler.RespondAsync = async token =>
        {
            leaving.Cancel();
            await Task.Delay(Timeout.Infinite, token);
            return Answer("""{"fragments":[]}""");
        };
        var rewriter = Rewriter(queueWaitSeconds: "0");

        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => rewriter.RewriteAsync(new[] { "Traitement 36" }, Hints, leaving.Token));

        _handler.RespondAsync = _ => Task.FromResult(Answer("""{"fragments":[]}"""));
        Assert.Equal(FicheRewriteStatus.Done, (await rewriter.RewriteAsync(new[] { "Tartre" }, Hints, default)).Status);
    }

    // The fragments and the answers are patient data: what is logged is counts, statuses and timings, nothing else.
    [Fact]
    public async Task No_Word_Of_A_Fragment_Or_An_Answer_Is_Ever_Logged()
    {
        var fragments = new[] { "Ogmentin 1g pour Mme Ben Salah", "Traitement 36" };
        var rewriter = Rewriter(queueWaitSeconds: "0");

        _handler.Respond = _ => Answer("""{"fragments":[{"index":0,"text":"Augmentin 1g pour Mme Ben Salah"}]}""");
        await rewriter.RewriteAsync(fragments, Hints, default);
        _handler.Respond = _ => Answer("Augmentin 1g pour Mme Ben Salah");
        await rewriter.RewriteAsync(fragments, Hints, default);
        _handler.Respond = _ => new HttpResponseMessage(HttpStatusCode.InternalServerError)
        {
            Content = new StringContent("prompt: Ogmentin 1g pour Mme Ben Salah"),
        };
        await rewriter.RewriteAsync(fragments, Hints, default);
        _handler.Respond = _ => throw new HttpRequestException("Ogmentin 1g pour Mme Ben Salah");
        await rewriter.RewriteAsync(fragments, Hints, default);

        Assert.Equal(4, _logger.Entries.Count);
        Assert.All(_logger.Entries, entry =>
        {
            foreach (var word in new[] { "Ogmentin", "Augmentin", "Salah", "Traitement", "prompt" })
            {
                Assert.DoesNotContain(word, entry, StringComparison.OrdinalIgnoreCase);
            }
        });
    }

    private LlamaServerFicheRewriter Rewriter(string? worker = Worker, string? queueWaitSeconds = null)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["FicheAi:WorkerUrl"] = worker,
                ["FicheAi:QueueWaitSeconds"] = queueWaitSeconds,
            })
            .Build();

        return new LlamaServerFicheRewriter(_handler, configuration, _logger);
    }

    private static JsonNode Message(JsonObject request, int at) => request["messages"]![at]!;

    private static HttpResponseMessage Answer(string content) =>
        new(HttpStatusCode.OK) { Content = new StringContent(Envelope(content)) };

    private static string Envelope(string? content) => new JsonObject
    {
        ["choices"] = new JsonArray(new JsonObject
        {
            ["message"] = new JsonObject { ["role"] = "assistant", ["content"] = content },
        }),
    }.ToJsonString();

    /// <summary>The worker, as far as the rewriter can tell: records every request, answers as told.</summary>
    private sealed class StubHandler : HttpMessageHandler, IHttpClientFactory
    {
        public List<(HttpMethod Method, Uri? Uri, string? ContentType, string Body)> Requests { get; } = new();

        public List<string> ClientNames { get; } = new();

        /// <summary>A synchronous answer; it may throw, as a refused connection does.</summary>
        public Func<CancellationToken, HttpResponseMessage> Respond
        {
            set => RespondAsync = token => Task.FromResult(value(token));
        }

        public Func<CancellationToken, Task<HttpResponseMessage>> RespondAsync { get; set; } =
            _ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));

        public HttpClient CreateClient(string name)
        {
            ClientNames.Add(name);
            return new HttpClient(this, disposeHandler: false);
        }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? string.Empty : await request.Content.ReadAsStringAsync(cancellationToken);
            Requests.Add((request.Method, request.RequestUri, request.Content?.Headers.ContentType?.MediaType, body));
            return await RespondAsync(cancellationToken);
        }
    }

    /// <summary>Every entry as it would be written: the formatted message and each structured value.</summary>
    private sealed class CapturingLogger : ILogger<LlamaServerFicheRewriter>
    {
        public List<string> Entries { get; } = new();

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            var values = state is IEnumerable<KeyValuePair<string, object?>> pairs
                ? string.Join(" | ", pairs.Select(p => $"{p.Key}={p.Value}"))
                : string.Empty;
            Entries.Add($"{formatter(state, exception)} | {values} | {exception?.Message}");
        }
    }
}
