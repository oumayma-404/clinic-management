using System.Text.Json;
using System.Text.Json.Serialization;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.EntityFrameworkCore.ChangeTracking;

namespace ClinicManagement.Infrastructure.Persistence;

/// <summary><c>DentalRecordAct.Endo</c>'s JSON: camelCase, read case-insensitively, enums BY NAME — never change any of the three.</summary>
public static class EndoJson
{
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter() },
    };

    public static string Serialize(EndoRecord value) => JsonSerializer.Serialize(value, Options);

    public static EndoRecord? Deserialize(string value) =>
        string.IsNullOrWhiteSpace(value) ? null : JsonSerializer.Deserialize<EndoRecord>(value, Options);

    // Compared through the JSON: a record's list members compare by reference, so `==` would never see an edit.
    public static readonly ValueComparer<EndoRecord?> Comparer = new(
        (a, b) => a == null ? b == null : b != null && Serialize(a) == Serialize(b),
        v => v == null ? 0 : Serialize(v).GetHashCode(),
        v => v);
}
