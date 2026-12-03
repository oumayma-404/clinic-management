using ClinicManagement.Infrastructure.Services.FicheAi;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// [fiche-from-text] The <c>FicheAi</c> section is parsed by hand: a typo costs the suggestions, never the API's
/// startup, and an unset worker means « no suggestions here », which is the LAN install's ordinary state.
/// </summary>
public class FicheAiConfigTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("fiche-ai:8080")]
    [InlineData("ftp://fiche-ai")]
    [InlineData("/v1/chat/completions")]
    public void An_Address_That_Is_Not_An_Http_Worker_Means_No_Worker(string? value)
    {
        Assert.Null(FicheAiConfig.WorkerUrl(Config(("WorkerUrl", value))));
    }

    [Theory]
    [InlineData("http://fiche-ai:8080", "http://fiche-ai:8080/")]
    [InlineData("http://host/llama", "http://host/llama/")]
    [InlineData("http://host/llama/", "http://host/llama/")]
    [InlineData("https://host/llama?x=1", "https://host/llama/")]
    public void A_Worker_Address_Ends_With_A_Slash(string value, string expected)
    {
        Assert.Equal(new Uri(expected), FicheAiConfig.WorkerUrl(Config(("WorkerUrl", value))));
    }

    [Theory]
    [InlineData(null, 120)]
    [InlineData("30", 30)]
    [InlineData("4", 120)]
    [InlineData("601", 120)]
    [InlineData("deux minutes", 120)]
    public void The_Rewrite_Timeout_Falls_Back_To_Two_Minutes(string? value, int seconds)
    {
        Assert.Equal(TimeSpan.FromSeconds(seconds), FicheAiConfig.Timeout(Config(("TimeoutSeconds", value))));
    }

    [Theory]
    [InlineData(null, 30)]
    [InlineData("0", 0)]
    [InlineData("300", 300)]
    [InlineData("-1", 30)]
    [InlineData("301", 30)]
    [InlineData("x", 30)]
    public void The_Queue_Wait_Falls_Back_To_Half_A_Minute(string? value, int seconds)
    {
        Assert.Equal(TimeSpan.FromSeconds(seconds), FicheAiConfig.QueueWait(Config(("QueueWaitSeconds", value))));
    }

    [Theory]
    [InlineData(null, "fiche-ai")]
    [InlineData("   ", "fiche-ai")]
    [InlineData("  qwen3-4b  ", "qwen3-4b")]
    public void The_Model_Name_Is_Trimmed_Or_The_Default(string? value, string expected)
    {
        Assert.Equal(expected, FicheAiConfig.Model(Config(("Model", value))));
    }

    private static IConfiguration Config((string Key, string? Value) setting) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { [$"FicheAi:{setting.Key}"] = setting.Value })
            .Build();
}
