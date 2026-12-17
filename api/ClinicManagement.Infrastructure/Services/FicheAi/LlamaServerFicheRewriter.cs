using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ClinicManagement.Application.Common.Interfaces;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Infrastructure.Services.FicheAi;

/// <summary>
/// Talks to llama.cpp's <c>llama-server</c> — the model this deployment runs beside the API (<c>deploy/fiche-ai/</c>),
/// on the internal network, with a free model from Hugging Face. Nothing leaves the deployment (owner's decision,
/// 2026-12-03: hosted by us, free, no subscription).
///
/// <para>⚠️ <b>The model only RENAMES.</b> It is told to write the cabinet's act names and the drug names it is shown,
/// and to copy every other word as it is. It returns text, never a field: the reader reads that text and
/// <c>FicheSuggestionCheck</c> keeps nothing the doctor did not write.</para>
/// <para>⚠️ <b>Never logs a fragment, a prompt or an answer</b> — counts, statuses and timings only. The worker runs
/// without <c>-v</c> for the same reason.</para>
/// <para>⚠️ <b>One rewrite at a time</b>: the worker has two processor cores, and two prompts read in parallel are both
/// slower than two in a row. A second doctor waits up to <c>FicheAi:QueueWaitSeconds</c>, then is told it is busy.</para>
/// </summary>
public sealed class LlamaServerFicheRewriter : IFicheTextRewriter, IDisposable
{
    public const string HttpClientName = "fiche-ai";

    /// <summary>The longest text a rewrite may hold: a fragment is at most 300 characters, an expanded one a little more.</summary>
    private const int MaxRewriteLength = 600;

    private const string Instructions =
        """
        Tu aides à remplir une fiche de soins dentaires. Le dentiste a écrit vite, et un lecteur automatique n'a pas compris certains fragments. Réécris chaque fragment pour que le lecteur le comprenne.

        Ce que tu fais :
        - Un soin fait aujourd'hui, écrit avec d'autres mots : remplace ces mots par le nom EXACT de l'acte dans la liste « Actes du cabinet », suivi des numéros de dents et des faces du fragment.
        - Un médicament mal écrit ou abrégé : remplace-le par son nom EXACT dans « Médicaments proches », et garde la dose et la posologie.

        Règles :
        1. Recopie tels quels les numéros de dents, les faces, les doses, les durées et les autres mots.
        2. N'ajoute rien qui n'est pas dans le fragment : aucune dent, aucun acte, aucun médicament, aucune dose.
        3. Une douleur, un symptôme, un diagnostic ou un projet n'est pas un acte : recopie-le sans le changer.
        4. Si deux actes de la liste conviennent, ou si aucun ne convient, recopie le fragment sans le changer.
        5. « Enlevé » ou « retiré » ne veut dire extraction que si c'est la dent qui est enlevée : du tartre, un fil ou un pansement enlevé n'est pas une extraction.

        Exemples :
        - « plombage refait sur la 16 » → « Soin de carie / obturation 16 »
        - « tartre enlevé » → « Détartrage »
        - « pansement enlevé sur la 36 » → « pansement enlevé sur la 36 »
        - « Ogmentin 1g 2 fois par jour » (Médicaments proches : Augmentin) → « Augmentin 1g 2 fois par jour »
        - « gencive enflammée » → « gencive enflammée »
        - « compo 46 face occlusale, carie sur la 47 » → « Soin de carie / obturation 46 face occlusale, carie sur la 47 »

        Réponds uniquement en JSON : {"fragments":[{"index":0,"text":"…"}]}, un objet par fragment, avec son numéro.
        """;

    private readonly IHttpClientFactory _httpClients;
    private readonly IConfiguration _configuration;
    private readonly ILogger<LlamaServerFicheRewriter> _logger;
    private readonly SemaphoreSlim _oneAtATime = new(1, 1);

    public LlamaServerFicheRewriter(
        IHttpClientFactory httpClients, IConfiguration configuration, ILogger<LlamaServerFicheRewriter> logger)
    {
        _httpClients = httpClients;
        _configuration = configuration;
        _logger = logger;
    }

    public async Task<FicheRewrite> RewriteAsync(
        IReadOnlyList<string> fragments, FicheRewriteHints hints, CancellationToken cancellationToken)
    {
        var worker = FicheAiConfig.WorkerUrl(_configuration);
        if (worker is null)
        {
            return FicheRewrite.Refused(FicheRewriteStatus.Unavailable);
        }

        if (fragments.Count == 0)
        {
            return new FicheRewrite(FicheRewriteStatus.Done, Array.Empty<RewrittenFragment>());
        }

        if (!await _oneAtATime.WaitAsync(FicheAiConfig.QueueWait(_configuration), cancellationToken))
        {
            _logger.LogInformation("Fiche AI: busy, a request gave up waiting");
            return FicheRewrite.Refused(FicheRewriteStatus.Busy);
        }

        try
        {
            return await SendAsync(worker, fragments, hints, cancellationToken);
        }
        finally
        {
            _oneAtATime.Release();
        }
    }

    private async Task<FicheRewrite> SendAsync(
        Uri worker, IReadOnlyList<string> fragments, FicheRewriteHints hints, CancellationToken cancellationToken)
    {
        var client = _httpClients.CreateClient(HttpClientName);
        var timeout = FicheAiConfig.Timeout(_configuration);
        client.Timeout = timeout;

        using var content = new StringContent(
            BuildRequest(fragments, hints, FicheAiConfig.Model(_configuration)).ToJsonString(),
            Encoding.UTF8,
            "application/json");

        var watch = Stopwatch.StartNew();
        HttpResponseMessage response;
        try
        {
            response = await client.PostAsync(new Uri(worker, "v1/chat/completions"), content, cancellationToken);
        }
        catch (HttpRequestException) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning("Fiche AI: the worker could not be reached");
            return FicheRewrite.Refused(FicheRewriteStatus.Unavailable);
        }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning("Fiche AI: no answer within {Seconds} s", (int)timeout.TotalSeconds);
            return FicheRewrite.Refused(FicheRewriteStatus.Failed);
        }

        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                // The status only: the worker's body may quote the prompt.
                _logger.LogWarning("Fiche AI: the worker answered {Status}", (int)response.StatusCode);
                return FicheRewrite.Refused((int)response.StatusCode == 503
                    ? FicheRewriteStatus.Unavailable
                    : FicheRewriteStatus.Failed);
            }

            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            var rewrite = ParseAnswer(body, fragments.Count);
            if (rewrite.Status == FicheRewriteStatus.Done)
            {
                _logger.LogInformation("Fiche AI: {Fragments} fragments rewritten in {ElapsedMs} ms",
                    rewrite.Fragments.Count, watch.ElapsedMilliseconds);
            }
            else
            {
                _logger.LogWarning("Fiche AI: the answer was not the agreed JSON");
            }

            return rewrite;
        }
    }

    /// <summary>
    /// The chat request. The instructions come first and the act list after them, both in the system message, so
    /// llama-server reuses the prompt it already read for the cabinet's next fill (<c>cache_prompt</c>); only the
    /// fragments change.
    /// </summary>
    public static JsonObject BuildRequest(IReadOnlyList<string> fragments, FicheRewriteHints hints, string model)
    {
        var system = new StringBuilder(Instructions.TrimEnd()).Append("\n\nActes du cabinet :\n");
        foreach (var act in hints.ActNames)
        {
            system.Append("- ").Append(OneLine(act)).Append('\n');
        }

        var user = new StringBuilder("Médicaments proches : ")
            .Append(hints.DrugNames.Count == 0 ? "aucun" : string.Join(" ; ", hints.DrugNames.Select(OneLine)))
            .Append("\n\nFragments :\n");
        for (var i = 0; i < fragments.Count; i++)
        {
            user.Append(i).Append(". ").Append(OneLine(fragments[i])).Append('\n');
        }

        return new JsonObject
        {
            ["model"] = model,
            ["messages"] = new JsonArray(
                new JsonObject { ["role"] = "system", ["content"] = system.ToString() },
                new JsonObject { ["role"] = "user", ["content"] = user.ToString() }),
            ["temperature"] = 0,
            ["max_tokens"] = MaxTokens(fragments),
            ["cache_prompt"] = true,
            ["chat_template_kwargs"] = new JsonObject { ["enable_thinking"] = false },
            ["response_format"] = new JsonObject
            {
                ["type"] = "json_schema",
                ["json_schema"] = new JsonObject { ["name"] = "fiche_rewrite", ["schema"] = Schema(fragments.Count) },
            },
        };
    }

    /// <summary>The fragments' JSON, generously: a French word is about two tokens, and every object costs a dozen.</summary>
    private static int MaxTokens(IReadOnlyList<string> fragments) =>
        Math.Min(1024, 48 + fragments.Sum(f => f.Length / 2 + 24));

    /// <summary>The grammar llama-server holds the model to: one object per fragment, an index and a text.</summary>
    private static JsonObject Schema(int count) => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject
        {
            ["fragments"] = new JsonObject
            {
                ["type"] = "array",
                ["maxItems"] = count,
                ["items"] = new JsonObject
                {
                    ["type"] = "object",
                    ["properties"] = new JsonObject
                    {
                        ["index"] = new JsonObject { ["type"] = "integer" },
                        ["text"] = new JsonObject { ["type"] = "string", ["maxLength"] = MaxRewriteLength },
                    },
                    ["required"] = new JsonArray("index", "text"),
                    ["additionalProperties"] = false,
                },
            },
        },
        ["required"] = new JsonArray("fragments"),
        ["additionalProperties"] = false,
    };

    /// <summary>
    /// <c>choices[0].message.content</c>, read as the agreed JSON. An index outside the request, a repeated one or a
    /// text that is not a string is dropped; anything that is not the agreed shape at all is a failure.
    /// </summary>
    public static FicheRewrite ParseAnswer(string body, int count)
    {
        try
        {
            using var envelope = JsonDocument.Parse(body);
            var message = envelope.RootElement.GetProperty("choices")[0].GetProperty("message");
            var text = message.GetProperty("content").GetString();
            if (string.IsNullOrWhiteSpace(text))
            {
                return FicheRewrite.Refused(FicheRewriteStatus.Failed);
            }

            using var answer = JsonDocument.Parse(text);
            var rewritten = new List<RewrittenFragment>();
            foreach (var item in answer.RootElement.GetProperty("fragments").EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Object
                    && item.TryGetProperty("index", out var index) && index.ValueKind == JsonValueKind.Number
                    && index.TryGetInt32(out var at) && at >= 0 && at < count
                    && item.TryGetProperty("text", out var value) && value.ValueKind == JsonValueKind.String
                    && rewritten.All(r => r.Index != at))
                {
                    rewritten.Add(new RewrittenFragment(at, value.GetString() ?? string.Empty));
                }
            }

            return new FicheRewrite(FicheRewriteStatus.Done, rewritten);
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException
                                       or IndexOutOfRangeException)
        {
            return FicheRewrite.Refused(FicheRewriteStatus.Failed);
        }
    }

    /// <summary>A line break inside a fragment would read as the next numbered fragment.</summary>
    private static string OneLine(string value) =>
        string.Join(' ', value.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));

    public void Dispose() => _oneAtATime.Dispose();
}
