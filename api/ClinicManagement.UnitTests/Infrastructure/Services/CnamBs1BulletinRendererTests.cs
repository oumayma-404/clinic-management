using System.Collections;
using System.Reflection;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Infrastructure.Services;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Services;

/// <summary>
/// CNAM BS1 official-form overlay renderer. The renderer is <c>internal</c> and its parsing/formatting
/// logic lives on private nested types (<c>Bs1Model</c>/<c>Bs1Act</c>) and private static helpers, so the
/// pure-logic cases are exercised via reflection (no public seam, and the coordinate stamping itself is a
/// geometry concern verified numerically + visually — see progress.md). The overflow-paging and fail-fast
/// behaviours are exercised end-to-end through the public <c>Render</c> method, using the BS1 asset that the
/// Infrastructure project copies into the test output and the OS sans-serif font the resolver loads.
/// </summary>
public class CnamBs1BulletinRendererTests
{
    private static readonly Type RendererType =
        typeof(QrCodeGenerator).Assembly.GetType("ClinicManagement.Infrastructure.Services.CnamBs1BulletinRenderer")!;

    private static readonly Type Bs1ModelType = RendererType.GetNestedType("Bs1Model", BindingFlags.NonPublic)!;
    private static readonly Type Bs1ActType = RendererType.GetNestedType("Bs1Act", BindingFlags.NonPublic)!;

    // ---- reflection helpers ----

    private static object BuildModel(Dictionary<string, string> content, string patientName = "", string? patientAge = null)
    {
        var data = new MedicalDocumentPdfData
        {
            DocumentType = "bulletin-cnam",
            PatientName = patientName,
            PatientAge = patientAge,
            Content = content,
        };

        var from = Bs1ModelType.GetMethod("From", BindingFlags.Public | BindingFlags.Static)!;
        return from.Invoke(null, new object[] { data })!;
    }

    private static string Prop(object model, string name) =>
        (string)Bs1ModelType.GetProperty(name)!.GetValue(model)!;

    private static IReadOnlyList<object> Acts(object model) =>
        ((IEnumerable)Bs1ModelType.GetProperty("Acts")!.GetValue(model)!).Cast<object>().ToList();

    private static string ActProp(object act, string name) =>
        (string)Bs1ActType.GetProperty(name)!.GetValue(act)!;

    // Each sheet as (soins codes, prothèse codes), in the order the renderer stamps them.
    private static IReadOnlyList<(string[] Soins, string[] Protheses)> Sheets(object model)
    {
        var actsList = Bs1ModelType.GetProperty("Acts")!.GetValue(model)!;
        var paginate = RendererType.GetMethod("Paginate", BindingFlags.NonPublic | BindingFlags.Static)!;
        var pages = (IEnumerable)paginate.Invoke(null, new[] { actsList })!;
        string[] Codes(object page, string table) =>
            ((IEnumerable)page.GetType().GetProperty(table)!.GetValue(page)!).Cast<object>()
                .Select(a => ActProp(a, "CodeActe")).ToArray();
        return pages.Cast<object>().Select(p => (Codes(p, "Soins"), Codes(p, "Protheses"))).ToList();
    }

    private static byte[] Render(MedicalDocumentPdfData data)
    {
        var renderer = Activator.CreateInstance(RendererType, nonPublic: true)!;
        var method = RendererType.GetMethod("Render", BindingFlags.Public | BindingFlags.Instance)!;
        try
        {
            return (byte[])method.Invoke(renderer, new object[] { data })!;
        }
        catch (TargetInvocationException ex) when (ex.InnerException != null)
        {
            throw ex.InnerException;
        }
    }

    private static string ActsJson(int count, int protheses = 0)
    {
        var items = Enumerable.Range(1, count + protheses).Select(i => i <= count
            ? $"{{\"date\":\"2026-07-{i:D2}\",\"teeth\":\"{i}\",\"codeActe\":\"D0{i}\",\"cotation\":\"C2\",\"honoraires\":\"45.5\"}}"
            : $"{{\"date\":\"2026-07-{i:D2}\",\"teeth\":\"{i}\",\"codeActe\":\"P0{i}\",\"cotation\":\"D200\",\"honoraires\":\"600\",\"prothese\":true}}");
        return "[" + string.Join(",", items) + "]";
    }

    // ===================== Honoraires formatting (AC-3) =====================

    // [AC-3] TND with 3 decimals (millimes), no currency symbol — and since `adoption-qa-k` K8 a **decimal
    // comma**, the fr-TN convention every other number in the product already uses. The expectations below used
    // to be periods, which is what pinned the defect: the renderer printed `30.000` on a CNAM document while the
    // editor's own on-screen figure, two panes away, showed `30,000 DT` via `formatDT`.
    //
    // ⚠️ Note the input side is unchanged and still accepts BOTH separators: a comma is what a Tunisian types and
    // a period is what the « pré-remplir » path seeds, so `FormatHonoraires` normalises on the way in and applies
    // the form's convention on the way out. The two cultures are deliberately different — see the method.
    [Theory]
    [InlineData("12.5", "12,500")]
    [InlineData("0", "0,000")]
    [InlineData("150", "150,000")]
    [InlineData("12.345", "12,345")]
    // fix-document-cnam-accuracy #3: ',' is the Tunisian DECIMAL separator, not a thousands separator.
    // Before the fix these parsed ~1000× too large (e.g. "12,000" → "12000.000").
    [InlineData("12,000", "12,000")]
    [InlineData("35,500", "35,500")]
    [InlineData("12,5", "12,500")]
    // K8: a four-digit amount must not acquire a group separator — the honoraires column is calibrated for a
    // comma-for-period swap and nothing wider (fr-TN's own group separator is a non-breaking space).
    [InlineData("1234.5", "1234,500")]
    public void Honoraires_Formatted_To_Three_Decimals(string raw, string expected)
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["acts"] = $"[{{\"date\":\"2026-07-20\",\"honoraires\":\"{raw}\"}}]",
        });

        Assert.Equal(expected, ActProp(Acts(model).Single(), "Honoraires"));
    }

    [Theory] // [AC-3] Non-numeric / empty honoraires are passed through, never NaN or a symbol.
    [InlineData("abc", "abc")]
    [InlineData("", "")]
    public void Honoraires_NonNumeric_Or_Empty_PassedThrough(string raw, string expected)
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["acts"] = $"[{{\"date\":\"2026-07-20\",\"honoraires\":\"{raw}\"}}]",
        });

        Assert.Equal(expected, ActProp(Acts(model).Single(), "Honoraires"));
    }

    // ===================== Date formatting =====================

    [Theory] // ISO editor dates become the French dd/MM/yyyy the form expects; unparseable input is kept verbatim.
    [InlineData("2026-07-20", "20/07/2026")]
    [InlineData("notadate", "notadate")]
    [InlineData("", "")]
    public void Act_Date_Formatted_As_French_Date(string raw, string expected)
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["acts"] = $"[{{\"date\":\"{raw}\",\"honoraires\":\"1\"}}]",
        });

        Assert.Equal(expected, ActProp(Acts(model).Single(), "Date"));
    }

    // ===================== Acts parsing robustness =====================

    [Theory] // Malformed / non-array acts JSON must render the form without acts rather than throw.
    [InlineData("not json")]
    [InlineData("{\"date\":\"2026-07-20\"}")] // a JSON object, not an array
    [InlineData("")]
    public void Malformed_Or_NonArray_Acts_Json_Yields_Empty_List(string actsJson)
    {
        var model = BuildModel(new Dictionary<string, string> { ["acts"] = actsJson });

        Assert.Empty(Acts(model));
    }

    [Fact] // [AC-5] An act missing its code/cotation still keeps its date and honoraires.
    public void Act_Missing_Code_And_Cotation_Still_Has_Date_And_Honoraires()
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["acts"] = "[{\"date\":\"2026-07-20\",\"teeth\":\"11\",\"honoraires\":\"30\"}]",
        });

        var act = Acts(model).Single();
        Assert.Equal(string.Empty, ActProp(act, "CodeActe"));
        Assert.Equal(string.Empty, ActProp(act, "Cotation"));
        Assert.Equal("20/07/2026", ActProp(act, "Date"));
        Assert.Equal("30,000", ActProp(act, "Honoraires"));
    }

    // ===================== Legacy act codes survive the K1 catalogue swap =====================

    [Theory] // [K1] Re-pointing the *picker* at the DCH catalogue must not rewrite history.
    [InlineData("DETART")]      // a CnamCatalogSeed mnemonic — what every pre-K1 bulletin holds
    [InlineData("OBT-2F")]
    [InlineData("EXT-SIMPLE")]
    [InlineData("DCH020030")]   // and a real DCH code, which is what the picker supplies now
    public void Stored_Act_Code_Is_Stamped_Verbatim_Whatever_Catalogue_It_Came_From(string codeActe)
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["acts"] = $"[{{\"date\":\"2026-07-20\",\"codeActe\":\"{codeActe}\",\"honoraires\":\"30\"}}]",
        });

        // The stored rows are a snapshot: the renderer stamps whatever the row holds, with no catalogue lookup and
        // no validation. That is what keeps a document saved with a mnemonic openable and printable after K1 —
        // the whole point of changing the picker's *read* rather than migrating the stored acts.
        Assert.Equal(codeActe, ActProp(Acts(model).Single(), "CodeActe"));
    }

    [Fact] // [K1] A whole legacy mnemonic-coded bulletin still renders end-to-end.
    public void Render_Succeeds_For_A_Legacy_Mnemonic_Coded_Bulletin()
    {
        var data = SampleData(
            "[{\"date\":\"2026-07-20\",\"teeth\":\"11\",\"codeActe\":\"DETART\",\"cotation\":\"D 10\",\"honoraires\":\"30\"}]");

        var bytes = Render(data);

        Assert.True(bytes.Length > 0);
        using var doc = PdfReader.Open(new MemoryStream(bytes), PdfDocumentOpenMode.Import);
        Assert.Equal(2, doc.PageCount);
    }

    // ===================== Identifiant unique: the comb has a fixed number of cells (K7) =====================

    [Fact] // An over-length identifiant renders (its cells left blank, a Warning logged) rather than throwing.
    public void Render_Succeeds_With_An_Over_Length_Identifiant_Unique()
    {
        var data = SampleData(ActsJson(1));
        data.Content["identifiantUnique"] = "12345678901234";

        var bytes = Render(data);

        Assert.True(bytes.Length > 0);
        using var doc = PdfReader.Open(new MemoryStream(bytes), PdfDocumentOpenMode.Import);
        Assert.Equal(2, doc.PageCount);
    }

    [Fact] // The model keeps the full identifiant; the drawing decides to leave the cells blank.
    public void Over_Length_Identifiant_Is_Not_Truncated_In_The_Model()
    {
        var model = BuildModel(new Dictionary<string, string> { ["identifiantUnique"] = "12345678901234" });

        Assert.Equal("12345678901234", Prop(model, "IdentifiantUnique"));
    }

    // ===================== Acts are printed oldest first =====================

    [Fact] // Whatever order the acts were saved in, the paper reads oldest first; an undated row goes last.
    public void Acts_Are_Ordered_Oldest_First_With_Undated_Last()
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["acts"] = "[{\"date\":\"2026-07-20\",\"teeth\":\"C\"},{\"date\":\"\",\"teeth\":\"X\"},"
                + "{\"date\":\"2026-07-03\",\"teeth\":\"A\"},{\"date\":\"2026-07-10\",\"teeth\":\"B\"}]",
        });

        Assert.Equal(new[] { "A", "B", "C", "X" }, Acts(model).Select(a => ActProp(a, "Teeth")));
        Assert.Equal("03/07/2026", ActProp(Acts(model)[0], "Date"));
    }

    [Fact] // Two acts of one day keep the order they were saved in.
    public void Acts_Of_The_Same_Day_Keep_Their_Saved_Order()
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["acts"] = "[{\"date\":\"2026-07-10\",\"teeth\":\"first\"},{\"date\":\"2026-07-10\",\"teeth\":\"second\"}]",
        });

        Assert.Equal(new[] { "first", "second" }, Acts(model).Select(a => ActProp(a, "Teeth")));
    }

    // ===================== Empty identity (AC-5) =====================

    [Fact] // [AC-5] A patient with no CNAM identity produces a model with blank fields (no nulls), not an exception.
    public void From_Empty_Content_Produces_Blank_Model_Without_Throwing()
    {
        var model = BuildModel(new Dictionary<string, string>());

        Assert.Equal(string.Empty, Prop(model, "IdentifiantUnique"));
        Assert.Equal(string.Empty, Prop(model, "Regime"));
        Assert.Equal(string.Empty, Prop(model, "AssureFirstName"));
        Assert.Equal(string.Empty, Prop(model, "AssurePostalCode"));
        Assert.Null(model.GetType().GetProperty("CareType")); // the cadre de soins is ticked by hand
        Assert.Empty(Acts(model));
    }

    // ===================== Régime / lien unknown value (edge case) =====================

    [Fact] // Edge: an unknown régime/lien value is preserved verbatim, so the stamp switch ticks nothing.
    public void Unknown_Regime_And_Lien_Preserved_Verbatim()
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["regime"] = "RégimeInconnu",
            ["maladeLien"] = "LienInconnu",
        });

        Assert.Equal("RégimeInconnu", Prop(model, "Regime"));
        Assert.Equal("LienInconnu", Prop(model, "MaladeLien"));
    }

    [Fact] // Known régime/lien values carry through unchanged for the stamp switch to match.
    public void Known_Regime_And_Lien_Carried_Through()
    {
        var model = BuildModel(new Dictionary<string, string>
        {
            ["regime"] = "CNSS",
            ["maladeLien"] = "Conjoint",
        });

        Assert.Equal("CNSS", Prop(model, "Regime"));
        Assert.Equal("Conjoint", Prop(model, "MaladeLien"));
    }

    // ===================== Malade name-split fallback (AC-5 robustness) =====================

    [Fact] // Documents saved before the FE plumbing have no malade name keys: fall back to splitting PatientName.
    public void Malade_Name_Falls_Back_To_Splitting_PatientName()
    {
        var model = BuildModel(new Dictionary<string, string>(), patientName: "Jean Dupont");

        Assert.Equal("Jean", Prop(model, "MaladeFirstName"));
        Assert.Equal("Dupont", Prop(model, "MaladeLastName"));
    }

    [Fact] // A single-token patient name maps to the first name with an empty last name.
    public void Malade_Name_Fallback_Single_Token()
    {
        var model = BuildModel(new Dictionary<string, string>(), patientName: "Jean");

        Assert.Equal("Jean", Prop(model, "MaladeFirstName"));
        Assert.Equal(string.Empty, Prop(model, "MaladeLastName"));
    }

    [Fact] // Explicit malade keys win over the PatientName fallback.
    public void Malade_Name_Explicit_Keys_Win_Over_Fallback()
    {
        var model = BuildModel(
            new Dictionary<string, string> { ["maladeFirstName"] = "Ali", ["maladeLastName"] = "Ben Salah" },
            patientName: "Jean Dupont");

        Assert.Equal("Ali", Prop(model, "MaladeFirstName"));
        Assert.Equal("Ben Salah", Prop(model, "MaladeLastName"));
    }

    // ===================== Act pagination (AC-4) =====================

    [Theory] // [AC-4] Six soins or five prothèses per sheet; whichever overflows first adds a copy of the page.
    [InlineData(0, 0, new[] { 0 }, new[] { 0 })]
    [InlineData(6, 0, new[] { 6 }, new[] { 0 })]
    [InlineData(7, 0, new[] { 6, 1 }, new[] { 0, 0 })]
    [InlineData(13, 0, new[] { 6, 6, 1 }, new[] { 0, 0, 0 })]
    [InlineData(6, 1, new[] { 6 }, new[] { 1 })]
    [InlineData(0, 5, new[] { 0 }, new[] { 5 })]
    [InlineData(0, 6, new[] { 0, 0 }, new[] { 5, 1 })]
    [InlineData(7, 11, new[] { 6, 1, 0 }, new[] { 5, 5, 1 })]
    public void Acts_Fill_Six_Soins_And_Five_Protheses_Per_Sheet(int soins, int protheses, int[] soinsSizes, int[] protheseSizes)
    {
        var model = BuildModel(new Dictionary<string, string> { ["acts"] = ActsJson(soins, protheses) });

        var sheets = Sheets(model);

        Assert.Equal(soinsSizes, sheets.Select(s => s.Soins.Length));
        Assert.Equal(protheseSizes, sheets.Select(s => s.Protheses.Length));
    }

    [Fact] // A prothèse act prints in « Prothèses dentaires », never in the soins table — and the reverse.
    public void A_Prothese_Act_Goes_In_The_Prothese_Table_Only()
    {
        var model = BuildModel(new Dictionary<string, string> { ["acts"] = ActsJson(2, 1) });

        var sheet = Assert.Single(Sheets(model));

        Assert.Equal(new[] { "D01", "D02" }, sheet.Soins);
        Assert.Equal(new[] { "P03" }, sheet.Protheses);
    }

    [Theory] // A bulletin saved before the flag existed — or with it false — prints every act in the soins table.
    [InlineData("")]
    [InlineData(",\"prothese\":false")]
    [InlineData(",\"prothese\":\"non\"")]
    public void An_Act_Without_The_Prothese_Flag_Stays_In_The_Soins_Table(string flag)
    {
        var json = $"[{{\"date\":\"2026-07-01\",\"codeActe\":\"DCH060010\",\"honoraires\":\"600\"{flag}}}]";
        var model = BuildModel(new Dictionary<string, string> { ["acts"] = json });

        var sheet = Assert.Single(Sheets(model));

        Assert.Equal(new[] { "DCH060010" }, sheet.Soins);
        Assert.Empty(sheet.Protheses);
    }

    [Fact] // The flag may arrive as the string the editor's content map stores.
    public void The_Prothese_Flag_Is_Read_From_A_String_Too()
    {
        var json = "[{\"date\":\"2026-07-01\",\"codeActe\":\"DCH060010\",\"prothese\":\"true\"}]";
        var model = BuildModel(new Dictionary<string, string> { ["acts"] = json });

        Assert.Equal(new[] { "DCH060010" }, Assert.Single(Sheets(model)).Protheses);
    }

    // ===================== End-to-end Render =====================

    [Fact] // [AC-1] Rendering produces a real (non-empty) PDF with at least the two BS1 pages.
    public void Render_Produces_Valid_Bs1_Pdf()
    {
        var data = SampleData(ActsJson(2));

        var bytes = Render(data);

        Assert.NotNull(bytes);
        Assert.True(bytes.Length > 0);
        using var doc = PdfReader.Open(new MemoryStream(bytes), PdfDocumentOpenMode.Import);
        Assert.True(doc.PageCount >= 2);
    }

    [Fact] // [AC-4] More than six acts append copies of the identity+acts page so nothing is dropped.
    public void Render_Appends_Pages_When_Acts_Exceed_Six()
    {
        // 13 acts → three act-pages (6+6+1); the base BS1 is 2 pages, so two extra pages are appended → 4.
        var data = SampleData(ActsJson(13));

        var bytes = Render(data);

        using var doc = PdfReader.Open(new MemoryStream(bytes), PdfDocumentOpenMode.Import);
        Assert.Equal(4, doc.PageCount);
    }

    [Fact] // Six soins and five prothèses fill one sheet; a sixth prothèse appends a copy.
    public void Render_Adds_A_Sheet_Only_When_The_Prothese_Table_Is_Full()
    {
        using (var one = PdfReader.Open(new MemoryStream(Render(SampleData(ActsJson(6, 5)))), PdfDocumentOpenMode.Import))
        {
            Assert.Equal(2, one.PageCount);
        }

        using var two = PdfReader.Open(new MemoryStream(Render(SampleData(ActsJson(0, 6)))), PdfDocumentOpenMode.Import);
        Assert.Equal(3, two.PageCount);
    }

    [Fact] // [AC-5] A patient with no CNAM identity still yields the form (acts filled) without extra pages.
    public void Render_Succeeds_With_No_Cnam_Identity()
    {
        var data = new MedicalDocumentPdfData
        {
            DocumentType = "bulletin-cnam",
            Content = new Dictionary<string, string> { ["acts"] = ActsJson(2) },
        };

        var bytes = Render(data);

        Assert.True(bytes.Length > 0);
        using var doc = PdfReader.Open(new MemoryStream(bytes), PdfDocumentOpenMode.Import);
        Assert.Equal(2, doc.PageCount);
    }

    [Fact] // [AC-6] A missing BS1 asset fails fast with a clear French operator message (never a blank PDF).
    public void Render_Fails_Fast_With_French_Message_When_Bs1_Asset_Missing()
    {
        var assetPath = Path.Combine(AppContext.BaseDirectory, "Assets", "BS1.pdf");
        var stashed = assetPath + ".stashed";
        Assert.True(File.Exists(assetPath), "Expected the BS1 asset to be copied into the test output.");

        File.Move(assetPath, stashed);
        try
        {
            var ex = Assert.Throws<InvalidOperationException>(() => Render(SampleData(ActsJson(1))));
            Assert.Contains("BS1", ex.Message);
        }
        finally
        {
            File.Move(stashed, assetPath);
        }
    }

    private static MedicalDocumentPdfData SampleData(string actsJson) => new()
    {
        DocumentType = "bulletin-cnam",
        PatientName = "Jean Dupont",
        PatientAge = "1990-01-15",
        Content = new Dictionary<string, string>
        {
            ["identifiantUnique"] = "1234567890",
            ["regime"] = "CNSS",
            ["assureFirstName"] = "Jean",
            ["assureLastName"] = "Dupont",
            ["assureAddress"] = "12 rue de Tunis",
            ["assurePostalCode"] = "1000",
            ["maladeLien"] = "Assuré lui-même",
            ["careType"] = "MO", // saved before the field went; ignored, the box is ticked by hand
            ["doctorCodeProfessionnel"] = "PS-001",
            ["patientPhone"] = "20123456",
            ["acts"] = actsJson,
        },
    };
}
