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
}

export const ficheReadingApi = {
  /**
   * `day` is the fiche's own `YYYY-MM-DD`, so dated work is judged against the séance, not today. Saves nothing.
   * ⚠️ No length cap here: the server refuses past its own in French, and a `maxLength` would cut a paste silently.
   */
  read(patientId: string, text: string, day: string): Promise<FicheReadingDto> {
    return apiPost<FicheReadingDto>(`/patients/${patientId}/dental-records/read-text`, { text, day });
  },
};
