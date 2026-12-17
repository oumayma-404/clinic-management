import type { DentalRecordDto } from "@/lib/api/types"
import type { BilledNoteFigures } from "@/lib/fiche-note-figures"
import { roundMillimes } from "@/lib/format"

/** What one séance brought in, and what it still owes on its own. */
export interface SeancePaid {
  /** Money taken for this séance: on its note (or the fiche's own « Payé ») plus on its treatment. */
  paid: number
  /** Its own reste — null when it has none of its own (a treatment séance, a note shared with other fiches). */
  reste: number | null
}

/**
 * **The one owner of « what did this séance bring in? »** — fiche or saisie libre alike.
 *
 * <p>Two disjoint documents can hold a séance's money: its note d'honoraires (`note`, read by
 * `noteFiguresByFiche`) and the treatment's échéancier (`collectedOnTreatment`, payments tagged with this fiche).
 * A mixed séance legitimately has both, so they add; neither figure contains the other. `check:responsive`'s
 * `seance-paid-has-one-owner` keeps the sum here.</p>
 *
 * <p>`note` keeps `noteFiguresByFiche`'s three answers apart: figures (the note bills this fiche alone), `null`
 * (it bills more than this fiche — no per-fiche reste exists) and `undefined` (not billed — the fiche stands).</p>
 */
export function seancePaid(
  record: Pick<DentalRecordDto, "amountPaid" | "cost" | "balance" | "collectedOnTreatment" | "treatmentPlanId">,
  note: BilledNoteFigures | null | undefined,
): SeancePaid {
  const onNote = note ? note.collected : record.amountPaid
  const paid = roundMillimes(onNote + (record.collectedOnTreatment ?? 0))

  let reste: number | null
  if (note) reste = note.outstanding
  else if (note === null || record.treatmentPlanId != null) reste = null
  else reste = Math.max(0, roundMillimes(record.balance ?? record.cost - record.amountPaid))

  return { paid, reste }
}
