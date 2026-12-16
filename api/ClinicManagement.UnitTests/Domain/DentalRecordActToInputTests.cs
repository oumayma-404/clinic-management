using System.Collections;
using System.Reflection;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.ValueObjects;
using ClinicManagement.Infrastructure.Persistence;
using Xunit;

namespace ClinicManagement.UnitTests.Domain;

/// <summary><c>ToInput()</c> re-lists the input's positional arguments, so a field it forgets is dropped on every re-draw; derived over the record's own properties.</summary>
public class DentalRecordActToInputTests
{
    private static readonly PropertyInfo[] Fields = typeof(DentalRecordActInput)
        .GetProperties(BindingFlags.Public | BindingFlags.Instance)
        .Where(p => p.Name != "EqualityContract")
        .ToArray();

    private static DentalRecordActInput EveryFieldSet() => new(
        ProcedureTypeId: Guid.Parse("11111111-2222-3333-4444-555555555555"),
        ProcedureName: "Bridge céramique",
        Cost: 300m,
        UnitCost: 100m,
        IsPerTooth: true,
        ToothNumbers: new[] { 14, 15, 16 },
        ResultingCondition: ToothCondition.Bridge,
        Surfaces: "O",
        Note: "Note",
        PonticToothNumbers: new[] { 15 },
        ImplantPilierToothNumbers: new[] { 16 },
        IsUnfinished: true,
        Endo: new EndoRecord(
            new[]
            {
                new EndoTooth(14, PulpDiagnosis.Necrose, null, null, new[]
                {
                    new EndoCanal("V", 20.5m, null, null, null, null, EndoCanalState.Bouche),
                }),
            },
            null));

    private static bool IsDefault(object? value) => value switch
    {
        null => true,
        bool b => !b,
        decimal d => d == 0m,
        Guid g => g == Guid.Empty,
        IEnumerable e and not string => !e.Cast<object>().Any(),
        _ => false,
    };

    private static object? Comparable(object? value) => value switch
    {
        EndoRecord endo => EndoJson.Serialize(endo),
        IEnumerable e and not string => string.Join(",", e.Cast<object>()),
        _ => value,
    };

    [Fact]
    public void The_Fixture_Sets_Every_Field_So_A_New_One_Cannot_Pass_By_Default()
    {
        var input = EveryFieldSet();

        Assert.NotEmpty(Fields);
        Assert.All(Fields, f => Assert.False(IsDefault(f.GetValue(input)), $"set {f.Name} in the fixture"));
    }

    [Fact]
    public void ToInput_Carries_Every_Field_Of_The_Input()
    {
        var input = EveryFieldSet();
        var act = new DentalRecordAct(Guid.NewGuid(), Guid.NewGuid(), input);

        var copy = act.ToInput();

        Assert.All(Fields, f => Assert.True(
            Equals(Comparable(f.GetValue(input)), Comparable(f.GetValue(copy))),
            $"ToInput() drops or changes {f.Name}"));
    }
}
