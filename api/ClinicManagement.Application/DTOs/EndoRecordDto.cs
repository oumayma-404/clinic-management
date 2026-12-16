namespace ClinicManagement.Application.DTOs;

/// <summary>An act's endodontic record on the wire, read and sent alike; enum members travel by name (features/endo-canal-record).</summary>
public class EndoRecordDto
{
    public List<EndoToothDto> Teeth { get; set; } = new();
    public EndoSessionDto? Session { get; set; }
}

/// <summary>One tooth: diagnosis, tests, canals.</summary>
public class EndoToothDto
{
    public int Tooth { get; set; }
    public string? Pulp { get; set; }
    public string? Apical { get; set; }
    public EndoTestsDto? Tests { get; set; }
    public List<EndoCanalDto> Canals { get; set; } = new();
}

/// <summary>Pulp tests; null = not done.</summary>
public class EndoTestsDto
{
    public string? Cold { get; set; }
    public bool? Percussion { get; set; }
    public bool? Palpation { get; set; }
}

/// <summary>One canal line.</summary>
public class EndoCanalDto
{
    public string Name { get; set; } = string.Empty;
    public decimal? WorkingLengthMm { get; set; }
    public string? ReferencePoint { get; set; }
    public int? MasterFileIso { get; set; }
    public int? TaperPercent { get; set; }
    public int? MasterConeIso { get; set; }
    public string State { get; set; } = string.Empty;
}

/// <summary>What the séance did.</summary>
public class EndoSessionDto
{
    public bool? RubberDam { get; set; }
    public List<string> Irrigants { get; set; } = new();
    public string? Medication { get; set; }
    public bool? TemporaryFilling { get; set; }
    public string? Obturation { get; set; }
    public string? Sealer { get; set; }
    public List<string> Incidents { get; set; } = new();
}
