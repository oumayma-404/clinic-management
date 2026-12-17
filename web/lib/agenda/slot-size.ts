/**
 * « Taille des créneaux » — how tall one hour of the agenda is on a computer, remembered per account on this device
 * (`features/agenda-overlap-readability` D3). The phone keeps its own fixed hour: its vertical axis is its scroll.
 *
 * ⚠️ A SCALE over the grid's own base, never a second pixel constant: `HOUR_HEIGHT` stays the one literal the
 * calendar's docstrings (and `check:responsive`) reason about, and « Compacte » is exactly the agenda as it was.
 *
 * ⚠️ Browser storage keyed by the account's e-mail, as `doctor-view.ts`: a convenience, never state that must persist.
 * Every access is in try/catch, and a stored value that is not one of the three sizes is ignored.
 */

export type SlotSize = "compact" | "normal" | "large"

export const SLOT_SIZES: readonly SlotSize[] = ["compact", "normal", "large"]

export const SLOT_SIZE_SCALE: Record<SlotSize, number> = { compact: 1, normal: 1.5, large: 2 }

export const SLOT_SIZE_LABELS_FR: Record<SlotSize, string> = {
  compact: "Compacte",
  normal: "Normale",
  large: "Grande",
}

export const DEFAULT_SLOT_SIZE: SlotSize = "compact"

const KEY_PREFIX = "apexa.agenda.taille."

function keyFor(email: string): string {
  return KEY_PREFIX + email.trim().toLowerCase()
}

export function isSlotSize(value: unknown): value is SlotSize {
  return typeof value === "string" && (SLOT_SIZES as readonly string[]).includes(value)
}

export function readSlotSize(email: string | null | undefined): SlotSize {
  if (!email) return DEFAULT_SLOT_SIZE
  try {
    const stored = window.localStorage.getItem(keyFor(email))
    return isSlotSize(stored) ? stored : DEFAULT_SLOT_SIZE
  } catch {
    return DEFAULT_SLOT_SIZE
  }
}

export function writeSlotSize(email: string | null | undefined, value: SlotSize): void {
  if (!email) return
  try {
    window.localStorage.setItem(keyFor(email), value)
  } catch {
    // A device that refuses storage opens on « Compacte » next time — nothing is lost.
  }
}
