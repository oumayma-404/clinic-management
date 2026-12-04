using System.Net.Http.Headers;
using System.Text.Json;
using ClinicManagement.Application.Common.Interfaces;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Infrastructure.Services.Speech;

/// <summary>
/// Talks to whisper.cpp's <c>whisper-server</c> — the speech worker this deployment runs beside the API
/// (<c>deploy/speech/</c>), on the internal network, with a free model from Hugging Face. Nothing leaves the
/// deployment: no outside company hears a patient's dentist (owner's decision, 2026-11-18).
///
/// <para>The worker transcodes webm/ogg/mp4 itself (<c>--convert</c>, ffmpeg in its image), so the API sends the
/// browser's bytes as they were recorded.</para>
/// </summary>
public sealed class WhisperServerTranscriber : ISpeechTranscriber
{
    public const string HttpClientName = "speech-worker";

    private readonly IHttpClientFactory _httpClients;
    private readonly IConfiguration _configuration;
    private readonly ILogger<WhisperServerTranscriber> _logger;

    public WhisperServerTranscriber(
        IHttpClientFactory httpClients, IConfiguration configuration, ILogger<WhisperServerTranscriber> logger)
    {
        _httpClients = httpClients;
        _configuration = configuration;
        _logger = logger;
    }

    public async Task<string> TranscribeAsync(
        Stream audio, string fileName, string contentType, string? vocabulary, CancellationToken cancellationToken)
    {
        var worker = DictationConfig.WorkerUrl(_configuration)
            ?? throw new SpeechWorkerException("No speech worker is configured (Dictation:WorkerUrl).");

        using var form = new MultipartFormDataContent();
        var file = new StreamContent(audio);
        file.Headers.ContentType = MediaTypeHeaderValue.Parse(contentType);
        form.Add(file, "file", fileName);
        form.Add(new StringContent("json"), "response_format");
        form.Add(new StringContent("0.0"), "temperature");
        form.Add(new StringContent(DictationConfig.Language(_configuration)), "language");
        var prompt = DictationConfig.Prompt(_configuration, vocabulary);
        if (prompt.Length > 0) form.Add(new StringContent(prompt), "prompt");

        var client = _httpClients.CreateClient(HttpClientName);
        client.Timeout = DictationConfig.Timeout(_configuration);

        HttpResponseMessage response;
        try
        {
            response = await client.PostAsync(new Uri(worker, DictationConfig.InferencePath(_configuration)), form, cancellationToken);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new SpeechWorkerException("The speech worker could not be reached.", ex);
        }

        using (response)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                // The status only: the worker's body may quote the audio's file name, and logs carry no patient data.
                _logger.LogWarning("The speech worker answered {Status}", (int)response.StatusCode);
                throw new SpeechWorkerException($"The speech worker answered {(int)response.StatusCode}.");
            }

            try
            {
                using var json = JsonDocument.Parse(body);
                if (json.RootElement.TryGetProperty("error", out _))
                    throw new SpeechWorkerException("The speech worker reported an error.");
                return json.RootElement.TryGetProperty("text", out var text) ? text.GetString() ?? string.Empty : string.Empty;
            }
            catch (JsonException ex)
            {
                throw new SpeechWorkerException("The speech worker's answer was not JSON.", ex);
            }
        }
    }
}
