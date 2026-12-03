import type { PatientReplySummaryDto } from "@/lib/api/patient-replies"
import { quoteFr } from "@/lib/format"

/**
 * **The one owner** of how a patient's answer to the reminder reads on the cabinet's screens (`patient-replies`):
 * the agenda's badge, the RDV window, the waiting room and the « Rappels » column all ask here, so « confirmé »
 * cannot be green in one place and grey in another.
 */

/** `confirmed` · `late` · `cancel` (a request still waiting) · `kept` (a request the desk answered by keeping). */
export type ReplyTone = "confirmed" | "late" | "cancel" | "kept"

export interface ReplyView {
  tone: ReplyTone
  /** A few words for a badge: « Confirmé », « +15 min », « Annulation demandée ». */
  short: string
  /** The whole fact, for a sentence, a tooltip or a screen reader. */
  sentence: string
}

/** The status-tone classes of each answer — never a zone colour. */
export const REPLY_TONE_CLASS: Record<ReplyTone, string> = {
  confirmed: "bg-success-wash text-success",
  late: "bg-warning-wash text-warning-ink",
  cancel: "bg-destructive-wash text-destructive",
  kept: "bg-muted text-muted-foreground",
}

/**
 * What a visit's latest answer says, or null when there is nothing to show — no answer, or a visit the cabinet
 * cancelled (its own « Annuler » answers any request).
 */
export function replyView(
  reply: PatientReplySummaryDto | null | undefined,
  appointmentStatus?: string | null,
): ReplyView | null {
  if (!reply) return null
  if (appointmentStatus?.toLowerCase() === "cancelled") return null

  const answer = reply.answer
  switch (answer.kind) {
    case "Confirmed":
      return { tone: "confirmed", short: "Confirmé", sentence: "Présence confirmée par le patient" }
    case "Late": {
      const minutes = answer.lateMinutes ?? 0
      return { tone: "late", short: `+${minutes} min`, sentence: `Retard annoncé par le patient : ${minutes} min` }
    }
    case "CancelRequested": {
      const reason = answer.cancelReasonLabel ?? "sans raison"
      const note = answer.cancelNote ? ` — ${quoteFr(answer.cancelNote)}` : ""
      return reply.cancelRequestOpen
        ? { tone: "cancel", short: "Annulation demandée", sentence: `Annulation demandée : ${reason}${note}` }
        : reply.kept
          ? { tone: "kept", short: "Gardé", sentence: `Annulation demandée (${reason}) — rendez-vous gardé` }
          : null
    }
  }
}

/**
 * The answer as a BADGE on a visit seen in a list (agenda, salle d'attente), or null. Stricter than `replyView`,
 * which the RDV window uses: a list marks only what still changes what the desk does.
 * - « Confirmé » and an announced retard matter only while the visit is still ahead (Planifié · Confirmé);
 * - a retard RECORDED at arrival (`lateArrivalMinutes`) outranks the one announced;
 * - an open cancel request stays marked until the desk answers it, even past the slot;
 * - « Gardé » is an answered request: nothing left to flag.
 */
export function replyBadge(
  reply: PatientReplySummaryDto | null | undefined,
  appointmentStatus: string,
  lateArrivalMinutes?: number | null,
): ReplyView | null {
  const view = replyView(reply, appointmentStatus)
  if (!view || view.tone === "kept") return null
  const status = appointmentStatus.toLowerCase()
  if (view.tone === "cancel") return status === "completed" || status === "noshow" ? null : view
  const ahead = status === "scheduled" || status === "confirmed"
  if (!ahead) return null
  if (view.tone === "late" && (lateArrivalMinutes ?? 0) > 0) return null
  return view
}

/**
 * The answer as the « Rappels » log states it: like `replyView`, plus the one case the log must not drop — a cancel
 * request the desk answered by cancelling, which `replyView` hides because the visit itself then says it.
 */
export function replyLogView(reply: PatientReplySummaryDto | null | undefined): ReplyView | null {
  const view = replyView(reply)
  if (view || !reply || reply.answer.kind !== "CancelRequested") return view
  const reason = reply.answer.cancelReasonLabel ?? "sans raison"
  return { tone: "kept", short: "Annulé", sentence: `Annulation demandée (${reason}) — rendez-vous annulé` }
}

/** The badge's words in a list where « retard » could be the one measured: « +15 min annoncé ». */
export function replyBadgeWords(view: ReplyView): string {
  return view.tone === "late" ? `${view.short} annoncé` : view.short
}

/** « Je suis malade » — the reason of a cancel request, else null. */
export function cancelReasonOf(reply: PatientReplySummaryDto | null | undefined): string | null {
  return reply?.answer.kind === "CancelRequested" ? reply.answer.cancelReasonLabel : null
}

/** The motif « Libérer le créneau » prefills, so the cancelled visit says who called it off and why. */
export function releaseReason(reply: PatientReplySummaryDto): string {
  const reason = reply.answer.cancelReasonLabel ?? "sans raison"
  const note = reply.answer.cancelNote ? ` — ${quoteFr(reply.answer.cancelNote)}` : ""
  return `Annulé par le patient (SMS) : ${reason}${note}`
}
