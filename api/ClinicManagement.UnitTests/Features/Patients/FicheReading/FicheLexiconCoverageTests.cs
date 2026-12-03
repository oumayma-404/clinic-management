using System.Globalization;
using System.Text;
using ClinicManagement.Application.Features.Patients.FicheReading;
using ClinicManagement.Application.Features.ProcedureTypes;
using ClinicManagement.Infrastructure.Persistence;

namespace ClinicManagement.UnitTests.Features.Patients.FicheReading;

/// <summary>
/// The reader's word lists against the SEEDED catalogue. A synonym that points at a word no act carries reads
/// nothing, and an act renamed in the seed would quietly stop being found — both are silent, so they are held here.
/// </summary>
public class FicheLexiconCoverageTests
{
    private static readonly DateOnly Day = new(2026, 12, 3);

    private static readonly HashSet<string> SeededActWords = ProcedureTypeCatalogSeed.Rows
        .SelectMany(r => Words(r.Name))
        .ToHashSet(StringComparer.Ordinal);

    [Fact]
    public void Every_Word_A_Synonym_Stands_For_Is_In_A_Seeded_Act_Name()
    {
        Assert.NotEmpty(FicheLexicon.CanonicalActWords);
        var missing = FicheLexicon.CanonicalActWords.Where(w => !SeededActWords.Contains(w)).ToList();
        Assert.True(missing.Count == 0, $"no seeded act carries: {string.Join(", ", missing)}");
    }

    [Fact]
    public void Every_Qualifier_Is_In_A_Seeded_Act_Name()
    {
        Assert.NotEmpty(FicheLexicon.QualifierWords);
        var missing = FicheLexicon.QualifierWords.Where(w => !SeededActWords.Contains(w)).ToList();
        Assert.True(missing.Count == 0, $"no seeded act carries: {string.Join(", ", missing)}");
    }

    [Fact]
    public void Every_Seeded_Act_Is_Read_From_Its_Own_Name()
    {
        var failures = new List<string>();
        foreach (var row in ProcedureTypeCatalogSeed.Rows)
        {
            var acts = FicheTextReader.Read(row.Name, FicheTextReaderCorpusTests.SeededVocabulary, Day).Acts;
            if (acts.Count != 1 || acts[0].ProcedureName != row.Name)
            {
                failures.Add($"« {row.Name} » → [{string.Join(" | ", acts.Select(a => a.ProcedureName))}]");
            }
        }

        Assert.True(failures.Count == 0, string.Join("\n", failures));
    }

    [Fact]
    public void Every_Seeded_Drug_Is_Read_From_Its_Brand_And_Strength()
    {
        var unique = MedicationCatalogSeed.Medications
            .GroupBy(m => (Brand: m.BrandName.ToLowerInvariant(), Strength: m.Strength.ToLowerInvariant()))
            .Where(g => g.Count() == 1 && g.Key.Strength.Length > 0)
            .Select(g => g.Single())
            .ToList();
        Assert.NotEmpty(unique);

        var failures = new List<string>();
        foreach (var drug in unique)
        {
            var text = $"{drug.BrandName} {drug.Strength}";
            var lines = FicheTextReader.Read(text, FicheTextReaderCorpusTests.SeededVocabulary, Day).Medications;
            if (lines.Count != 1 || lines[0].MedicationId != drug.Id)
            {
                failures.Add($"« {text} » → [{string.Join(" | ", lines.Select(l => $"{l.Name} {l.Dosage}"))}]");
            }
        }

        Assert.True(failures.Count == 0, string.Join("\n", failures));
    }

    /// <summary>Lower case, no accents, split on anything that is not a letter.</summary>
    private static IEnumerable<string> Words(string name)
    {
        var folded = new StringBuilder();
        foreach (var c in name.ToLowerInvariant().Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
            {
                folded.Append(char.IsLetter(c) ? c : ' ');
            }
        }

        return folded.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries);
    }
}
