using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using ClinicManagement.Infrastructure.Persistence;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Persistence;

/// <summary>
/// Seed-integrity guard for the DCH dental-act catalogue — the sibling of <see cref="CnamCatalogSeedTests"/> and
/// <c>MedicationCatalogSeedTests</c>.
/// </summary>
/// <remarks>
/// <para>
/// Written for <c>adoption-qa-k</c>, which made this catalogue load-bearing for the BS1: <b>K1</b> re-pointed the
/// bulletin's act picker here, and <b>K11</b> corrected the Prothèse accord-préalable flag. Before K1 the picker
/// read <see cref="CnamCatalogSeed"/>, whose <c>CodeActe</c> values are 26 <i>internal mnemonics</i>
/// (<c>DETART</c>, <c>OBT-2F</c>, <c>EXT-SIMPLE</c>…) rather than nomenclature codes — so every bulletin filled
/// from the picker was rejected at the caisse on the code column.
/// </para>
/// <para>
/// The mnemonic catalogue is gone (<c>single-act-catalogue</c>), so <see cref="Every_Code_Is_A_Real_Dch_Code"/>
/// is what now holds K1. The rows themselves — designation, lettre clé, accord préalable — are pinned to the
/// official texts by <see cref="DentalActOfficialTranscriptionTests"/>; this class owns the startup correction
/// (<see cref="DentalActCatalogSeed.CorrectionFor"/>) and the seed's own shape.
/// </para>
/// </remarks>
public class DentalActCatalogSeedTests
{
    // Chapitre DCH: DCH + section (2) + act (4).
    private static readonly Regex DchCode = new(@"^DCH\d{6}$", RegexOptions.Compiled);

    private static readonly HashSet<string> ExpectedCategories = new()
    {
        DentalActCatalogSeed.ActesIsoles,
        DentalActCatalogSeed.SoinsConservateurs, DentalActCatalogSeed.SoinsChirurgicaux,
        DentalActCatalogSeed.Parodontologie, DentalActCatalogSeed.Pedodontie,
        DentalActCatalogSeed.OrthopedieDentoFaciale, DentalActCatalogSeed.Prothese,
        DentalActCatalogSeed.Occlusodontie, DentalActCatalogSeed.Blanchiment, DentalActCatalogSeed.Implantologie,
    };

    // The codes seeded before the STMDLP: CNAM's 100, section by section (first..last act number, step 10).
    private static readonly (string Section, int Last)[] ShippedRanges =
    {
        ("01", 100), ("02", 370), ("03", 140), ("04", 80), ("05", 160), ("06", 150),
    };

    private static HashSet<string> ShippedCodes() =>
        ShippedRanges
            .SelectMany(r => Enumerable.Range(1, r.Last / 10).Select(i => $"DCH{r.Section}{i * 10:D4}"))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

    [Fact]
    public void Seed_Is_A_NonEmpty_Catalogue() // [K1]
    {
        Assert.NotEmpty(DentalActCatalogSeed.Acts);
    }

    [Fact] // [K1] Every code the bulletin's picker can supply is a real DCH nomenclature code.
    public void Every_Code_Is_A_Real_Dch_Code()
    {
        // This is the assertion the caisse enforces on paper. A single mnemonic slipping into this seed would be
        // stamped onto a BS1 and refused, and nothing else in the suite would notice.
        Assert.All(DentalActCatalogSeed.Acts, act =>
            Assert.Matches(DchCode, act.CodeActe));
    }

    [Fact] // [single-act-catalogue] There is one catalogue now, and the consultations are the only non-DCH rows.
    public void Only_The_Consultations_Sit_Outside_The_Dch_Code_Range()
    {
        Assert.All(DentalActCatalogSeed.ConsultationActs, c => Assert.DoesNotMatch(DchCode, c.CodeActe));

        var dch = DentalActCatalogSeed.Acts.Select(a => a.CodeActe).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var consultations = DentalActCatalogSeed.ConsultationActs
            .Select(c => c.CodeActe)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        Assert.Empty(dch.Intersect(consultations));
    }

    [Fact] // [single-act-catalogue] The fee IS the valeur, so the ordinary coefficient x VLC x taux lands on it.
    public void Consultations_Are_Coted_At_One()
    {
        Assert.Equal(1m, DentalActCatalogSeed.ConsultationSeed.Cotation);
    }

    [Fact] // [single-act-catalogue] The CNAM publishes no code for a consultation, so the lettre cle IS the code.
    public void Consultation_Codes_Are_Their_Own_Lettre_Cle()
    {
        Assert.All(DentalActCatalogSeed.ConsultationActs, c =>
            Assert.Equal(c.LettreCle, c.CodeActe, ignoreCase: true));
    }

    [Fact] // [single-act-catalogue] Each consultation bills under a lettre cle the VLC set actually values.
    public void Consultations_Use_A_Valued_Lettre_Cle()
    {
        var valued = CnamCatalogSeed.LetterValues.Select(v => v.LettreCle).ToHashSet(StringComparer.OrdinalIgnoreCase);
        Assert.All(DentalActCatalogSeed.ConsultationActs, c => Assert.Contains(c.LettreCle, valued));
    }

    [Fact]
    public void Codes_Are_Unique() // [K1]
    {
        var codes = DentalActCatalogSeed.Acts.Select(a => a.CodeActe).ToList();
        Assert.Equal(codes.Count, codes.Distinct(StringComparer.OrdinalIgnoreCase).Count());
    }

    [Fact]
    public void Every_Act_Has_A_Designation_And_A_Known_Category() // [K1]
    {
        Assert.All(DentalActCatalogSeed.Acts, act =>
        {
            Assert.False(string.IsNullOrWhiteSpace(act.DesignationFr));
            Assert.Contains(act.Category, ExpectedCategories);
        });
    }

    [Fact]
    public void Seed_Ids_Are_Deterministic() // [K1]
    {
        var first = DentalActCatalogSeed.Acts[0];
        Assert.Equal(first.Id, DentalActCatalogSeed.DeterministicGuid($"dental-act:{first.CodeActe}"));
    }

    // ===================== K11 — accord préalable =====================

    [Fact] // [K11] No prosthesis act requires an accord préalable (hors plafond, without one, since April 2019).
    public void No_Prothese_Act_Requires_An_Accord_Prealable()
    {
        var prostheses = DentalActCatalogSeed.Acts
            .Where(a => a.Category == DentalActCatalogSeed.Prothese)
            .ToList();

        Assert.NotEmpty(prostheses); // guard: an empty set would make the assertion below vacuously true
        Assert.All(prostheses, act => Assert.False(
            act.RequiresAccordPrealable,
            $"{act.CodeActe} still requires an accord préalable — prostheses have not since April 2019."));
    }

    [Fact] // [K11] The families the research could NOT verify are deliberately left flagged as they were.
    public void Parodontologie_And_Odf_Keep_Their_Flags()
    {
        // The convention (art. 24) settles the *procedure*; which families need it is fixed by an arrêté conjoint
        // nobody could retrieve. So this asserts the flags were not "tidied up" along with the sourced Prothèse
        // correction — inventing the list is the failure mode the spec names explicitly. If a primary source ever
        // turns up, this test is the deliberate edit that records it.
        Assert.Contains(DentalActCatalogSeed.Acts,
            a => a.Category == DentalActCatalogSeed.OrthopedieDentoFaciale && a.RequiresAccordPrealable);
        Assert.Contains(DentalActCatalogSeed.Acts,
            a => a.Category == DentalActCatalogSeed.Parodontologie && a.RequiresAccordPrealable);
    }

    [Fact] // [K11] SupersededAccordPrealable names exactly the rows the startup correction may clear.
    public void Superseded_Accord_Prealable_Is_Limited_To_Prothese()
    {
        foreach (var act in DentalActCatalogSeed.Acts)
        {
            var superseded = DentalActCatalogSeed.SupersededAccordPrealable(act.CodeActe);

            // True for a Prothèse row that SHIPPED (with `true`, now `false`), false for everything else —
            // including a Parodontologie row that legitimately still carries the flag, and DCH060160–240, which
            // never shipped with any flag. Getting this wrong in the permissive direction would let the
            // startup pass clear a flag nobody corrected.
            var shipped = DentalActCatalogSeed.ShippedDefaultFor(act.CodeActe) is not null;
            Assert.Equal(act.Category == DentalActCatalogSeed.Prothese && shipped, superseded);
        }
    }

    [Theory] // [K11] An unknown or blank code is never "superseded" — the pass must not act on it.
    [InlineData("DCH999999")]
    [InlineData("DETART")]
    [InlineData("")]
    [InlineData(null)]
    public void Superseded_Accord_Prealable_Is_False_For_Unknown_Codes(string? codeActe)
    {
        Assert.False(DentalActCatalogSeed.SupersededAccordPrealable(codeActe));
    }

    [Fact] // [K11] Matching is case-insensitive, since the caller passes a stored value rather than a literal.
    public void Superseded_Accord_Prealable_Ignores_Case_And_Whitespace()
    {
        var prosthesis = DentalActCatalogSeed.Acts.First(a => a.Category == DentalActCatalogSeed.Prothese);

        Assert.True(DentalActCatalogSeed.SupersededAccordPrealable(prosthesis.CodeActe.ToLowerInvariant()));
        Assert.True(DentalActCatalogSeed.SupersededAccordPrealable($"  {prosthesis.CodeActe}  "));
    }

    // ===================== cnam-official-nomenclature — the field-level correction =====================

    private static DentalActCatalogSeed.ActSeed Official(string code) =>
        DentalActCatalogSeed.Acts.Single(a => a.CodeActe == code);

    [Fact] // CNAM's 100 codes shipped; the STMDLP's 44 others never did.
    public void Shipped_Defaults_Cover_Exactly_The_Codes_That_Shipped()
    {
        var shippedCodes = ShippedCodes();
        Assert.Equal(100, shippedCodes.Count);

        Assert.All(DentalActCatalogSeed.Acts, act =>
        {
            var shipped = DentalActCatalogSeed.ShippedDefaultFor(act.CodeActe);
            if (shippedCodes.Contains(act.CodeActe))
            {
                Assert.NotNull(shipped);
                Assert.Equal("D", shipped!.LettreCle);
                Assert.Null(shipped.Coefficient);
            }
            else
            {
                Assert.Null(shipped);
            }
        });
        Assert.Equal(44, DentalActCatalogSeed.Acts.Count(a => !shippedCodes.Contains(a.CodeActe)));
        Assert.All(shippedCodes, code => Assert.Contains(DentalActCatalogSeed.Acts, a => a.CodeActe == code));
    }

    [Fact] // FROZEN: the evidence the correction reads must still say what we actually shipped.
    public void Shipped_Default_Keeps_The_Wrong_Label_We_Shipped()
    {
        var shipped = DentalActCatalogSeed.ShippedDefaultFor("DCH020060");

        Assert.Equal("Extraction de plusieurs dents dans une même séance", shipped!.DesignationFr);
    }

    [Theory]
    [InlineData("Cd")]
    [InlineData("DCH060160")]
    [InlineData("DCH000010")]
    [InlineData("DCH090010")]
    [InlineData("MON-ACTE")]
    [InlineData("")]
    [InlineData(null)]
    public void Shipped_Default_Is_Null_For_A_Code_That_Never_Shipped(string? code)
    {
        Assert.Null(DentalActCatalogSeed.ShippedDefaultFor(code));
    }

    [Fact] // The label we shipped is our error, so it is replaced — and the official act brings its cotation.
    public void A_Shipped_Label_Becomes_The_Official_One()
    {
        var official = Official("DCH020060");

        var correction = DentalActCatalogSeed.CorrectionFor(
            "DCH020060", "Extraction de plusieurs dents dans une même séance", "D", coefficient: null);

        Assert.NotNull(correction);
        Assert.Equal(official.DesignationFr, correction!.DesignationFr);
        Assert.Equal("D", correction.LettreCle);
        Assert.NotNull(official.Coefficient);
        Assert.Equal(official.Coefficient, correction.Coefficient);
    }

    [Fact] // A row an earlier pass already relabelled still gets the cotation it was missing.
    public void A_Row_Holding_The_Official_Label_Gets_Its_Cotation()
    {
        var official = Official("DCH020060");

        var correction = DentalActCatalogSeed.CorrectionFor("DCH020060", official.DesignationFr, "D", coefficient: null);

        Assert.NotNull(correction);
        Assert.Equal(official.DesignationFr, correction!.DesignationFr);
        Assert.Equal(official.Coefficient, correction.Coefficient);
    }

    [Fact] // An admin's own label is their answer, never ours to overwrite.
    public void A_Label_An_Admin_Typed_Is_Kept()
    {
        Assert.Null(DentalActCatalogSeed.CorrectionFor("DCH020060", "Extraction multiple (mon libellé)", "D", null));
    }

    [Fact] // A renumbered code under an admin's label names the OLD act: it must not get the new act's cotation.
    public void An_Admin_Label_Never_Gets_The_New_Acts_Cotation()
    {
        // DCH010030 was « Cavité composée — deux faces »; the STMDLP's DCH010030 is « Supplément pour technique
        // adhésive », D 10. A clinic that renamed the row keeps its label AND its missing cotation.
        Assert.Null(DentalActCatalogSeed.CorrectionFor("DCH010030", "Obturation deux faces (mon libellé)", "D", null));
    }

    [Theory] // Every shipped row whose code now names another act: our label goes, the new act comes in whole.
    [InlineData("DCH010030")]
    [InlineData("DCH020040")]
    [InlineData("DCH020300")]
    [InlineData("DCH060030")]
    public void A_Renumbered_Code_Under_Our_Label_Becomes_The_Stmdlp_Act(string code)
    {
        var official = Official(code);
        var shipped = DentalActCatalogSeed.ShippedDefaultFor(code)!;
        Assert.NotEqual(shipped.DesignationFr, official.DesignationFr);

        var correction = DentalActCatalogSeed.CorrectionFor(code, shipped.DesignationFr, "D", null);

        Assert.NotNull(correction);
        Assert.Equal(official.DesignationFr, correction!.DesignationFr);
        Assert.Equal(official.LettreCle, correction.LettreCle);
        Assert.Equal(official.Coefficient, correction.Coefficient);
    }

    [Fact] // A lettre clé an admin typed makes the row theirs: nothing on it moves.
    public void A_Row_With_An_Admin_Lettre_Cle_Is_Left_Whole()
    {
        var shippedLabel = DentalActCatalogSeed.ShippedDefaultFor("DCH020340")!.DesignationFr;

        Assert.Null(DentalActCatalogSeed.CorrectionFor("DCH020340", shippedLabel, "Z", null));
    }

    [Fact] // DCH020050 now names another act: a cotation typed for the old one must not land under the new label.
    public void A_Row_With_An_Admin_Cotation_Is_Left_Whole()
    {
        var shippedLabel = DentalActCatalogSeed.ShippedDefaultFor("DCH020050")!.DesignationFr;
        Assert.NotEqual(shippedLabel, Official("DCH020050").DesignationFr);

        Assert.Null(DentalActCatalogSeed.CorrectionFor("DCH020050", shippedLabel, "D", 17m));
    }

    [Fact] // Likewise a fee typed for the old act: the row keeps its label, so the price stays with the act it was for.
    public void A_Row_With_An_Admin_Fee_Is_Left_Whole()
    {
        var shippedLabel = DentalActCatalogSeed.ShippedDefaultFor("DCH020050")!.DesignationFr;

        Assert.Null(DentalActCatalogSeed.CorrectionFor("DCH020050", shippedLabel, "D", null, fee: 40m));
    }

    [Theory] // Not a code we shipped: a consultation, a new STMDLP act, a clinic's own act.
    [InlineData("Cd")]
    [InlineData("DCH060160")]
    [InlineData("DCH090010")]
    [InlineData("MON-ACTE")]
    public void A_Code_We_Never_Shipped_Is_Never_Corrected(string code)
    {
        Assert.Null(DentalActCatalogSeed.CorrectionFor(code, "Consultation du médecin dentiste", "D", null));
    }

    [Fact] // Stored values are trimmed and upper-cased, the code may come back in any case.
    public void Matching_Ignores_Case_And_Surrounding_Blanks()
    {
        var shippedLabel = DentalActCatalogSeed.ShippedDefaultFor("DCH020340")!.DesignationFr;

        var correction = DentalActCatalogSeed.CorrectionFor(" dch020340 ", $"  {shippedLabel} ", "d", null);

        Assert.NotNull(correction);
        Assert.Equal("D", correction!.LettreCle);
        Assert.Equal(Official("DCH020340").DesignationFr, correction.DesignationFr);
        Assert.Equal(Official("DCH020340").Coefficient, correction.Coefficient);
    }

    [Fact] // Self-terminating: a row the correction produced is never corrected again, on any startup.
    public void Every_Shipped_Row_Converges_In_One_Pass()
    {
        foreach (var act in DentalActCatalogSeed.Acts)
        {
            var shipped = DentalActCatalogSeed.ShippedDefaultFor(act.CodeActe);
            if (shipped is null)
            {
                continue;
            }

            var first = DentalActCatalogSeed.CorrectionFor(act.CodeActe, shipped.DesignationFr, shipped.LettreCle, shipped.Coefficient);
            var designation = first?.DesignationFr ?? shipped.DesignationFr;
            var lettreCle = first?.LettreCle ?? shipped.LettreCle;
            var coefficient = first is null ? shipped.Coefficient : first.Coefficient;

            Assert.Equal(act.DesignationFr, designation);
            Assert.Equal(act.LettreCle, lettreCle);
            Assert.Equal(act.Coefficient, coefficient);
            Assert.Null(DentalActCatalogSeed.CorrectionFor(act.CodeActe, designation, lettreCle, coefficient));
        }
    }

    // ===================== the STMDLP honoraire (FeeFor) =====================

    [Fact] // Every act was seeded with no fee, so it gets the list's — the figure the bulletin fills in.
    public void An_Act_With_No_Fee_Gets_The_Stmdlp_Honoraire()
    {
        var act = Official("DCH020030");

        Assert.Equal(45m, DentalActCatalogSeed.FeeFor(act.CodeActe, act.DesignationFr, act.LettreCle, act.Coefficient, currentFee: null));
    }

    [Theory] // Any fee an admin typed is their price — zero included — and a filled row is never visited again.
    [InlineData(50)]
    [InlineData(0)]
    [InlineData(45)]
    public void A_Fee_Already_On_The_Row_Is_Kept(decimal fee)
    {
        var act = Official("DCH020030");

        Assert.Null(DentalActCatalogSeed.FeeFor(act.CodeActe, act.DesignationFr, act.LettreCle, act.Coefficient, fee));
    }

    [Fact] // A renumbered code under an admin's label names the old act: the new act's fee is not its price.
    public void An_Admin_Label_Gets_No_Fee()
    {
        Assert.Null(DentalActCatalogSeed.FeeFor("DCH010030", "Obturation deux faces (mon libellé)", "D", null, null));
    }

    [Fact] // An act an admin re-coted is priced by them, not by a cotation it no longer has.
    public void An_Admin_Cotation_Gets_No_Fee()
    {
        var act = Official("DCH020030");

        Assert.Null(DentalActCatalogSeed.FeeFor(act.CodeActe, act.DesignationFr, act.LettreCle, act.Coefficient + 5m, null));
    }

    [Fact] // The fee is read off the corrected row: still on our old label, the row has to be corrected first.
    public void A_Row_Gets_Its_Fee_Once_Corrected()
    {
        var shipped = DentalActCatalogSeed.ShippedDefaultFor("DCH020060")!;
        Assert.Null(DentalActCatalogSeed.FeeFor("DCH020060", shipped.DesignationFr, "D", null, null));

        var corrected = DentalActCatalogSeed.CorrectionFor("DCH020060", shipped.DesignationFr, "D", null)!;

        Assert.Equal(
            Official("DCH020060").Honoraire,
            DentalActCatalogSeed.FeeFor("DCH020060", corrected.DesignationFr, corrected.LettreCle, corrected.Coefficient, null));
    }

    [Theory] // The two consultations carry the convention's fee.
    [InlineData("Cd", 30)]
    [InlineData("Cds", 45)]
    public void A_Consultation_Gets_The_Convention_Fee(string code, decimal fee)
    {
        var consultation = DentalActCatalogSeed.ConsultationActs.Single(c => c.CodeActe == code);

        Assert.Equal(fee, consultation.Honoraire);
        Assert.Equal(fee, DentalActCatalogSeed.FeeFor(
            consultation.CodeActe, consultation.DesignationFr, consultation.LettreCle, DentalActCatalogSeed.ConsultationSeed.Cotation, null));
    }

    // ===================== the validated list (NamesOfficialAct) =====================

    [Fact] // Every seeded row, consultations included, is the official act — so the startup pass confirms them all.
    public void Every_Seeded_Row_Names_Its_Official_Act()
    {
        Assert.All(DentalActCatalogSeed.Acts, a =>
            Assert.True(DentalActCatalogSeed.NamesOfficialAct(a.CodeActe, a.DesignationFr, a.LettreCle, a.Coefficient), a.CodeActe));
        Assert.All(DentalActCatalogSeed.ConsultationActs, c =>
            Assert.True(DentalActCatalogSeed.NamesOfficialAct(c.CodeActe, c.DesignationFr, c.LettreCle, DentalActCatalogSeed.ConsultationSeed.Cotation), c.CodeActe));
    }

    [Fact] // Stored values may come back padded or in another case.
    public void Official_Match_Ignores_Case_And_Surrounding_Blanks()
    {
        var act = Official("DCH020030");

        Assert.True(DentalActCatalogSeed.NamesOfficialAct($" {act.CodeActe.ToLowerInvariant()} ", $"{act.DesignationFr} ", act.LettreCle.ToLowerInvariant(), act.Coefficient));
    }

    [Fact] // A row an admin relabelled, re-coted or re-lettered is theirs: it stays as they left it.
    public void A_Row_An_Admin_Changed_Is_Not_The_Official_Act()
    {
        var act = Official("DCH020030");

        Assert.False(DentalActCatalogSeed.NamesOfficialAct(act.CodeActe, act.DesignationFr + " (mon libellé)", act.LettreCle, act.Coefficient));
        Assert.False(DentalActCatalogSeed.NamesOfficialAct(act.CodeActe, act.DesignationFr, act.LettreCle, act.Coefficient + 5m));
        Assert.False(DentalActCatalogSeed.NamesOfficialAct(act.CodeActe, act.DesignationFr, "Z", act.Coefficient));
        Assert.False(DentalActCatalogSeed.NamesOfficialAct(act.CodeActe, act.DesignationFr, act.LettreCle, null));
    }

    [Fact] // A row still on the label we shipped is corrected first, then it is the official act.
    public void A_Shipped_Row_Is_Official_Once_Corrected()
    {
        var shipped = DentalActCatalogSeed.ShippedDefaultFor("DCH020060")!;
        Assert.False(DentalActCatalogSeed.NamesOfficialAct("DCH020060", shipped.DesignationFr, "D", null));

        var corrected = DentalActCatalogSeed.CorrectionFor("DCH020060", shipped.DesignationFr, "D", null)!;

        Assert.True(DentalActCatalogSeed.NamesOfficialAct("DCH020060", corrected.DesignationFr, corrected.LettreCle, corrected.Coefficient));
    }

    [Fact] // A clinic's own act was never in the list we validated.
    public void A_Clinics_Own_Act_Is_Not_Official()
    {
        Assert.False(DentalActCatalogSeed.NamesOfficialAct("MON-ACTE", "Mon acte", "D", 10m));
    }

    [Fact] // A clinic's own act was never ours to price.
    public void A_Clinics_Own_Act_Gets_No_Fee()
    {
        Assert.Null(DentalActCatalogSeed.FeeFor("MON-ACTE", "Mon acte", "D", 10m, null));
    }

    // ===================== the PDF's sections, mirrored in web/lib/cnam-sections.ts =====================

    [Fact] // `CNAM_ACT_SECTIONS` must offer every category the seed writes, in the PDF's order, or a section is lost.
    public void The_Browser_Offers_Exactly_The_Seeded_Sections_In_Order()
    {
        var seeded = DentalActCatalogSeed.Acts.Select(a => a.Category)
            .Append(DentalActCatalogSeed.Consultation)
            .ToHashSet(StringComparer.Ordinal);
        Assert.Equal(11, seeded.Count); // non-vacuity: ten STMDLP categories + « Consultation »
        Assert.Equal(seeded.Order(StringComparer.Ordinal), DentalActCatalogSeed.Sections.Order(StringComparer.Ordinal));

        var source = File.ReadAllText(CnamLibPath());
        var block = Regex.Match(source, @"export const CNAM_ACT_SECTIONS = \[(?<body>[^\]]*)\]");
        Assert.True(block.Success, "CNAM_ACT_SECTIONS not found in web/lib/cnam-sections.ts");
        var offered = Regex.Matches(block.Groups["body"].Value, "\"([^\"]+)\"")
            .Select(m => m.Groups[1].Value)
            .ToList();
        Assert.Equal(DentalActCatalogSeed.Sections, offered);

        var prothese = Regex.Match(source, @"export const PROTHESE_SECTION = ""(?<name>[^""]+)""");
        Assert.True(prothese.Success, "PROTHESE_SECTION not found in web/lib/cnam-sections.ts");
        Assert.Equal(DentalActCatalogSeed.Prothese, prothese.Groups["name"].Value);
    }

    [Fact] // Section VI is DCH060010–DCH060240 — the acts the BS1 prints in « Prothèses dentaires ».
    public void Section_VI_Is_Exactly_The_DCH06_Codes()
    {
        var prothese = DentalActCatalogSeed.Acts.Where(a => a.Category == DentalActCatalogSeed.Prothese)
            .Select(a => a.CodeActe).Order(StringComparer.Ordinal).ToList();
        var dch06 = DentalActCatalogSeed.Acts.Where(a => a.CodeActe.StartsWith("DCH06", StringComparison.Ordinal))
            .Select(a => a.CodeActe).Order(StringComparer.Ordinal).ToList();

        Assert.NotEmpty(prothese);
        Assert.Equal(dch06, prothese);
        Assert.Equal("DCH060010", prothese[0]);
        Assert.Equal("DCH060240", prothese[^1]);
    }

    private static string CnamLibPath([CallerFilePath] string here = "")
    {
        var directory = new DirectoryInfo(Path.GetDirectoryName(here)!);
        while (directory != null
               && !Directory.Exists(Path.Combine(directory.FullName, ".git"))
               && !File.Exists(Path.Combine(directory.FullName, ".git")))
        {
            directory = directory.Parent;
        }

        var path = Path.Combine(
            directory?.FullName ?? throw new DirectoryNotFoundException($"No repository root above {here}."),
            "web", "lib", "cnam-sections.ts");
        return File.Exists(path) ? path : throw new FileNotFoundException("The browser file this guard reads moved.", path);
    }
}
