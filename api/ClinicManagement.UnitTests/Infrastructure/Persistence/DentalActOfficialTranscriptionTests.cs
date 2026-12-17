using System.Globalization;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using ClinicManagement.Domain.Services;
using ClinicManagement.Infrastructure.Persistence;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Persistence;

/// <summary>
/// Pins <see cref="DentalActCatalogSeed.Acts"/> to the reviewed transcription of the STMDLP nomenclature,
/// <c>features/cnam-official-nomenclature/sources/dch-transcription.json</c>, <b>in both directions</b>, and that
/// transcription's accord préalable to CNAM's own list (<c>cnam-liste-des-actes.json</c>).
/// </summary>
/// <remarks>
/// <para>
/// The catalogue has been wrong twice in ways no test could see: first a paraphrase of CNAM's list read from
/// <c>pdftotext</c> (three extraction acts named the wrong tooth group), then CNAM's own numbering — while the list
/// a practising dentist works from is the STMDLP's, which renumbered 55 of the 100 codes and added 44. Every one of
/// those would have been stamped onto a bulletin de soins.
/// </para>
/// <para>
/// ⚠️ The transcription file is the artifact a dentist signs off, so it is the authority: change it first (naming
/// its page), then the seed. A row edited in the seed alone fails here, and so does a row added to the file alone.
/// </para>
/// </remarks>
public class DentalActOfficialTranscriptionTests
{
    private const string SourcesFolder = "features/cnam-official-nomenclature/sources";

    /// <summary><c>DentalActCodeConfiguration</c>'s length for the designation column.</summary>
    private const int DesignationMaxLength = 300;

    private sealed record Row(
        string Code,
        string Designation,
        string Section,
        string Category,
        string LettreCle,
        decimal Cotation,
        decimal Honoraire,
        string CotationStatus,
        string Source,
        bool AccordPrealable,
        IReadOnlyList<string> CnamCodes,
        bool? AccordPrealableCnam,
        string? SourceCnam);

    private sealed record CnamAct(string Code, string Designation, bool AccordPrealable, string Source);

    private static string SourcesPath([CallerFilePath] string here = "") =>
        Path.Combine(RepositoryRoot(here), SourcesFolder.Replace('/', Path.DirectorySeparatorChar));

    private static JsonDocument Read(string file)
    {
        var path = Path.Combine(SourcesPath(), file);

        // Throw rather than skip: a guard that passes when it cannot find its authority reports green while the
        // seed goes unchecked.
        if (!File.Exists(path))
        {
            throw new FileNotFoundException(
                $"{file} is an authority this seed is pinned to and it was not found at {path}. "
                + "If it moved, update this path — do NOT inline the rows here.",
                path);
        }

        return JsonDocument.Parse(File.ReadAllText(path));
    }

    private static string? NullableString(JsonElement e, string name) =>
        e.GetProperty(name).ValueKind == JsonValueKind.Null ? null : e.GetProperty(name).GetString();

    private static List<Row> Transcription()
    {
        using var document = Read("dch-transcription.json");
        return document.RootElement.GetProperty("acts").EnumerateArray()
            .Select(a => new Row(
                a.GetProperty("code").GetString()!,
                a.GetProperty("designation").GetString()!,
                a.GetProperty("section").GetString()!,
                a.GetProperty("category").GetString()!,
                a.GetProperty("lettreCle").GetString()!,
                a.GetProperty("cotation").GetDecimal(),
                a.GetProperty("honoraire").GetDecimal(),
                a.GetProperty("cotationStatus").GetString()!,
                a.GetProperty("source").GetString()!,
                a.GetProperty("accordPrealable").GetBoolean(),
                a.GetProperty("cnamCodes").EnumerateArray().Select(c => c.GetString()!).ToList(),
                a.GetProperty("accordPrealableCnam").ValueKind == JsonValueKind.Null
                    ? null
                    : a.GetProperty("accordPrealableCnam").GetBoolean(),
                NullableString(a, "sourceCnam")))
            .ToList();
    }

    /// <summary>A valeur the list prints above its acts (« D 3,000 DT »).</summary>
    private static decimal LetterValue(string lettreCle)
    {
        using var document = Read("dch-transcription.json");
        var value = document.RootElement.GetProperty("letterValues").EnumerateArray()
            .Single(v => v.GetProperty("lettreCle").GetString() == lettreCle)
            .GetProperty("value").GetString()!;
        return decimal.Parse(value.Replace(" DT", "").Replace(',', '.'), CultureInfo.InvariantCulture);
    }

    private static Dictionary<string, CnamAct> CnamList()
    {
        using var document = Read("cnam-liste-des-actes.json");
        return document.RootElement.GetProperty("acts").EnumerateArray()
            .Select(a => new CnamAct(
                a.GetProperty("code").GetString()!,
                a.GetProperty("designation").GetString()!,
                a.GetProperty("accordPrealable").GetBoolean(),
                a.GetProperty("source").GetString()!))
            .ToDictionary(a => a.Code, StringComparer.Ordinal);
    }

    /// <summary>
    /// Walks to the repository root. ⚠️ <c>.git</c> is a <b>file</b> in a git worktree, not a directory — testing
    /// only for a directory walks past the worktree to the main checkout and reads <i>its</i> copy of the file.
    /// </summary>
    private static string RepositoryRoot(string here)
    {
        var directory = new DirectoryInfo(Path.GetDirectoryName(here)!);
        while (directory != null
               && !Directory.Exists(Path.Combine(directory.FullName, ".git"))
               && !File.Exists(Path.Combine(directory.FullName, ".git")))
        {
            directory = directory.Parent;
        }

        return directory?.FullName
            ?? throw new DirectoryNotFoundException($"No repository root above {here}.");
    }

    [Fact]
    public void Every_Transcribed_Act_Is_Seeded_Exactly_As_Transcribed()
    {
        var seed = DentalActCatalogSeed.Acts.ToDictionary(a => a.CodeActe, StringComparer.Ordinal);

        Assert.All(Transcription(), row =>
        {
            Assert.True(seed.TryGetValue(row.Code, out var act), $"{row.Code} is transcribed but not seeded.");
            Assert.Equal(row.Designation, act!.DesignationFr);
            Assert.Equal(row.Category, act.Category);
            Assert.Equal(row.LettreCle, act.LettreCle);
            Assert.Equal(row.AccordPrealable, act.RequiresAccordPrealable);
        });
    }

    [Fact]
    public void Every_Seeded_Act_Is_In_The_Transcription()
    {
        var transcribed = Transcription().Select(r => r.Code).ToHashSet(StringComparer.Ordinal);

        Assert.All(DentalActCatalogSeed.Acts, act =>
            Assert.True(transcribed.Contains(act.CodeActe), $"{act.CodeActe} is seeded but in no official text."));
    }

    [Fact] // A cotation nobody has confirmed is never seeded — « cotation manquante » is the safe state.
    public void A_Cotation_Is_Seeded_Only_Once_Confirmed()
    {
        var seed = DentalActCatalogSeed.Acts.ToDictionary(a => a.CodeActe, StringComparer.Ordinal);

        Assert.All(Transcription(), row =>
        {
            Assert.Contains(row.CotationStatus, new[] { "aConfirmer", "confirmee" });
            Assert.True(row.Cotation > 0, $"{row.Code} has no transcribed cotation.");

            var expected = row.CotationStatus == "confirmee" ? row.Cotation : (decimal?)null;
            Assert.Equal(expected, seed[row.Code].Coefficient);
        });
    }

    [Fact] // The « Honoraire » column, row for row: the fee the bulletin fills in when the act is picked.
    public void Every_Act_Carries_The_Honoraire_Printed_Beside_It()
    {
        var seed = DentalActCatalogSeed.Acts.ToDictionary(a => a.CodeActe, StringComparer.Ordinal);

        Assert.All(Transcription(), row => Assert.Equal(row.Honoraire, seed[row.Code].Honoraire));
    }

    [Fact] // A cross-check of the reading: the list values D at 3,000 DT, and every D row's fee says so.
    public void A_D_Acts_Honoraire_Is_Its_Cotation_At_The_Lists_Valeur()
    {
        var d = LetterValue("D");
        var rows = Transcription().Where(r => r.LettreCle == "D").ToList();

        Assert.Equal(3.000m, d);
        Assert.Equal(142, rows.Count);
        Assert.All(rows, row => Assert.Equal(row.Cotation * d, row.Honoraire));
    }

    [Theory] // The list prints no valeur for Z, so the two radiographs carry their fees as printed.
    [InlineData("DCH000030", 15)]
    [InlineData("DCH000040", 45)]
    public void A_Radiograph_Carries_Its_Printed_Honoraire(string code, decimal honoraire)
    {
        Assert.Equal(honoraire, DentalActCatalogSeed.Acts.Single(a => a.CodeActe == code).Honoraire);
    }

    [Fact]
    public void Each_Act_Names_The_Pages_It_Was_Read_From()
    {
        var seed = DentalActCatalogSeed.Acts.ToDictionary(a => a.CodeActe, StringComparer.Ordinal);

        Assert.All(Transcription(), row =>
        {
            Assert.Matches(@"^STMDLP 2018 p\.[1-6]$", row.Source);
            var expected = row.Source + (row.SourceCnam is null ? "" : $" · {row.SourceCnam}");
            Assert.Equal(expected, seed[row.Code].Source);
        });
    }

    [Fact] // The STMDLP list: 4 actes isolés and nine sections, 144 codes.
    public void The_Catalogue_Holds_The_144_Stmdlp_Codes_Section_By_Section()
    {
        var rows = Transcription();

        Assert.Equal(144, rows.Count);
        Assert.Equal(144, rows.Select(r => r.Code).Distinct(StringComparer.Ordinal).Count());

        var bySection = rows.GroupBy(r => r.Section).ToDictionary(g => g.Key, g => g.Count());
        Assert.Equal(4, bySection["Actes isolés"]);
        Assert.Equal(12, bySection["I"]);
        Assert.Equal(55, bySection["II"]);
        Assert.Equal(14, bySection["III"]);
        Assert.Equal(8, bySection["IV"]);
        Assert.Equal(17, bySection["V"]);
        Assert.Equal(24, bySection["VI"]);
        Assert.Equal(5, bySection["VII"]);
        Assert.Equal(2, bySection["VIII"]);
        Assert.Equal(3, bySection["IX"]);

        // The section is the code's own digits — a row filed under the wrong heading reads as a wrong code.
        var roman = new Dictionary<string, string>
        {
            ["00"] = "Actes isolés", ["01"] = "I", ["02"] = "II", ["03"] = "III", ["04"] = "IV",
            ["05"] = "V", ["06"] = "VI", ["07"] = "VII", ["08"] = "VIII", ["09"] = "IX",
        };
        Assert.All(rows, r => Assert.Equal(roman[r.Code.Substring(3, 2)], r.Section));

        // One category per section, and no two sections share one: the filter on « Codes CNAM » is the section.
        var categoryBySection = rows.GroupBy(r => r.Section).ToDictionary(g => g.Key, g => g.Select(r => r.Category).Distinct().ToList());
        Assert.All(categoryBySection, kv => Assert.Single(kv.Value));
        Assert.Equal(10, categoryBySection.Values.Select(v => v[0]).Distinct().Count());
    }

    [Fact] // The STMDLP cotes every act D, except the two radiographs, which are Z.
    public void Every_Act_Is_Coted_D_Except_The_Two_Radiographs()
    {
        var z = new[] { "DCH000030", "DCH000040" };

        Assert.All(DentalActCatalogSeed.Acts, act =>
            Assert.Equal(z.Contains(act.CodeActe) ? "Z" : "D", act.LettreCle));
    }

    [Theory] // Rows whose code means something else than in CNAM's numbering — the change a reader will doubt.
    [InlineData("DCH010030", "Supplément pour technique adhésive quel que soit le nombre de faces traitées", 10)]
    [InlineData("DCH020040", "Extraction de plusieurs dents au cours d'une même séance : chaque dent suivante", 5)]
    [InlineData("DCH020300", "Désinsertion musculaire vestibulaire partielle", 50)]
    [InlineData("DCH060200", "Couronne dentaire et élément de bridge", 55)]
    public void A_Renumbered_Code_Names_The_Stmdlp_Act(string code, string designation, decimal cotation)
    {
        var act = DentalActCatalogSeed.Acts.Single(a => a.CodeActe == code);

        Assert.Equal(designation, act.DesignationFr);
        Assert.Equal(cotation, act.Coefficient);
    }

    [Fact] // The estimate's off-list set is the transcription's « no CNAM code » rows, both ways.
    public void The_Acts_Refused_An_Estimate_Are_Exactly_Those_Cnams_List_Does_Not_Carry()
    {
        var offList = Transcription().Where(r => r.CnamCodes.Count == 0).Select(r => r.Code).ToHashSet();

        Assert.Equal(48, offList.Count);
        Assert.Equal(offList.Order(), CnamActList.CodesAbsentFromCnamList.Order());
        Assert.All(Transcription().Where(r => r.CnamCodes.Count > 0), r => Assert.False(CnamActList.IsAbsent(r.Code)));
    }

    [Fact] // Accord préalable comes from CNAM's own list, so every correspondence must be readable there.
    public void The_Cnam_Correspondence_Is_Read_From_Cnams_Own_List()
    {
        var cnam = CnamList();
        var rows = Transcription();

        Assert.Equal(100, cnam.Count);
        Assert.All(rows, row =>
        {
            Assert.All(row.CnamCodes, c => Assert.True(cnam.ContainsKey(c), $"{row.Code} names {c}, absent from CNAM's list."));

            if (row.CnamCodes.Count == 0)
            {
                Assert.Null(row.AccordPrealableCnam);
                Assert.Null(row.SourceCnam);
                return;
            }

            var flags = row.CnamCodes.Select(c => cnam[c].AccordPrealable).Distinct().ToList();
            Assert.Single(flags);
            Assert.Equal(flags[0], row.AccordPrealableCnam);
            Assert.Equal(string.Join(" + ", row.CnamCodes.Select(c => cnam[c].Source).Distinct()), row.SourceCnam);
        });

        // Two CNAM acts have no STMDLP act: the pulpotomie and the canine incluse. Every other one is matched.
        var matched = rows.SelectMany(r => r.CnamCodes).ToHashSet(StringComparer.Ordinal);
        Assert.Equal(new[] { "DCH010060", "DCH020150" }, cnam.Keys.Where(c => !matched.Contains(c)).OrderBy(c => c, StringComparer.Ordinal));
    }

    [Fact] // The only departure from CNAM's flag is the 2019 prothèse rule — and it is named, not hidden.
    public void Accord_Prealable_Departs_From_Cnam_Only_On_Prothese()
    {
        var rows = Transcription();

        var departures = rows
            .Where(r => r.AccordPrealableCnam is not null && r.AccordPrealable != r.AccordPrealableCnam)
            .Select(r => r.Code)
            .ToList();
        var prothese = rows.Where(r => r.Section == "VI" && r.AccordPrealableCnam is not null).Select(r => r.Code).ToList();
        Assert.NotEmpty(prothese);
        Assert.Equal(prothese, departures);
        Assert.All(rows.Where(r => r.Section == "VI"), r => Assert.False(r.AccordPrealable));

        // A row CNAM does not list takes its section's flag when CNAM's is the same for the whole section, else none.
        Assert.All(rows.Where(r => r.AccordPrealableCnam is null && r.Section != "VI"), row =>
        {
            var sectionFlags = rows
                .Where(r => r.Section == row.Section && r.AccordPrealableCnam is not null)
                .Select(r => r.AccordPrealableCnam!.Value)
                .Distinct()
                .ToList();
            Assert.Equal(sectionFlags.Count == 1 && sectionFlags[0], row.AccordPrealable);
        });
    }

    [Fact] // So the startup correction never has to move a flag on a renumbered code: CNAM's and ours agree.
    public void A_Code_In_Both_Lists_Keeps_Cnams_Accord_Prealable_Outside_Prothese()
    {
        var cnam = CnamList();

        var shared = Transcription().Where(r => r.Section != "VI" && cnam.ContainsKey(r.Code)).ToList();
        Assert.NotEmpty(shared);
        Assert.All(shared, r => Assert.Equal(cnam[r.Code].AccordPrealable, r.AccordPrealable));
    }

    [Fact] // A longer designation fails `dotnet ef database update` inside the shipped AddDentalCore migration.
    public void Every_Designation_Fits_The_Column()
    {
        Assert.All(DentalActCatalogSeed.Acts, act =>
            Assert.True(act.DesignationFr.Length <= DesignationMaxLength,
                $"{act.CodeActe}: {act.DesignationFr.Length} characters."));
    }

    [Fact] // Verbatim means no tidying: no doubled space, no leading or trailing blank.
    public void Every_Designation_Is_Trimmed_Text()
    {
        Assert.All(DentalActCatalogSeed.Acts, act =>
        {
            Assert.Equal(act.DesignationFr.Trim(), act.DesignationFr);
            Assert.DoesNotContain("  ", act.DesignationFr);
        });
    }

    [Fact] // A source PDF swapped for another is a review event, not a silent edit.
    public void Every_Source_Pdf_Matches_The_Hash_Its_Readme_Records()
    {
        var folder = SourcesPath();
        var readme = File.ReadAllText(Path.Combine(folder, "README.md"));
        var recorded = Regex.Matches(readme, @"`(?<file>[^`]+\.pdf)`[^\n]*?`(?<hash>[0-9a-f]{64})`")
            .ToDictionary(m => m.Groups["file"].Value, m => m.Groups["hash"].Value, StringComparer.Ordinal);
        var pdfs = Directory.GetFiles(folder, "*.pdf").Select(Path.GetFileName).ToList();

        Assert.NotEmpty(pdfs);
        Assert.Contains("stmdlp-nomenclature-honoraires-2018.pdf", pdfs);
        Assert.Equal(pdfs.OrderBy(f => f, StringComparer.Ordinal), recorded.Keys.OrderBy(f => f, StringComparer.Ordinal));
        Assert.All(pdfs, file =>
        {
            var hash = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(Path.Combine(folder, file!)))).ToLowerInvariant();
            Assert.Equal(recorded[file!], hash);
        });
    }
}
