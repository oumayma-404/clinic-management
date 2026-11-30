namespace ClinicManagement.Infrastructure.Relay;

/// <summary>
/// Writes a small file so a crash never leaves half of it: a temporary file, then a move over the old one.
///
/// <para>⚠️ The move is retried. On Windows a file written a moment ago is often still held by an antivirus or the
/// indexer, and replacing it is refused with « Access denied » for a few milliseconds — hit by this feature's own
/// tests on the dev machine. Refusing would leave the PC de secours's position unrecorded after a step that
/// moved it.</para>
/// </summary>
internal static class AtomicFile
{
    /// <summary>
    /// Reads a small file, again while something holds it for a moment (an antivirus at service start). A read that
    /// fails once must never become a lasting verdict: an unreadable lease reads « holding since 1970 » and an unreadable
    /// copy state reads « stopped » — on 2026-11-16 one PC de secours copied nothing for 13 days. A missing file is
    /// not retried. ⚠️ Every read of a PC de secours file goes through here (<c>RelayFileReadCoverageTests</c>).
    /// </summary>
    public static string ReadAllText(string path) => ReadRetrying(path, File.ReadAllText);

    /// <inheritdoc cref="ReadAllText"/>
    public static string[] ReadAllLines(string path, System.Text.Encoding? encoding = null) =>
        ReadRetrying(path, p => encoding is null ? File.ReadAllLines(p) : File.ReadAllLines(p, encoding));

    private static T ReadRetrying<T>(string path, Func<string, T> read)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return read(path);
            }
            catch (IOException ex) when (ex is not FileNotFoundException and not DirectoryNotFoundException
                                         && attempt < Attempts)
            {
                Thread.Sleep(25 * attempt);
            }
        }
    }

    private const int Attempts = 8;

    public static void Write(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + ".tmp";
        // On disk before the move: a power cut after the move but before the data reached the disk left an empty or
        // garbled file, and an unreadable lease file reads as « holding since 1970 » (one copy frozen 13 days, 2026-11-16).
        using (var stream = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None))
        using (var writer = new StreamWriter(stream))
        {
            writer.Write(content);
            writer.Flush();
            stream.Flush(flushToDisk: true);
        }

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                File.Move(temporary, path, overwrite: true);
                return;
            }
            catch (Exception ex) when (ex is UnauthorizedAccessException or IOException && attempt < Attempts)
            {
                Thread.Sleep(25 * attempt);
            }
        }
    }
}
