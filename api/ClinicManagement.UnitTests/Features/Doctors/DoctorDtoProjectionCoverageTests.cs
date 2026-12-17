using ClinicManagement.UnitTests.Common;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Doctors;

/// <summary>
/// [cabinet-de-groupe round 2, B1] A <c>DoctorDto</c> is built by <c>DoctorRosterProjection</c> alone.
/// <para>
/// <c>AgendaColorHex</c> needs the whole roster (a default skips colleagues' colours), so a second builder mapping one
/// doctor at a time would ship the field empty — and the agenda would paint that read's dentists in the neutral grey,
/// with no error. The roster save already did exactly that once (it projected neither the colour nor <c>CreatedAt</c>).
/// Derived from the sources, scoped to Application + API because request DTOs are built freely in tests.
/// </para>
/// </summary>
public class DoctorDtoProjectionCoverageTests
{
    private const string Owner = "DoctorRosterProjection.cs";
    private static readonly string[] ProductionProjects = { "ClinicManagement.Application", "ClinicManagement.API" };

    // Split so this file is not a match of its own needle.
    private static readonly System.Text.RegularExpressions.Regex Needle =
        new(@"\bnew\s+Doctor" + @"Dto\b(?!\w)", System.Text.RegularExpressions.RegexOptions.Compiled);

    private static IReadOnlyList<string> Builders(IEnumerable<(string Path, string Source)> files) =>
        files
            .Where(f => Needle.IsMatch(SolutionSources.WithoutComments(f.Source)))
            .Select(f => f.Path)
            .ToList();

    private static IReadOnlyList<(string Path, string Source)> ProductionSources()
    {
        var root = SolutionSources.Root();
        return SolutionSources.CsFiles(root)
            .Where(path => ProductionProjects.Any(project =>
                Path.GetRelativePath(root.FullName, path)
                    .StartsWith(project + Path.DirectorySeparatorChar, StringComparison.Ordinal)))
            .Select(path => (Path.GetRelativePath(root.FullName, path), File.ReadAllText(path)))
            .ToList();
    }

    [Fact]
    public void Only_The_Roster_Projection_Builds_A_DoctorDto()
    {
        var builders = Builders(ProductionSources());

        // Non-vacuity: the owner itself must be found, or this scans nothing.
        Assert.Contains(builders, p => p.EndsWith(Owner, StringComparison.Ordinal));
        Assert.Empty(builders.Where(p => !p.EndsWith(Owner, StringComparison.Ordinal)));
    }

    [Fact]
    public void The_Guard_Rejects_A_Second_Builder()
    {
        var violation = ("Fake/GetDoctorsQuery.cs",
            "class Q { object Map(Doctor d) => new Doctor" + "Dto { Id = d.Id }; }");
        var unrelated = ("Fake/Other.cs", "class R { object M() => new Doctor" + "DtoLike(); }");

        Assert.Equal(new[] { "Fake/GetDoctorsQuery.cs" }, Builders(new[] { violation, unrelated }));
    }
}
