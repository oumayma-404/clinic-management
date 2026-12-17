using ClinicManagement.Domain.Services;
using ClinicManagement.Infrastructure.Migrations;
using Xunit;

namespace ClinicManagement.UnitTests.Common;

/// <summary>
/// The parrainage's three « every door » rules, derived from the sources rather than listed (<c>clinic-referral</c>):
/// every clinic-construction door mints a referral code, every door that records a payment tells the referrer, and the
/// migration's SQL backfill draws from the same alphabet as the C# minter.
///
/// <para>Each rule fails silently when broken: a cabinet with no code shows an empty « Parrainage » card, a payment
/// door that forgets the notice leaves a referrer never told, and a backfill alphabet that drifts mints codes the app
/// refuses as malformed. Each scan asserts a non-zero candidate count, so « found nothing » cannot read as « fine »,
/// and each carries a red proof.</para>
/// </summary>
public class ReferralCoverageTests
{
    private static readonly string[] ProductionProjects =
    {
        "ClinicManagement.Application",
        "ClinicManagement.API"
    };

    private static IReadOnlyList<(string Path, string Source)> ProductionSources()
    {
        var root = SolutionSources.Root();
        return SolutionSources.CsFiles(root)
            .Where(path => ProductionProjects.Any(project =>
                Path.GetRelativePath(root.FullName, path)
                    .StartsWith(project + Path.DirectorySeparatorChar, StringComparison.Ordinal)))
            .Select(path => (Path.GetRelativePath(root.FullName, path), SolutionSources.WithoutComments(File.ReadAllText(path))))
            .ToList();
    }

    private static string NewClinic() => "new Clinic" + "(";

    private static bool MintsACode(string source) => source.Contains("ReferralCodeMinter.AssignAsync", StringComparison.Ordinal);

    [Fact]
    public void Every_Clinic_Construction_Door_Mints_A_Referral_Code()
    {
        var doors = ProductionSources().Where(s => s.Source.Contains(NewClinic(), StringComparison.Ordinal)).ToList();

        Assert.NotEmpty(doors);
        var without = doors.Where(d => !MintsACode(d.Source)).Select(d => d.Path).ToList();
        Assert.True(without.Count == 0,
            "These files build a Clinic without minting its parrainage code: " + string.Join(", ", without)
            + ". Call ReferralCodeMinter.AssignAsync before the save, or the cabinet's « Parrainage » card is empty.");
    }

    [Fact]
    public void The_Code_Guard_Rejects_A_Door_That_Mints_Nothing()
    {
        var door = ProductionSources().First(s => s.Source.Contains(NewClinic(), StringComparison.Ordinal));

        Assert.True(MintsACode(door.Source));
        Assert.False(MintsACode(door.Source.Replace("ReferralCodeMinter.AssignAsync", "SomethingElse")));
    }

    /// <summary>A door that records a NEW ledger entry and re-folds it — i.e. a payment, a grant or a trial.</summary>
    private static bool RecordsAPayment(string source) =>
        source.Contains("AddEntryAsync(", StringComparison.Ordinal)
        && source.Contains("SubscriptionRefold.SaveAsync(", StringComparison.Ordinal);

    private static bool TellsTheReferrer(string source) =>
        source.Contains("ReferralQualificationNotice.StageAsync(", StringComparison.Ordinal);

    [Fact]
    public void Every_Door_That_Records_A_Payment_Tells_The_Referrer()
    {
        var doors = ProductionSources().Where(s => RecordsAPayment(s.Source)).ToList();

        // The console's payment sheet and the subscription-grant verb's command — today's two.
        Assert.True(doors.Count >= 2, $"Expected at least the two payment doors, found {doors.Count}.");
        var without = doors.Where(d => !TellsTheReferrer(d.Source)).Select(d => d.Path).ToList();
        Assert.True(without.Count == 0,
            "These files record a payment without telling a referred cabinet's parrain: " + string.Join(", ", without)
            + ". Call ReferralQualificationNotice.StageAsync before the save.");
    }

    [Fact]
    public void The_Notice_Guard_Rejects_A_Door_That_Tells_Nobody()
    {
        var door = ProductionSources().First(s => RecordsAPayment(s.Source));

        Assert.True(TellsTheReferrer(door.Source));
        Assert.False(TellsTheReferrer(door.Source.Replace("ReferralQualificationNotice.StageAsync(", "Nothing(")));
    }

    [Fact]
    public void The_Migration_Backfill_Draws_From_The_Same_Alphabet_As_The_Minter()
    {
        Assert.Contains($"'{ReferralCodeFormat.Alphabet}'", AddClinicReferrals.BackfillReferralCodesSql);
        Assert.Equal(32, ReferralCodeFormat.Alphabet.Length); // `& 31` in the SQL assumes exactly 32 symbols
        Assert.Contains($"0..{ReferralCodeFormat.Length - 1}", AddClinicReferrals.BackfillReferralCodesSql);
        Assert.Equal(ReferralCodeFormat.Alphabet.Length, ReferralCodeFormat.Alphabet.Distinct().Count());
    }
}
