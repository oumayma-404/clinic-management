using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.ValueObjects;

namespace ClinicManagement.Application.Features.Patients;

/// <summary>The endo record between wire and domain (features/endo-canal-record), plus the French labels the dossier prints.</summary>
public static class EndoMapping
{
    /// <summary>The wire record as a domain record; an unknown enum name is refused, never guessed.</summary>
    public static Result<EndoRecord?> ToDomain(EndoRecordDto? dto)
    {
        if (dto is null)
        {
            return Result<EndoRecord?>.Success(null);
        }

        try
        {
            var teeth = (dto.Teeth ?? new()).Where(t => t is not null).Select(t => new EndoTooth(
                t.Tooth,
                Parse<PulpDiagnosis>(t.Pulp, $"la pulpe (dent {t.Tooth})"),
                Parse<ApicalDiagnosis>(t.Apical, $"l'apex (dent {t.Tooth})"),
                t.Tests is null
                    ? null
                    : new EndoTests(Parse<ColdResponse>(t.Tests.Cold, $"le test au froid (dent {t.Tooth})"), t.Tests.Percussion, t.Tests.Palpation),
                (t.Canals ?? new()).Where(c => c is not null).Select(c => new EndoCanal(
                    c.Name ?? string.Empty,
                    c.WorkingLengthMm,
                    c.ReferencePoint,
                    c.MasterFileIso,
                    c.TaperPercent,
                    c.MasterConeIso,
                    Parse<EndoCanalState>(c.State, $"l'état du canal {c.Name?.Trim()} (dent {t.Tooth})") ?? EndoCanalState.EnCours))
                    .ToList())).ToList();

            var session = dto.Session is not { } s ? null : new EndoSession(
                s.RubberDam,
                ParseAll<Irrigant>(s.Irrigants, "l'irrigation"),
                Parse<IntracanalMedication>(s.Medication, "la médication"),
                s.TemporaryFilling,
                Parse<ObturationTechnique>(s.Obturation, "l'obturation"),
                s.Sealer,
                ParseAll<EndoIncident>(s.Incidents, "les incidents"));

            return Result<EndoRecord?>.Success(new EndoRecord(teeth, session));
        }
        catch (UnknownEndoValueException ex)
        {
            return Result<EndoRecord?>.Failure($"Valeur inconnue pour {ex.Field} : « {ex.Value} ».");
        }
    }

    /// <summary>The domain record on the wire; null stays null.</summary>
    public static EndoRecordDto? ToDto(EndoRecord? endo) => endo is null ? null : new EndoRecordDto
    {
        Teeth = endo.Teeth.Select(t => new EndoToothDto
        {
            Tooth = t.Tooth,
            Pulp = t.Pulp?.ToString(),
            Apical = t.Apical?.ToString(),
            Tests = t.Tests is null ? null : new EndoTestsDto
            {
                Cold = t.Tests.Cold?.ToString(),
                Percussion = t.Tests.Percussion,
                Palpation = t.Tests.Palpation,
            },
            Canals = t.Canals.Select(c => new EndoCanalDto
            {
                Name = c.Name,
                WorkingLengthMm = c.WorkingLengthMm,
                ReferencePoint = c.ReferencePoint,
                MasterFileIso = c.MasterFileIso,
                TaperPercent = c.TaperPercent,
                MasterConeIso = c.MasterConeIso,
                State = c.State.ToString(),
            }).ToList(),
        }).ToList(),
        Session = endo.Session is not { } s ? null : new EndoSessionDto
        {
            RubberDam = s.RubberDam,
            Irrigants = s.Irrigants.Select(i => i.ToString()).ToList(),
            Medication = s.Medication?.ToString(),
            TemporaryFilling = s.TemporaryFilling,
            Obturation = s.Obturation?.ToString(),
            Sealer = s.Sealer,
            Incidents = s.Incidents.Select(i => i.ToString()).ToList(),
        },
    };

    public static string Label(PulpDiagnosis value) => value switch
    {
        PulpDiagnosis.Normale => "Normale",
        PulpDiagnosis.PulpiteReversible => "Pulpite réversible",
        PulpDiagnosis.PulpiteIrreversibleSymptomatique => "Pulpite irréversible symptomatique",
        PulpDiagnosis.PulpiteIrreversibleAsymptomatique => "Pulpite irréversible asymptomatique",
        PulpDiagnosis.Necrose => "Nécrose",
        PulpDiagnosis.DejaTraitee => "Dent déjà traitée",
        PulpDiagnosis.TraitementCommence => "Traitement déjà commencé",
        _ => value.ToString(),
    };

    public static string Label(ApicalDiagnosis value) => value switch
    {
        ApicalDiagnosis.Normal => "Normal",
        ApicalDiagnosis.ParodontiteApicaleSymptomatique => "Parodontite apicale symptomatique",
        ApicalDiagnosis.ParodontiteApicaleAsymptomatique => "Parodontite apicale asymptomatique",
        ApicalDiagnosis.AbcesApicalAigu => "Abcès apical aigu",
        ApicalDiagnosis.AbcesApicalChronique => "Abcès apical chronique",
        ApicalDiagnosis.OsteiteCondensante => "Ostéite condensante",
        _ => value.ToString(),
    };

    public static string Label(EndoCanalState value) => value switch
    {
        EndoCanalState.EnCours => "En cours",
        EndoCanalState.Bouche => "Bouché",
        EndoCanalState.NonAccessible => "Non accessible",
        _ => value.ToString(),
    };

    public static string Label(ColdResponse value) => value switch
    {
        ColdResponse.Normale => "Normale",
        ColdResponse.Prolongee => "Prolongée",
        ColdResponse.Absente => "Aucune",
        _ => value.ToString(),
    };

    public static string Label(Irrigant value) => value switch
    {
        Irrigant.Hypochlorite => "NaOCl",
        Irrigant.Edta => "EDTA",
        Irrigant.Chlorhexidine => "CHX",
        Irrigant.Serum => "Sérum",
        Irrigant.Activation => "Activation",
        _ => value.ToString(),
    };

    public static string Label(IntracanalMedication value) => value switch
    {
        IntracanalMedication.Aucune => "Aucune",
        IntracanalMedication.HydroxydeDeCalcium => "Ca(OH)₂",
        IntracanalMedication.Autre => "Autre",
        _ => value.ToString(),
    };

    public static string Label(EndoIncident value) => value switch
    {
        EndoIncident.LimeFracturee => "Lime fracturée",
        EndoIncident.Perforation => "Perforation",
        EndoIncident.Depassement => "Dépassement",
        EndoIncident.CanalNonTrouve => "Canal non trouvé",
        EndoIncident.Butee => "Butée",
        _ => value.ToString(),
    };

    public static string Label(ObturationTechnique value) => value switch
    {
        ObturationTechnique.ConeUnique => "Cône unique",
        ObturationTechnique.CondensationLaterale => "Condensation latérale",
        ObturationTechnique.CondensationVerticaleAChaud => "Verticale à chaud",
        ObturationTechnique.Thermoplastique => "Thermoplastique",
        _ => value.ToString(),
    };

    // A blank entry in a chip list says nothing, so it is skipped like a blank select — never `.Value` on a null.
    private static List<T> ParseAll<T>(IEnumerable<string?>? values, string field) where T : struct, Enum =>
        (values ?? Enumerable.Empty<string?>()).Select(v => Parse<T>(v, field)).Where(v => v.HasValue).Select(v => v!.Value).ToList();

    // By NAME only: `Enum.TryParse` would also take « 3 » or « 99 », and a number is not a word anybody sent on purpose.
    private static T? Parse<T>(string? value, string field) where T : struct, Enum
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        var name = Enum.GetNames<T>().FirstOrDefault(n => string.Equals(n, trimmed, StringComparison.OrdinalIgnoreCase));
        return name is null ? throw new UnknownEndoValueException(trimmed, field) : Enum.Parse<T>(name);
    }

    private sealed class UnknownEndoValueException(string value, string field) : Exception(value)
    {
        public string Value { get; } = value;

        public string Field { get; } = field;
    }
}
