/** The endo vocabulary: every member of `Domain/Enums/EndoVocabulary.cs` with its French label (mirror-tested). */

export const PULP_DIAGNOSES = {
  Normale: "Normale",
  PulpiteReversible: "Pulpite réversible",
  PulpiteIrreversibleSymptomatique: "Pulpite irréversible symptomatique",
  PulpiteIrreversibleAsymptomatique: "Pulpite irréversible asymptomatique",
  Necrose: "Nécrose",
  DejaTraitee: "Dent déjà traitée",
  TraitementCommence: "Traitement déjà commencé",
} as const
export type PulpDiagnosis = keyof typeof PULP_DIAGNOSES

export const APICAL_DIAGNOSES = {
  Normal: "Normal",
  ParodontiteApicaleSymptomatique: "Parodontite apicale symptomatique",
  ParodontiteApicaleAsymptomatique: "Parodontite apicale asymptomatique",
  AbcesApicalAigu: "Abcès apical aigu",
  AbcesApicalChronique: "Abcès apical chronique",
  OsteiteCondensante: "Ostéite condensante",
} as const
export type ApicalDiagnosis = keyof typeof APICAL_DIAGNOSES

export const COLD_RESPONSES = {
  Normale: "Normale",
  Prolongee: "Prolongée",
  Absente: "Aucune",
} as const
export type ColdResponse = keyof typeof COLD_RESPONSES

export const ENDO_CANAL_STATES = {
  EnCours: "En cours",
  Bouche: "Bouché",
  NonAccessible: "Non accessible",
} as const
export type EndoCanalState = keyof typeof ENDO_CANAL_STATES

export const IRRIGANTS = {
  Hypochlorite: "NaOCl",
  Edta: "EDTA",
  Chlorhexidine: "CHX",
  Serum: "Sérum",
  Activation: "Activation",
} as const
export type Irrigant = keyof typeof IRRIGANTS

export const INTRACANAL_MEDICATIONS = {
  Aucune: "Aucune",
  HydroxydeDeCalcium: "Ca(OH)₂",
  Autre: "Autre",
} as const
export type IntracanalMedication = keyof typeof INTRACANAL_MEDICATIONS

export const OBTURATION_TECHNIQUES = {
  ConeUnique: "Cône unique",
  CondensationLaterale: "Condensation latérale",
  CondensationVerticaleAChaud: "Verticale à chaud",
  Thermoplastique: "Thermoplastique",
} as const
export type ObturationTechnique = keyof typeof OBTURATION_TECHNIQUES

export const ENDO_INCIDENTS = {
  LimeFracturee: "Lime fracturée",
  Perforation: "Perforation",
  Depassement: "Dépassement",
  CanalNonTrouve: "Canal non trouvé",
  Butee: "Butée",
} as const
export type EndoIncident = keyof typeof ENDO_INCIDENTS

/** The members of one vocabulary, in display order. */
export const membersOf = <T extends string>(vocabulary: Record<T, string>): T[] => Object.keys(vocabulary) as T[]
