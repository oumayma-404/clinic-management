using System.Collections;
using System.Reflection;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Patients;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using ClinicManagement.Infrastructure.Persistence;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Patients;

/// <summary>
/// The endo record has to survive the fiche's own editor: <c>SetActs</c> replaces every act on each save, so a field
/// read back but not sent — or sent but not read back — is erased by an untouched re-save (the <c>IsUnfinished</c> trap).
/// </summary>
public class EndoRoundTripTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid PatientId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly DateTime Seance = new(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc);

    /// <summary>Every field set, so a mapping that drops one shows up in the round trip.</summary>
    private static EndoRecord Full() => new(
        new[]
        {
            new EndoTooth(36, PulpDiagnosis.PulpiteIrreversibleSymptomatique, ApicalDiagnosis.ParodontiteApicaleSymptomatique,
                new EndoTests(ColdResponse.Prolongee, true, false),
                new[]
                {
                    new EndoCanal("MV", 20.5m, "Cuspide MV", 25, 6, 30, EndoCanalState.Bouche),
                    new EndoCanal("D", 21.5m, "Cuspide D", 30, 4, 35, EndoCanalState.NonAccessible),
                }),
        },
        new EndoSession(true, new[] { Irrigant.Hypochlorite, Irrigant.Edta }, IntracanalMedication.HydroxydeDeCalcium, false,
            ObturationTechnique.CondensationLaterale, "AH Plus", new[] { EndoIncident.Depassement }));

    private static DentalRecordActInput Input(EndoRecord? endo) => new(
        null, "Traitement de canal", 150m, 150m, false, new[] { 36 }, ToothCondition.TraitementDeCanal, null, null,
        Endo: endo);

    private static DentalRecord Fiche(EndoRecord? endo)
    {
        var record = new DentalRecord(Guid.NewGuid(), PatientId, ClinicId, Seance, 150m, isAdultTeeth: true);
        record.SetActs(new[] { Input(endo) });
        return record;
    }

    private static string Json(EndoRecord? endo) => endo is null ? "null" : EndoJson.Serialize(endo);

    /// <summary>The paths left null or empty anywhere in <paramref name="value"/>.</summary>
    private static IEnumerable<string> Unset(object? value, string path)
    {
        switch (value)
        {
            case null:
                yield return path;
                yield break;
            case string text:
                if (text.Length == 0) yield return path;
                yield break;
            case decimal or bool or int or Enum:
                yield break;
            case IEnumerable list:
                var count = 0;
                foreach (var item in list)
                {
                    foreach (var unset in Unset(item, $"{path}[{count++}]")) yield return unset;
                }

                if (count == 0) yield return path;
                yield break;
        }

        foreach (var property in value.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            foreach (var unset in Unset(property.GetValue(value), $"{path}.{property.Name}")) yield return unset;
        }
    }

    private static DentalActInput Resent(DentalRecordActDto act) => new()
    {
        ProcedureTypeId = act.ProcedureTypeId,
        ProcedureName = act.ProcedureName,
        Cost = act.Cost,
        UnitCost = act.UnitCost,
        IsPerTooth = act.IsPerTooth,
        ToothNumbers = act.ToothNumbers,
        PonticToothNumbers = act.PonticToothNumbers,
        ImplantPilierToothNumbers = act.ImplantPilierToothNumbers,
        IsUnfinished = act.IsUnfinished,
        Endo = act.Endo,
        ResultingCondition = act.ResultingCondition,
        Surfaces = act.Surfaces,
        Note = act.Note,
    };

    [Fact]
    public void The_Fixture_Sets_Every_Field_Of_The_Endo_Record()
    {
        Assert.Empty(Unset(Full(), "Endo"));
    }

    [Fact]
    public void The_Aggregate_Keeps_The_Endo_Record()
    {
        Assert.Equal(Json(Full()), Json(Fiche(Full()).Acts.Single().Endo));
    }

    [Fact]
    public void The_Dto_Carries_Every_Endo_Field_Back_To_The_Editor()
    {
        var endo = Fiche(Full()).ToDto().Acts.Single().Endo;

        Assert.Empty(Unset(endo, "Endo"));
        var canal = endo!.Teeth.Single().Canals.First();
        Assert.Equal(20.5m, canal.WorkingLengthMm);
        Assert.Equal("Bouche", canal.State);
        Assert.Equal("CondensationLaterale", endo.Session!.Obturation);
    }

    [Fact]
    public void Re_Saving_An_Untouched_Fiche_Preserves_Every_Endo_Field()
    {
        var dto = Fiche(Full()).ToDto();

        var parsed = DentalRecordActParser.Parse(dto.Acts.Select(Resent).ToList());
        Assert.True(parsed.IsSuccess, parsed.Error);
        var resaved = new DentalRecord(Guid.NewGuid(), PatientId, ClinicId, Seance, 150m, isAdultTeeth: true);
        resaved.SetActs(parsed.Value!);

        Assert.Equal(Json(Full()), Json(resaved.Acts.Single().Endo));
    }

    [Fact]
    public void ToInput_Carries_The_Endo_Record()
    {
        Assert.Equal(Json(Full()), Json(Fiche(Full()).Acts.Single().ToInput().Endo));
    }

    [Fact]
    public void Copying_The_Input_With_A_With_Expression_Preserves_The_Endo_Record()
    {
        var repriced = Input(Full()) with { Cost = 0m, UnitCost = 0m };

        Assert.Equal(Json(Full()), Json(repriced.Endo));
    }

    [Fact]
    public void An_Act_That_Recorded_No_Endo_Reads_And_Re_Saves_As_Null()
    {
        var dto = Fiche(null).ToDto();

        Assert.Null(dto.Acts.Single().Endo);
        var parsed = DentalRecordActParser.Parse(dto.Acts.Select(Resent).ToList());
        Assert.Null(parsed.Value!.Single().Endo);
    }
}

/// <summary>The wire record to the domain: names in any case, an unknown name refused, never guessed.</summary>
public class EndoMappingTests
{
    private static EndoRecordDto Tooth(string? pulp = null, string state = "Bouche") => new()
    {
        Teeth = new()
        {
            new EndoToothDto
            {
                Tooth = 36,
                Pulp = pulp,
                Canals = new() { new EndoCanalDto { Name = "MV", WorkingLengthMm = 20m, State = state } },
            },
        },
    };

    [Fact]
    public void Nothing_Sent_Maps_To_No_Record()
    {
        var result = EndoMapping.ToDomain(null);

        Assert.True(result.IsSuccess);
        Assert.Null(result.Value);
    }

    [Fact]
    public void An_Unknown_Name_Is_Refused_With_The_Value()
    {
        var result = EndoMapping.ToDomain(Tooth(pulp: "Pulpite"));

        Assert.True(result.IsFailure);
        Assert.Equal("Valeur inconnue pour la pulpe (dent 36) : « Pulpite ».", result.Error);
    }

    [Fact]
    public void A_Number_Where_A_Name_Is_Expected_Is_Refused()
    {
        var result = EndoMapping.ToDomain(Tooth(state: "1"));

        Assert.True(result.IsFailure);
        Assert.Equal("Valeur inconnue pour l'état du canal MV (dent 36) : « 1 ».", result.Error);
    }

    [Fact]
    public void A_Name_Is_Read_In_Any_Case()
    {
        var tooth = EndoMapping.ToDomain(Tooth(pulp: "necrose", state: " bouche ")).Value!.Teeth.Single();

        Assert.Equal(PulpDiagnosis.Necrose, tooth.Pulp);
        Assert.Equal(EndoCanalState.Bouche, tooth.Canals.Single().State);
    }

    [Fact]
    public void A_Canal_Sent_With_No_State_Is_En_Cours()
    {
        var tooth = EndoMapping.ToDomain(Tooth(state: "")).Value!.Teeth.Single();

        Assert.Equal(EndoCanalState.EnCours, tooth.Canals.Single().State);
    }

    [Fact]
    public void A_Blank_Irrigant_Or_Incident_Is_Skipped_Not_A_Crash()
    {
        var dto = Tooth();
        dto.Session = new EndoSessionDto
        {
            Irrigants = new() { "Hypochlorite", "", null! },
            Incidents = new() { "  " },
        };

        var result = EndoMapping.ToDomain(dto);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(new[] { Irrigant.Hypochlorite }, result.Value!.Session!.Irrigants);
        Assert.Empty(result.Value.Session.Incidents);
    }

    [Fact]
    public void A_Null_Tooth_Or_Canal_In_The_Lists_Is_Skipped()
    {
        var dto = Tooth();
        dto.Teeth.Insert(0, null!);
        dto.Teeth[1].Canals.Add(null!);

        var result = EndoMapping.ToDomain(dto);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("MV", result.Value!.Teeth.Single().Canals.Single().Name);
    }
}

/// <summary>« Détacher la fiche » and its siblings re-draw a fiche from its own acts; the re-draw must keep withholding an open canal.</summary>
public class EndoChartingSyncTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid PatientId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    [Fact]
    public async Task A_Redraw_Charts_Only_The_Tooth_Whose_Canals_Are_Closed()
    {
        var endo = new EndoRecord(
            new[]
            {
                new EndoTooth(36, null, null, null, new[] { new EndoCanal("MV", 20m, null, null, null, null, EndoCanalState.Bouche) }),
                new EndoTooth(46, null, null, null, new[] { new EndoCanal("MV", 21m, null, null, null, null, EndoCanalState.EnCours) }),
            },
            null);
        var record = new DentalRecord(
            Guid.NewGuid(), PatientId, ClinicId, new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc), 300m, isAdultTeeth: true);
        record.SetActs(new[]
        {
            new DentalRecordActInput(
                null, "Traitement de canal", 300m, 300m, false, new[] { 36, 46 }, ToothCondition.TraitementDeCanal, null, null,
                Endo: endo),
        });
        var plan = new TreatmentPlan(Guid.NewGuid(), PatientId, ClinicId, "Couronne");
        plan.SetItems(new[] { new TreatmentPlanItemInput(null, "Couronne", 500m, Guid.NewGuid(), new List<int> { 16 }) });

        var records = new Mock<IDentalRecordRepository>();
        records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        var added = new List<ToothState>();
        var states = new Mock<IToothStateRepository>();
        states.Setup(r => r.GetByDentalRecordIdAsync(record.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ToothState>());
        states.Setup(r => r.GetByPatientIdAsync(PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ToothState>());
        states.Setup(r => r.AddAsync(It.IsAny<ToothState>(), It.IsAny<CancellationToken>()))
            .Callback<ToothState, CancellationToken>((s, _) => added.Add(s))
            .ReturnsAsync((ToothState s, CancellationToken _) => s);

        await ToothChartingSync.ApplyAsync(
            plan.Items.Single(), new[] { record.Id }, ClinicId, records.Object, states.Object, CancellationToken.None);

        var state = Assert.Single(added);
        Assert.Equal(36, state.ToothNumber);
        Assert.Equal(ToothCondition.TraitementDeCanal, state.Condition);
    }
}
