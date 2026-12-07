import { apiPost } from './client';

/** One act the server read, already matched to this clinic's catalogue. */
export interface FicheReadActDto {
  procedureTypeId: string;
  procedureName: string;
  teeth: number[];
  ponticTeeth: number[];
  /** « MOD » — the faces as one string, or null. */
  surfaces: string | null;
  isUnfinished: boolean;
  /** The words it was read from. */
  evidence: string;
  /** The séance of the act: the number said (« 2e séance »), else the rank of the step named. */
  stepRank?: number | null;
  /** The catalogue step named (« Bilan pré-implantaire »), when it agrees with the number said. */
  stepLabel?: string | null;
}

/** An amount said once (or said again the same), with the words it was read from. */
export interface FicheReadAmountDto {
  amount: number;
  /** Back to the notes when the fiche has no field for it. */
  evidence: string;
}

/** « total 1500 », « il a payé 500 ». Anything less plain stays in the notes. */
export interface FicheReadMoneyDto {
  total: FicheReadAmountDto | null;
  paid: FicheReadAmountDto | null;
}

/** A médicament line — the property names are `PrescriptionLine`'s, so it drops into the ordonnance as is. */
export interface FicheReadPrescriptionLineDto {
  kind: string;
  name: string;
  dosage: string;
  dose: string | null;
  /** "" when the text did not say. */
  timesPerDay: string;
  route: string | null;
  /** "" when the text did not say. */
  duration: string;
  durationUnit: string | null;
  medicationId: string | null;
  dci: string[] | null;
  evidence: string;
}

export interface FicheReadingDto {
  acts: FicheReadActDto[];
  medications: FicheReadPrescriptionLineDto[];
  examens: string[];
  notes: string[];
  importantNotes: string[];
  /** The parts nothing was read from — already inside `notes`. */
  unread: string[];
  /** Something is unread AND this installation's own model answers now: `suggest` may be asked. */
  aiAvailable: boolean;
  money?: FicheReadMoneyDto | null;
}

/** What the cabinet's own model made of one unread note. Nothing is applied until the doctor taps it. */
export interface FicheSuggestionDto {
  /** The note it was made from, exactly as `read` answered it. */
  source: string;
  acts: FicheReadActDto[];
  medications: FicheReadPrescriptionLineDto[];
  /** It carries every word of `source`: accepting it takes that note out of the fiche's notes. */
  replacesSource: boolean;
}

export interface FicheSuggestionsDto {
  suggestions: FicheSuggestionDto[];
}

/** The server waits at most 150 s; a little more here so its own refusal arrives first. */
export const SUGGEST_TIMEOUT_MS = 180_000;

export const ficheReadingApi = {
  /**
   * `day` is the fiche's own `YYYY-MM-DD`, so dated work is judged against the séance, not today. Saves nothing.
   * ⚠️ No length cap here: the server refuses past its own in French, and a `maxLength` would cut a paste silently.
   */
  read(patientId: string, text: string, day: string): Promise<FicheReadingDto> {
    return apiPost<FicheReadingDto>(
      `/patients/${patientId}/dental-records/read-text`, { text, day }, undefined, undefined, { savesNothing: true });
  },

  /** The unread notes, read again through this installation's own model. Saves nothing; `signal` cancels it. */
  suggest(patientId: string, fragments: string[], day: string, signal?: AbortSignal): Promise<FicheSuggestionsDto> {
    return apiPost<FicheSuggestionsDto>(
      `/patients/${patientId}/dental-records/suggest`, { fragments, day }, undefined, undefined,
      { timeoutMs: SUGGEST_TIMEOUT_MS, signal, savesNothing: true });
  },
};
