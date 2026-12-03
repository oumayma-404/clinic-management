import { apiGet, apiPost } from "./client"

/**
 * The cabinet's side of `patient-replies`: what patients answered from their reminder's link, and « Garder le
 * rendez-vous ». The patient's own page talks to `lib/public/patient-reply.ts`, never to this module.
 */

/** `Confirmed` · `Late` · `CancelRequested` — the server's enum member names. */
export type PatientReplyKind = "Confirmed" | "Late" | "CancelRequested"

export interface PatientReplyAnswerDto {
  kind: PatientReplyKind
  lateMinutes: number | null
  /** The reason's key (`Sick`, `Other`…) — null unless a cancel request. */
  cancelReason: string | null
  /** « Je suis malade » — null unless a cancel request. */
  cancelReasonLabel: string | null
  cancelNote: string | null
  answeredAt: string
}

/** A visit's LATEST answer. */
export interface PatientReplySummaryDto {
  appointmentId: string
  answer: PatientReplyAnswerDto
  /** A cancel request the desk answered with « Garder le rendez-vous ». */
  kept: boolean
  /** A cancel request still waiting for the desk. */
  cancelRequestOpen: boolean
}

/** The server's refusal codes the screens branch on. */
export const PatientReplyCode = {
  NothingToKeep: "reply_nothing_to_keep",
} as const

export const patientRepliesApi = {
  /** The latest answer of every visit starting in [from, to) — at most 62 days (the server refuses more). */
  list: (from: Date, to: Date) =>
    apiGet<PatientReplySummaryDto[]>("/patient-replies", { from: from.toISOString(), to: to.toISOString() }),

  /** « Garder le rendez-vous »: the desk answers a cancel request by keeping the visit. */
  keep: (appointmentId: string) => apiPost<PatientReplySummaryDto>(`/patient-replies/${appointmentId}/keep`, {}),
}
