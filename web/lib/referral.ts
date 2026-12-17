/**
 * The parrainage's client half (`clinic-referral`): how a typed code is cleaned up, and the message a dentist sends
 * a colleague. The offer's numbers (20 %, 5) are never written here — they come from the server's DTO.
 */

/** Six symbols with no 0/O/1/I — `ReferralCodeFormat` on the server is the authority; this mirrors its length. */
export const REFERRAL_CODE_LENGTH = 6

/**
 * Upper-cases and drops spaces and dashes, as the server does (`ReferralCodeFormat.Normalize`), so « k7m4-qx »
 * looks up the same cabinet as « K7M4QX ». Empty input stays empty.
 */
export function normalizeReferralCode(raw: string | null | undefined): string {
  return (raw ?? "").replace(/[\s-]/g, "").toUpperCase()
}

/** The URL key the sign-up page reads the code from (`/signup?parrain=K7M4QX`). Built server-side in `shareUrl`. */
export const REFERRAL_QUERY_KEY = "parrain"

/** What « Partager sur WhatsApp » pre-fills: the code, and the link when this deployment has a public address. */
export function referralShareMessage(code: string, shareUrl: string | null): string {
  const link = shareUrl ? ` : ${shareUrl}` : "."
  return `J'utilise APEXA pour mon cabinet. Essayez-le avec mon code de parrainage ${code}${link}`
}
