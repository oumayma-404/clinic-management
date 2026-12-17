using Microsoft.Extensions.Configuration;

namespace ClinicManagement.Infrastructure.Services.FicheAi;

/// <summary>
/// The <c>FicheAi</c> section: where this deployment's own llama.cpp worker listens (<c>deploy/fiche-ai/</c>), and
/// how long to wait for it.
///
/// <para>⚠️ <b>An unset <c>WorkerUrl</c> means « no suggestions on this installation »</b>, not an error: the LAN
/// install runs no worker, and the fill then simply has no second reading. Every value is parsed by hand — a typo here
/// must cost the suggestions, never the API's startup.</para>
/// <para>⚠️ The address must be the deployment's OWN worker: the fragments sent there are patient data.</para>
/// </summary>
public static class FicheAiConfig
{
    public const string Section = "FicheAi";

    /// <summary>Ends with « / », so <c>v1/…</c> and <c>health</c> resolve under a path too, never beside it.</summary>
    public static Uri? WorkerUrl(IConfiguration configuration) =>
        Uri.TryCreate(configuration[$"{Section}:WorkerUrl"], UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            ? uri.AbsolutePath.EndsWith('/') ? uri : new Uri(uri.GetLeftPart(UriPartial.Path) + "/")
            : null;

    /// <summary>One rewrite, prompt included. Two processor cores read a cold prompt slowly; past this it has failed.</summary>
    public static TimeSpan Timeout(IConfiguration configuration) =>
        int.TryParse(configuration[$"{Section}:TimeoutSeconds"], out var seconds) && seconds is >= 5 and <= 600
            ? TimeSpan.FromSeconds(seconds)
            : TimeSpan.FromSeconds(120);

    /// <summary>How long a rewrite waits for the one before it: the worker reads one at a time.</summary>
    public static TimeSpan QueueWait(IConfiguration configuration) =>
        int.TryParse(configuration[$"{Section}:QueueWaitSeconds"], out var seconds) && seconds is >= 0 and <= 300
            ? TimeSpan.FromSeconds(seconds)
            : TimeSpan.FromSeconds(30);

    /// <summary>The name sent in the request. llama-server serves the one model it loaded, whatever this says.</summary>
    public static string Model(IConfiguration configuration) =>
        configuration[$"{Section}:Model"] is { } model && !string.IsNullOrWhiteSpace(model) ? model.Trim() : "fiche-ai";
}
