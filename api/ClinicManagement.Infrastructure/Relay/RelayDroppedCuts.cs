using System.Text.Json;
using ClinicManagement.Application.Features.Relay;

namespace ClinicManagement.Infrastructure.Relay;

/// <summary>
/// The safety net under <see cref="RelayHandback.LetGoStaleCutAsync"/>: a cut this PC lets go of without the cloud taking
/// it back is first written here whole — its log, its rows, its journal — and read back, so a save wrongly counted as the
/// agenda job's can still be put back by hand. No copy on disk, no drop: the cut is kept and tried again.
///
/// <para>Only the newest <see cref="Kept"/> stay (a PC de secours must not fill its disk), and « Effacer la copie »
/// removes them with the rest of the cabinet (<see cref="RelayLocalEraser"/>): each one holds patient rows.</para>
/// </summary>
public static class RelayDroppedCuts
{
    public const string FolderName = "dropped-cuts";

    public const int Kept = 5;

    private const string Pattern = "cut-*.json";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static string Folder(string localDir) => Path.Combine(localDir, FolderName);

    /// <summary>Writes the cut, reads it back, and trims the older copies. Throws when the copy cannot be trusted.</summary>
    /// <returns>The file's path, for the log a support person will read.</returns>
    public static string Keep(string localDir, RelayHandbackRequest cut, DateTime nowUtc)
    {
        var folder = Folder(localDir);
        var path = Path.Combine(folder, $"cut-{nowUtc:yyyyMMdd-HHmmss}-{cut.HandbackId:N}.json");
        AtomicFile.Write(path, JsonSerializer.Serialize(cut, Json));

        var back = JsonSerializer.Deserialize<RelayHandbackRequest>(AtomicFile.ReadAllText(path), Json);
        if (back is null || back.HandbackId != cut.HandbackId || back.Changes.Count != cut.Changes.Count
            || back.Rows.Count != cut.Rows.Count || back.Journal.Count != cut.Journal.Count)
        {
            throw new IOException($"The copy of the dropped cut at {path} does not read back whole.");
        }

        Trim(folder);
        return path;
    }

    /// <summary>« Effacer la copie »: every kept copy goes. Returns how many were removed.</summary>
    public static int Erase(string localDir)
    {
        var folder = Folder(localDir);
        if (!Directory.Exists(folder))
        {
            return 0;
        }

        var count = Directory.EnumerateFiles(folder, Pattern).Count();
        Directory.Delete(folder, recursive: true);
        return count;
    }

    // The names sort by time; a copy that cannot be removed now is removed on the next drop.
    private static void Trim(string folder)
    {
        foreach (var old in Directory.EnumerateFiles(folder, Pattern)
                     .OrderByDescending(Path.GetFileName, StringComparer.Ordinal)
                     .Skip(Kept))
        {
            try
            {
                File.Delete(old);
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
        }
    }
}
