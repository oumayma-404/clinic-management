/**
 * How a séance carrying a treatment line takes the patient's money — THE ONE rule, read by the fiche's band and by
 * « Remplir la fiche », so a fill never puts an amount in a field the fiche then withdraws.
 */
import type { PlanItemOption } from "@/components/patient-record-modal"

export interface TreatmentMoneyInput {
  item: PlanItemOption | null
  /** A card of the séance is carried by the line, or the booked visit says it is. */
  carried: boolean
  /** The fiche is already billed on a note d'honoraires. */
  isInvoiced: boolean
  /** The saved fiche's own link is this line. */
  recordCarriesItem: boolean
}

export interface TreatmentMoneyRule {
  /** The note d'honoraires that holds the devis' money, when one does. */
  bridgeNote: string | null
  /** A later séance collects on that note. */
  collectsOnNote: boolean
  /** « Encaissé sur le traitement » is offered. */
  collectsOnTreatment: boolean
  /** The devis every act this séance adds goes on (owner's decision, 2026-09-23); null when none. */
  addToPlanTarget: string | null
  /** The fiche's own note bills the line's act: its card is not marked carried. */
  ownNoteRepresentsThePlan: boolean
}

export function treatmentMoneyRule({ item, carried, isInvoiced, recordCarriesItem }: TreatmentMoneyInput): TreatmentMoneyRule {
  const bridgeNote = item?.billedOnInvoiceNumber ?? null
  const collectsOnNote = carried && bridgeNote !== null && !isInvoiced
  const collectsOnTreatment = carried && (bridgeNote === null || collectsOnNote)
  return {
    bridgeNote,
    collectsOnNote,
    collectsOnTreatment,
    addToPlanTarget: collectsOnTreatment && !bridgeNote && item?.planNumber ? item.planNumber : null,
    ownNoteRepresentsThePlan:
      isInvoiced &&
      (item?.billedOnInvoiceNumber != null || (recordCarriesItem && item?.carriedOnNoteNumber != null)),
  }
}
