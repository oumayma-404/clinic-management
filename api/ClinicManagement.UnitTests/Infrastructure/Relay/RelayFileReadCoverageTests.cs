using System.Text.RegularExpressions;
using ClinicManagement.UnitTests.Common;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Relay;

/// <summary>
/// Every file the PC de secours reads goes through <c>AtomicFile.ReadAllText</c>/<c>ReadAllLines</c>, which reads
/// again while something holds the file for a moment. A direct <c>File.ReadAll…</c> turns one held read into a lasting
/// verdict: an unreadable lease reads « holding since 1970 », an unreadable copy state reads « stopped » — and on
/// 2026-11-16 one cabinet's copy stayed frozen for 13 days. Derived by scanning the folder, so a new state file is
/// covered the day it is written.
/// </summary>
public class RelayFileReadCoverageTests
{
    // « File.ReadAllText( » and « System.IO.File.ReadAllText( », never « AtomicFile.ReadAllText( ».
    private static readonly Regex DirectRead =
        new(@"(?<![A-Za-z0-9_])File\.(ReadAllText|ReadAllLines|ReadAllBytes|ReadLines|OpenRead|OpenText)\s*\(");

    private static IReadOnlyList<string> Violations(IEnumerable<(string File, string Source)> files) =>
        files
            .Where(f => !f.File.EndsWith("AtomicFile.cs", StringComparison.Ordinal))
            .SelectMany(f => DirectRead.Matches(SolutionSources.WithoutComments(f.Source))
                .Select(m => $"{Path.GetFileName(f.File)}: {m.Value}"))
            .ToList();

    private static List<(string File, string Source)> RelaySources()
    {
        var folder = new DirectoryInfo(Path.Combine(SolutionSources.Root().FullName, "ClinicManagement.Infrastructure", "Relay"));
        return SolutionSources.CsFiles(folder).Select(f => (f, File.ReadAllText(f))).ToList();
    }

    [Fact]
    public void Every_Pc_De_Secours_File_Read_Goes_Through_The_Retrying_Reader()
    {
        var sources = RelaySources();

        Assert.True(sources.Count > 20, $"only {sources.Count} files found under Infrastructure/Relay — the scan reads nothing");
        Assert.Contains(sources, s => s.Source.Contains("AtomicFile.ReadAllText(", StringComparison.Ordinal));
        Assert.Empty(Violations(sources));
    }

    // Red proof: the matcher catches both spellings of a direct read and leaves the retrying reader alone.
    [Fact]
    public void The_Guard_Catches_A_Direct_Read()
    {
        var planted = new[]
        {
            ("RelayNewState.cs", "var a = File.ReadAllText(path);\nvar b = System.IO.File.ReadAllLines(path);"),
            ("RelayFine.cs", "var c = AtomicFile.ReadAllText(path); // File.ReadAllText(path) in a comment"),
        };

        var found = Violations(planted);

        Assert.Equal(2, found.Count);
        Assert.All(found, f => Assert.StartsWith("RelayNewState.cs", f));
    }
}
