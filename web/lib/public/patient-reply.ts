/**
 * The patient's side of `patient-replies`: the page a reminder SMS links to (`/r/{code}`).
 *
 * <p>⚠️ **A plain anonymous `fetch`, never `lib/api/client.ts`.** Nobody is signed in here: the code in the body IS the
 * credential. `client.ts` reads a 401 as « Session expirée » and sends the visitor to the login screen, which a patient
 * who never had an account cannot make sense of. `check:responsive` fails on any import of it from this page.</p>
 *
 * <p>The code travels in the POST body, never in the API's URL, so it is in no access log. `credentials: "omit"`: a
 * staff member opening the link on her own phone must not answer as herself.</p>
 */

/** `open` · `cancelRequested` · `cancelledByCabinet` · `over` · `off`. */
export type PatientReplyState = "open" | "cancelRequested" | "cancelledByCabinet" | "over" | "off"

/** `Confirmed` · `Late` · `CancelRequested` — the server's enum member names. */
export type PatientReplyKind = "Confirmed" | "Late" | "CancelRequested"

export interface PatientReplyAnswer {
  kind: PatientReplyKind
  lateMinutes: number | null
  cancelReason: string | null
  cancelReasonLabel: string | null
  cancelNote: string | null
  answeredAt: string
}

export interface PatientCancelReason {
  /** The enum member's name (`Sick`, `Other`…) — what the answer sends back. */
  key: string
  label: string
  /** Only « Autre raison » asks for a note. */
  takesNote: boolean
}

export interface PatientReplyPage {
  state: PatientReplyState
  firstName: string
  /** « mercredi 21 octobre 2026 », in Tunis. */
  dayLabel: string
  /** « 14:30 », in Tunis. */
  timeLabel: string
  dentistName: string | null
  clinicName: string
  clinicPhone: string | null
  canConfirm: boolean
  canBeLate: boolean
  canCancel: boolean
  lateChoices: number[]
  cancelReasons: PatientCancelReason[]
  cancelNoteMaxLength: number
  current: PatientReplyAnswer | null
}

export interface PatientReplyBody {
  kind: PatientReplyKind
  lateMinutes?: number
  cancelReason?: string
  cancelNote?: string
}

/**
 * How a call ended. `unknown` is the server's one answer for every « no » about the code (unknown, expired, a
 * deployment that serves no links); `refused` is a business refusal carrying its French sentence; `offline` is the
 * network, which is retryable and says so.
 */
export type PatientReplyOutcome =
  | { ok: true; page: PatientReplyPage }
  | { ok: false; reason: "unknown" | "refused" | "busy" | "offline"; message: string }

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api"

const OFFLINE = "Connexion impossible. Vérifiez votre connexion, puis réessayez."
const BUSY = "Trop d'essais en peu de temps. Patientez une minute, puis réessayez."
const UNKNOWN = "Ce lien n'est pas valable. Appelez le cabinet si besoin."
const FAILED = "Votre réponse n'a pas pu être envoyée. Réessayez, ou appelez le cabinet."

function endpoint(path: string): string {
  // A relative base (`/api`, the same-origin front door) needs an origin to parse.
  return new URL(`${API_BASE_URL}${path}`, window.location.origin).toString()
}

async function post(path: string, body: unknown): Promise<PatientReplyOutcome> {
  let response: Response
  try {
    response = await fetch(endpoint(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
    })
  } catch {
    return { ok: false, reason: "offline", message: OFFLINE }
  }

  if (response.ok) {
    return { ok: true, page: (await response.json()) as PatientReplyPage }
  }
  if (response.status === 429) {
    return { ok: false, reason: "busy", message: BUSY }
  }

  const error = await response
    .json()
    .then((data: { error?: unknown }) => (typeof data?.error === "string" ? data.error : null))
    .catch(() => null)

  if (response.status === 404) {
    return { ok: false, reason: "unknown", message: error ?? UNKNOWN }
  }
  return { ok: false, reason: "refused", message: error ?? FAILED }
}

/** Opens the page: the visit and the answers offered now. */
export function lookupPatientReply(code: string): Promise<PatientReplyOutcome> {
  return post("/public/replies/lookup", { code })
}

/** « Je confirme » · « Je serai en retard » · « J'annule ». Answers with the page as it now stands. */
export function answerPatientReply(code: string, answer: PatientReplyBody): Promise<PatientReplyOutcome> {
  return post("/public/replies/answer", { code, ...answer })
}
