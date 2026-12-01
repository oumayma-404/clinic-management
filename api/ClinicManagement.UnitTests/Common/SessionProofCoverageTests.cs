using System.Text.RegularExpressions;
using Xunit;

namespace ClinicManagement.UnitTests.Common;

/// <summary>
/// <b>Only the sign-in may open a session with <c>SessionProof.SignIn</c></b> (<c>sign-in-without-authenticator</c>).
///
/// <para>Every door that opens a session goes through <c>ISessionOpener.StageAsync</c>, and the proof it passes decides
/// whether an account holding the (optional) code may be signed in: <c>SignIn</c> means « I verified the password and
/// the code », <c>Mailbox</c> means « a link only the mailbox received » — which the opener refuses for an account
/// holding a code. <see cref="SecondFactorCoverageTests"/> sees the opener as the one place minting tokens; what it
/// cannot see is a <b>new</b> door claiming <c>SignIn</c> without checking the code. This scan can.</para>
/// </summary>
public class SessionProofCoverageTests
{
    /// <summary>The one handler that verifies the password and, when the account holds one, the code.</summary>
    private static readonly HashSet<string> MayClaimSignIn = new(StringComparer.Ordinal) { "LoginCommand.cs" };

    private static readonly Regex OpensASession = new(@"[sS]essionOpener\.StageAsync\s*\(", RegexOptions.Compiled);
    private static readonly Regex ClaimsSignIn = new(@"SessionProof\.SignIn\b", RegexOptions.Compiled);
    private static readonly Regex ClaimsMailbox = new(@"SessionProof\.Mailbox\b", RegexOptions.Compiled);

    [Fact]
    public void Only_The_Sign_In_Claims_The_Sign_In_Proof()
    {
        var doors = Doors();

        // « Found nothing » must not read as « nothing was wrong ».
        Assert.True(doors.Count >= 4, $"Only {doors.Count} session door(s) found — the scan is broken.");

        var claiming = doors
            .Where(f => ClaimsSignIn.IsMatch(File.ReadAllText(f)))
            .Select(f => Path.GetFileName(f)!)
            .Where(name => !MayClaimSignIn.Contains(name))
            .OrderBy(n => n, StringComparer.Ordinal)
            .ToList();

        Assert.True(
            claiming.Count == 0,
            "These door(s) open a session claiming the sign-in proof: " + string.Join(", ", claiming)
            + ". Only LoginCommand verifies the code of an account holding one; a link-based door passes "
            + "SessionProof.Mailbox, which the opener refuses for such an account.");
    }

    [Fact]
    public void Every_Door_States_Its_Proof()
    {
        var silent = Doors()
            .Where(f =>
            {
                var source = File.ReadAllText(f);
                return !ClaimsSignIn.IsMatch(source) && !ClaimsMailbox.IsMatch(source);
            })
            .Select(f => Path.GetFileName(f)!)
            .ToList();

        Assert.True(silent.Count == 0, "These door(s) open a session without naming a proof: " + string.Join(", ", silent));
    }

    // The red proof, executed: a magic-link door claiming the sign-in proof is caught.
    [Fact]
    public void The_Guard_Rejects_A_Link_Door_Claiming_The_Sign_In_Proof()
    {
        const string magicLink = """
            var session = await _sessionOpener.StageAsync(user, request, SessionProof.SignIn, ct);
            """;

        Assert.Matches(OpensASession, magicLink);
        Assert.Matches(ClaimsSignIn, magicLink);
        Assert.DoesNotContain("MagicLinkCommand.cs", MayClaimSignIn);
    }

    private static IReadOnlyList<string> Doors()
    {
        var root = SolutionSources.Root();

        return SolutionSources.CsFiles(root)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}ClinicManagement.UnitTests{Path.DirectorySeparatorChar}",
                StringComparison.Ordinal))
            .Where(f => Path.GetFileName(f) != "SessionOpener.cs")
            .Where(f => OpensASession.IsMatch(File.ReadAllText(f)))
            .OrderBy(f => f, StringComparer.Ordinal)
            .ToList();
    }
}
