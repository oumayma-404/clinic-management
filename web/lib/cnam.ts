/**
 * The two closed value sets the CNAM **BS1** form's checkboxes are keyed on, client-side.
 *
 * ⚠️ **These are stored values, not display labels** — the opposite of the « English storage key + French display
 * map » convention used for appointment statuses and specialties. The server's `CnamBs1BulletinRenderer` ticks the
 * régime and lien boxes by matching these exact strings, so casing **and accents** are load-bearing:
 * « Convention bilatérale » carries one, and a single mismatch made the renderer's `switch` fall through, printing
 * an **empty** régime box while every layer reported success. Never "normalise" or re-case a value here.
 *
 * The authority is the backend value object `Domain/ValueObjects/CnamInfo` (`RegimeCnss`, `LienEnfant`, …), which
 * the renderer's two `switch`es and the write-path validation both read. This file exists so the browser has one
 * copy instead of one per screen: the strings used to live only as `<SelectItem value>` literals inside
 * `edit-patient-dialog.tsx`, so the bulletin editor — which has to tell the practitioner *which* mandatory field
 * is missing before Save — would have been the second hand-typed copy of an accented French literal whose
 * mismatch fails silently. Same lesson as the backend consts, one layer up.
 */

export const CNAM_REGIMES = ["CNSS", "CNRPS", "Convention bilatérale"] as const

export const CNAM_LIENS = ["Assuré lui-même", "Conjoint", "Enfant", "Ascendant"] as const

/**
 * The liens whose BS1 cell also carries a **rang**. « Enfant » is identified by its rang and « Ascendant » by
 * père/mère; the other two name exactly one person, so demanding a rang for them would be asking for a value that
 * does not exist. Mirrors `CnamInfo.LiensRequiringRang`.
 */
export const CNAM_LIENS_REQUIRING_RANG: readonly string[] = ["Enfant", "Ascendant"]

/**
 * How many digit cells the printed BS1 gives the identifiant unique. The renderer combs the number one digit per
 * fixed cell, so a longer value has nowhere to put its tail — it used to be dropped silently, printing a CNAM
 * identifier cut off mid-way. Mirrors `CnamInfo.IdentifiantUniqueDigits`.
 */
export const CNAM_IDENTIFIANT_DIGITS = 10

/** The digits of an identifiant unique — what the renderer actually combs, ignoring the spaces/dashes a free-text field collects. */
export function cnamIdentifiantDigitCount(value: string | null | undefined): number {
  if (!value) return 0
  return (value.match(/\d/g) ?? []).length
}

/**
 * True when the value carries between one and {@link CNAM_IDENTIFIANT_DIGITS} digits — i.e. it fits the printed
 * comb. A blank is **not** valid here: the field stays optional on the patient record (the caller checks that
 * separately), but a supplied number that cannot be printed in full is worse than none, since the paper shows a
 * plausible truncated identifier nobody re-reads.
 */
export function isValidCnamIdentifiant(value: string | null | undefined): boolean {
  const digits = cnamIdentifiantDigitCount(value)
  return digits > 0 && digits <= CNAM_IDENTIFIANT_DIGITS
}
