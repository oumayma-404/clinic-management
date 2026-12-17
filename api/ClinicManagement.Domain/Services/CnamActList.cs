namespace ClinicManagement.Domain.Services;

/// <summary>
/// Which dental codes CNAM's own « Liste des actes » carries — the one place that decides whether an act may be
/// given an indicative CNAM reimbursement estimate at all.
/// </summary>
/// <remarks>
/// <para>
/// The catalogue is the dentists' nomenclature (STMDLP, « Honoraires minimales 2018 », 144 codes), chosen by the
/// owner on 2026-12-09. CNAM's list (« RBactes ») holds 100 dental acts, and <b>48</b> STMDLP codes match none of
/// them: the two anesthesias and two radiographs of « Actes isolés », oral surgery DCH020340–550, couronnes and
/// tenons, occlusodontie, blanchiment and implantologie. An estimate is <c>coefficient × VLC × taux</c>, so with
/// the STMDLP's cotations filled in those acts would get a confident CNAM figure CNAM's list gives no ground for.
/// </para>
/// <para>
/// ⚠️ This set is <b>derived from the transcription</b>, never edited by hand:
/// <c>DentalActOfficialTranscriptionTests</c> asserts it equals the rows of
/// <c>features/cnam-official-nomenclature/sources/dch-transcription.json</c> whose <c>cnamCodes</c> is empty, in
/// both directions. It says « no estimate », never « non remboursable » — the caisse decides that.
/// </para>
/// </remarks>
public static class CnamActList
{
    private static readonly HashSet<string> AbsentCodes = new(StringComparer.OrdinalIgnoreCase)
    {
        "DCH000010", "DCH000020", "DCH000030", "DCH000040",
        "DCH010030", "DCH010070", "DCH010120",
        "DCH020340", "DCH020350", "DCH020360", "DCH020370", "DCH020380", "DCH020390", "DCH020400",
        "DCH020410", "DCH020420", "DCH020430", "DCH020440", "DCH020450", "DCH020460", "DCH020470",
        "DCH020480", "DCH020490", "DCH020500", "DCH020510", "DCH020520", "DCH020530", "DCH020540",
        "DCH020550",
        "DCH050170",
        "DCH060030", "DCH060050", "DCH060190", "DCH060200", "DCH060210", "DCH060220", "DCH060230",
        "DCH060240",
        "DCH070010", "DCH070020", "DCH070030", "DCH070040", "DCH070050",
        "DCH080010", "DCH080020",
        "DCH090010", "DCH090020", "DCH090030",
    };

    /// <summary>The catalogue codes CNAM's list does not carry.</summary>
    public static IReadOnlyCollection<string> CodesAbsentFromCnamList => AbsentCodes;

    /// <summary>
    /// True when <paramref name="codeActe"/> is a catalogue code CNAM's list does not carry. A blank or unknown code
    /// is <b>not</b> absent: a hand-typed cotation with no code keeps its estimate, as before.
    /// </summary>
    public static bool IsAbsent(string? codeActe) =>
        !string.IsNullOrWhiteSpace(codeActe) && AbsentCodes.Contains(codeActe.Trim());
}
