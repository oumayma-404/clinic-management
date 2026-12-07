namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>
/// The built-in French a dentist writes a séance in. Every entry is FOLDED (lower case, no accents), because
/// <see cref="FicheText.Fold"/> folds the doctor's text the same way before anything is compared.
///
/// <para>⚠️ Act synonyms name the WORDS of an act, never an act: « compo » stands for « obturation », and whichever
/// act of this clinic carries that word is the one meant. So a clinic's own act needs no entry here, and a renamed
/// seeded act keeps matching as long as its name keeps the word. <c>FicheLexiconCoverageTests</c> fails when a
/// canonical word stops appearing in every seeded name, which is how a rename of the seed would silently cost the
/// synonyms that pointed at it.</para>
///
/// <para>⚠️ Markers match EXACTLY (plural aside), never fuzzily: « avancée » is a carie, « avance » is money.</para>
/// </summary>
public static class FicheLexicon
{
    /// <summary>A word or phrase the doctor writes, and the act-name words it stands for.</summary>
    internal sealed record Synonym(string[] Words, string[] Canonical);

    // Phrase alternatives are '|'-separated; a phrase's words are space-separated and matched in sequence.
    private static readonly (string Phrases, string Canonical)[] SynonymTable =
    {
        ("compo|composite|amalgame|obturer|obture|obturee|plombage|plomb|cvi|restauration|verre ionomere", "obturation"),
        ("soigne|soignee|soigner", "soin"),
        ("devit|devita|devitaliser|devitalise|devitalisee|pulpectomie|biopulpectomie|necropulpectomie|tr"
            + "|trt canalaire|traitement canalaire|traitement radiculaire|canalaire|canaux|endo|endodontie|endodontique"
            + "|obturation canalaire|obturation radiculaire|obturation des canaux",
            "canal devitalisation endodontique"),
        ("detart|detartre|detartrer|nettoyage|nettoyage des dents|nettoyage dentaire", "detartrage"),
        ("extraire|extrait|extraite|avulsion|avulse|enleve|enlevee|enlever|arrache|arrachee|arracher|arrachage|extr",
            "extraction"),
        ("ccm|ccc|ceramo|ceramometallique|zircone|zirconium|jacket", "couronne"),
        ("pont", "bridge"),
        ("consult", "consultation"),
        ("radio|rx|cliche", "radiographie"),
        ("retroalveolaire", "retro"),
        ("pano|opt|orthopantomogramme|orthopantomographie", "radiographie panoramique"),
        ("paro|parodontale|parodontie|parodontologie", "parodontal"),
        ("prothese adjointe|dentier|stellite|pap|pac", "prothese amovible"),
        ("reparer|repare|reparee", "reparation"),
        ("rebaser|rebase|rebasee", "rebasage"),
        ("implantaire|implanter|implante", "implant"),
        ("ortho|orthodontie", "orthodontique"),
        ("bagues|brackets|multiattaches", "attaches orthodontique"),
        ("eclaircissement|blanchir", "blanchiment"),
        ("veneer", "facette"),
        ("dent de lait|dents de lait|lacteale", "dent lait"),
        ("faux moignon|rcr|tenon|inlaycore", "inlay core"),
        ("transitoire", "provisoire"),
        ("inciser|incise|incisee|drainer|draine|drainee", "incision drainage"),
        ("frenotomie", "frenectomie"),
        ("greffon|biomateriau", "greffe comblement"),
        ("sealant", "sillons"),
        ("fluore|fluoration|fluo", "fluor"),
        ("plaque occlusale", "gouttiere"),
    };

    internal static readonly Synonym[] ActSynonyms = SynonymTable
        .SelectMany(row => row.Phrases.Split('|').Select(phrase => new Synonym(
            phrase.Split(' ', StringSplitOptions.RemoveEmptyEntries),
            row.Canonical.Split(' ', StringSplitOptions.RemoveEmptyEntries))))
        .ToArray();

    /// <summary>The act-name words the synonyms stand for — what the coverage test holds against the seed.</summary>
    public static IReadOnlyCollection<string> CanonicalActWords { get; } =
        SynonymTable.SelectMany(row => row.Canonical.Split(' ')).Distinct().ToArray();

    /// <summary>
    /// Words of an act name that cannot START an act on their own: they describe (« carie », « sagesse »), they
    /// are generic (« dent », « traitement »), or they are ordinary French (« simple », « fixe »). « carie 36 » is
    /// a finding, not a filling, and « suites simples » is not an extraction.
    /// </summary>
    internal static readonly HashSet<string> WeakWords = Set(
        "dent dents dentaire dentaires bucco traitement traitements trt seance seances element elements examen simple "
        + "carie caries abces sagesse racine racines incluse inclus provisoire chirurgicale chirurgical enfant lait "
        + "pulpaire reconstitution corono radiculaire osseuse osseux espace fixe arcade application occlusale bruxisme "
        + "post multi partielle complete amovible alveolaire pedodontique preformee suivi curetage scellement metallique");

    /// <summary>
    /// The words that make an act a SPECIALISATION of another: « couronne » is the definitive crown unless the doctor
    /// says « provisoire », « pédodontique » or « sur implant ». Used only to break a tie, never to refuse a match.
    /// </summary>
    internal static readonly HashSet<string> Qualifiers = Set(
        "provisoire chirurgicale sagesse incluse racine alveolectomie pedodontique preformee implant enfant lait "
        + "retraitement reparation rebasage orthodontique activation panoramique post");

    /// <summary>The qualifier words, for the coverage test.</summary>
    public static IReadOnlyCollection<string> QualifierWords => Qualifiers;

    /// <summary>Ignored inside an act name, and allowed between two words of one act (« traitement DE canal »).</summary>
    internal static readonly HashSet<string> StopWords = Set(
        "de du des d la le les l a au aux en sur par pour un une et ou avec sous");

    /// <summary>The words between two words of one act. « et » is not one: « compo et détartrage » is two acts.</summary>
    internal static readonly HashSet<string> BridgeWords = Set(
        "de du des d la le les l a au aux en sur par pour avec sous");

    /// <summary>Consumed silently around an act or a drug: a leftover made only of these is not a note.</summary>
    internal static readonly HashSet<string> NoiseWords = Set(
        "j ai on il elle je nous ont est a ete avons avait fait faite faits faites realise realisee realises "
        + "effectue effectuee pose posee poser mis mise niveau dent dents patient patiente aujourd hui ce cette ces "
        + "son sa ses mon ma y acte actes seance prescrire prescrit prescrite prescription ordonnance prendre puis "
        + "ensuite aussi egalement dentaire dentaires traitement traitements seance seances element elements complet "
        + "termine terminee fini finie acheve achevee");

    /// <summary>A clause made only of these (and stop or noise words) is a heading, not content.</summary>
    internal static readonly HashSet<string> HeaderWords = Set(
        "ordonnance prescription rx actes acte soins traitement traitements notes note remarque remarques observation "
        + "observations obs examens examen conclusion diagnostic motif seance aujourd hui ce jour cr compte rendu resume "
        + "fiche");

    internal static readonly string[][] UnfinishedMarkers = Phrases(
        "a continuer|a suivre|a poursuivre|a terminer|a finir|a completer|non termine|non terminee|pas termine"
        + "|pas terminee|pas fini|pas finie|non fini|non finie|inacheve|inachevee|incomplet|incomplete|en cours");

    internal static readonly string[][] PlanMarkers = Phrases(
        "revoir|reconvoquer|rappeler|prochaine seance|prochain rdv|prochain rendez vous|prochaine fois"
        + "|prochaine visite|seance suivante|semaine prochaine|mois prochain|prevoir|prevu|prevue|prevus|programmer"
        + "|programme|programmee|planifier|planifie|planifiee|envisager|envisage|envisagee|il faut|il faudra|faudra"
        + "|on fera|on va|plus tard|ulterieurement|ulterieure|rdv|rendez vous|devis|proposer|propose|proposee"
        + "|proposition|conseille|conseillee|indication|indique|indiquee|surveiller|surveillance|demain|refaire"
        + "|attente");

    /// <summary>
    /// Plan markers that open a NEW statement, so an act before them was done today: « extraction 48 revoir dans 8
    /// jours ». Every other marker describes the act before it (« couronne 36 prévue », « contrôle dans 6 mois »),
    /// and that act is work to come, so it stays in the note.
    /// </summary>
    internal static readonly HashSet<string> StartingPlanPhrases = new(
        new[]
        {
            "revoir", "reconvoquer", "rappeler", "rdv", "rendez vous", "prochain rdv", "prochain rendez vous", "il faut",
            "il faudra", "faudra", "on fera", "on va", "prevoir", "programmer", "planifier", "proposer", "surveiller",
            "envisager",
        },
        StringComparer.Ordinal);

    /// <summary>Words ending like an infinitive after « à » that are not one: « à première vue », « à partir de ».</summary>
    internal static readonly HashSet<string> NotInfinitives = Set(
        "premiere derniere entiere titre maniere frontiere lumiere arriere partir dire mesure");

    /// <summary>« 1 cp à prendre le soir » is a posology, not a plan.</summary>
    internal static readonly HashSet<string> PosologyVerbs = Set(
        "prendre avaler sucer croquer dissoudre appliquer utiliser boire diluer laisser renouveler masser rincer");

    /// <summary>The verbs of « à + infinitive » that mean work done today and continued, not work to come.</summary>
    internal static readonly HashSet<string> ContinuationVerbs = Set("continuer suivre poursuivre terminer finir completer");

    internal static readonly string[][] ImportantMarkers = Phrases(
        "important|importante|attention|allergie|allergies|allergique|contre indication|contre indications"
        + "|contre indique|contre indiquee|contreindique|contreindication|ne pas|ne jamais|enceinte|grossesse"
        + "|allaitante|allaitement|anticoagulant|anticoagulants|anticoagule|anticoagulee|avk|sintrom|diabete"
        + "|diabetique|hypertendu|hypertendue|hypertension|cardiaque|cardiopathie|valvulopathie|endocardite"
        + "|hemophile|hemophilie|epilepsie|epileptique|asthme|asthmatique|bisphosphonate|bisphosphonates"
        + "|radiotherapie|chimiotherapie|immunodeprime|immunodeprimee|vih|hepatite|traitement habituel"
        + "|traitement de fond|antecedent|antecedents|atcd");

    /// <summary>A drug the patient already takes is history, not a prescription: « sous Kardégic ».</summary>
    internal static readonly string[][] CurrentMedicationMarkers = Phrases(
        "sous|prend|prenait|traite par|traitee par|traitement habituel|traitement de fond");

    internal static readonly string[][] MoneyMarkers = Phrases(
        "paye|payee|payes|payer|paie|paient|paiement|regle|reglee|regler|reglement|prix|avance|total|montant|tarif"
        + "|acompte|dt|tnd|dinar|dinars|millimes|verse|versee|versement|encaisse|encaissee|solde|gratuit|gratuite|offert"
        + "|offerte|cheque|especes|cash|honoraires|facture|facturer|facturee|reste a payer");

    /// <summary>« il a donné 50 »: money only with an amount right after it — « donné une ordonnance » is not.</summary>
    internal static readonly HashSet<string> MoneyVerbsWithAmount = Set("donne donnee donnes donnees");

    /// <summary>The séance's total: « le total c'est 120 », « 1500 au total ».</summary>
    internal static readonly string[][] TotalMarkers = Phrases("total|montant|montant total|prix total");

    /// <summary>Money handed over TODAY: past participles only — « à payer », « payer » are still owed.</summary>
    internal static readonly string[][] PaidMarkers = Phrases(
        "paye|payee|payes|payees|paie|paient|paiement|regle|reglee|regles|reglees|reglement|verse|versee|verses|versees"
        + "|versement|encaisse|encaissee|acompte|avance|donne|donnee|donnes|donnees");

    /// <summary>Money words that make an amount something else than a total or a payment: it stays a note.</summary>
    internal static readonly string[][] MoneyBlockers = Phrases(
        "reste a payer|reste|restant|a payer|payer|regler|solde|gratuit|gratuite|offert|offerte|prix|tarif|millimes"
        + "|honoraires|facture|facturer|facturee|doit|dette|credit|rembourse|remboursee|rembourser|remise");

    /// <summary>The one-word total and payment markers: right before « 11,25 » they make it an amount, not two teeth.</summary>
    internal static readonly HashSet<string> AmountWords = new(
        TotalMarkers.Concat(PaidMarkers).Where(p => p.Length == 1).Select(p => p[0]), StringComparer.Ordinal);

    /// <summary>The currency after an amount.</summary>
    internal static readonly HashSet<string> MoneyUnits = Set("dt dinar dinars tnd");

    /// <summary>Said around an amount and carrying nothing: « le total c'est », « le total doit être de », « mettre le
    /// total à », « le total de la fiche est ».</summary>
    internal static readonly HashSet<string> MoneyFillers = Set(
        "c est etait sont fois ci cette donc soit somme doit devrait devra etre sera fait fera faire egal egale vaut "
        + "mettre mets met fiche");

    /// <summary>« doit » is a debt (« il doit 50 ») unless it says what the total is: « le total doit être 120 ».</summary>
    internal static readonly HashSet<string> DebtWordsThatDescribe = Set("etre faire");

    /// <summary>« pas payé », « rien réglé »: no money was handed over.</summary>
    internal static readonly HashSet<string> MoneyNegations = Set("pas rien non ne n jamais");

    /// <summary>« première séance », « 2e séance »: which séance of a multi-séance act this is.</summary>
    internal static readonly Dictionary<string, int> SeanceOrdinals = new(StringComparer.Ordinal)
    {
        ["premiere"] = 1, ["premier"] = 1, ["deuxieme"] = 2, ["seconde"] = 2, ["second"] = 2, ["troisieme"] = 3,
        ["quatrieme"] = 4, ["cinquieme"] = 5, ["sixieme"] = 6, ["septieme"] = 7, ["huitieme"] = 8, ["neuvieme"] = 9,
        ["dixieme"] = 10,
    };

    /// <summary>« dernière séance »: the act's last séance, whatever its number.</summary>
    internal static readonly HashSet<string> LastSeanceWords = Set("derniere dernier");

    /// <summary>Words that make a step a control séance, not a sign of another act: « Contrôle et retrait du drain ».</summary>
    internal static readonly HashSet<string> GenericStepWords = Set("controle controles suivi seance");

    /// <summary>« 1re », « 2e », « 3ème »: the letters after a number that make it an ordinal.</summary>
    internal static readonly HashSet<string> OrdinalSuffixes = Set("er ere re e eme ieme nd nde");

    internal static readonly string[][] NegationMarkers = Phrases(
        "pas de|pas d|sans|arret|arreter|arrete|arretee|stop|stopper|eviter|evite|suspendre|suspendu|interrompre"
        + "|interrompu");

    /// <summary>
    /// Said BEFORE an act that was not done: « pas d'extraction », « sans détartrage », « le patient a refusé
    /// l'extraction », « on n'a pas fait la radio ». Only the act right after them is held.
    /// </summary>
    internal static readonly string[][] ActNegationsBefore = Phrases(
        "pas de|pas d|sans|aucun|aucune|ni|refus de|refus d|refuse|refusee|refuser|annule|annulee|annuler|pas fait"
        + "|pas faite|pas realise|pas realisee|pas effectue|pas effectuee|reporte|reportee|reporter|differe|differee");

    /// <summary>Said AFTER an act that was not done: « extraction non faite », « extraction 36 annulée ».</summary>
    internal static readonly string[][] ActNegationsAfter = Phrases(
        "non fait|non faite|non faits|non faites|non realise|non realisee|non effectue|non effectuee|pas fait|pas faite"
        + "|pas faits|pas faites|pas realise|pas realisee|pas effectue|pas effectuee|annule|annulee|annules|annulees"
        + "|refuse|refusee|refuses|refusees|reporte|reportee|reportes|reportees|differe|differee|abandonne|abandonnee");

    /// <summary>Said BEFORE an act done another day: « ancienne extraction 36 », « a eu une extraction ».</summary>
    internal static readonly string[][] PastBefore = Phrases(
        "ancien|ancienne|anciens|anciennes|a eu|a deja eu|avait eu|avait deja eu|deja");

    /// <summary>Said AFTER an act done another day, or elsewhere: « extraction 36 faite hier ». « il y a 2 ans » and
    /// « en 2020 » are read beside these.</summary>
    internal static readonly string[][] PastAfter = Phrases(
        "hier|avant hier|deja|auparavant|precedemment|anterieurement|autrefois|ailleurs|chez un confrere"
        + "|chez un autre dentiste|l an dernier|l an passe|l annee derniere|l annee passee|le mois dernier"
        + "|le mois passe|la semaine derniere|la semaine passee");

    /// <summary>« il y a quelques mois »: a time ago with no number.</summary>
    internal static readonly HashSet<string> VagueCounts = Set("quelques plusieurs longtemps");

    /// <summary>What « enlevé » may remove to be an extraction: « dent enlevée », « enlevé la 36 ». « tartre enlevé »,
    /// « nerf enlevé » are not.</summary>
    internal static readonly HashSet<string> RemovalWords = Set("enleve enlevee enleves enlevees enlever");

    internal static readonly HashSet<string> RemovableTeeth = Set(
        "dent dents racine racines molaire molaires premolaire premolaires incisive incisives canine canines sagesse");

    /// <summary>« nettoyage canalaire » is part of a root canal, never a détartrage.</summary>
    internal static readonly HashSet<string> NotCleaningObjects = Set(
        "canal canaux canalaire canalaires plaie alveole alveoles");

    internal static readonly string[][] ExamenVerbs = Phrases(
        "prescrire|prescrit|prescrite|prescrits|prescription|demander|demande|demandee|demandes|faire faire|faire"
        + "|fait faire|ordonner|ordonne|adresser|adresse|adressee|orienter|oriente|orientee|envoyer|envoye|envoyee");

    /// <summary>An image is an examen only with a verb: « radio 36 » is the act done at the chair.</summary>
    internal static readonly string[][] RadiographyNouns = Phrases(
        "panoramique|pano|opt|orthopantomogramme|cone beam|cbct|scanner|radio|radios|radiographie|radiographies"
        + "|retro|retroalveolaire|teleradiographie|telecrane|irm|echographie|biopsie|cliche|cliches|dentascan");

    /// <summary>A laboratory request is an examen with or without a verb: nobody runs a NFS at the chair.</summary>
    internal static readonly string[][] LabNouns = Phrases(
        "nfs|glycemie|inr|tp|tca|crp|hba|serologie|serologies|creatinine|creatininemie|ionogramme|hemogramme|uree"
        + "|vs|ferritine|tsh|hemostase|bilan sanguin|bilan biologique|bilan biologie|bilan preoperatoire"
        + "|bilan pre operatoire|bilan d hemostase|groupe sanguin|hemoglobine glyquee|temps de saignement"
        + "|numeration formule sanguine|avis");

    /// <summary>Words that make a leftover worth a second reading (the model's, in part 2).</summary>
    internal static readonly HashSet<string> DentalKeywords = Set(
        "canal canaux pulpe pulpaire carie caries gencive gencives gingival gingivale racine racines couronne prothese "
        + "implant radio abces plombage nerf dent dents molaire molaires premolaire premolaires incisive incisives "
        + "canine canines sagesse mobilite mobile fracture fracturee douleur douleurs sensibilite saignement infection "
        + "kyste granulome parodontite gingivite tartre plaque occlusion machoire sinus alveolite alveole pulpite "
        + "necrose lesion fistule oedeme tumefaction obturation composite extraction detartrage devitalisation endo "
        + "anesthesie suture sutures");

    /// <summary>A number followed by one of these is a dose, a time or money — never a tooth.</summary>
    internal static readonly HashSet<string> UnitWords = Set(
        "mg g gr gramme grammes ml cl ui mui ug mcg cp cps cpr comprime comprimes gelule gelules gel sachet sachets "
        + "fois x j jr jrs jour jours semaine semaines sem mois an ans annee annees dt tnd dinar dinars millimes heure "
        + "heures h min minute minutes cc goutte gouttes gtt bain bains cuillere cuilleres ampoule ampoules amp unite "
        + "unites mm cm kg eme e er ere re ieme emes eres");

    /// <summary>Elided words: « j' », « d' », « l' » are never a unit, even after a number.</summary>
    internal static readonly HashSet<string> Elisions = Set("j d l");

    internal static readonly HashSet<string> DayUnits = Set("j jr jrs jour jours");
    internal static readonly HashSet<string> WeekUnits = Set("sem semaine semaines");
    internal static readonly HashSet<string> MonthUnits = Set("mois");
    internal static readonly HashSet<string> YearUnits = Set("an ans annee annees");

    internal static string[][] Phrases(string alternatives) =>
        alternatives.Split('|').Select(p => p.Split(' ', StringSplitOptions.RemoveEmptyEntries)).ToArray();

    private static HashSet<string> Set(string words) =>
        new(words.Split(' ', StringSplitOptions.RemoveEmptyEntries), StringComparer.Ordinal);

    /// <summary>
    /// Real words one slip away from an act's word. « préparation » is not « réparation », « inclusion » is not
    /// « incision ».
    /// </summary>
    private static readonly HashSet<string> KnownNearMisses = Set(
        "preparation preparations prepare preparee preparer inclusion incisive incisives carte bride brides contraction "
        + "griffe extension saigne saignee saignent saigner saignement saignante reobturation reobture reobturee "
        + "retrait retire retiree");

    private static readonly Lazy<HashSet<string>> AllKnown = new(() =>
    {
        var known = new HashSet<string>(StringComparer.Ordinal);
        foreach (var set in new[] { WeakWords, StopWords, NoiseWords, HeaderWords, DentalKeywords, UnitWords })
        {
            known.UnionWith(set);
        }

        foreach (var phrases in new[]
                 {
                     UnfinishedMarkers, PlanMarkers, ImportantMarkers, CurrentMedicationMarkers, MoneyMarkers,
                     NegationMarkers, ActNegationsBefore, ActNegationsAfter, PastBefore, PastAfter, ExamenVerbs,
                     RadiographyNouns, LabNouns,
                 })
        {
            foreach (var phrase in phrases)
            {
                known.UnionWith(phrase);
            }
        }

        known.UnionWith(ToothTextParser.AnatomyWords);
        known.UnionWith(PosologyParser.PosologyWords);
        known.UnionWith(KnownNearMisses);
        known.UnionWith(Qualifiers);
        known.UnionWith(NotInfinitives);
        known.UnionWith(PosologyVerbs);
        known.UnionWith(MoneyVerbsWithAmount);
        known.UnionWith(MoneyFillers);
        known.UnionWith(LastSeanceWords);
        known.UnionWith(new[] { "etape", "etapes" });
        foreach (var synonym in ActSynonyms)
        {
            known.UnionWith(synonym.Words);
        }

        return known;
    });

    /// <summary>
    /// A word this lexicon knows is only ever itself: fuzzy matching is for a slip of the doctor's fingers, never
    /// for turning one known word into another. Its plural too: `FicheText.Like` trims one before comparing, so
    /// « préparés » read as a slip for « réparé ».
    /// </summary>
    internal static bool IsKnownWord(string folded) =>
        AllKnown.Value.Contains(folded) || AllKnown.Value.Contains(folded.TrimEnd('s', 'x'));
}
