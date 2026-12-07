using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using ClinicManagement.Application.Features.Patients.FicheReading;
using ClinicManagement.Application.Features.ProcedureTypes;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.ValueObjects;
using ClinicManagement.Infrastructure.Persistence;

namespace ClinicManagement.UnitTests.Features.Patients.FicheReading;

/// <summary>
/// Drives <see cref="FicheTextReader"/> from <c>FicheReaderCorpus.json</c>: sentences the way a dentist writes or
/// dictates a séance, each with the fiche it must fill, read against the SEEDED acts and drugs.
///
/// <para>Every case is checked and every failure reported in one run, rendered as text so a red case reads as a
/// diff. Every field is asserted, empty ones included: a note that appears from nowhere is a defect too.</para>
/// </summary>
public class FicheTextReaderCorpusTests
{
    private sealed record ExpectedAct(
        string Act, int[] Teeth, int[] Pontics, string? Surfaces, bool Unfinished, int? Step = null,
        string? StepLabel = null);

    private sealed record ExpectedMoney(decimal? Total, decimal? Paid);

    private sealed record ExpectedLine(
        string Name, bool Catalogue, string Dosage, string? Dose, string? Times, string? Duration, string? Unit,
        string? Route);

    private sealed record Case(
        string Id, string Text, DateOnly Day, List<ExpectedAct> Acts, List<ExpectedLine> Medications,
        List<string> Examens, List<string> Notes, List<string> Important, List<string> Unread,
        ExpectedMoney? Money);

    private static readonly Lazy<List<Case>> Cases = new(() => Load());

    /// <summary>The seeded catalogue, ids derived from the act names (the seed carries none).</summary>
    internal static FicheVocabulary SeededVocabulary { get; } = new(
        ProcedureTypeCatalogSeed.Rows
            .Select(r => new VocabularyAct(MedicationCatalogSeed.DeterministicGuid($"act:{r.Name}"), r.Name,
                (r.DefaultSteps ?? Array.Empty<ProcedureStepTemplate>()).Select(s => s.Label).ToList()))
            .ToList(),
        MedicationCatalogSeed.Medications
            .Select(m => new VocabularyDrug(m.Id, m.BrandName, m.Form, m.Strength, m.Dcis))
            .ToList());

    [Fact]
    public void Every_Corpus_Sentence_Fills_The_Fiche_As_Expected()
    {
        var failures = new List<string>();
        foreach (var c in Cases.Value)
        {
            var actual = Render(FicheTextReader.Read(c.Text, SeededVocabulary, c.Day));
            var expected = Render(c);
            if (actual != expected)
            {
                failures.Add($"── {c.Id} « {c.Text.Replace("\n", "⏎")} »\n   expected:\n{expected}   actual:\n{actual}");
            }
        }

        Assert.True(failures.Count == 0,
            $"{failures.Count} of {Cases.Value.Count} sentences read differently:\n\n{string.Join("\n", failures)}");
    }

    [Fact]
    public void The_Corpus_Covers_Every_Field()
    {
        var cases = Cases.Value;
        Assert.True(cases.Count >= 50, $"only {cases.Count} cases");
        Assert.Contains(cases, c => c.Acts.Any(a => a.Pontics.Length > 0));
        Assert.Contains(cases, c => c.Acts.Any(a => a.Unfinished));
        Assert.Contains(cases, c => c.Acts.Any(a => a.Surfaces is not null));
        Assert.Contains(cases, c => c.Medications.Any(m => m.Catalogue));
        Assert.Contains(cases, c => c.Medications.Any(m => !m.Catalogue));
        Assert.Contains(cases, c => c.Medications.Any(m => m.Route is not null));
        Assert.Contains(cases, c => c.Examens.Count > 0);
        Assert.Contains(cases, c => c.Important.Count > 0);
        Assert.Contains(cases, c => c.Unread.Count > 0);
        Assert.Contains(cases, c => c.Acts.Any(a => a.Step is not null && a.StepLabel is null));
        Assert.Contains(cases, c => c.Acts.Any(a => a.StepLabel is not null));
        Assert.Contains(cases, c => c.Money?.Total is not null);
        Assert.Contains(cases, c => c.Money?.Paid is not null);
        Assert.Equal(cases.Count, cases.Select(c => c.Id).Distinct().Count());
    }

    [Fact]
    public void Every_Unread_Fragment_Is_One_Of_The_Notes_Character_For_Character()
    {
        foreach (var c in Cases.Value)
        {
            var reading = FicheTextReader.Read(c.Text, SeededVocabulary, c.Day);
            foreach (var fragment in reading.Unread)
            {
                Assert.True(reading.Notes.Contains(fragment), $"{c.Id}: unread « {fragment} » is not a note");
            }
        }
    }

    [Fact]
    public void Every_Act_And_Line_Quotes_The_Doctors_Own_Words()
    {
        foreach (var c in Cases.Value)
        {
            var said = Collapse(c.Text);
            var reading = FicheTextReader.Read(c.Text, SeededVocabulary, c.Day);
            foreach (var act in reading.Acts)
            {
                Assert.True(Quotes(said, act.Evidence), $"{c.Id}: act evidence « {act.Evidence} » is not in the text");
                Assert.Equal(act.ProcedureName,
                    SeededVocabulary.Acts.Single(a => a.Id == act.ProcedureTypeId).Name);
                Assert.All(act.Teeth, t => Assert.True(FdiTooth.IsValid(t), $"{c.Id}: tooth {t}"));
                Assert.Equal(act.Teeth.Order().Distinct(), act.Teeth);
                Assert.All(act.PonticTeeth, t => Assert.Contains(t, act.Teeth));
            }

            foreach (var line in reading.Medications)
            {
                Assert.True(Quotes(said, line.Evidence), $"{c.Id}: line evidence « {line.Evidence} » is not in the text");
            }
        }
    }

    [Fact]
    public void A_Line_Taken_From_The_Catalogue_Carries_That_Entry_Word_For_Word()
    {
        foreach (var c in Cases.Value)
        {
            foreach (var line in FicheTextReader.Read(c.Text, SeededVocabulary, c.Day).Medications)
            {
                if (line.MedicationId is not { } id)
                {
                    Assert.Null(line.Dci);
                    continue;
                }

                var drug = SeededVocabulary.Drugs.Single(d => d.Id == id);
                Assert.Equal(drug.Strength, line.Dosage);
                Assert.Equal(drug.Dcis, line.Dci);
                Assert.StartsWith(drug.BrandName, line.Name, StringComparison.Ordinal);
            }
        }
    }

    [Fact]
    public void Reading_Twice_Gives_The_Same_Fiche()
    {
        foreach (var c in Cases.Value)
        {
            Assert.Equal(
                Render(FicheTextReader.Read(c.Text, SeededVocabulary, c.Day)),
                Render(FicheTextReader.Read(c.Text, SeededVocabulary, c.Day)));
        }
    }

    [Fact]
    public void An_Act_Is_Only_Ever_One_Of_The_Clinics_Own()
    {
        var vocabulary = new FicheVocabulary(
            new[] { new VocabularyAct(Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001"), "Détartrage") },
            Array.Empty<VocabularyDrug>());

        var reading = FicheTextReader.Read("Détartrage, compo 36, Doliprane 1g", vocabulary, new DateOnly(2026, 12, 3));

        Assert.Equal(new[] { "Détartrage" }, reading.Acts.Select(a => a.ProcedureName));
        Assert.Empty(reading.Medications);
        Assert.Contains(reading.Notes, n => n.Contains("compo 36", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(reading.Notes, n => n.Contains("Doliprane", StringComparison.Ordinal));
    }

    [Fact]
    public void Two_Acts_With_Close_Names_Read_The_One_Said_Whole()
    {
        var vocabulary = new FicheVocabulary(
            new[]
            {
                new VocabularyAct(Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001"), "Facette"),
                new VocabularyAct(Guid.Parse("aaaaaaaa-0000-0000-0000-000000000002"), "Facette (par élément)"),
            },
            Array.Empty<VocabularyDrug>());

        var reading = FicheTextReader.Read("facette 11", vocabulary, new DateOnly(2026, 12, 3));

        var act = Assert.Single(reading.Acts);
        Assert.Equal("Facette", act.ProcedureName);
        Assert.Equal(new[] { 11 }, act.Teeth);
    }

    [Theory]
    [InlineData("empreinte gouttière", "Gouttière occlusale (bruxisme)", null)]
    [InlineData("scellement couronne provisoire 11", "Couronne provisoire", null)]
    [InlineData("préparation canalaire 46", "Inlay-core (reconstitution corono-radiculaire)", 1)]
    [InlineData("empreinte couronne 26", "Couronne / bridge (par élément)", 2)]
    public void A_One_Word_Step_Of_Another_Act_Is_Not_A_Seance_Of_It(string text, string act, int? step)
    {
        var vocabulary = new FicheVocabulary(
            new[]
            {
                new VocabularyAct(Guid.Parse("bbbbbbbb-0000-0000-0000-000000000001"), "Couronne / bridge (par élément)",
                    new[] { "Préparation", "Empreinte", "Scellement" }),
                new VocabularyAct(Guid.Parse("bbbbbbbb-0000-0000-0000-000000000002"), "Gouttière occlusale (bruxisme)"),
                new VocabularyAct(Guid.Parse("bbbbbbbb-0000-0000-0000-000000000003"), "Couronne provisoire"),
                new VocabularyAct(Guid.Parse("bbbbbbbb-0000-0000-0000-000000000004"),
                    "Inlay-core (reconstitution corono-radiculaire)",
                    new[] { "Préparation canalaire + empreinte", "Essayage + scellement du faux moignon" }),
            },
            Array.Empty<VocabularyDrug>());

        var reading = FicheTextReader.Read(text, vocabulary, new DateOnly(2026, 12, 3));

        var read = Assert.Single(reading.Acts);
        Assert.Equal(act, read.ProcedureName);
        Assert.Equal(step, read.StepRank);
    }

    [Fact]
    public void No_Fiche_Holds_The_Same_Note_Twice()
    {
        foreach (var c in Cases.Value)
        {
            var reading = FicheTextReader.Read(c.Text, SeededVocabulary, c.Day);
            Assert.True(reading.Notes.Distinct().Count() == reading.Notes.Count,
                $"{c.Id}: {string.Join(" | ", reading.Notes)}");
            Assert.True(reading.ImportantNotes.Distinct().Count() == reading.ImportantNotes.Count,
                $"{c.Id}: {string.Join(" | ", reading.ImportantNotes)}");
        }
    }

    [Fact]
    public void An_Empty_Text_Reads_As_Nothing()
    {
        var reading = FicheTextReader.Read("  \n ", SeededVocabulary, new DateOnly(2026, 12, 3));

        Assert.Empty(reading.Acts);
        Assert.Empty(reading.Medications);
        Assert.Empty(reading.Examens);
        Assert.Empty(reading.Notes);
        Assert.Empty(reading.ImportantNotes);
        Assert.Empty(reading.Unread);
        Assert.Null(reading.Money);
    }

    // ── rendering ───────────────────────────────────────────────────────────────────────────────────────────

    private static string Render(FicheTextReading reading) => Render(
        reading.Acts.Select(a => new ExpectedAct(a.ProcedureName, a.Teeth.ToArray(), a.PonticTeeth.ToArray(),
            a.Surfaces, a.IsUnfinished, a.StepRank, a.StepLabel)),
        reading.Medications.Select(m => new ExpectedLine(m.Name, m.MedicationId is not null, m.Dosage, m.Dose,
            m.TimesPerDay, m.Duration, m.DurationUnit, m.Route)),
        reading.Examens, reading.Notes, reading.ImportantNotes, reading.Unread,
        reading.Money is null ? null : new ExpectedMoney(reading.Money.Total?.Amount, reading.Money.Paid?.Amount));

    private static string Render(Case c) =>
        Render(c.Acts, c.Medications, c.Examens, c.Notes, c.Important, c.Unread, c.Money);

    private static string Render(
        IEnumerable<ExpectedAct> acts, IEnumerable<ExpectedLine> lines, IEnumerable<string> examens,
        IEnumerable<string> notes, IEnumerable<string> important, IEnumerable<string> unread, ExpectedMoney? money)
    {
        static string Or(string? value) => string.IsNullOrEmpty(value) ? "-" : value;
        static string Teeth(int[] teeth) => teeth.Length == 0 ? "-" : string.Join(" ", teeth);

        var builder = new StringBuilder();
        foreach (var a in acts)
        {
            builder.Append(CultureInfo.InvariantCulture,
                $"     acte  {a.Act} · dents {Teeth(a.Teeth)} · pontiques {Teeth(a.Pontics)} · faces {Or(a.Surfaces)}"
                + $"{(a.Unfinished ? " · non terminé" : string.Empty)}"
                + $"{(a.Step is null ? string.Empty : $" · séance {a.Step}")}"
                + $"{(a.StepLabel is null ? string.Empty : $" « {a.StepLabel} »")}\n");
        }

        foreach (var m in lines)
        {
            builder.Append(CultureInfo.InvariantCulture,
                $"     médic {m.Name} · {(m.Catalogue ? "catalogue" : "libre")} · dosage {Or(m.Dosage)} · dose {Or(m.Dose)}"
                + $" · {Or(m.Times)}/j · {Or(m.Duration)} {Or(m.Unit)} · voie {Or(m.Route)}\n");
        }

        foreach (var (label, items) in new[]
                 {
                     ("examen", examens), ("note", notes), ("important", important), ("à relire", unread),
                 })
        {
            foreach (var item in items)
            {
                builder.Append(CultureInfo.InvariantCulture, $"     {label}  {item}\n");
            }
        }

        if (money is not null)
        {
            builder.Append(CultureInfo.InvariantCulture,
                $"     argent total {money.Total?.ToString(CultureInfo.InvariantCulture) ?? "-"}"
                + $" · payé {money.Paid?.ToString(CultureInfo.InvariantCulture) ?? "-"}\n");
        }

        return builder.ToString();
    }

    private static string Collapse(string text) => string.Join(' ', text.Split((char[]?)null,
        StringSplitOptions.RemoveEmptyEntries));

    /// <summary>
    /// The evidence is the doctor's words with only the first letter raised — or, for two mentions of one act
    /// merged into one line, both pieces joined by « , ».
    /// </summary>
    private static bool Quotes(string said, string evidence) =>
        QuotesOne(said, evidence) || evidence.Split(", ").All(piece => QuotesOne(said, piece));

    private static bool QuotesOne(string said, string evidence) =>
        evidence.Length > 0 && said.Contains(evidence[1..], StringComparison.Ordinal)
                            && said.Contains(evidence, StringComparison.OrdinalIgnoreCase);

    // ── the corpus file ─────────────────────────────────────────────────────────────────────────────────────

    private static List<Case> Load([CallerFilePath] string here = "")
    {
        var path = Path.Combine(Path.GetDirectoryName(here)!, "FicheReaderCorpus.json");

        // Throw rather than skip: a corpus test that passes when it cannot find its corpus checks nothing.
        if (!File.Exists(path))
        {
            throw new FileNotFoundException($"The fiche reader corpus was not found at {path}.", path);
        }

        using var document = JsonDocument.Parse(File.ReadAllText(path));
        var root = document.RootElement;
        var seanceDay = DateOnly.Parse(root.GetProperty("seanceDay").GetString()!, CultureInfo.InvariantCulture);

        return root.GetProperty("cases").EnumerateArray().Select(c => new Case(
                c.GetProperty("id").GetString()!,
                c.GetProperty("text").GetString()!,
                c.TryGetProperty("day", out var day)
                    ? DateOnly.Parse(day.GetString()!, CultureInfo.InvariantCulture)
                    : seanceDay,
                List(c, "acts").Select(a => new ExpectedAct(
                    a.GetProperty("act").GetString()!,
                    Numbers(a, "teeth"),
                    Numbers(a, "pontics"),
                    Text(a, "surfaces"),
                    a.TryGetProperty("unfinished", out var u) && u.GetBoolean(),
                    a.TryGetProperty("step", out var step) ? step.GetInt32() : null,
                    Text(a, "stepLabel"))).ToList(),
                List(c, "medications").Select(m => new ExpectedLine(
                    m.GetProperty("name").GetString()!,
                    m.TryGetProperty("catalogue", out var cat) && cat.GetBoolean(),
                    Text(m, "dosage") ?? string.Empty,
                    Text(m, "dose"),
                    Text(m, "times"),
                    Text(m, "duration"),
                    Text(m, "unit"),
                    Text(m, "route"))).ToList(),
                Strings(c, "examens"),
                Strings(c, "notes"),
                Strings(c, "important"),
                Strings(c, "unread"),
                c.TryGetProperty("money", out var money)
                    ? new ExpectedMoney(Amount(money, "total"), Amount(money, "paid"))
                    : null))
            .ToList();
    }

    private static IEnumerable<JsonElement> List(JsonElement element, string name) =>
        element.TryGetProperty(name, out var list) ? list.EnumerateArray().ToList() : new List<JsonElement>();

    private static List<string> Strings(JsonElement element, string name) =>
        List(element, name).Select(s => s.GetString()!).ToList();

    private static int[] Numbers(JsonElement element, string name) =>
        List(element, name).Select(n => n.GetInt32()).ToArray();

    private static decimal? Amount(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number
            ? value.GetDecimal()
            : null;

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}
