using System.Text.Json;

namespace ClinicManagement.Application.Features.Documents;

/// <summary>
/// The write-time gate for a <c>bulletin-cnam</c>, shared by the create and update handlers.
/// </summary>
/// <remarks>
/// Only two refusals: unreadable content, and a bulletin with no act. The patient's CNAM identity and the
/// practitioner's code are filled by hand on the paper when absent (owner, 2026-12-09), so they block nothing.
/// </remarks>
public static class BulletinCnamValidation
{
    // ContentJson key, as written by the editor's buildBulletinContent and read by CnamBs1BulletinRenderer.
    private const string KeyActs = "acts";

    /// <summary><c>null</c> when the bulletin can be saved, otherwise one French message.</summary>
    public static string? Validate(string? contentJson)
    {
        var content = ParseContent(contentJson);
        if (content == null)
        {
            return "Le contenu du bulletin de soins est illisible. Rouvrez le bulletin et enregistrez-le à nouveau.";
        }

        return CountActs(Get(content, KeyActs)) == 0
            ? "Bulletin de soins incomplet : le bulletin ne porte aucun acte."
            : null;
    }

    // The acts ride as a JSON *string* inside ContentJson; a malformed payload counts as zero acts, never a throw.
    private static int CountActs(string? actsJson)
    {
        if (string.IsNullOrWhiteSpace(actsJson))
        {
            return 0;
        }

        try
        {
            using var parsed = JsonDocument.Parse(actsJson);
            return parsed.RootElement.ValueKind == JsonValueKind.Array
                ? parsed.RootElement.GetArrayLength()
                : 0;
        }
        catch (JsonException)
        {
            return 0;
        }
    }

    private static Dictionary<string, string?>? ParseContent(string? contentJson)
    {
        if (string.IsNullOrWhiteSpace(contentJson))
        {
            // Empty content is a bulletin with nothing filled in, not « illisible ».
            return new Dictionary<string, string?>(StringComparer.Ordinal);
        }

        try
        {
            using var parsed = JsonDocument.Parse(contentJson);
            if (parsed.RootElement.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            var values = new Dictionary<string, string?>(StringComparer.Ordinal);
            foreach (var property in parsed.RootElement.EnumerateObject())
            {
                values[property.Name] = property.Value.ValueKind switch
                {
                    JsonValueKind.String => property.Value.GetString(),
                    JsonValueKind.Null or JsonValueKind.Undefined => null,
                    _ => property.Value.GetRawText(),
                };
            }

            return values;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? Get(Dictionary<string, string?> content, string key)
        => content.TryGetValue(key, out var value) ? value?.Trim() : null;
}
