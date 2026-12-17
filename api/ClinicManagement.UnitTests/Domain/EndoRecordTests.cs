using System.Globalization;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Services;
using ClinicManagement.Domain.ValueObjects;
using Xunit;

namespace ClinicManagement.UnitTests.Domain;

/// <summary>An endo record as it is stored: <see cref="EndoRecord.Normalize"/> trims it, <see cref="EndoRules"/> refuses what is out of range.</summary>
public class EndoRecordTests
{
    private static decimal Mm(string value) => decimal.Parse(value, CultureInfo.InvariantCulture);

    private static EndoCanal Canal(
        string name = "MV",
        decimal? lt = 20.5m,
        string? reference = "Cuspide MV",
        int? file = 25,
        int? taper = 6,
        int? cone = 25,
        EndoCanalState state = EndoCanalState.Bouche) => new(name, lt, reference, file, taper, cone, state);

    private static EndoTooth Tooth(int tooth, params EndoCanal[] canals) =>
        new(tooth, PulpDiagnosis.Necrose, ApicalDiagnosis.ParodontiteApicaleAsymptomatique, null, canals);

    private static EndoRecord Record(params EndoTooth[] teeth) => new(teeth, null);

    private static string? Refusal(EndoRecord record, params int[] actTeeth) =>
        EndoRules.FirstRefusal(record.Normalize(actTeeth));

    [Fact]
    public void Normalize_Drops_A_Tooth_The_Act_Does_Not_Name()
    {
        var normalized = Record(Tooth(36, Canal()), Tooth(46, Canal())).Normalize(new[] { 36 });

        Assert.Equal(new[] { 36 }, normalized!.Teeth.Select(t => t.Tooth));
    }

    [Fact]
    public void Normalize_Keeps_The_First_Block_When_A_Tooth_Is_Named_Twice()
    {
        var normalized = Record(Tooth(36, Canal("MV")), Tooth(36, Canal("D"))).Normalize(new[] { 36 });

        Assert.Equal("MV", Assert.Single(normalized!.Teeth).Canals.Single().Name);
    }

    [Fact]
    public void Normalize_Folds_Two_Canals_Whose_Names_Differ_Only_By_Case()
    {
        var normalized = Record(Tooth(36, Canal("MV", lt: 20m), Canal(" mv ", lt: 21m))).Normalize(new[] { 36 });

        Assert.Equal(20m, Assert.Single(normalized!.ForTooth(36)!.Canals).WorkingLengthMm);
    }

    [Fact]
    public void Normalize_Drops_A_Canal_Row_Left_Wholly_Blank()
    {
        var blank = new EndoCanal("  ", null, "  ", null, null, null, EndoCanalState.EnCours);

        var normalized = Record(Tooth(36, Canal("MV"), blank)).Normalize(new[] { 36 });

        Assert.Equal(new[] { "MV" }, normalized!.ForTooth(36)!.Canals.Select(c => c.Name));
    }

    [Fact]
    public void An_Unnamed_Canal_With_A_Length_Is_Kept_And_Then_Refused()
    {
        Assert.Equal("Nom de canal vide (dent 36).", Refusal(Record(Tooth(36, Canal(name: " "))), 36));
    }

    [Theory]
    [InlineData("20.25", "20.3")]
    [InlineData("20.24", "20.2")]
    [InlineData("20.35", "20.4")]
    public void Normalize_Rounds_The_Working_Length_To_One_Decimal(string typed, string stored)
    {
        var canal = Record(Tooth(36, Canal(lt: Mm(typed)))).Normalize(new[] { 36 })!.ForTooth(36)!.Canals.Single();

        Assert.Equal(Mm(stored), canal.WorkingLengthMm);
    }

    [Fact]
    public void Normalize_Trims_The_Name_And_Stores_A_Blank_Reference_As_None()
    {
        var canal = Record(Tooth(36, Canal(name: " MV ", reference: "   "))).Normalize(new[] { 36 })!
            .ForTooth(36)!.Canals.Single();

        Assert.Equal("MV", canal.Name);
        Assert.Null(canal.ReferencePoint);
    }

    [Fact]
    public void Tests_Left_Undone_Are_Stored_As_No_Tests()
    {
        var tooth = new EndoTooth(36, PulpDiagnosis.Necrose, null, new EndoTests(null, null, null), Array.Empty<EndoCanal>());

        Assert.Null(new EndoRecord(new[] { tooth }, null).Normalize(new[] { 36 })!.ForTooth(36)!.Tests);
    }

    [Fact]
    public void A_Record_That_Says_Nothing_Is_Stored_As_Null()
    {
        var silent = new EndoRecord(
            new[]
            {
                new EndoTooth(36, null, null, new EndoTests(null, null, null),
                    new[] { new EndoCanal("", null, null, null, null, null, EndoCanalState.EnCours) }),
            },
            new EndoSession(null, Array.Empty<Irrigant>(), null, null, null, "  ", Array.Empty<EndoIncident>()));

        Assert.Null(silent.Normalize(new[] { 36 }));
    }

    [Fact]
    public void A_Seance_Is_Kept_When_No_Tooth_Says_Anything()
    {
        var record = new EndoRecord(
            Array.Empty<EndoTooth>(),
            new EndoSession(true, Array.Empty<Irrigant>(), null, null, null, null, Array.Empty<EndoIncident>()));

        var normalized = record.Normalize(new[] { 36 });

        Assert.Empty(normalized!.Teeth);
        Assert.True(normalized.Session!.RubberDam);
    }

    [Fact]
    public void Normalize_Lists_Each_Irrigant_And_Incident_Once_And_Trims_The_Sealer()
    {
        var session = new EndoSession(
            null,
            new[] { Irrigant.Hypochlorite, Irrigant.Edta, Irrigant.Hypochlorite },
            null,
            null,
            ObturationTechnique.ConeUnique,
            "  AH Plus ",
            new[] { EndoIncident.Butee, EndoIncident.Butee });

        var normalized = new EndoRecord(Array.Empty<EndoTooth>(), session).Normalize(Array.Empty<int>())!.Session!;

        Assert.Equal(new[] { Irrigant.Hypochlorite, Irrigant.Edta }, normalized.Irrigants);
        Assert.Equal(new[] { EndoIncident.Butee }, normalized.Incidents);
        Assert.Equal("AH Plus", normalized.Sealer);
    }

    [Fact]
    public void ForTooth_Answers_Null_For_A_Tooth_The_Record_Does_Not_Name()
    {
        Assert.Null(Record(Tooth(36, Canal())).ForTooth(46));
    }

    [Fact]
    public void A_Null_Record_Has_Nothing_To_Refuse()
    {
        Assert.Null(EndoRules.FirstRefusal(null));
    }

    [Fact]
    public void A_Fully_Recorded_Molar_Is_Accepted()
    {
        Assert.Null(Refusal(Record(Tooth(36, Canal("MV"), Canal("ML"), Canal("D"))), 36));
    }

    [Theory]
    [InlineData("0")]
    [InlineData("4.9")]
    [InlineData("40.1")]
    public void A_Working_Length_Outside_5_To_40_Mm_Is_Refused_With_Its_Sentence(string mm)
    {
        Assert.Equal(
            "Longueur de travail du canal MV (dent 36) : entre 5 et 40 mm.",
            Refusal(Record(Tooth(36, Canal(lt: Mm(mm)))), 36));
    }

    [Theory]
    [InlineData("5")]
    [InlineData("40")]
    [InlineData("4.95")]
    [InlineData("40.04")]
    public void A_Working_Length_That_Lands_On_A_Bound_Is_Accepted(string mm)
    {
        Assert.Null(Refusal(Record(Tooth(36, Canal(lt: Mm(mm)))), 36));
    }

    [Theory]
    [InlineData(5)]
    [InlineData(141)]
    public void A_Final_File_Outside_Iso_6_To_140_Is_Refused(int iso)
    {
        Assert.Equal(
            "Lime finale du canal MV (dent 36) : taille ISO entre 6 et 140.",
            Refusal(Record(Tooth(36, Canal(file: iso))), 36));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(13)]
    public void A_Taper_Outside_2_To_12_Percent_Is_Refused(int taper)
    {
        Assert.Equal(
            "Conicité du canal MV (dent 36) : entre 2 et 12 %.",
            Refusal(Record(Tooth(36, Canal(taper: taper))), 36));
    }

    [Theory]
    [InlineData(5)]
    [InlineData(141)]
    public void A_Master_Cone_Outside_Iso_6_To_140_Is_Refused(int iso)
    {
        Assert.Equal(
            "Cône maître du canal MV (dent 36) : taille ISO entre 6 et 140.",
            Refusal(Record(Tooth(36, Canal(cone: iso))), 36));
    }

    [Theory]
    [InlineData(6, 2, 6)]
    [InlineData(140, 12, 140)]
    public void Iso_Sizes_And_Taper_On_Their_Bounds_Are_Accepted(int file, int taper, int cone)
    {
        Assert.Null(Refusal(Record(Tooth(36, Canal(file: file, taper: taper, cone: cone))), 36));
    }

    [Fact]
    public void Six_Canals_On_One_Tooth_Are_Accepted_And_A_Seventh_Is_Refused()
    {
        var names = new[] { "MV", "MV2", "DV", "P", "ML", "DL", "X" };

        Assert.Null(Refusal(Record(Tooth(16, names.Take(6).Select(n => Canal(n)).ToArray())), 16));
        Assert.Equal("Dent 16 : 6 canaux au plus.", Refusal(Record(Tooth(16, names.Select(n => Canal(n)).ToArray())), 16));
    }

    [Fact]
    public void A_Canal_Name_Over_Six_Characters_Is_Refused()
    {
        Assert.Equal(
            "Nom de canal « MESIOVE » (dent 36) : 6 caractères au plus.",
            Refusal(Record(Tooth(36, Canal("MESIOVE"))), 36));
    }

    [Fact]
    public void A_Reference_Point_Over_Forty_Characters_Is_Refused()
    {
        Assert.Equal(
            "Point de référence du canal MV (dent 36) : 40 caractères au plus.",
            Refusal(Record(Tooth(36, Canal(reference: new string('x', 41)))), 36));
    }

    [Fact]
    public void A_Sealer_Over_Sixty_Characters_Is_Refused()
    {
        var record = new EndoRecord(
            new[] { Tooth(36, Canal()) },
            new EndoSession(null, Array.Empty<Irrigant>(), null, null, null, new string('x', 61), Array.Empty<EndoIncident>()));

        Assert.Equal("Ciment d'obturation : 60 caractères au plus.", Refusal(record, 36));
    }

    [Fact]
    public void The_Act_Itself_Refuses_An_Out_Of_Range_Length_When_The_Parser_Is_Bypassed()
    {
        var fiche = new DentalRecord(
            Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc),
            150m, isAdultTeeth: true);
        var input = new DentalRecordActInput(
            null, "Traitement de canal", 150m, 150m, false, new[] { 36 }, ToothCondition.TraitementDeCanal, null, null,
            Endo: Record(Tooth(36, Canal(lt: 45m))));

        var ex = Assert.Throws<ArgumentException>(() => fiche.SetActs(new[] { input }));

        Assert.StartsWith("Longueur de travail du canal MV (dent 36) : entre 5 et 40 mm.", ex.Message);
    }

    [Fact]
    public void The_Act_Stores_The_Record_Trimmed_To_Its_Own_Teeth()
    {
        var fiche = new DentalRecord(
            Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc),
            150m, isAdultTeeth: true);

        fiche.SetActs(new[]
        {
            new DentalRecordActInput(
                null, "Traitement de canal", 150m, 150m, false, new[] { 36 }, ToothCondition.TraitementDeCanal, null, null,
                Endo: Record(Tooth(36, Canal()), Tooth(46, Canal()))),
        });

        Assert.Equal(new[] { 36 }, fiche.Acts.Single().Endo!.Teeth.Select(t => t.Tooth));
    }
}
