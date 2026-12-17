namespace ClinicManagement.Domain.Enums;

// ⚠️ Stored by NAME in `DentalRecordAct.Endo` and by NUMBER in an archive: append only (mirror: web/lib/endo/endo-vocabulary.ts).

/// <summary>Pulp diagnosis (AAE 2009 terms, the ones taught). « Nerf (pulpe) » on the fiche.</summary>
public enum PulpDiagnosis
{
    Normale = 0,
    PulpiteReversible = 1,
    PulpiteIrreversibleSymptomatique = 2,
    PulpiteIrreversibleAsymptomatique = 3,
    Necrose = 4,
    DejaTraitee = 5,
    TraitementCommence = 6,
}

/// <summary>Apical diagnosis (AAE 2009). « Bout de la racine » on the fiche.</summary>
public enum ApicalDiagnosis
{
    Normal = 0,
    ParodontiteApicaleSymptomatique = 1,
    ParodontiteApicaleAsymptomatique = 2,
    AbcesApicalAigu = 3,
    AbcesApicalChronique = 4,
    OsteiteCondensante = 5,
}

/// <summary>Response to the cold test.</summary>
public enum ColdResponse
{
    Normale = 0,
    Prolongee = 1,
    Absente = 2,
}

/// <summary>Where one canal stands. <see cref="Services.EndoCharting"/> charts the tooth only once every canal is closed.</summary>
public enum EndoCanalState
{
    EnCours = 0,
    Bouche = 1,
    NonAccessible = 2,
}

/// <summary>What the canals were rinsed with during the séance.</summary>
public enum Irrigant
{
    Hypochlorite = 0,
    Edta = 1,
    Chlorhexidine = 2,
    Serum = 3,
    Activation = 4,
}

/// <summary>The paste left in the canals between two séances.</summary>
public enum IntracanalMedication
{
    Aucune = 0,
    HydroxydeDeCalcium = 1,
    Autre = 2,
}

/// <summary>How the canals were filled.</summary>
public enum ObturationTechnique
{
    ConeUnique = 0,
    CondensationLaterale = 1,
    CondensationVerticaleAChaud = 2,
    Thermoplastique = 3,
}

/// <summary>An incident during the séance.</summary>
public enum EndoIncident
{
    LimeFracturee = 0,
    Perforation = 1,
    Depassement = 2,
    CanalNonTrouve = 3,
    Butee = 4,
}
