using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;

namespace ClinicManagement.UnitTests.Deploy;

/// <summary>
/// zero-downtime-deploy: the hosted deploy keeps something answering while it replaces the app, and never
/// restarts the database for an image whose source did not change. Nothing here runs Docker — it reads the
/// shipped files, because each mistake below is invisible until the production server meets it.
///
/// <para>⚠️ The swapped set is DERIVED from the registry overlay (the images pulled per deploy) rather than
/// listed here: a fourth application image added to the overlay would otherwise be recreated stop-first on every
/// deploy — the ~30 s freeze this feature removed — with nothing failing.</para>
/// </summary>
public class ZeroDowntimeDeployTests
{
    private const string Workflow = ".github/workflows/deploy-hosted.yml";
    private const string HostedFile = "deploy/docker-compose.hosted.yml";
    private const string RegistryOverlayFile = "deploy/docker-compose.registry.yml";

    [Fact] // every image the deploy pulls is swapped behind a stand-in — none is left to stop-then-start
    public void Every_Pulled_Service_Is_Swapped_Behind_A_Stand_In()
    {
        var pulled = TopLevelServices(Read(RegistryOverlayFile));
        Assert.True(pulled.Count >= 3, $"parsed {pulled.Count} service(s) from {RegistryOverlayFile}");

        var swap = Regex.Match(Read(Workflow), @"bash swap-service\.sh ""\$COMPOSE"" (?<services>[a-z\- ]+)\r?\n");
        Assert.True(swap.Success, "the deploy no longer calls swap-service.sh");
        var swapped = swap.Groups["services"].Value.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToList();

        Assert.Equal(pulled.OrderBy(s => s, StringComparer.Ordinal), swapped.OrderBy(s => s, StringComparer.Ordinal));
    }

    [Fact] // the stand-in takes traffic on its healthcheck alone, and the script refuses a service without one
    public void Every_Swapped_Service_Declares_A_Fast_Healthcheck()
    {
        var hosted = Read(HostedFile);
        var services = TopLevelServices(Read(RegistryOverlayFile));
        Assert.NotEmpty(services);

        foreach (var service in services)
        {
            var block = ServiceBlock(hosted, service);
            Assert.Matches(@"\n    healthcheck:\n", block);
            Assert.Matches(@"\n      start_interval: 1s\n", block);
        }
    }

    [Fact] // a plain rebuild of unchanged infra gets a new image ID and restarts postgres (every deploy, 10-27 → 11-30)
    public void The_Deploy_Never_Rebuilds_The_Infra_Images_Directly()
    {
        var code = WithoutComments(Read(Workflow));

        Assert.DoesNotMatch(@"(\$COMPOSE|docker compose[^\n]*) build ", code);
        Assert.Contains("bash build-local-images.sh \"$COMPOSE\" certs postgres backup pitr", code, StringComparison.Ordinal);
    }

    [Fact] // old and new overlap for seconds after the new one migrated — a breaking migration must turn that off
    public void A_Breaking_Migration_Turns_The_Swap_Off()
    {
        var code = WithoutComments(Read(Workflow));

        Assert.Contains("bash .github/scripts/breaking-migrations.sh \"$live\" \"$CLINIC_IMAGE_TAG\"", code, StringComparison.Ordinal);
        Assert.Contains("STOP_FIRST='$STOP_FIRST'", code, StringComparison.Ordinal);
        Assert.Matches(@"if \[ ""\$STOP_FIRST"" = ""true"" \]; then[^\n]*\n[^\n]*\n\s*else\n\s*bash swap-service\.sh ", code);
        // « cannot tell » must not fall through to the overlap
        Assert.Matches(@"\*\)\s*\n\s*echo ""STOP_FIRST=true""", code);
    }

    [Theory] // a backfill runs while the old code still writes rows it will never see — those deploys must be stop-first
    [InlineData("20260907092318_AddInstallmentIsAutoRaised.cs")]      // UPDATE "Installments"
    [InlineData("20260807125150_AddClinicIdToClinicalChildren.cs")]   // UPDATE "{table}" in a loop
    [InlineData("20260814213551_BackfillDentalRecordAppointmentLinks.cs")]
    public void A_Backfill_Migration_Is_Flagged_By_The_Detector(string migration)
    {
        var script = Read(".github/scripts/breaking-migrations.sh").Replace("\r\n", "\n");
        var data = Regex.Match(script, @"^data='(?<p>[^'\n]+)'$", RegexOptions.Multiline);
        Assert.True(data.Success, "breaking-migrations.sh no longer declares its data pattern");

        var source = Read($"api/ClinicManagement.Infrastructure/Migrations/{migration}");
        var up = Regex.Match(source, @"void Up\((?<body>.*?)void Down\(", RegexOptions.Singleline).Groups["body"].Value;
        Assert.False(string.IsNullOrWhiteSpace(up), $"no Up() read from {migration}");

        Assert.Matches(new Regex(data.Groups["p"].Value), up);
    }

    [Fact] // the scripts the workflow calls are shipped with deploy/ (the tar of deploy/) and exist
    public void The_Scripts_The_Deploy_Calls_Exist()
    {
        foreach (var script in new[] { "deploy/swap-service.sh", "deploy/build-local-images.sh", ".github/scripts/breaking-migrations.sh" })
        {
            Assert.StartsWith("#!/usr/bin/env bash", Read(script), StringComparison.Ordinal);
        }
    }

    // ---- readers ------------------------------------------------------------------------------------

    private static List<string> TopLevelServices(string compose)
    {
        var body = Regex.Match(compose.Replace("\r\n", "\n"), @"\nservices:\n(?<body>(?:[ #][^\n]*\n|\n)*)").Groups["body"].Value;
        return Regex.Matches(body, @"^  (?<name>[a-z][a-z0-9_\-]*):\s*$", RegexOptions.Multiline)
            .Select(m => m.Groups["name"].Value)
            .ToList();
    }

    private static string ServiceBlock(string compose, string service)
    {
        var text = compose.Replace("\r\n", "\n");
        var match = Regex.Match(text, $@"\n  {Regex.Escape(service)}:\n(?<block>(?:(?:    |\s*#)[^\n]*\n|\n)*)");
        Assert.True(match.Success, $"no '{service}' service in {HostedFile}");
        return "\n" + match.Groups["block"].Value;
    }

    private static string WithoutComments(string text) =>
        string.Join('\n', text.Replace("\r\n", "\n").Split('\n').Where(l => !l.TrimStart().StartsWith('#')));

    private static string Read(string relativePath, [CallerFilePath] string thisFile = "")
    {
        var native = relativePath.Replace('/', Path.DirectorySeparatorChar);
        for (var directory = new FileInfo(thisFile).Directory; directory != null; directory = directory.Parent)
        {
            var candidate = Path.Combine(directory.FullName, native);
            if (File.Exists(candidate))
            {
                return File.ReadAllText(candidate);
            }
        }

        throw new FileNotFoundException($"Could not locate '{relativePath}' walking up from '{thisFile}'.");
    }
}
