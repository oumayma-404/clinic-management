import { apiGet, apiPost } from './client';

/**
 * One line of the patient's history as the cabinet's PREVIOUS software recorded it (« Ancien logiciel »).
 * Read-only: written once by the migration import, never edited here, and never a fiche (no money, no chart).
 */
export interface PatientLegacyHistoryEntryDto {
  id: string;
  /** `yyyy-MM-dd`, or null when the old software gave no date. A calendar day — never shift it by a timezone. */
  date: string | null;
  /** The old software's own section word, shown as is (« Consultation », « Ordonnance », « Radio »…). */
  category: string;
  title: string;
  details: string | null;
}

export const patientLegacyHistoryApi = {
  /** Newest day first, undated lines last, the old record's order within a day. */
  list: async (patientId: string): Promise<PatientLegacyHistoryEntryDto[]> => {
    return apiGet<PatientLegacyHistoryEntryDto[]>(`/patients/${patientId}/legacy-history`);
  },

  /** Appends lines (≤ 500 per call, all or nothing). */
  add: async (
    patientId: string,
    entries: Array<{ date: string | null; category: string; title: string; details: string | null }>,
  ): Promise<{ added: number }> => apiPost<{ added: number }>(`/patients/${patientId}/legacy-history`, { entries }),

  /**
   * Re-files lines under another patient — « Séparer » two people merged on import. All or nothing; a line already on
   * the target counts as done, so a retry after a lost answer moves nothing twice.
   */
  move: async (patientId: string, toPatientId: string, entryIds: string[]): Promise<{ moved: number }> =>
    apiPost<{ moved: number }>(`/patients/${patientId}/legacy-history/move`, { toPatientId, entryIds }),
};
