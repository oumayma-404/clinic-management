using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Relay;
using ClinicManagement.Infrastructure.Relay;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Relay;

/// <summary>The copy a PC de secours keeps of a cut it lets go of: bounded on disk, and gone with the cabinet.</summary>
public sealed class RelayDroppedCutsTests : IDisposable
{
    private static readonly DateTime T0 = new(2026, 11, 30, 12, 0, 0, DateTimeKind.Utc);

    private readonly string _dir = Path.Combine(Path.GetTempPath(), "relay-dropped-" + Guid.NewGuid().ToString("N"));

    // A PC de secours must not fill its disk: only the newest copies stay.
    [Fact]
    public void Only_The_Newest_Copies_Are_Kept()
    {
        var paths = Enumerable.Range(0, RelayDroppedCuts.Kept + 2)
            .Select(i => RelayDroppedCuts.Keep(_dir, Cut(), T0.AddMinutes(i)))
            .ToList();

        var left = Directory.GetFiles(RelayDroppedCuts.Folder(_dir)).OrderBy(p => p, StringComparer.Ordinal);
        Assert.Equal(paths.Skip(2).OrderBy(p => p, StringComparer.Ordinal), left);
    }

    [Fact]
    public void Erase_Removes_Every_Kept_Copy()
    {
        RelayDroppedCuts.Keep(_dir, Cut(), T0);
        RelayDroppedCuts.Keep(_dir, Cut(), T0.AddMinutes(1));

        Assert.Equal(2, RelayDroppedCuts.Erase(_dir));
        Assert.False(Directory.Exists(RelayDroppedCuts.Folder(_dir)));
        Assert.Equal(0, RelayDroppedCuts.Erase(_dir));
    }

    private static RelayHandbackRequest Cut() => new(
        Guid.NewGuid(), 40, T0,
        new[] { new RelayHandbackChange(1, "Appointment", "a1", false, null, T0, Automatic: true) },
        Array.Empty<RelayRow>(), Array.Empty<RelayHandbackJournalEntry>(),
        Array.Empty<RelaySignInTrace>(), Array.Empty<RelayRecoveryCodeUse>());

    public void Dispose()
    {
        if (Directory.Exists(_dir))
        {
            Directory.Delete(_dir, recursive: true);
        }
    }
}
