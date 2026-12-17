"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import type { SelectedAct, PresetPlanAct } from "@/components/appointment-acts-picker"
import {
  agreedCostOf, followedProtocolActs, pendingContinuationActs, presetToSelectedAct,
  resolvePlannedProtocols,
} from "@/components/appointment-acts-picker"
import { showErrorToast } from "@/lib/errors"
import { formatDT, roundMillimes } from "@/lib/format"
import { treatmentPlansApi } from "@/lib/api/treatment-plans"
import type { ProcedureTypeDto, TreatmentPlanDto } from "@/lib/api/types"
import { itemDiscount, planItemToPreset, schedulablePlanItems } from "./plan-next-action"

export interface PatientPlanActs {
  /** Every live devis of this patient, as read. Empty while loading, on a failure, and for a patient with none. */
  plans: TreatmentPlanDto[]
  /** The acts a séance can still be booked for, ready for the picker's « Actes du devis » group. */
  planActs: PresetPlanAct[]
  /** Which devis each of those acts belongs to — see {@link resolveAttachedPlanId}. */
  planIdByItem: Record<string, string>
  /**
   * EVERY act of every devis read — done, parked, on a closed devis — as a preset, keyed the same way.
   *
   * <p>⚠️ For reading back what a visit ALREADY holds, never for offering. A visit booked on an act that has
   * since been recorded, or on a devis since cancelled or completed, still carries that link; resolving it only
   * against `planActs` (the bookable ones) lost its plan id and its locked price, so the next save of the visit —
   * its time, its notes — was refused with « Le plan de traitement est requis pour lier l'acte. »</p>
   */
  heldPlanActs: PresetPlanAct[]
  /** The devis of every act in {@link heldPlanActs}. */
  planIdByAnyItem: Record<string, string>
  loading: boolean
  /**
   * Fold a devis **this dialog just created** into the derived sets, without a re-read.
   *
   * ⚠️ Load-bearing, not a convenience. The booking dialog mints plans on save (`materialiseTreatments` — a split
   * act, and « Continuer » on a past séance) and then puts their act on the séance. That act carries a `treatmentPlanItemId`, so the save MUST send the appointment's own
   * `treatmentPlanId` — see {@link resolveAttachedPlanId} — or the server refuses the booking outright with
   * « Le plan de traitement est requis pour lier l'acte. » The plan is seconds old and cannot be in the read
   * this hook did when the patient was picked, so it is handed in instead.
   */
  register: (plan: TreatmentPlanDto) => void

  /**
   * Re-price one treatment act — the act's total for the whole treatment, not a price for one séance.
   *
   * <p><b>Here rather than in each dialog</b> because both booking surfaces offer the edit and this hook is
   * already the one that holds the plans: two implementations would be two answers to « what does changing a
   * treatment's price do to its échéancier ».</p>
   *
   * <p>⚠️ It sends only the act's own line. The server re-spreads the schedule when a total changes with none
   * supplied, so a dentist correcting a figure from the agenda — where no échéancier is on screen — is never
   * asked for one. Resolves `false` on a refusal so the field keeps what was typed.</p>
   */
  saveActTotal: (treatmentPlanItemId: string, total: number) => Promise<boolean>
}

const EMPTY: Omit<PatientPlanActs, "register" | "saveActTotal"> = {
  plans: [], planActs: [], planIdByItem: {}, heldPlanActs: [], planIdByAnyItem: {}, loading: false,
}

/**
 * A patient's outstanding devis acts, for a booking dialog.
 *
 * <p><b>One loader for both dialogs.</b> The edit dialog had this as an inline effect and the create dialog had
 * nothing at all — which is why booking from the agenda could not see a devis, the gap this hook closes. A second
 * copy of the derivation is the shape of defect this repository produces most: `schedulablePlanItems` already
 * encodes « a Done act and a Cancelled/Completed plan contribute nothing » — a DRAFT does contribute, since
 * « Suivre ce traitement » creates one — and a hand-rolled filter beside it drifts silently.</p>
 *
 * <p>⚠️ <b>A failure is swallowed to an empty set, deliberately.</b> The devis shortcut is an accelerator: taking
 * the whole booking dialog down because one extra read failed would be a poor trade, and the picker's catalogue
 * is unaffected. It is the one place in this product where a failed read renders as « nothing » on purpose —
 * because « nothing » here withholds a shortcut rather than asserting a fact about the patient's record.</p>
 *
 * <p>⚠️ Loads only for a <b>real patient</b>: a « créneau occupé » has nobody to have a devis, and a not-yet-saved
 * new patient has no id to ask about.</p>
 */
export function usePatientPlanActs(
  patientId: string | null | undefined,
  /** False while the dialog is shut, or when the caller already holds the acts (the devis workspace's own « Planifier »). */
  enabled = true,
): PatientPlanActs {
  const [plans, setPlans] = useState<TreatmentPlanDto[]>([])
  const [loading, setLoading] = useState(false)

  // Replaces by id rather than appending, so registering the same plan twice (a retried press) cannot make one
  // devis contribute its acts to the picker's group twice.
  const register = useCallback((plan: TreatmentPlanDto) => {
    setPlans((prev) => [plan, ...prev.filter((p) => p.id !== plan.id)])
  }, [])

  const saveActTotal = useCallback(async (treatmentPlanItemId: string, total: number) => {
    /*
     * ⚠️ **`plans` is a SNAPSHOT, and « the act is not in it » used to mean « do nothing, say nothing ».**
     * The read happens once, when the patient is picked. A devis created after that — the ordinary case, since
     * two surfaces mint one from inside the booking dialog and a dentist may have written it a minute earlier
     * in another tab — is simply absent, so a re-priced act hit `return false` and **no request was ever
     * sent**. Measured on the live database: « Couronne sur implant » 2026-0203 typed from 500 to 700, zero
     * `AmendTreatmentPlanCommand` in the API log for the whole day and `RevisionNumber` still 0. The field kept
     * showing 700 because the draft is only cleared on success, so it looked saved until the dialog was
     * reopened. Reported as « I changed the total and it did not persist », twice.
     *
     * So: re-read before giving up, and if it is still not there, SAY SO. A money edit that silently does
     * nothing is the worst outcome available here — worse than a refusal, because nothing invites a retry.
     */
    let plan = plans.find((p) => p.items.some((i) => i.id === treatmentPlanItemId))
    if (!plan && patientId) {
      try {
        const fresh = await treatmentPlansApi.list({ patientId })
        setPlans(fresh)
        plan = fresh.find((p) => p.items.some((i) => i.id === treatmentPlanItemId))
      } catch {
        /* fall through to the refusal below — the toast names it */
      }
    }
    const item = plan?.items.find((i) => i.id === treatmentPlanItemId)
    if (!plan || !item) {
      toast.error("Traitement introuvable — prix non modifié. Rechargez la page.")
      return false
    }
    try {
      const saved = await treatmentPlansApi.amend(plan.id, {
        updateItems: [
          {
            id: item.id,
            designationFr: item.designationFr,
            // The booking screen shows the price AFTER remise (G6), so the typed total is the net: keep the remise.
            plannedCost: roundMillimes(total + itemDiscount(item)),
            procedureTypeId: item.procedureTypeId ?? undefined,
            toothNumbers: item.toothNumbers,
          },
        ],
        version: plan.version,
      })
      register(saved)
      toast.success(`Prix du traitement : ${formatDT(total)}`)
      return true
    } catch (err) {
      showErrorToast(err, "Prix du traitement non modifié.")
      return false
    }
  }, [plans, register, patientId])

  useEffect(() => {
    if (!enabled || !patientId) {
      setPlans([])
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    void (async () => {
      try {
        const result = await treatmentPlansApi.list({ patientId })
        if (!cancelled) setPlans(result)
      } catch {
        if (!cancelled) setPlans([])
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enabled, patientId])

  return useMemo(() => {
    if (plans.length === 0) return { ...EMPTY, loading, register, saveActTotal }
    const planActs: PresetPlanAct[] = []
    const planIdByItem: Record<string, string> = {}
    const heldPlanActs: PresetPlanAct[] = []
    const planIdByAnyItem: Record<string, string> = {}
    for (const plan of plans) {
      for (const item of schedulablePlanItems(plan)) {
        planActs.push(planItemToPreset(plan, item, (i) => i.procedureTypeId ?? undefined))
        planIdByItem[item.id] = plan.id
      }
      for (const item of plan.items) {
        heldPlanActs.push(planItemToPreset(plan, item, (i) => i.procedureTypeId ?? undefined))
        planIdByAnyItem[item.id] = plan.id
      }
    }
    return { plans, planActs, planIdByItem, heldPlanActs, planIdByAnyItem, loading, register, saveActTotal }
  }, [plans, loading, register, saveActTotal])
}

/**
 * The devis a séance's acts belong to, as the appointment payload's single `treatmentPlanId`.
 *
 * <p>⚠️ <b>The server REQUIRES this the moment any act carries a plan link</b> — `AppointmentPlanLink.ValidateManyAsync`
 * answers « Le plan de traitement est requis pour lier l'acte. » without it — and an appointment records exactly
 * one. So the id has to be derived from whatever the user actually attached, and it cannot be the id the dialog
 * was opened with: a devis act picked from inside the dialog belongs to a devis the caller never named.</p>
 *
 * <p>⚠️ <b>Two devis in one séance is refused here, in French</b>, rather than reaching the server as a validation
 * error on a save the user thought had worked. It is a real possibility — a patient may have several live devis and
 * the picker offers all of their acts in one group.</p>
 *
 * <p>Returns `{ planId: undefined }` for a séance with no devis act at all, which is the ordinary case: the
 * payload then omits the key and a visit that never had a devis link keeps not having one.</p>
 */
export function resolveAttachedPlanId(
  selectedActs: readonly SelectedAct[],
  planIdByItem: Record<string, string>,
): { planId?: string; error?: string } {
  const attached = Array.from(
    new Set(
      selectedActs
        .map((a) => (a.treatmentPlanItemId ? planIdByItem[a.treatmentPlanItemId] : null))
        .filter((id): id is string => !!id),
    ),
  )

  if (attached.length > 1) {
    return {
      error: "Ce rendez-vous porte deux traitements : un seul possible. Retirez l'un des actes.",
    }
  }
  return { planId: attached[0] }
}

/**
 * Undo every treatment {@link materialiseTreatments} created for a booking that was then abandoned — the dialog
 * closed without the visit being saved. Best effort: a refusal leaves the plan and says which one.
 *
 * ⚠️ Without it a slot refused as taken, then « Retour » and « Annuler », left a numbered devis carrying a live
 * créance for a séance nobody booked (continuation door), or a followed treatment with no séance (split door).
 */
export async function discardUnbookedTreatments(created: Map<string, TreatmentPlanDto>): Promise<void> {
  const plans = [...new Map([...created.values()].map((p) => [p.id, p])).values()]
  for (const plan of plans) {
    try {
      await treatmentPlansApi.discardBookingPlan(plan.id)
      if (plan.number) toast.info(`Le devis ${plan.number} créé pour ce rendez-vous a été annulé.`)
    } catch {
      toast.warning(
        plan.number
          ? `Le devis ${plan.number} a été créé mais le rendez-vous non : ouvrez-le pour l'annuler.`
          : "Un traitement a été créé mais le rendez-vous non : retirez-le depuis la fiche du patient.",
      )
    }
  }
}

/**
 * What {@link materialiseTreatments} produced: the acts to send, and the plans they were just given.
 */
export interface MaterialisedProtocols {
  /** The act rows, with every followed act rewritten as a devis act — exactly the shape « Actes du devis » makes. */
  acts: SelectedAct[]
  /** The plan each freshly-created act belongs to, to be merged into `planIdByItem` before resolving. */
  planIdByItem: Record<string, string>
  /** The plans created, so the dialog can `register` them and the caller can report what it did. */
  plans: TreatmentPlanDto[]
}

/**
 * Turn everything this booking PROMISED into a real treatment, **at save time** — an act the dentist left
 * split, and a séance they chose to continue.
 *
 * <p>This is the half that makes « split by default » safe. The button it replaces created the plan the moment
 * it was pressed, which had three consequences and only the first was visible: it needed a patient id, so it
 * was hidden on a booking for a « Nouveau patient » and before a patient had been chosen; abandoning the
 * dialog afterwards left an un-numbered treatment behind with no appointment; and the decision could not be
 * taken back without deleting a server aggregate. Deferring it to the save costs one round trip and removes
 * all three.</p>
 *
 * <p>⚠️ <b>The continuation door joined it, and there the third consequence had teeth.</b>
 * `ContinueSessionDialog` minted its devis on the press too — <i>numbered and accepted</i>, so with a lump-sum
 * échéance behind it — and « Annuler » on the booking left a live créance for a séance nobody booked, in
 * « Solde patient », « Créances », la caisse and the dashboard. The act it continued also left the picker for
 * good: `ContinuationTracking` counts an act on any non-cancelled plan as taken, so the only way back was to
 * cancel the devis with a motif. Reported from use. <b>One function rather than two</b> because N26 is derived
 * from the picker being rendered, and a second entry point is a second thing a third booking surface can
 * forget.</p>
 *
 * <p>⚠️ <b>`created` is the caller's, and it MUST outlive one attempt.</b> Both dialogs re-run their save from
 * the top on every confirmation the server asks for — slot taken, out of hours, past time — so a plan created
 * on the first attempt must be reused on the second. This is `createdPatientIdRef`'s reason, one object over:
 * without it, one « créer quand même » leaves two identical treatments on the patient. Keyed on the catalogue
 * act for a protocol and on `continuation:<actId>` for a continuation — a bare GUID is never prefixed, so the
 * two cannot collide in one map.</p>
 *
 * <p>⚠️ The rewritten row goes through `planItemToPreset` + `presetToSelectedAct`, never a hand-built object:
 * a row attached here and a row attached from « Actes du devis » must be the same thing, down to the
 * `billedOnPlan` block that locks the price and the preselected first step.</p>
 */
export async function materialiseTreatments(
  acts: readonly SelectedAct[],
  procedureTypes: ProcedureTypeDto[],
  patientId: string,
  created: Map<string, TreatmentPlanDto>,
  /** The booking's dentist — the followed treatment, and every note raised from it, is theirs (cabinet de groupe A4). */
  doctorId?: string | null,
): Promise<MaterialisedProtocols> {
  const resolved = resolvePlannedProtocols(acts, procedureTypes)
  const followed = followedProtocolActs(resolved)
  const continuations = pendingContinuationActs(resolved)
  if (followed.length === 0 && continuations.length === 0) {
    return { acts: resolved, planIdByItem: {}, plans: [] }
  }

  const next = [...resolved]
  const planIdByItem: Record<string, string> = {}
  const plans: TreatmentPlanDto[] = []

  /**
   * Put a freshly-minted plan's bookable act back onto the row that asked for it.
   *
   * ⚠️ `schedulablePlanItems`, never `plan.items[0]` — it is the same gate `planIdByItem` is built from, so
   * whatever it returns here is registrable. « Suivre ce traitement » does create a one-act plan, so the two
   * agree there today; a priced « travail restant » does not. It makes a continuation's FIRST act `Done` on
   * creation, and taking it booked an act with no step left, dropped the plan from the map, and had the save
   * refused outright with « Le plan de traitement est requis pour lier l'acte. »
   */
  const attach = (plan: TreatmentPlanDto, index: number) => {
    const item = schedulablePlanItems(plan)[0]
    // ⚠️ Refuses the booking rather than skipping. Skipping leaves the row carrying no plan link at all, so
    // the séance books the act at its catalogue tarif while the treatment on the server holds the same act —
    // the patient billed twice, with nothing on screen saying so. Unreachable in practice (both commands
    // leave a séance open by construction), which is exactly why it must not fail quietly.
    if (!item) {
      throw new Error(
        `Le devis ${plan.number ?? ""} a été créé mais ne propose aucune séance à planifier. Ouvrez-le pour la planifier.`.trim(),
      )
    }
    plans.push(plan)
    planIdByItem[item.id] = plan.id
    next[index] = {
      ...presetToSelectedAct(planItemToPreset(plan, item, (i) => i.procedureTypeId ?? undefined), procedureTypes),
      // Decided and done — the act carries a `treatmentPlanItemId` now, and the card stops offering the split.
      plannedProtocol: null,
    }
  }

  for (const { index, continuation } of continuations) {
    const key = `continuation:${continuation.actId}`
    let plan = created.get(key)
    if (!plan) {
      plan = await treatmentPlansApi.continueRecordedAct({
        dentalRecordId: continuation.dentalRecordId,
        actId: continuation.actId,
        nextStepLabel: continuation.nextStepLabel.trim() || undefined,
        remainingWorkCost: continuation.remainingWorkCost ?? undefined,
      })
      created.set(key, plan)
    }
    attach(plan, index)
  }

  for (const { act, index, steps } of followed) {
    if (!act.procedureTypeId) continue
    let plan = created.get(act.procedureTypeId)
    if (!plan) {
      plan = await treatmentPlansApi.startTreatment({
        patientId,
        procedureTypeId: act.procedureTypeId,
        // The figure typed in the row is the treatment's TOTAL, not this séance's — the field says so.
        agreedTotal: agreedCostOf(act),
        toothNumbers: [],
        doctorId: doctorId || null,
        /*
         * ⚠️ Sent even when untouched, and that is deliberate: this list is what the dentist saw and
         * approved. Omitting it would let the server re-read the catalogue, so a protocol edited in
         * « Types de procédures » between the dialog opening and the save would silently replace it.
         */
        steps: steps.map((s) => ({
          label: s.label.trim(),
          estimatedDurationMinutes: s.durationMinutes,
          minDaysAfterPrevious: s.minDaysAfterPrevious ?? null,
        })),
      })
      created.set(act.procedureTypeId, plan)
    }
    attach(plan, index)
  }

  return { acts: next, planIdByItem, plans }
}
