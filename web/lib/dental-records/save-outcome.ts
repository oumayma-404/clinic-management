import { toast } from "sonner"
import type { DentalRecordDto } from "@/lib/api/types"
import { formatDT } from "@/lib/format"

/**
 * The refusals a correction can get past. Mirrors `DentalRecordBillingRefusals.IsCorrectable` on the server —
 * codes, not sentences, so rewording a French refusal cannot change what this offers. Shared by the fiche de
 * soins and the « Saisie libre » sheet: both save the same record and meet the same note guard.
 */
export const CORRECTABLE_FICHE_CODES: ReadonlySet<string> = new Set([
  "dental_record_acts_changed_after_billing",
  "dental_record_payment_lowered",
])

/**
 * Says what a séance save did with the money — the note d'honoraires (`billing`) and the treatment's échéancier
 * (`treatmentCollection`), each with its own tone. The one owner of that wording, so a fiche and a saisie libre
 * cannot report the same outcome two ways.
 *
 * ⚠️ Never silent about money: a bare « enregistrée » over a payment that did not land is the defect this exists
 * to end. A mixed séance legitimately produces two toasts.
 */
export function announceSeanceSave(
  saved: Pick<DentalRecordDto, "billing" | "treatmentCollection">,
  base: string,
): void {
  switch (saved.billing?.outcome) {
    case "Billed":
      toast.success(base, {
        description: `Note n° ${saved.billing.invoiceNumber} émise — ${formatDT(
          saved.billing.amountCollected ?? 0,
        )} payés`,
      })
      break
    case "ToppedUp":
      // The increment, not the note's new total: what this save moved.
      toast.success(base, {
        description: `${formatDT(saved.billing.amountCollected ?? 0)} payés en plus sur la note n° ${
          saved.billing.invoiceNumber
        }`,
      })
      break
    case "AlreadyBilled":
      // Informational: nothing moved, and plain green would read as money reaching the till.
      toast.info(base, {
        description: saved.billing.message ?? "Déjà facturée — rien de plus payé.",
      })
      break
    case "Refused":
      // The record is saved; a rule refused the money and its message names the next step.
      toast.warning(base, {
        description: saved.billing.message ?? "La facturation a été refusée.",
        duration: 10000,
      })
      break
    case "Failed":
      // The record is saved; only the money failed. Both halves must be said.
      toast.warning(base, {
        description: saved.billing.message ?? "La facturation a échoué — facturez la séance à la main.",
        duration: 10000,
      })
      break
    default:
      // NotCollected. Plain « enregistrée » only when the treatment took nothing either.
      if (saved.treatmentCollection?.outcome !== "Collected") toast.success(base)
  }

  switch (saved.treatmentCollection?.outcome) {
    case "Collected": {
      const collection = saved.treatmentCollection
      const devis = collection.noteNumber
        ? ` (note n° ${collection.noteNumber})`
        : collection.planNumber
          ? ` (devis n° ${collection.planNumber})`
          : ""
      toast.success(base, {
        description:
          `${formatDT(collection.amountCollected ?? 0)} payés sur le traitement${devis}` +
          // A minted devis number cannot be released without a motif, so it is named.
          (collection.devisIssued ? " — devis créé" : "") +
          ` · reste à payer ${formatDT(collection.outstanding ?? 0)}`,
      })
      break
    }
    case "Refused":
      toast.warning(base, {
        description: saved.treatmentCollection.message ?? "Le paiement sur le traitement a été refusé.",
        duration: 10000,
      })
      break
    default:
      break
  }
}
