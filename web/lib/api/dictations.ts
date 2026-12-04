import { apiGet, apiPost, apiPostFormData } from './client';

/**
 * « Dictée de séance » (`features/seance-dictation`): the dentist dictates the séance's notes, our own speech worker
 * writes them out, and the fiche offers them as a draft. Nothing here reaches an outside company.
 */

/** Where one dictation stands — the server's enum name, a stable key the screen branches on. */
export type DictationStatus = 'Queued' | 'Transcribing' | 'Ready' | 'Used' | 'Discarded' | 'Failed';

export interface SeanceDictationDto {
  id: string;
  patientId: string;
  status: DictationStatus;
  createdAt: string;
  durationSeconds: number;
  /** The lines, only once `Ready`. */
  lines: string[] | null;
  failureCode: string | null;
  /** The French sentence beside `failureCode`, only once `Failed`. */
  failureMessage: string | null;
}

export interface DictationAvailabilityDto {
  /** A speech worker is configured on this installation. False: the « Dicter » button is not drawn. */
  available: boolean;
  /** It answers right now. */
  reachable: boolean;
  maxDurationSeconds: number;
}

/** The refusals the screen branches on (by code, never by sentence). */
export const DictationCode = {
  Unavailable: 'dictation_unavailable',
  TooLong: 'dictation_too_long',
  NotFound: 'dictation_not_found',
  NotReady: 'dictation_not_ready',
} as const;

/** The file name the upload carries — its extension is what the server's dictation door validates. */
export function dictationFileName(mimeType: string): string {
  if (mimeType.startsWith('audio/ogg')) return 'dictee.ogg';
  if (mimeType.startsWith('audio/mp4') || mimeType.startsWith('audio/aac')) return 'dictee.m4a';
  return 'dictee.webm';
}

export const dictationsApi = {
  availability: () => apiGet<DictationAvailabilityDto>('/dictations/availability'),

  listForPatient: (patientId: string) =>
    apiGet<SeanceDictationDto[]>(`/patients/${patientId}/dictations`),

  create: (patientId: string, audio: Blob, durationSeconds: number) => {
    const form = new FormData();
    form.append('audio', audio, dictationFileName(audio.type));
    form.append('durationSeconds', String(Math.round(durationSeconds)));
    return apiPostFormData<SeanceDictationDto>(`/patients/${patientId}/dictations`, form);
  },

  /** After the fiche saved with this dictation's lines in it. */
  markUsed: (id: string) => apiPost<SeanceDictationDto>(`/dictations/${id}/used`, {}),

  /** « Ignorer ». */
  discard: (id: string) => apiPost<SeanceDictationDto>(`/dictations/${id}/discard`, {}),
};
