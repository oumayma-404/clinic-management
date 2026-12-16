import { normalizeStatus } from "@/components/appointment-labels"
import type { AppointmentDto, DentalRecordDto } from "@/lib/api/types"
import { canRecordFiche } from "@/lib/visits/fiche-door"

/** A visit in one of these states is not waiting for a fiche — nothing happened, or it was called off. */
const NOT_EXPECTED = new Set(["Cancelled", "NoShow"])

/** The visits a fiche or a saisie libre already answers: either one points at its appointment. */
function documentedIds(records: DentalRecordDto[]): Set<string> {
  return new Set(records.map((r) => r.appointmentId).filter(Boolean) as string[])
}

const newestFirst = (a: AppointmentDto, b: AppointmentDto) =>
  new Date(b.appointmentDateTime).getTime() - new Date(a.appointmentDateTime).getTime()

/**
 * Past visits with nothing recorded — « Historique »'s amber rows.
 *
 * ⚠️ Documented means a record POINTS at the appointment, never that it is `Completed`: a medical document and the
 * edit dialog's « Terminer » both complete a visit that still has no fiche.
 */
export function undocumentedVisits(
  appointments: AppointmentDto[],
  records: DentalRecordDto[],
  nowMs: number,
): AppointmentDto[] {
  const documented = documentedIds(records)
  return appointments
    .filter((a) => {
      if (documented.has(a.id)) return false
      if (NOT_EXPECTED.has(normalizeStatus(a.status))) return false
      return new Date(a.appointmentDateTime).getTime() < nowMs
    })
    .sort(newestFirst)
}

/**
 * The visits a NEW saisie libre may be tied to: the fiche door's own rule (today or earlier, not cancelled or
 * absent) and nothing recorded on it yet — a visit carries one record.
 */
export function libreVisitChoices(
  appointments: AppointmentDto[],
  records: DentalRecordDto[],
  todayIso: string,
): AppointmentDto[] {
  const documented = documentedIds(records)
  return appointments
    .filter((a) => !documented.has(a.id) && canRecordFiche(a, todayIso) && !isTreatmentStepVisit(a))
    .sort(newestFirst)
}

/**
 * A visit booked for a devis step. Only a fiche may say the step was done, so a saisie libre is not offered for it
 * (the server refuses it too: `libre_visit_on_treatment_step`).
 */
export function isTreatmentStepVisit(visit: AppointmentDto): boolean {
  return Boolean(visit.treatmentPlanItemId) || (visit.procedures ?? []).some((p) => Boolean(p.treatmentPlanItemId))
}
