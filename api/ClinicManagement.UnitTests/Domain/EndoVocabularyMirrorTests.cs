using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using ClinicManagement.Application.Features.Patients;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.ValueObjects;
using Xunit;

namespace ClinicManagement.UnitTests.Domain;

/// <summary>
/// The endo vocabulary lives twice — C# enums stored by name, and <c>web/lib/endo/endo-vocabulary.ts</c> with its
/// French labels — so a member on one side alone is refused on save or shown as a raw key. Both directions, derived.
/// </summary>
public class EndoVocabularyMirrorTests
{
    private static readonly IReadOnlyDictionary<Type, string> Exports = new Dictionary<Type, string>
    {
        [typeof(PulpDiagnosis)] = "PULP_DIAGNOSES",
        [typeof(ApicalDiagnosis)] = "APICAL_DIAGNOSES",
        [typeof(ColdResponse)] = "COLD_RESPONSES",
        [typeof(EndoCanalState)] = "ENDO_CANAL_STATES",
        [typeof(Irrigant)] = "IRRIGANTS",
        [typeof(IntracanalMedication)] = "INTRACANAL_MEDICATIONS",
        [typeof(ObturationTechnique)] = "OBTURATION_TECHNIQUES",
        [typeof(EndoIncident)] = "ENDO_INCIDENTS",
    };

    // From this file's compile-time path, not AppContext.BaseDirectory: the suite is built to a scratch OutDir.
    private static string VocabularyFile([CallerFilePath] string thisFile = "")
    {
        const string relative = "web/lib/endo/endo-vocabulary.ts";
        var native = relative.Replace('/', Path.DirectorySeparatorChar);

        for (var dir = new FileInfo(thisFile).Directory; dir != null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, native);
            if (File.Exists(candidate)) return File.ReadAllText(candidate);
        }

        throw new FileNotFoundException($"Could not locate '{relative}' walking up from '{thisFile}'.");
    }

    /// <summary>Every <c>export const NAME = { … } as const</c> with its keys and labels.</summary>
    private static Dictionary<string, Dictionary<string, string>> FrontendVocabularies()
    {
        var vocabularies = Regex.Matches(VocabularyFile(), @"export const (\w+) = \{(.*?)\} as const", RegexOptions.Singleline)
            .ToDictionary(
                m => m.Groups[1].Value,
                m => Regex.Matches(m.Groups[2].Value, "^\\s*(\\w+):\\s*\"([^\"]*)\"", RegexOptions.Multiline)
                    .ToDictionary(e => e.Groups[1].Value, e => e.Groups[2].Value));

        Assert.NotEmpty(vocabularies);
        return vocabularies;
    }

    /// <summary>The enums the stored record can hold, read off the record's own shape.</summary>
    private static HashSet<Type> RecordEnums()
    {
        var seen = new HashSet<Type>();
        var enums = new HashSet<Type>();

        void Walk(Type type)
        {
            var t = Nullable.GetUnderlyingType(type) ?? type;
            if (!seen.Add(t)) return;
            if (t.IsEnum)
            {
                enums.Add(t);
                return;
            }

            if (t.IsGenericType && t.GetGenericTypeDefinition() == typeof(IReadOnlyList<>))
            {
                Walk(t.GetGenericArguments()[0]);
                return;
            }

            if (t.Namespace != typeof(EndoRecord).Namespace) return;
            foreach (var property in t.GetProperties(BindingFlags.Public | BindingFlags.Instance))
            {
                Walk(property.PropertyType);
            }
        }

        Walk(typeof(EndoRecord));
        return enums;
    }

    [Fact]
    public void Every_Enum_The_Record_Stores_Has_A_Frontend_Vocabulary()
    {
        var stored = RecordEnums();

        Assert.NotEmpty(stored);
        Assert.Equal(stored.OrderBy(t => t.Name), Exports.Keys.OrderBy(t => t.Name));
    }

    [Fact]
    public void The_Frontend_Exports_No_Vocabulary_The_Record_Does_Not_Store()
    {
        Assert.Equal(Exports.Values.OrderBy(n => n), FrontendVocabularies().Keys.OrderBy(n => n));
    }

    [Fact]
    public void Each_Vocabulary_Lists_Exactly_The_Enum_Members()
    {
        var frontend = FrontendVocabularies();

        foreach (var (type, export) in Exports)
        {
            var server = Enum.GetNames(type).ToHashSet();
            var browser = frontend[export].Keys.ToHashSet();

            Assert.True(server.SetEquals(browser),
                $"{type.Name} ↔ {export}: server-only [{string.Join(", ", server.Except(browser))}], "
                + $"browser-only [{string.Join(", ", browser.Except(server))}]");
        }
    }

    [Fact]
    public void The_Server_Labels_Match_The_Screen_Word_For_Word()
    {
        var frontend = FrontendVocabularies();
        var labels = typeof(EndoMapping).GetMethods(BindingFlags.Public | BindingFlags.Static)
            .Where(m => m.Name == nameof(EndoMapping.Label) && m.GetParameters() is [{ ParameterType.IsEnum: true }])
            .ToList();

        Assert.NotEmpty(labels);
        foreach (var label in labels)
        {
            var type = label.GetParameters()[0].ParameterType;
            foreach (var member in Enum.GetValues(type).Cast<object>())
            {
                var server = (string)label.Invoke(null, new[] { member })!;
                Assert.True(frontend[Exports[type]][member.ToString()!] == server,
                    $"{type.Name}.{member}: server « {server} », screen « {frontend[Exports[type]][member.ToString()!]} »");
            }
        }
    }

    [Fact]
    public void Every_Member_Has_A_French_Label()
    {
        foreach (var (export, members) in FrontendVocabularies())
        {
            Assert.All(members, m => Assert.False(string.IsNullOrWhiteSpace(m.Value), $"{export}.{m.Key} has no label"));
        }
    }
}
