using System.Security.Cryptography;
using System.Text;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Infrastructure.Persistence;

/// <summary>
/// Canonical seed for every clinic's dental act catalogue (« Codes CNAM »): the 144 acts of the STMDLP
/// « Nomenclature des actes dentaires — Honoraires minimales 2018 », <b>transcribed word for word</b>. Single source
/// of truth for <c>ClinicCatalogSeeder</c> (which gives each clinic its own copy), the shipped <c>AddDentalCore</c>
/// migration and the unit tests. These codes are for documents only — never on act types, devis or notes.
/// </summary>
/// <remarks>
/// <para>
/// ⚠️ <b>This table is pinned to a reviewed transcription</b>,
/// <c>features/cnam-official-nomenclature/sources/dch-transcription.json</c>, by
/// <c>DentalActOfficialTranscriptionTests</c>, in both directions: change the transcription first (naming its
/// page), then this table. A row edited here alone fails the build. Codes, designations, lettres clés and cotations
/// come from the STMDLP list (owner's decision, 2026-12-09: the list a practising dentist works from); accord
/// préalable from the CNAM « Liste des actes » act each one matches (<c>cnam-liste-des-actes.json</c>), because the
/// STMDLP prints none. See <c>features/cnam-official-nomenclature/sources/README.md</c>.
/// </para>
/// <para>
/// ⚠️ <b>The STMDLP renumbered the CNAM codes.</b> 55 of the 100 codes this seed first shipped now name another act
/// (DCH010030 was « Cavité composée … deux faces », it is « Supplément pour technique adhésive »). A clinic's row is
/// matched by code, so <see cref="CorrectionFor"/> rewrites a row only while it is wholly our shipped default.
/// </para>
/// <para>
/// ⚠️ <b>Never transcribe from extracted PDF text.</b> <c>pdftotext</c> shifts the code column by one row on page
/// 33 of the CNAM list — that is how DCH020060/070/080 shipped naming the wrong tooth group. Page images only.
/// </para>
/// </remarks>
public static class DentalActCatalogSeed
{
    // Fixed seed timestamp (migrations are deterministic; no DateTime.Now in a seed).
    public static readonly DateTime SeededAtUtc = new(2026, 7, 22, 0, 0, 0, DateTimeKind.Utc);

    // Category labels (French) — the STMDLP's « actes isolés » and nine sections, as the UI groups them.
    // ⚠️ `web/lib/cnam-sections.ts` CNAM_ACT_SECTIONS mirrors `Sections` in order; DentalActCatalogSeedTests holds it.
    public const string ActesIsoles = "Actes isolés";
    public const string SoinsConservateurs = "Soins conservateurs";
    public const string SoinsChirurgicaux = "Soins chirurgicaux";
    public const string Parodontologie = "Parodontologie";
    public const string Pedodontie = "Pédodontie";
    public const string OrthopedieDentoFaciale = "Orthopédie dento-faciale";
    public const string Prothese = "Prothèse";
    public const string Occlusodontie = "Occlusodontie";
    public const string Blanchiment = "Blanchiment";
    public const string Implantologie = "Implantologie";
    public const string Consultation = "Consultation";

    /// <summary>The sections in the STMDLP's order; « Prothèse » (VI) is the one the BS1 prints in its own table.</summary>
    public static IReadOnlyList<string> Sections { get; } =
    [
        Consultation, ActesIsoles, SoinsConservateurs, SoinsChirurgicaux, Parodontologie, Pedodontie,
        OrthopedieDentoFaciale, Prothese, Occlusodontie, Blanchiment, Implantologie,
    ];

    /// <summary>
    /// The lettre clé the shipped <c>AddDentalCore</c> migration writes on a fresh database, whose rows the next
    /// migration deletes. <b>Not the letter of an act</b> — two radiographs are <c>Z</c>; read <see cref="ActSeed"/>'s own.
    /// </summary>
    public const string LettreCle = "D";

    /// <summary>The lettre clé every one of the first 100 codes was seeded with, before the transcription.</summary>
    private const string ShippedLettreCle = "D";

    /// <param name="Coefficient">The cotation, or <c>null</c> while the transcription marks it « à confirmer ».</param>
    /// <param name="Source">The pages this row was read from, as the transcription names them.</param>
    /// <param name="Honoraire">The STMDLP's « Honoraire » in DT: the fee a clinic's act suggests until its admin types its own.</param>
    public sealed record ActSeed(
        Guid Id,
        string CodeActe,
        string DesignationFr,
        string Category,
        bool RequiresAccordPrealable,
        string LettreCle,
        decimal? Coefficient,
        string Source,
        decimal Honoraire);

    public static IReadOnlyList<ActSeed> Acts { get; } = BuildActs();

    private static readonly IReadOnlyDictionary<string, ActSeed> ActsByCode =
        Acts.ToDictionary(a => a.CodeActe, StringComparer.OrdinalIgnoreCase);

    private static List<ActSeed> BuildActs()
    {
        // (Code, Désignation, Catégorie, Lettre clé, Accord préalable, Cotation, Honoraire DT, Source)
        //
        // ⚠️ Accord préalable is the flag of the CNAM act each row matches, except on prothèse (section VI): CNAM's
        // list prints AP on every removable prosthesis, and the product has cleared it since CNAM's communiqué of
        // 22/04/2019 (prostheses covered hors plafond without a demande d'accord préalable). A row CNAM does not list
        // takes its section's flag when CNAM's is the same for the whole section (DCH050170, orthodontie), else none.
        var raw = new (string Code, string Designation, string Cat, string Cle, bool Ap, decimal? Cotation, decimal Honoraire, string Source)[]
        {
            ("DCH000010", "Anesthésie locale isolée (sans acte associé)", ActesIsoles, "D", false, 6m, 18m, "STMDLP 2018 p.1"),
            ("DCH000020", "Anesthésie loco-régionale (sans acte associé)", ActesIsoles, "D", false, 10m, 30m, "STMDLP 2018 p.1"),
            ("DCH000030", "Dent par technique intra buccale, film occlusal ou rétro-alvéolaire", ActesIsoles, "Z", false, 8m, 15m, "STMDLP 2018 p.1"),
            ("DCH000040", "Bilan radiologique complet par technique intrabucale (Status) quel que soit le nombre de clichets, minimum 06 clichets", ActesIsoles, "Z", false, 25m, 45m, "STMDLP 2018 p.1"),
            ("DCH010010", "Cavité simple : Traitement global (l'obturation de plusieurs cavités simples sur la même face ne peut être comptée que pour une seule obturation composée intéressant deux faces)", SoinsConservateurs, "D", false, 15m, 45m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010020", "Cavité simple : Traitement global (l'obturation de plusieurs cavités simples sur la même face ne peut être comptée que pour une seule obturation composée intéressant deux faces), si dent permanente d'un enfant de moins de 14 ans", SoinsConservateurs, "D", false, 18m, 54m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010030", "Supplément pour technique adhésive quel que soit le nombre de faces traitées", SoinsConservateurs, "D", false, 10m, 30m, "STMDLP 2018 p.1"),
            ("DCH010040", "Cavité composée : Traitement global intéressant deux faces", SoinsConservateurs, "D", false, 23m, 69m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010050", "Cavité composée : Traitement global intéressant deux faces, si dent permanente d'un enfant de moins de 14 ans", SoinsConservateurs, "D", false, 26m, 78m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010060", "Cavité composée : Traitement global intéressant trois faces et plus", SoinsConservateurs, "D", false, 30m, 90m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010070", "Cavité composée : Traitement global intéressant trois faces et plus, si dent permanente d'un enfant de moins de 14 ans", SoinsConservateurs, "D", false, 36m, 108m, "STMDLP 2018 p.1"),
            ("DCH010080", "Coiffage pulpaire pulpectomie coronaire simple et à l'exclusion de l'obturation définitive", SoinsConservateurs, "D", false, 10m, 30m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010090", "Pulpectomie coronaire et radiculaire avec obturation des canaux et soins consécutifs à une gangrène pulpaire (traitement global à l'exclusion de l'obturation définitive) : Groupe incisivo-canin", SoinsConservateurs, "D", false, 18m, 54m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010100", "Pulpectomie coronaire et radiculaire avec obturation des canaux et soins consécutifs à une gangrène pulpaire (traitement global à l'exclusion de l'obturation définitive) : Groupe prémolaire", SoinsConservateurs, "D", false, 23m, 69m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010110", "Pulpectomie coronaire et radiculaire avec obturation des canaux et soins consécutifs à une gangrène pulpaire (traitement global à l'exclusion de l'obturation définitive) : Groupe molaire", SoinsConservateurs, "D", false, 30m, 90m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH010120", "Restauration d'une perte de substance intéressant deux faces et plus d'une dent par matériaux insérés en phase plastique avec ancrage radiculaire", SoinsConservateurs, "D", false, 50m, 150m, "STMDLP 2018 p.1"),
            ("DCH020010", "Resection de capuchon muqueux d'une dent de sagesse", SoinsChirurgicaux, "D", false, 10m, 30m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH020020", "Incision d'abcès et drainage", SoinsChirurgicaux, "D", false, 10m, 30m, "STMDLP 2018 p.1 · RBactes p.33"),
            ("DCH020030", "Extraction dentaire simple y compris le curetage alvéolaire, la régularisation immédiate des bords alvéolaires et le tamponnement immédiat de l'hémorragie", SoinsChirurgicaux, "D", false, 15m, 45m, "STMDLP 2018 p.2 · RBactes p.33"),
            ("DCH020040", "Extraction de plusieurs dents au cours d'une même séance : chaque dent suivante", SoinsChirurgicaux, "D", false, 5m, 15m, "STMDLP 2018 p.2 · RBactes p.33"),
            ("DCH020050", "Extraction au cours d'accidents inflammatoires ou osseux aigus (y compris éventuellement l'incision de l'abcès ou de la collection) : Majoration pour la première", SoinsChirurgicaux, "D", false, 6m, 18m, "STMDLP 2018 p.2 · RBactes p.33"),
            ("DCH020060", "Extraction au cours d'accidents inflammatoires ou osseux aigus (y compris éventuellement l'incision de l'abcès ou de la collection) : Majoration pour chacune des suivantes", SoinsChirurgicaux, "D", false, 3m, 9m, "STMDLP 2018 p.2 · RBactes p.33"),
            ("DCH020070", "Extraction de la ou des racines d'une dent par alvéolectomie", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.2 · RBactes p.33"),
            ("DCH020080", "Extraction d'une dent en malposition", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.2 · RBactes p.33"),
            ("DCH020090", "Tamponnement alvéolaire pour hémorragie post-opératoire dans une séance autre que celle de l'extraction", SoinsChirurgicaux, "D", false, 10m, 30m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020100", "Extraction chirurgicale (une radiographie préopératoire est obligatoire) : D'une dent enclavée", SoinsChirurgicaux, "D", false, 40m, 120m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020110", "Extraction chirurgicale (une radiographie préopératoire est obligatoire) : D'une dent incluse", SoinsChirurgicaux, "D", false, 60m, 180m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020120", "Extraction chirurgicale (une radiographie préopératoire est obligatoire) : D'un odontoïde", SoinsChirurgicaux, "D", false, 50m, 150m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020130", "Extraction chirurgicale (une radiographie préopératoire est obligatoire) : D'une dent en désinclusion, non enclavée dont la couronne est partiellement ou entièrement sous muqueuse", SoinsChirurgicaux, "D", false, 25m, 75m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020140", "Extraction chirurgicale (une radiographie préopératoire est obligatoire) : D'une dent en désinclusion dont la couronne est sous-muqueuse en position palatine ou linguale", SoinsChirurgicaux, "D", false, 40m, 120m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020150", "Extraction chirurgicale (une radiographie préopératoire est obligatoire) : D'une dent ectopique et incluse (coroné, gonion, branche montante, bord basilaire de la branche et du monton sinus)", SoinsChirurgicaux, "D", false, 80m, 240m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020160", "Germectomie", SoinsChirurgicaux, "D", false, 30m, 90m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020170", "Germectomie d'une dent de sagesse", SoinsChirurgicaux, "D", false, 50m, 150m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020180", "Extraction chirurgicale d'une dent permanente, incluse, traitement radiculaire, réimplantation, contention : Une dent", SoinsChirurgicaux, "D", false, 100m, 300m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020190", "Extraction chirurgicale d'une dent permanente, incluse, traitement radiculaire, réimplantation, contention : Deux dents", SoinsChirurgicaux, "D", false, 150m, 450m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020200", "Dégagement chirurgical de la couronne d'une dent permanente incluse", SoinsChirurgicaux, "D", false, 40m, 120m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020210", "Régularisation localisée d'une crête alvéolaire", SoinsChirurgicaux, "D", false, 15m, 45m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020220", "Régularisation étendue de la crête alvéolaire (y compris suture)", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020230", "Régularisation de crête concernant un hémimaxillaire ou de canine à canine", SoinsChirurgicaux, "D", false, 30m, 90m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020240", "Curetage périapical par trépanation vestibulaire avec ou sans résection apicale (traitement du canal compris)", SoinsChirurgicaux, "D", false, 40m, 120m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020250", "Exérèse chirurgicale d'un kyste : (une radiographie préopératoire est obligatoire) : kyste de petit volume par voie alvéolaire élargie", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020260", "Exérèse chirurgicale d'un kyste : (une radiographie préopératoire est obligatoire) : kyste étendu aux apex de deux dents nécessitant une trépanation osseuse", SoinsChirurgicaux, "D", false, 30m, 90m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020270", "Exérèse chirurgicale d'un kyste : (une radiographie préopératoire est obligatoire) : kyste étendu à un segment important du maxillaire", SoinsChirurgicaux, "D", false, 60m, 180m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020280", "Exérèse chirurgicale d'un kyste : (une radiographie préopératoire est obligatoire) : kyste corono-dentaire", SoinsChirurgicaux, "D", false, 40m, 120m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020290", "Curetage d'un kyste par marsupialisation", SoinsChirurgicaux, "D", false, 25m, 75m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020300", "Désinsertion musculaire vestibulaire partielle", SoinsChirurgicaux, "D", false, 50m, 150m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020310", "Désinsertion musculaire étendue à tout le vestibule", SoinsChirurgicaux, "D", false, 60m, 180m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020320", "Désinsertion musculaire du plancher de la bouche avec section des myo-hyoïdiens", SoinsChirurgicaux, "D", false, 80m, 240m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020330", "Approfondissement d'un vestibule par greffe cutanée", SoinsChirurgicaux, "D", false, 50m, 150m, "STMDLP 2018 p.2 · RBactes p.34"),
            ("DCH020340", "désépaicissement d'une crête flotante ou d'une hyperplasie localisée", SoinsChirurgicaux, "D", false, 30m, 90m, "STMDLP 2018 p.2"),
            ("DCH020350", "désépaicissement d'une crête flotante ou d'une hyperplasie étendue", SoinsChirurgicaux, "D", false, 40m, 120m, "STMDLP 2018 p.2"),
            ("DCH020360", "Incision d'un abcès de la langue ou du plancher de la bouche par voie buccale", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.3"),
            ("DCH020370", "Excision et suture d'une bride fibreuse ou du frein hypertrophié", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.3"),
            ("DCH020380", "Incision d'un abcès ou phlegmon de la base de la langue ou du plancher de la bouche par voie sous-hyoïdienne", SoinsChirurgicaux, "D", false, 40m, 120m, "STMDLP 2018 p.3"),
            ("DCH020390", "Excision par voie buccale d'un kyste du plancher de la bouche", SoinsChirurgicaux, "D", false, 30m, 90m, "STMDLP 2018 p.3"),
            ("DCH020400", "Injection de substance de contraste dans les glandes salivaires (cliché non compris)", SoinsChirurgicaux, "D", false, 15m, 45m, "STMDLP 2018 p.3"),
            ("DCH020410", "Traitement chirurgical par voie buccale d'une lithiase salivaire : Ablation d'un calcul antérieur par incision muqueuse simple", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.3"),
            ("DCH020420", "Traitement chirurgical par voie buccale d'une lithiase salivaire : Ablation d'un calcul postérieur par dissection complète du canal excréteur", SoinsChirurgicaux, "D", false, 30m, 90m, "STMDLP 2018 p.3"),
            ("DCH020430", "Traitement chirurgical d'une lésion bénigne d'une glande salivaire autre que la parotide", SoinsChirurgicaux, "D", false, 50m, 150m, "STMDLP 2018 p.3"),
            ("DCH020440", "Traitement des fractures des procès alvéolaires avec conservation des dents mobiles et déplacées, traitement radiculaire non compris", SoinsChirurgicaux, "D", false, 50m, 150m, "STMDLP 2018 p.3"),
            ("DCH020450", "Traitement orthopédique d'une fracture complète sans déplacement (appareillage compris)", SoinsChirurgicaux, "D", false, 60m, 180m, "STMDLP 2018 p.3"),
            ("DCH020460", "Curetage et ablation des séquestres pour osteïtes et nécroses des maxillaires circonscrites à la région alvéolaire", SoinsChirurgicaux, "D", false, 25m, 75m, "STMDLP 2018 p.3"),
            ("DCH020470", "Traitement orthopédique de luxation uni ou bilatérale récente de la mandibule", SoinsChirurgicaux, "D", false, 20m, 60m, "STMDLP 2018 p.3"),
            ("DCH020480", "Prélèvement en vue d'un examen de laboratoire d'une lésion intrabuccale de l'oropharynx", SoinsChirurgicaux, "D", false, 15m, 45m, "STMDLP 2018 p.3"),
            ("DCH020490", "Exérèse d'une tumeur bénigne de la muqueuse buccale (épulis)", SoinsChirurgicaux, "D", false, 25m, 75m, "STMDLP 2018 p.3"),
            ("DCH020500", "Diathermo-coagulation d'une leucoplasie, d'un lupus ou d'une tumeur bénigne", SoinsChirurgicaux, "D", false, 15m, 45m, "STMDLP 2018 p.3"),
            ("DCH020510", "Contention sur arc d'une dent subluxée, après réduction", SoinsChirurgicaux, "D", false, 80m, 240m, "STMDLP 2018 p.3"),
            ("DCH020520", "Contention sur arc de deux dents subluxées ou plus, après réduction", SoinsChirurgicaux, "D", false, 100m, 300m, "STMDLP 2018 p.3"),
            ("DCH020530", "Contention d'une fracture alvéolodentaire du groupe incisivo-canin, après réduction", SoinsChirurgicaux, "D", false, 120m, 360m, "STMDLP 2018 p.3"),
            ("DCH020540", "Traitement orthopédique d'une fracture mandibulaire non déplacée (par arc mandibulaire)", SoinsChirurgicaux, "D", false, 150m, 450m, "STMDLP 2018 p.3"),
            ("DCH020550", "Blocage bimaxillaire sur arcs maxillaire et mandibulaire d'une fracture mandibulaire non déplacée", SoinsChirurgicaux, "D", false, 200m, 600m, "STMDLP 2018 p.3"),
            ("DCH030010", "Détartrage complet sus gingival (quel que soit le nombre de séances)", Parodontologie, "D", false, 20m, 60m, "STMDLP 2018 p.3 · RBactes p.34"),
            ("DCH030020", "Traitement des gingivites : détartrage sus et sous gingival, curetage et surfaçage radiculaire (quatres séances maximum)", Parodontologie, "D", true, 25m, 75m, "STMDLP 2018 p.3 · RBactes p.34"),
            ("DCH030030", "Gingivectomie quelle que soit la technique : Partielle", Parodontologie, "D", true, 25m, 75m, "STMDLP 2018 p.3 · RBactes p.34"),
            ("DCH030040", "Gingivectomie quelle que soit la technique : Etendue à une hémi arcade ou de canine à canine", Parodontologie, "D", true, 50m, 150m, "STMDLP 2018 p.3 · RBactes p.34"),
            ("DCH030050", "Intervention à lambeaux quelle que soit la technique avec curetage, surfaçage radiculaire et suture : De une à trois dents", Parodontologie, "D", true, 50m, 150m, "STMDLP 2018 p.3 · RBactes p.35"),
            ("DCH030060", "Intervention à lambeaux quelle que soit la technique avec curetage, surfaçage radiculaire et suture : Par dent supplémentaire", Parodontologie, "D", true, 20m, 60m, "STMDLP 2018 p.3 · RBactes p.35"),
            ("DCH030070", "Intervention à lambeau et traitement d'une lésion osseuse par comblement et suture", Parodontologie, "D", true, 150m, 450m, "STMDLP 2018 p.3 · RBactes p.35"),
            ("DCH030080", "Greffe gingivale libre, quel que soit le nombre de dents intéressées, avec prélèvement du greffon et suture", Parodontologie, "D", true, 150m, 450m, "STMDLP 2018 p.3 · RBactes p.35"),
            ("DCH030090", "Hémi-section d'une molaire inférieure ou amputation radiculaire d'une molaire supérieure avec régularisation", Parodontologie, "D", false, 35m, 105m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH030100", "Ligature métallique dans les parodontopathies", Parodontologie, "D", false, 25m, 75m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH030110", "Attelle métallique dans les parodontopathies", Parodontologie, "D", false, 40m, 120m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH030120", "Prothèse attelle de contention quel que soit le nombre de dents ou de crochets", Parodontologie, "D", false, 70m, 210m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH030130", "Modification de l'articulé par meulage sélectif", Parodontologie, "D", false, 75m, 225m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH030140", "Frénectomie (excision du frein labial)", Parodontologie, "D", false, 50m, 150m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040010", "Couronne pédodontique préformée", Pedodontie, "D", false, 30m, 90m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040020", "Résine de scellement des puits et fissures (séalents)", Pedodontie, "D", false, 15m, 45m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040030", "Application topique de fluor par gouttière préfabriquée (5 séances maximum) par séance", Pedodontie, "D", false, 10m, 30m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040040", "Application topique de fluor par gouttière thermoformée", Pedodontie, "D", false, 35m, 105m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040050", "Mainteneur d'espace fixe", Pedodontie, "D", false, 35m, 105m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040060", "Appareillage fixe pour blocage d'éruption", Pedodontie, "D", false, 50m, 150m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040070", "Guide d'éruption", Pedodontie, "D", false, 50m, 150m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH040080", "Appareil d'interception mobile (appareillage et suivi max 12 mois)", Pedodontie, "D", false, 200m, 600m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050010", "Examen avec prise d'empreintes diagnostic et durée probable du traitement (radio et photos cotées en sus)", OrthopedieDentoFaciale, "D", true, 20m, 60m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050020", "Analyse céphalométrique (en supplément)", OrthopedieDentoFaciale, "D", true, 15m, 45m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050030", "Traitement précoce de dysmorphose squelettique (appareillage et suivi maximum 15 mois) (exemple : masque de délaire, monobloc, etc…)", OrthopedieDentoFaciale, "D", true, 250m, 750m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050040", "Rééducation du comportement musculaire neuro-musculaire et physiologique par série de 12 séances éventuellement renouvelables chaque séance", OrthopedieDentoFaciale, "D", true, 8m, 24m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050050", "Traitement orthodontique : Ne dépassant pas 6 mois", OrthopedieDentoFaciale, "D", true, 200m, 600m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050060", "Traitement orthodontique : Ne dépassant pas 12 mois", OrthopedieDentoFaciale, "D", true, 300m, 900m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050070", "Traitement des dysmorphoses importantes devant durer plusieurs années jusqu'à la période de contention (maximum 3 années) : Première année", OrthopedieDentoFaciale, "D", true, 350m, 1050m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050080", "Traitement des dysmorphoses importantes devant durer plusieurs années jusqu'à la période de contention (maximum 3 années) : Deuxième année", OrthopedieDentoFaciale, "D", true, 350m, 1050m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050090", "Traitement des dysmorphoses importantes devant durer plusieurs années jusqu'à la période de contention (maximum 3 années) : Troisième année", OrthopedieDentoFaciale, "D", true, 350m, 1050m, "STMDLP 2018 p.4 · RBactes p.35"),
            ("DCH050100", "Contention après traitement orthodontique : La première année", OrthopedieDentoFaciale, "D", true, 100m, 300m, "STMDLP 2018 p.4 · RBactes p.36"),
            ("DCH050110", "Contention après traitement orthodontique : La deuxième année", OrthopedieDentoFaciale, "D", true, 50m, 150m, "STMDLP 2018 p.4 · RBactes p.36"),
            ("DCH050120", "Disjonction intermaxillaire rapide pour dysmorphose maxillaire en cas d'insuffisance respiratoire confirmée", OrthopedieDentoFaciale, "D", true, 180m, 540m, "STMDLP 2018 p.4 · RBactes p.36"),
            ("DCH050130", "Mise en place sur l'arcade d'une dent permanente incluse : Une dent", OrthopedieDentoFaciale, "D", true, 150m, 450m, "STMDLP 2018 p.4 · RBactes p.36"),
            ("DCH050140", "Mise en place sur l'arcade d'une dent permanente incluse : Deux dents", OrthopedieDentoFaciale, "D", true, 200m, 600m, "STMDLP 2018 p.4 · RBactes p.36"),
            ("DCH050150", "Orthopédie des malformations consécutives à la fente labiopalatine ou à la division palatine : Forfait annuel par année", OrthopedieDentoFaciale, "D", true, 250m, 750m, "STMDLP 2018 p.4 · RBactes p.36"),
            ("DCH050160", "Orthopédie des malformations consécutives à la fente labiopalatine ou à la division palatine : En période d'attente", OrthopedieDentoFaciale, "D", true, 60m, 180m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH050170", "Préparation orthodontique à la chirurgie orthognatique au-delà du 17ème anniversaire par an ; maximum 02 ans", OrthopedieDentoFaciale, "D", true, 350m, 1050m, "STMDLP 2018 p.5"),
            ("DCH060010", "Appareillage (appareil compris) : De 1 à 3 dents", Prothese, "D", false, 60m, 180m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060020", "Appareillage (appareil compris) : de 4 à 7 (par dent supplémentaire)", Prothese, "D", false, 5m, 15m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060030", "Appareillage (appareil compris) : De 8 dents", Prothese, "D", false, 100m, 300m, "STMDLP 2018 p.5"),
            ("DCH060040", "Appareillage (appareil compris) : de 9 à 11 (par dent supplémentaire)", Prothese, "D", false, 5m, 15m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060050", "Appareillage (appareil compris) : De 12 à 14 dents", Prothese, "D", false, 150m, 450m, "STMDLP 2018 p.5"),
            ("DCH060060", "Appareillage complet haut et bas", Prothese, "D", false, 300m, 900m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060070", "Dent prothétique contre-plaquée sur plaque base en matière plastique, supplément", Prothese, "D", false, 15m, 45m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060080", "Plaque base métallique coulée, supplément", Prothese, "D", false, 100m, 300m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060090", "Dent prothétique contreplaquée ou massive soudée sur plaque base métallique, supplément", Prothese, "D", false, 20m, 60m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060100", "Réparation de fracture sur la plaque base en matière plastique", Prothese, "D", false, 15m, 45m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060110", "Dents ou crôchets ajoutés ou remplacés sur appareil en matière plastique : Premier élément", Prothese, "D", false, 15m, 45m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060120", "Dents ou crôchets ajoutés ou remplacés sur appareil en matière plastique : Elément suivant sur l'appareil", Prothese, "D", false, 5m, 15m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060130", "Dents ou cochets soudés, ajoutés ou remplacés sur un appareil métallique, par élément", Prothese, "D", false, 20m, 60m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060140", "Réparation de fracture de la plaque base métallique, non compris, s'il y a lieu le remontage des dents sur matière plastique", Prothese, "D", false, 20m, 60m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060150", "Dents ou crochets remontés sur matière plastique, après réparation de la plaque base métallique par élément", Prothese, "D", false, 5m, 15m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060160", "Rebasage", Prothese, "D", false, 25m, 75m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060170", "Attachement pour prothèse ( par élément)", Prothese, "D", false, 140m, 420m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060180", "Remplacement de facette ou dent à tube", Prothese, "D", false, 15m, 45m, "STMDLP 2018 p.5 · RBactes p.36"),
            ("DCH060190", "Préparation dentaire pro prothétique pour plaque métallique", Prothese, "D", false, 50m, 150m, "STMDLP 2018 p.5"),
            ("DCH060200", "Couronne dentaire et élément de bridge", Prothese, "D", false, 55m, 165m, "STMDLP 2018 p.5"),
            ("DCH060210", "Dent à tenon ne faisant pas intervenir une technique de coulée", Prothese, "D", false, 40m, 120m, "STMDLP 2018 p.5"),
            ("DCH060220", "Dent à tenon radiculaire faisant intervenir une technique de coulée", Prothese, "D", false, 50m, 150m, "STMDLP 2018 p.5"),
            ("DCH060230", "Reconstitution coulée de moignon", Prothese, "D", false, 50m, 150m, "STMDLP 2018 p.5"),
            ("DCH060240", "Dépose et/ou repose d'une prothèse fixe : par élément pilier", Prothese, "D", false, 15m, 45m, "STMDLP 2018 p.5"),
            ("DCH070010", "Analyse occlusale", Occlusodontie, "D", false, 120m, 360m, "STMDLP 2018 p.5"),
            ("DCH070020", "Equilibration occlusale : Par soustraction", Occlusodontie, "D", false, 70m, 210m, "STMDLP 2018 p.5"),
            ("DCH070030", "Equilibration occlusale : Par addition (résine composite)", Occlusodontie, "D", false, 100m, 300m, "STMDLP 2018 p.5"),
            ("DCH070040", "Gouttière occlusale (traitement, mise en place et suivi)", Occlusodontie, "D", false, 200m, 600m, "STMDLP 2018 p.5"),
            ("DCH070050", "Réduction des subluxations et des luxations discales temporo-mandibulaires", Occlusodontie, "D", false, 50m, 150m, "STMDLP 2018 p.5"),
            ("DCH080010", "Blanchiment par voie externe (max de 5 séances) par séance", Blanchiment, "D", false, 40m, 120m, "STMDLP 2018 p.6"),
            ("DCH080020", "Blanchiment par voie interne (max de 3 séances) par dent et par séance", Blanchiment, "D", false, 30m, 90m, "STMDLP 2018 p.6"),
            ("DCH090010", "Chirurgie de mise en place d'un implant (implant non compris)", Implantologie, "D", false, 200m, 600m, "STMDLP 2018 p.6"),
            ("DCH090020", "Implantologie : Par implant supplémentaire", Implantologie, "D", false, 70m, 210m, "STMDLP 2018 p.6"),
            ("DCH090030", "Réalisation d'une prothèse implanto-portée (pièces prothétiques non comprises) par élément", Implantologie, "D", false, 100m, 300m, "STMDLP 2018 p.6"),
        };

        return raw
            .Select(r => new ActSeed(
                DeterministicGuid($"dental-act:{r.Code}"), r.Code, r.Designation, r.Cat, r.Ap, r.Cle, r.Cotation, r.Source, r.Honoraire))
            .ToList();
    }

    /// <summary>
    /// What each of the first 100 codes was seeded with before the transcription replaced it: a paraphrased
    /// designation, lettre clé « D », no coefficient.
    /// </summary>
    /// <remarks>
    /// ⚠️ <b>FROZEN.</b> Never edit a line to match <see cref="Acts"/>: this is the evidence that a clinic's row still
    /// holds our default rather than its admin's answer, the role <c>CnamCatalogSeed.LegacyLetterValues</c> plays
    /// for the valeurs. They paraphrase the CNAM list's numbering, which the STMDLP replaced: 55 of these labels now
    /// sit on a code that names another act, and three were already wrong (DCH020060/070/080's tooth groups).
    /// </remarks>
    private static readonly IReadOnlyDictionary<string, string> ShippedDesignations =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
                ["DCH010010"] = "Cavité simple — traitement global (obturation)",
                ["DCH010020"] = "Cavité simple — traitement global, dent permanente enfant < 14 ans",
                ["DCH010030"] = "Cavité composée — traitement global intéressant deux faces",
                ["DCH010040"] = "Cavité composée — deux faces, dent permanente enfant < 14 ans",
                ["DCH010050"] = "Traitement global intéressant trois faces et plus",
                ["DCH010060"] = "Pulpotomie / pulpectomie coronaire avec obturation de la chambre pulpaire (traitement global)",
                ["DCH010070"] = "Coiffage pulpaire / pulpectomie coronaire simple (hors obturation définitive)",
                ["DCH010080"] = "Pulpectomie coronaire et radiculaire, obturation des canaux — groupe incisivo-canin",
                ["DCH010090"] = "Pulpectomie coronaire et radiculaire — groupe prémolaire",
                ["DCH010100"] = "Pulpectomie coronaire et radiculaire — groupe molaire",
                ["DCH020010"] = "Résection de capuchon muqueux d'une dent de sagesse",
                ["DCH020020"] = "Incision d'abcès et drainage",
                ["DCH020030"] = "Extraction dentaire simple — groupe incisivo-canin",
                ["DCH020040"] = "Extraction dentaire simple — groupe prémolaire",
                ["DCH020050"] = "Extraction dentaire simple — groupe molaire",
                ["DCH020060"] = "Extraction de plusieurs dents dans une même séance",
                ["DCH020070"] = "Extraction multiple — chacune des suivantes, groupe incisivo-canin",
                ["DCH020080"] = "Extraction multiple — chacune des suivantes, groupe prémolaire",
                ["DCH020090"] = "Extraction lors d'accidents inflammatoires/osseux aigus — majoration pour la première",
                ["DCH020100"] = "Extraction lors d'accidents aigus — majoration pour chacune des suivantes",
                ["DCH020110"] = "Extraction de la/des racine(s) d'une dent par alvéolectomie",
                ["DCH020120"] = "Extraction d'une dent en malposition",
                ["DCH020130"] = "Tamponnement alvéolaire pour hémorragie post-opératoire (séance autre que l'extraction)",
                ["DCH020140"] = "Extraction chirurgicale d'une dent incluse ou enclavée",
                ["DCH020150"] = "Extraction chirurgicale d'une canine incluse",
                ["DCH020160"] = "Extraction chirurgicale d'un odontoïde ou dent incluse/enclavée",
                ["DCH020170"] = "Dent en désinclusion, couronne partiellement/entièrement sous-muqueuse",
                ["DCH020180"] = "Dent en désinclusion, couronne sous-muqueuse position palatine ou linguale",
                ["DCH020190"] = "Dent ectopique et incluse (coroné, gonion, branche montante, bord basilaire)",
                ["DCH020200"] = "Germectomie",
                ["DCH020210"] = "Germectomie d'une dent de sagesse",
                ["DCH020220"] = "Extraction chirurgicale d'une dent permanente incluse (trait. radiculaire, réimplantation, contention) — une dent",
                ["DCH020230"] = "Extraction chirurgicale d'une dent permanente incluse — deux dents",
                ["DCH020240"] = "Dégagement chirurgical de la couronne d'une dent permanente incluse",
                ["DCH020250"] = "Régularisation localisée d'une crête alvéolaire",
                ["DCH020260"] = "Régularisation étendue de la crête alvéolaire (y compris suture)",
                ["DCH020270"] = "Régularisation de crête (hémimaxillaire ou canine à canine)",
                ["DCH020280"] = "Curetage périapical par trépanation vestibulaire, avec/sans résection apicale",
                ["DCH020290"] = "Exérèse kyste de petit volume par voie alvéolaire élargie",
                ["DCH020300"] = "Exérèse kyste étendu aux apex de deux dents (trépanation osseuse)",
                ["DCH020310"] = "Exérèse kyste étendu à un segment important du maxillaire",
                ["DCH020320"] = "Exérèse kyste corono-dentaire",
                ["DCH020330"] = "Cure d'un kyste par marsupialisation",
                ["DCH020340"] = "Chirurgie pré-prothétique — désinsertion musculaire vestibulaire partielle",
                ["DCH020350"] = "Désinsertion musculaire étendue à tout le vestibule",
                ["DCH020360"] = "Désinsertion musculaire du plancher de la bouche (section myo-hyoïdiens)",
                ["DCH020370"] = "Approfondissement d'un vestibule par greffe cutanée",
                ["DCH030010"] = "Détartrage complet sus et sous gingival (quel que soit le nombre de séances)",
                ["DCH030020"] = "Traitement des gingivites : détartrage, curetage, surfaçage radiculaire (4 séances max)",
                ["DCH030030"] = "Gingivectomie partielle",
                ["DCH030040"] = "Gingivectomie étendue à une hémi-arcade ou canine à canine",
                ["DCH030050"] = "Intervention à lambeaux (curetage, surfaçage, suture) — de 1 à 3 dents",
                ["DCH030060"] = "Intervention à lambeaux — par dent supplémentaire",
                ["DCH030070"] = "Intervention à lambeau + traitement d'une lésion osseuse par comblement et suture",
                ["DCH030080"] = "Greffe gingivale libre (prélèvement + suture)",
                ["DCH030090"] = "Hémi-section molaire inférieure / amputation radiculaire molaire supérieure",
                ["DCH030100"] = "Ligature métallique dans les parodontopathies",
                ["DCH030110"] = "Attelle métallique dans les parodontopathies",
                ["DCH030120"] = "Prothèse attelle de contention (quel que soit le nb de dents/crochets)",
                ["DCH030130"] = "Analyse occlusale avec examen de labo et meulage sélectif",
                ["DCH030140"] = "Frénectomie (excision du frein labial)",
                ["DCH040010"] = "Couronne pédodontique préformée",
                ["DCH040020"] = "Résine de scellement des puits et fissures (sealants)",
                ["DCH040030"] = "Application topique de fluor par gouttière préfabriquée (5 séances max), par séance",
                ["DCH040040"] = "Application topique de fluor par gouttière thermoformée",
                ["DCH040050"] = "Mainteneur d'espace fixe",
                ["DCH040060"] = "Appareillage fixe pour blocage d'éruption",
                ["DCH040070"] = "Guide d'éruption",
                ["DCH040080"] = "Appareil d'interception mobile",
                ["DCH050010"] = "Examen + prise d'empreintes, diagnostic et durée probable du traitement",
                ["DCH050020"] = "Analyse céphalométrique (en supplément)",
                ["DCH050030"] = "Traitement préventif par dispositif orthopédique",
                ["DCH050040"] = "Rééducation neuro-musculaire (série de 12 séances renouvelables), par séance",
                ["DCH050050"] = "Traitement simple ne dépassant pas 6 mois",
                ["DCH050060"] = "Traitement simple ne dépassant pas 12 mois",
                ["DCH050070"] = "Dysmorphoses importantes — première année",
                ["DCH050080"] = "Dysmorphoses importantes — deuxième année",
                ["DCH050090"] = "Dysmorphoses importantes — troisième année",
                ["DCH050100"] = "Contention après traitement orthodontique — première année",
                ["DCH050110"] = "Contention après traitement orthodontique — deuxième année",
                ["DCH050120"] = "Disjonction intermaxillaire rapide (insuffisance respiratoire confirmée)",
                ["DCH050130"] = "Mise en place sur l'arcade d'une dent permanente incluse — une dent",
                ["DCH050140"] = "Mise en place sur l'arcade d'une dent permanente incluse — deux dents",
                ["DCH050150"] = "Orthopédie des malformations (bec de lièvre / division palatine) — forfait annuel",
                ["DCH050160"] = "Orthopédie des malformations — en période d'attente",
                ["DCH060010"] = "Prothèse adjointe — appareillage de 1 à 3 dents",
                ["DCH060020"] = "Prothèse adjointe — par dent supplémentaire",
                ["DCH060030"] = "Appareillage complet haut et bas",
                ["DCH060040"] = "Dent prothétique contre-plaquée sur plaque base plastique (supplément)",
                ["DCH060050"] = "Plaque base métallique coulée (supplément)",
                ["DCH060060"] = "Dent prothétique contreplaquée/massive soudée sur plaque base métallique (supplément)",
                ["DCH060070"] = "Réparation de fracture sur plaque base plastique",
                ["DCH060080"] = "Dents/crochets ajoutés/remplacés sur appareil plastique — premier élément",
                ["DCH060090"] = "Dents/crochets ajoutés/remplacés — élément suivant",
                ["DCH060100"] = "Dents/crochets soudés, ajoutés/remplacés sur appareil métallique (par élément)",
                ["DCH060110"] = "Réparation de fracture de la plaque base métallique",
                ["DCH060120"] = "Dents/crochets remontés sur plastique après réparation",
                ["DCH060130"] = "Rebasage",
                ["DCH060140"] = "Prothèse avec attachement (par élément)",
                ["DCH060150"] = "Remplacement de facette ou dent à tube",
        };

    /// <summary>The designation, lettre clé and coefficient a code shipped with.</summary>
    public sealed record ShippedDefault(string DesignationFr, string LettreCle, decimal? Coefficient);

    /// <summary>The fields a code was seeded with before this transcription, or null for one that never shipped.</summary>
    public static ShippedDefault? ShippedDefaultFor(string? codeActe)
    {
        if (string.IsNullOrWhiteSpace(codeActe))
        {
            return null;
        }

        return ShippedDesignations.TryGetValue(codeActe.Trim(), out var designation)
            ? new ShippedDefault(designation, ShippedLettreCle, Coefficient: null)
            : null;
    }

    /// <summary>The fields a clinic's act should hold after <see cref="CorrectionFor"/>.</summary>
    public sealed record OfficialCorrection(string DesignationFr, string LettreCle, decimal? Coefficient);

    /// <summary>
    /// The whole decision behind the startup correction, kept <b>pure</b> so it is unit-testable (nothing in
    /// <c>UnitTests</c> touches a database). Returns the corrected fields, or <c>null</c> when nothing changes.
    /// </summary>
    /// <remarks>
    /// <para>
    /// <b>A row is corrected only while it is wholly ours.</b> Designation, lettre clé and cotation still equal what we
    /// shipped, and no fee (none was seeded) → the official act comes in whole. One field an admin changed → the row is theirs and stays whole: since
    /// the STMDLP renumbering such a row may describe the act its code USED to name, and moving its label alone would
    /// put their cotation (and fee) under another act's name. The one exception is a row already holding the official
    /// label with no cotation (an earlier pass relabelled it): the label names the act, so its cotation follows.
    /// </para>
    /// <para>
    /// ⚠️ <b><c>UpdatedAt</c> and <c>IsProvisional</c> are deliberately not inputs.</b> The 2019 accord-préalable
    /// correction stamped <c>UpdatedAt</c> on every DCH060 row it cleared, and « Confirmer le catalogue » confirms
    /// all rows in one press — so either test would leave our own wrong labels in place as if an admin had chosen
    /// them. Comparing each field with what we shipped is the only test that tells our default from their answer.
    /// </para>
    /// <para>
    /// Self-terminating: a corrected row holds the official values, which no longer equal the shipped ones.
    /// </para>
    /// </remarks>
    public static OfficialCorrection? CorrectionFor(
        string codeActe, string designation, string lettreCle, decimal? coefficient, decimal? fee = null)
    {
        var shipped = ShippedDefaultFor(codeActe);
        if (shipped is null || !ActsByCode.TryGetValue(codeActe.Trim(), out var official))
        {
            return null; // a code we never shipped (a consultation, the clinic's own act, a new STMDLP code)
        }

        var whollyShipped = string.Equals(designation.Trim(), shipped.DesignationFr, StringComparison.Ordinal)
            && string.Equals(lettreCle.Trim(), shipped.LettreCle, StringComparison.OrdinalIgnoreCase)
            && coefficient == shipped.Coefficient
            && fee is null;
        if (whollyShipped)
        {
            var unchanged = string.Equals(designation.Trim(), official.DesignationFr, StringComparison.Ordinal)
                && string.Equals(lettreCle.Trim(), official.LettreCle, StringComparison.OrdinalIgnoreCase)
                && coefficient == official.Coefficient;
            return unchanged ? null : new OfficialCorrection(official.DesignationFr, official.LettreCle, official.Coefficient);
        }

        var officialLabelMissingCotation = coefficient is null && official.Coefficient is not null
            && string.Equals(designation.Trim(), official.DesignationFr, StringComparison.Ordinal);
        var keptLettreCle = string.Equals(lettreCle.Trim(), shipped.LettreCle, StringComparison.OrdinalIgnoreCase)
            ? official.LettreCle
            : lettreCle;
        return officialLabelMissingCotation
            ? new OfficialCorrection(designation, keptLettreCle, official.Coefficient)
            : null;
    }

    /// <summary>
    /// The honoraire the startup pass writes on a clinic's act, or <c>null</c> to leave its fee alone. Pure, like
    /// <see cref="CorrectionFor"/>, and run after it.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Only a row with <b>no fee</b> gets one — every row was seeded without a fee, so « none » is still our
    /// default, and any amount an admin typed (zero included) is their answer. And only while the row still names
    /// the act this code names here — designation, lettre clé and cotation: a code an admin relabelled may name
    /// the act it meant before the STMDLP renumbering, and that act's fee would be someone else's price.
    /// </para>
    /// <para>
    /// Self-terminating: a row given its fee no longer has none.
    /// </para>
    /// </remarks>
    public static decimal? FeeFor(string codeActe, string designation, string lettreCle, decimal? coefficient, decimal? currentFee)
    {
        if (currentFee is not null || !NamesOfficialAct(codeActe, designation, lettreCle, coefficient))
        {
            return null;
        }

        var code = codeActe.Trim();
        return ActsByCode.TryGetValue(code, out var act)
            ? act.Honoraire
            : ConsultationActs.First(c => string.Equals(c.CodeActe, code, StringComparison.OrdinalIgnoreCase)).Honoraire;
    }

    /// <summary>
    /// True when a clinic's row holds exactly what this seed says its code names — designation, lettre clé and
    /// cotation. The startup pass confirms such a row (the list is the STMDLP's, validated by the owner on
    /// 2026-12-10) and gives it its fee; a row an admin relabelled or re-coted is theirs and is left alone, and a
    /// seed row with no cotation never names its act, so it is never confirmed.
    /// </summary>
    public static bool NamesOfficialAct(string codeActe, string designation, string lettreCle, decimal? coefficient)
    {
        var code = codeActe.Trim();
        if (ActsByCode.TryGetValue(code, out var act))
        {
            return Names(act.DesignationFr, act.LettreCle, act.Coefficient);
        }

        var consultation = ConsultationActs.FirstOrDefault(c => string.Equals(c.CodeActe, code, StringComparison.OrdinalIgnoreCase));
        return consultation is not null && Names(consultation.DesignationFr, consultation.LettreCle, ConsultationSeed.Cotation);

        bool Names(string officialDesignation, string officialLettreCle, decimal? officialCoefficient) =>
            string.Equals(designation.Trim(), officialDesignation, StringComparison.Ordinal)
            && string.Equals(lettreCle.Trim(), officialLettreCle, StringComparison.OrdinalIgnoreCase)
            && officialCoefficient is not null
            && coefficient == officialCoefficient;
    }

    /// <summary>
    /// True when <paramref name="codeActe"/> is an act this seed once shipped as requiring an accord préalable and
    /// no longer does — i.e. the rows the startup correction may clear on an already-seeded clinic.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Derived from the table above (a shipped Prothèse act now flagged <c>false</c>) rather than a second
    /// hand-written list of the fifteen <c>DCH06…</c> codes. DCH060160–240 never shipped, so
    /// <see cref="ShippedDefaultFor"/> keeps them out.
    /// </para>
    /// <para>
    /// ⚠️ Same predicate discipline as <c>CnamCatalogSeed.SupersededLetterValue</c>: this only says the seeded
    /// default *was* wrong. The correction must additionally require the row to be untouched since seeding
    /// (<c>UpdatedAt == null</c>), still provisional, and still carrying the wrong flag — a clinic that has
    /// deliberately re-flagged an act keeps its own answer.
    /// </para>
    /// </remarks>
    public static bool SupersededAccordPrealable(string? codeActe)
    {
        if (ShippedDefaultFor(codeActe) is null)
        {
            return false;
        }

        return ActsByCode.TryGetValue(codeActe!.Trim(), out var act)
            && act.Category == Prothese
            && !act.RequiresAccordPrealable;
    }

    /// <summary>
    /// The two <b>consultations</b>, which chapitre DCH does not contain — it lists acts on teeth and gums, and a
    /// consultation is priced by the convention's own honoraires table instead.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Source: <b>Convention sectorielle des médecins dentistes de libre pratique</b>, honoraires conventionnels
    /// table — <c>Cd</c> « Consultation du médecin dentiste » 30,000 DT and <c>Cds</c> « Consultation du médecin
    /// dentiste spécialiste (orthodontiste) » 45,000 DT, both dating from 01/01/2021 and unchanged in CNAM's
    /// December-2022 tariff table. Both lettres clés are defined by the NGAP arrêté du 1er juin 2006, art. 4. The
    /// STMDLP list prints the same « CD 30,000 DT » above its acts.
    /// </para>
    /// <para>
    /// ⚠️ <b>The code IS the lettre clé</b>, because the CNAM publishes no code for a consultation and inventing
    /// one is what produced the catalogue this feature retired. <c>Coefficient</c> is 1 so the ordinary
    /// <c>coefficient × VLC × taux</c> estimate lands on the conventional fee with no special case anywhere — the
    /// convention prices these as lettres clés, so this is its model, not a workaround for it.
    /// </para>
    /// <para>
    /// ⚠️ <b>A separate list from <see cref="Acts"/> on purpose.</b> <see cref="Acts"/> is pinned to the DCH
    /// transcription in both directions, and the shipped <c>AddDentalCore</c> migration inserts it with the
    /// hard-coded <see cref="LettreCle"/> — appending these there would give them lettre clé « D » on a fresh
    /// database. <c>ClinicCatalogSeeder</c> tops both lists up <b>by code</b>.
    /// </para>
    /// </remarks>
    public static IReadOnlyList<ConsultationSeed> ConsultationActs { get; } = new[]
    {
        new ConsultationSeed("Cd", "Consultation du médecin dentiste", CnamCatalogSeed.CD),
        new ConsultationSeed("Cds", "Consultation du médecin dentiste spécialiste (orthodontiste)", CnamCatalogSeed.CDS),
    };

    /// <summary>A consultation act: its own lettre clé, and a coefficient of 1 (the fee IS the valeur).</summary>
    public sealed record ConsultationSeed(string CodeActe, string DesignationFr, string LettreCle)
    {
        public const decimal Cotation = 1m;

        /// <summary>The convention's fee for this lettre clé (Cd 30,000 DT — the STMDLP prints the same).</summary>
        public decimal? Honoraire => CnamConventionTariffs.ValueFor(LettreCle) * Cotation;
    }

    /// <summary>
    /// Stable GUID derived from a key string (MD5) so the seed ids are identical on every machine and
    /// across re-generations — no <c>Guid.NewGuid()</c> churn in a committed migration.
    /// </summary>
    public static Guid DeterministicGuid(string key)
    {
        using var md5 = MD5.Create();
        var hash = md5.ComputeHash(Encoding.UTF8.GetBytes(key));
        return new Guid(hash);
    }
}
