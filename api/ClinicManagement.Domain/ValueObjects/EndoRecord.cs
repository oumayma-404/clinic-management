using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.ValueObjects;

/// <summary>An endo act's record: per tooth diagnosis, tests, canals, plus the séance. ⚠️ Compare via JSON, never <c>==</c>.</summary>
public sealed record EndoRecord(IReadOnlyList<EndoTooth> Teeth, EndoSession? Session)
{
    /// <summary>The record trimmed to <paramref name="actTeeth"/> (a foreign tooth is dropped, not refused); null when empty.</summary>
    public EndoRecord? Normalize(IReadOnlyCollection<int> actTeeth)
    {
        var teeth = new List<EndoTooth>();
        foreach (var tooth in Teeth ?? Array.Empty<EndoTooth>())
        {
            if (tooth is null || !actTeeth.Contains(tooth.Tooth) || teeth.Any(t => t.Tooth == tooth.Tooth))
            {
                continue;
            }

            var normalized = tooth.Normalize();
            if (normalized is not null)
            {
                teeth.Add(normalized);
            }
        }

        var session = Session?.Normalize();
        return teeth.Count == 0 && session is null ? null : new EndoRecord(teeth, session);
    }

    /// <summary>The tooth's block, or null when this record says nothing about it.</summary>
    public EndoTooth? ForTooth(int tooth) => Teeth?.FirstOrDefault(t => t.Tooth == tooth);
}

/// <summary>One tooth of an endodontic act.</summary>
public sealed record EndoTooth(
    int Tooth,
    PulpDiagnosis? Pulp,
    ApicalDiagnosis? Apical,
    EndoTests? Tests,
    IReadOnlyList<EndoCanal> Canals)
{
    internal EndoTooth? Normalize()
    {
        var canals = new List<EndoCanal>();
        foreach (var canal in Canals ?? Array.Empty<EndoCanal>())
        {
            var normalized = canal?.Normalize();
            if (normalized is null)
            {
                continue;
            }

            // A name repeated on one tooth keeps its first line: « mv » and « MV » are one canal.
            if (normalized.Name.Length > 0
                && canals.Any(c => string.Equals(c.Name, normalized.Name, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }

            canals.Add(normalized);
        }

        var tests = Tests is { Cold: null, Percussion: null, Palpation: null } ? null : Tests;
        return Pulp is null && Apical is null && tests is null && canals.Count == 0
            ? null
            : new EndoTooth(Tooth, Pulp, Apical, tests, canals);
    }
}

/// <summary>Pulp tests; null = not done.</summary>
public sealed record EndoTests(ColdResponse? Cold, bool? Percussion, bool? Palpation);

/// <summary>One canal: name, working length (mm, one decimal), reference point, final file, master cone, state.</summary>
public sealed record EndoCanal(
    string Name,
    decimal? WorkingLengthMm,
    string? ReferencePoint,
    int? MasterFileIso,
    int? TaperPercent,
    int? MasterConeIso,
    EndoCanalState State)
{
    // A row left wholly blank (« + Ajouter un canal » never filled) is dropped; an unnamed row with data is refused.
    internal EndoCanal? Normalize()
    {
        var name = (Name ?? string.Empty).Trim();
        var reference = string.IsNullOrWhiteSpace(ReferencePoint) ? null : ReferencePoint.Trim();
        if (name.Length == 0 && WorkingLengthMm is null && reference is null
            && MasterFileIso is null && TaperPercent is null && MasterConeIso is null)
        {
            return null;
        }

        return this with
        {
            Name = name,
            WorkingLengthMm = WorkingLengthMm is { } mm ? Math.Round(mm, 1, MidpointRounding.AwayFromZero) : null,
            ReferencePoint = reference,
        };
    }
}

/// <summary>What the séance did, for the whole act.</summary>
public sealed record EndoSession(
    bool? RubberDam,
    IReadOnlyList<Irrigant> Irrigants,
    IntracanalMedication? Medication,
    bool? TemporaryFilling,
    ObturationTechnique? Obturation,
    string? Sealer,
    IReadOnlyList<EndoIncident> Incidents)
{
    internal EndoSession? Normalize()
    {
        var irrigants = (Irrigants ?? Array.Empty<Irrigant>()).Distinct().ToList();
        var incidents = (Incidents ?? Array.Empty<EndoIncident>()).Distinct().ToList();
        var sealer = string.IsNullOrWhiteSpace(Sealer) ? null : Sealer.Trim();

        return RubberDam is null && irrigants.Count == 0 && Medication is null && TemporaryFilling is null
               && Obturation is null && sealer is null && incidents.Count == 0
            ? null
            : new EndoSession(RubberDam, irrigants, Medication, TemporaryFilling, Obturation, sealer, incidents);
    }
}
