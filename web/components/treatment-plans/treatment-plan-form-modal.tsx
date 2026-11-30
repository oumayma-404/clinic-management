"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { useDirtyGuard } from "@/lib/hooks/use-dirty-guard"
import { DiscardChangesDialog } from "@/components/ui/discard-changes-dialog"
import { Button } from "@/components/ui/button"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { useConflict } from "@/lib/hooks/use-conflict"
import { useCarriedDraft } from "@/lib/hooks/use-carried-draft"
import { takenOverSentence } from "@/lib/forms/form-merge"
import { mergePlanForm, planFormValuesOf, planSectionLabel } from "./plan-form-merge"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Check, Plus, ReceiptText, Search, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import {
  treatmentPlansApi,
  type CreateTreatmentPlanRequest,
  type UpdateTreatmentPlanRequest,
} from "@/lib/api/treatment-plans"
import { seedCost, type OdontogramPlanSeed, type SeedCandidate } from "@/components/odontogram-plan-seed"
import { useProcedureTypes } from "@/lib/hooks/use-catalogues"
import { groupProceduresByCategory } from "@/components/procedure-categories"
import { patientsApi } from "@/lib/api/patients"
import { ModeSegmented } from "@/components/ui/mode-segmented"
import { NewPatientFields } from "@/components/patients/new-patient-fields"
import { DuplicatePatientDialog } from "@/components/patients/duplicate-patient-dialog"
import { useInlineNewPatient, type InlineNewPatientSnapshot } from "@/lib/hooks/use-inline-new-patient"
import type { TreatmentPlanDto, PatientDto, ProcedureTypeDto } from "@/lib/api/types"
import { formatAmount, formatDT, formatDateTime, parseAmountInput, quoteFr, todayLocalIso } from "@/lib/format"
import { addMonths, format, parseISO } from "date-fns"
import { ToothMultiSelect } from "@/components/tooth-multiselect"
import { conditionStyle } from "@/components/odontogram-conditions"
import { cn } from "@/lib/utils"
import { useDoctors } from "@/lib/hooks/use-doctors"
import { PractitionerSelect, isGroupPractice } from "@/components/practitioner-select"
import { actRemovalPlan, type ActRemovalPlan } from "@/components/treatment-plans/plan-next-action"
import { REFUND_DECLINED, usePlanRefundConfirm } from "@/components/treatment-plans/plan-refund-confirm"
import { Consequences } from "@/components/treatment-plans/plan-consequences"
import { isPlaceholderTitle, treatmentName } from "@/components/treatment-plans/treatment-plan-labels"

import {
  buildAmendRequest,
  derivedPlanTitle,
  emptyPlanLine,
  parsePlanInstallments,
  parsePlanLines,
  planInstallmentRows,
  planLinesFromPlan,
  planLinesTotal,
  proposedStepsFor,
  repricedCost,
  type PlanInstallmentRow,
  type PlanLineRow,
  type PlanStepRow,
} from "@/components/treatment-plans/plan-amend-payload"

// The editor's rows and the amendment builder live in `plan-amend-payload.ts`, shared with the page's in-place
// price editor so both send the same payload for the same edit.
type LineRow = PlanLineRow
type StepRow = PlanStepRow
type InstallmentRow = PlanInstallmentRow
const emptyLine = emptyPlanLine

/**
 * Accent-, case- and space-insensitive comparison key for an act's name — the same fold the backend's
 * `CategoryFolding` applies to a category: « Implant dentaire » typed and picked must be recognised as one act.
 */
const fold = (value: string): string =>
  value
    .normalize("NFD")
    // The combining-diacritic block, as escapes: a literal range is invisible in a diff.
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()

/**
 * A draft act line pre-filled from the odontogram (« Créer un plan depuis l'odontogramme »).
 *
 * ⚠️ An **alias**, not a second declaration. The two were kept in step by hand and had already drifted on
 * whether the diagnosis fields were optional; every field here is produced by exactly one writer, so the seed's
 * own shape is the contract.
 */
export type TreatmentPlanSeedLine = OdontogramPlanSeed

/** What the devis editor hands the shell (`clinic-pc-copy` D23): the screen, and the copy it was opened against. */
interface CarriedPlanForm {
  patientId: string
  /** « Nouveau patient » on a new devis — the walk-in's fields and, once created, its id. */
  isNewPatient: boolean
  newPatient: InlineNewPatientSnapshot
  title: string
  notes: string
  lines: PlanLineRow[]
  installments: InstallmentRow[]
  installmentsTouched: boolean
  placeholderTitle: string | null
  opened: TreatmentPlanDto | null
}

interface TreatmentPlanFormModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingPlan?: TreatmentPlanDto | null
  /**
   * Amend an **accepted** devis instead of rewriting a draft (AC-P2.1). Requires `editingPlan`. The form is the
   * same, but the submit derives `addItems` / `removeItemIds` / `installments` and posts to
   * `POST /treatment-plans/{id}/amend`, which keeps the devis number and bumps `revisionNumber` — where the
   * draft path (`PUT /treatment-plans/{id}`) replaces the acts wholesale and is refused after acceptance.
   *
   * Since plans are accepted at creation this is the **only** editor a devis ever gets, so everything the
   * endpoint accepts is editable here: acts in place (`updateItems`, id preserved), additions, removals, the
   * échéancier, the title and the notes. Only the patient is fixed — moving a numbered devis to someone else is
   * not an amendment.
   */
  amendMode?: boolean
  /**
   * The act the dialog was opened **about**, from « Modifier » on that act's own row. Its line is scrolled to
   * and outlined; every other line is editable exactly as before.
   *
   * ⚠️ Without it, « Modifier » on the third act opens a dialog showing the first — which on a six-act devis
   * is the same « where is it? » the control was added to remove.
   */
  focusItemId?: string | null
  /** When opened from a patient page, the patient is preset and locked. */
  presetPatientId?: string
  presetPatientName?: string
  /** Pre-fill the act lines from charted diagnoses (new plans only). */
  seedLines?: TreatmentPlanSeedLine[]
  onSuccess?: () => void
}

export function TreatmentPlanFormModal({
  open,
  onOpenChange,
  editingPlan,
  amendMode = false,
  focusItemId = null,
  presetPatientId,
  presetPatientName,
  seedLines,
  onSuccess,
}: TreatmentPlanFormModalProps) {
  const [patients, setPatients] = useState<PatientDto[]>([])
  // The shared act catalogue, read on the first open and cached after.
  const catalogue = useProcedureTypes({ enabled: open })
  const procedureTypes = catalogue.items
  const [patientsFailed, setPatientsFailed] = useState(false)
  /** One of the picker reads failed — never conflated with "the catalogue is empty". */
  const pickersFailed = patientsFailed || catalogue.failed
  const [patientId, setPatientId] = useState("")
  /**
   * « Nouveau patient » on a new devis (guided-first-days D): a devis is often the first thing a new patient gets,
   * and the only way used to be to leave this form, create the patient, and start again. Created once, after the
   * rest of the form is valid, and reused by every retry (`useInlineNewPatient`).
   */
  const [isNewPatient, setIsNewPatient] = useState(false)
  const newPatient = useInlineNewPatient()
  const [duplicatePatientPrompt, setDuplicatePatientPrompt] = useState<string | null>(null)
  /**
   * Cabinet de groupe A6 — who the new devis is credited to. Null = untouched: the signed-in dentist, else nobody
   * named (the server then falls back to the caller's own record). Only offered and sent at 2+ dentists.
   */
  const [planDoctorChoice, setPlanDoctorChoice] = useState<string | null>(null)
  const { doctors, allDoctors, currentUserDoctor } = useDoctors()
  const groupPractice = isGroupPractice(doctors)
  const planDoctorId =
    planDoctorChoice
    ?? (currentUserDoctor?.id && doctors.some((d) => d.id === currentUserDoctor.id) ? currentUserDoctor.id : "")
  const [title, setTitle] = useState("")
  const [notes, setNotes] = useState("")
  const [lines, setLines] = useState<LineRow[]>([emptyLine()])
  /** Which act's séances are open for editing in the confirmation panel, by line index. */
  const [editingStepsFor, setEditingStepsFor] = useState<number | null>(null)
  /*
   * The acts with a protocol, with their line index kept — the panel needs the index to write back, and the
   * list is derived rather than stored so adding, removing or re-picking an act cannot leave it stale.
   */
  /*
   * ⚠️ **Every named act, not only the ones that already carry a protocol.** The filter required
   * `steps.length > 0`, so an act the catalogue does not cut into séances never rendered a panel — and the
   * panel is the only place the creation form can add a step. Its absence then read as « this act has no
   * steps » rather than « you cannot set them here », which is a different claim: the workspace carries
   * « Définir les étapes de … » one click away, and `/procedure-types` offers « + Découper en étapes » on all
   * twenty stepless rows. A protocol-less act now gets the same affordance where the devis is written.
   */
  const stepProposals = useMemo(
    () =>
      lines
        .map((line, index) => ({ index, line }))
        .filter(({ line }) => line.designationFr.trim() !== ""),
    [lines],
  )
  const [installments, setInstallments] = useState<InstallmentRow[]>([])
  const [pickerOpenIndex, setPickerOpenIndex] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  /**
   * The form's error state, and it knows about 409s — C10.
   *
   * <p>⚠️ <b>This dialog is the poisoned-dialog trap the root guide records, and it had the whole shape of
   * it.</b> A hand-rolled `conflictMessage` wrote the refusal into a plain `setError`, and the save
   * deliberately does <b>not</b> re-read on a 409 (rightly — a silent resync + retry overwrites the colleague
   * who caused it). So the version the form holds never moved, every later press repeated the identical
   * refusal, and the escalated second message then told the user to coordinate with a colleague while
   * offering no control to see what that colleague had written. The measured production case on the
   * appointment dialog was six refusals over 81 minutes until the user reloaded the page.</p>
   *
   * <p>`useConflict` supplies the same escalation and, crucially, `isConflict` — which drives the
   * « Recharger » action on the banner. The rule that a retry must not silently resync is unchanged; what
   * changed is that reloading is now something the user can <b>ask for</b>, which is exactly what the server's
   * own sentence tells them to do.</p>
   */
  const conflict = useConflict()
  // G3 — a total lowered below what was collected asks « Rendre au patient ? » once, then re-sends.
  const { withRefund, refundDialog } = usePlanRefundConfirm()
  const error = conflict.error
  const setError = conflict.setError
  const guard = useDirtyGuard(open, onOpenChange)
  /*
   * ⚠️ The version this form's COPY was read at — set by `hydrateFrom`, never by the page's live `editingPlan`:
   * the workspace re-reads the plan on every realtime event, so saving with the page's version let a stale
   * form overwrite a colleague with a 200 (F3). Moved only by our own writes and by « Recharger ».
   */
  const hydratedVersionRef = useRef(0)
  /** The stored placeholder title the field opened empty over — what an empty field saves (no accidental rename). */
  const storedPlaceholderTitleRef = useRef<string | null>(null)
  /** After a failure that is not a 409, our own partial write may have moved the row: take its version. */
  const resync = async () => {
    if (!editingPlan) return
    try {
      hydratedVersionRef.current = (await treatmentPlansApi.get(editingPlan.id)).version
    } catch {
      // The save's own 409 remains the backstop.
    }
  }

  const isEditing = !!editingPlan
  const isAmending = amendMode && !!editingPlan

  /**
   * What removing each existing act would do, keyed by act id — the refusal when there is one, and otherwise
   * the rendez-vous that travels with it. `actRemovalPlan` is the single mirror of
   * `TreatmentPlan.EnsureItemRemovable`.
   *
   * ⚠️ It used to be derived from `planItemState`, which answers for the act's NEXT STEP: a passed visit
   * disabled the bin with « un rendez-vous est prévu » on a removal the server allows, while a bridge one
   * séance in enabled it on one the server refuses.
   */
  const removalPlans = new Map<string, ActRemovalPlan>()
  if (isAmending && editingPlan) {
    for (const item of editingPlan.items) {
      removalPlans.set(item.id, actRemovalPlan(editingPlan, item))
    }
  }

  const removalBlockerFor = (id: string | null): string | undefined => {
    if (!id) return undefined
    const plan = removalPlans.get(id)
    return plan && !plan.removable ? plan.reason : undefined
  }

  /** The catalogue grouped by discipline — shared with the booking and fiche pickers, never re-derived. */
  const procedureGroups = useMemo(() => groupProceduresByCategory(procedureTypes), [procedureTypes])

  /*
   * The three lists this editor picks from — and, crucially, **whether each read failed**.
   *
   * ⚠️ Both used to end in `.catch(() => setX([]))`. On a devis editor that is not a soft degradation: an
   * empty « Mes actes » leaves the practitioner typing a désignation and a fee by hand, so the plan is created
   * with no `procedureTypeId` — no procédure when the act is later booked. An empty patient list on the create
   * path is worse: the form's only required field has no selectable value, and « aucun patient » in a clinic
   * with three hundred reads as the software having lost them.
   */
  const loadPickers = useCallback(async () => {
    if (presetPatientId) {
      setPatientsFailed(false)
      return
    }
    try {
      setPatients(await patientsApi.list({ limit: 500 }))
      setPatientsFailed(false)
    } catch {
      setPatientsFailed(true)
    }
  }, [presetPatientId])

  /** Whether the échéancier was edited by hand — only then is it sent (F9). */
  const [installmentsTouched, setInstallmentsTouched] = useState(false)

  /*
   * The form's copy of a plan. ⚠️ Called ONCE per open (and again on « Recharger »), never on every new
   * `editingPlan` object: the workspace re-reads the plan on every realtime event, so hydrating on identity wiped
   * whatever the dentist had typed the moment anyone saved anything (F1).
   */
  const hydrateFrom = (plan: TreatmentPlanDto) => {
    openedRef.current = plan
    setTakenOver([])
    hydratedVersionRef.current = plan.version
    setPatientId(plan.patientId)
    // A placeholder (« Plan de traitement ») opens EMPTY under the page's own name; left empty, it is sent back.
    const placeholder = isPlaceholderTitle(plan.title) ? plan.title.trim() : ""
    storedPlaceholderTitleRef.current = placeholder || null
    setTitle(placeholder ? "" : plan.title)
    setNotes(plan.notes ?? "")
    // The shared mapping — the same lines the page's in-place editor builds its amendment from.
    const hydrated = planLinesFromPlan(plan)
    setLines(hydrated.length > 0 ? hydrated : [emptyLine()])
    setInstallments(planInstallmentRows(plan))
    setInstallmentsTouched(false)
  }

  /**
   * The server's copy the form was hydrated or last reconciled with — the « opened » of the three ways
   * (`plan-form-merge.ts`). Its version is `hydratedVersionRef`, and the two only ever move together.
   */
  const openedRef = useRef<TreatmentPlanDto | null>(null)
  /** What a colleague's save replaced over typing, named until the next save. */
  const [takenOver, setTakenOver] = useState<string[]>([])

  /**
   * « Recharger » — the server's copy reconciled into the screen (`plan-form-merge.ts`): each act, the title, the
   * notes and the échéancier on their own; what only this screen changed is kept, what only the colleague changed
   * is taken, a part both changed shows theirs and is named. It used to RE-HYDRATE and drop every edit.
   */
  const reconcileWith = (server: TreatmentPlanDto) => {
    const opened = openedRef.current
    if (!opened || opened.id !== server.id) {
      hydrateFrom(server)
      return
    }
    const theirs = planFormValuesOf(server, isPlaceholderTitle)
    const mine = { title, notes, lines, installments }
    const { values, takenOver: named } = mergePlanForm(planFormValuesOf(opened, isPlaceholderTitle), mine, theirs)
    setTitle(values.title)
    setNotes(values.notes)
    setLines(values.lines.length > 0 ? values.lines : [emptyLine()])
    if (values.installments !== installments) {
      setInstallments(values.installments)
      setInstallmentsTouched(false)
    }
    const placeholder = isPlaceholderTitle(server.title) ? server.title.trim() : ""
    storedPlaceholderTitleRef.current = placeholder || null
    hydratedVersionRef.current = server.version
    openedRef.current = server
    if (named.length > 0) {
      const labels = named.map((s) => planSectionLabel(s, mine, theirs))
      setTakenOver((prev) => [...new Set([...prev, ...labels])])
    }
  }

  /*
   * `clinic-pc-copy` D23 / AC-3.2 — the devis being written survives the app switching server. An amendment reopens on
   * the devis' own page (`?editPlan=1`), a new devis on the list (`?newPlan=1`); the first save after a switch is
   * refused once, and « Recharger » then reconciles with the server it landed on.
   */
  const carried = useCarriedDraft<CarriedPlanForm>({
    form: "plan",
    formKey: editingPlan ? `plan:${editingPlan.id}` : "new",
    path: editingPlan ? `/treatment-plans/${editingPlan.id}?editPlan=1` : "/treatment-plans?newPlan=1",
    open,
    dirty: true,
    state: {
      patientId, title, notes, lines, installments, installmentsTouched,
      isNewPatient, newPatient: newPatient.snapshot(),
      placeholderTitle: storedPlaceholderTitleRef.current,
      opened: openedRef.current,
    },
    restore: (s, draft) => {
      if (!editingPlan) {
        setPatientId(s.patientId)
        // A devis draft from before « Nouveau patient » existed here carries neither.
        setIsNewPatient(s.isNewPatient ?? false)
        newPatient.restore(s.newPatient, draft.origin !== window.location.origin)
      }
      setTitle(s.title)
      setNotes(s.notes)
      setLines(s.lines.length > 0 ? s.lines : [emptyLine()])
      setInstallments(s.installments)
      setInstallmentsTouched(s.installmentsTouched)
      storedPlaceholderTitleRef.current = s.placeholderTitle
      if (s.opened && editingPlan && s.opened.id === editingPlan.id) {
        openedRef.current = s.opened
        hydratedVersionRef.current = s.opened.version
      }
    },
  })

  const hydratedForRef = useRef<string | null>(null)
  useEffect(() => {
    if (!open) {
      hydratedForRef.current = null
      return
    }
    const key = editingPlan?.id ?? "new"
    if (hydratedForRef.current === key) return
    hydratedForRef.current = key

    void loadPickers()

    if (editingPlan) {
      hydrateFrom(editingPlan)
    } else {
      setPatientId(presetPatientId ?? "")
      setIsNewPatient(false)
      setPlanDoctorChoice(null)
      newPatient.reset()
      setDuplicatePatientPrompt(null)
      openedRef.current = null
      setTakenOver([])
      const seeded = seedLines && seedLines.length > 0
      // Blank: the title is derived from the acts at save, and shown as the placeholder until then.
      storedPlaceholderTitleRef.current = null
      setTitle("")
      setNotes("")
      setLines(
        seeded
          ? seedLines!.map((s) => ({
              // Odontogram seeds are always new lines — there is no existing act to preserve.
              id: null,
              // Carried when the odontogram could tie the charted condition to exactly one procedure.
              procedureTypeId: s.procedureTypeId ?? null,
              designationFr: s.designationFr,
              diagnosisLabel: s.diagnosisLabel,
              diagnosisCondition: s.diagnosisCondition,
              candidates: s.candidates,
              // Prefill the fee from the matching procedure-type default (odontogram match); blank otherwise.
              plannedCost: s.plannedCost != null && s.plannedCost > 0 ? formatAmount(s.plannedCost) : "",
              // Untouched on purpose: this fee came from a catalogue default the app chose, not from the
              // dentist. It is exactly the case the old empty-field guard got wrong — the seed arrives with a
              // cost, so every later change of act kept the *seeded* act's price.
              costTouched: false,
              toothNumbers: s.toothNumbers,
            }))
          : [emptyLine()],
      )
      setInstallments([])
      setInstallmentsTouched(false)
    }
    // `reset`, not `setError(null)`: a fresh open starts a fresh conflict streak.
    conflict.reset()
    // Seeds once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `conflict.reset` is stable; listing it re-seeds
  }, [open, editingPlan, presetPatientId, seedLines, loadPickers])

  const updateLine = (index: number, patch: Partial<LineRow>) => {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)))
  }

  // Teeth changed on a line whose fee nobody typed: the fee follows the tooth count (G4).
  const updateLineTeeth = (index: number, teeth: number[]) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== index) return l
        const next = { ...l, toothNumbers: teeth }
        if (l.costTouched || !l.procedureTypeId) return next
        return { ...next, plannedCost: repricedFor(next, procedureTypes.find((pt) => pt.id === l.procedureTypeId)) }
      }),
    )
  }

  const addLine = () => setLines((prev) => [...prev, emptyLine()])
  const removeLine = (index: number) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev))

  /*
   * The bin on an act the patient is booked for asks first, because the save will settle that booking too —
   * cancelling a visit this act was the only reason for, and dropping the act from one that carries others.
   * Asked at the press rather than at the save: the row is gone from the form immediately and cannot be
   * re-added, so that press IS the decision.
   */
  const [pendingRemoval, setPendingRemoval] = useState<{ index: number; label: string } | null>(null)

  /*
   * Put the act « Modifier » was pressed on in front of the reader. Deferred a frame because the dialog's
   * content mounts in the same tick `open` flips, so `scrollIntoView` in the effect body finds an element
   * with no scrollport above it.
   */
  const lineRefs = useRef(new Map<string, HTMLDivElement | null>())
  useEffect(() => {
    if (!open || !focusItemId) return
    const frame = requestAnimationFrame(() => {
      lineRefs.current.get(focusItemId)?.scrollIntoView({ block: "center" })
    })
    return () => cancelAnimationFrame(frame)
    // `lines` so the scroll happens once the acts have been hydrated, not against an empty form.
  }, [open, focusItemId, lines])

  const requestRemoveLine = (index: number) => {
    const line = lines[index]
    const plan = line.id ? removalPlans.get(line.id) : undefined
    if (!plan || !plan.removable || !plan.booking) {
      removeLine(index)
      return
    }
    const when = formatDateTime(plan.booking.at)
    setPendingRemoval({
      index,
      label:
        plan.booking.sharedWith > 0
          ? `Retiré du RDV du ${when}, qui reste prévu`
          : `RDV du ${when} annulé`,
    })
  }

  /**
   * The fee a row should show after being re-pointed at a new act.
   *
   * A fee the dentist typed is theirs and survives every later pick. Otherwise the fee follows the act — which
   * is the whole fix: the previous act's price is simply wrong for the act now named, and leaving it there is
   * how « Détartrage » ended up at the couronne's fee.
   *
   * A new act with no default clears the field rather than keeping the old number: an empty box asks for the
   * price, whereas a stale one silently asserts a wrong one. (Harmless server-side — for a CNAM-linked line
   * `TreatmentPlanItemPricing` fills a blank cost from the act's own default.)
   */
  // G4: the same per-tooth rule as the odontogram seed — repricedCost is shared with the page's editor.
  const repricedFor = (line: LineRow, pt: ProcedureTypeDto | undefined): string => repricedCost(line, pt)

  /**
   * The catalogue act a typed designation names, when it names one — accent- and case-insensitively, on the
   * whole trimmed string, so « implant dentaire » finds « Implant dentaire » and « implant » finds nothing
   * (a prefix match would offer the wrong one of two similarly-named acts).
   *
   * Null for a row already linked to a procedure, and for a genuinely bespoke designation.
   */
  const catalogueMatchFor = useCallback(
    (line: LineRow): ProcedureTypeDto | null => {
      if (line.procedureTypeId) return null
      const typed = fold(line.designationFr)
      if (typed.length < 3) return null
      return procedureTypes.find((pt) => fold(pt.name) === typed) ?? null
    },
    [procedureTypes],
  )

  // The procedure is the ONLY catalog a devis line comes from now, and its `procedureTypeId` IS
  // kept. Snapshotting only the name (as this did) meant booking the act could not preselect the procedure,
  // so a plan-scheduled appointment got no procedure type, no colour and no default duration.
  const selectProcedureType = (index: number, pt: ProcedureTypeDto) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== index) return l
        /*
         * ⚠️ **Changing the act is not the same gesture as correcting its name, and conflating them is what
         * the client reported.** A line loaded from an existing devis arrives `costTouched` + `stepsTouched`
         * — rightly: a stored fee is the number agreed with the patient and a stored protocol is somebody's
         * decision, so re-picking the *same* act to fix a typo must leave both alone. But swapping the act
         * for a **different** one makes that fee and that protocol the *previous* act's, and keeping them is
         * how « Détartrage » sat at the couronne's fee with the couronne's three séances under it.
         *
         * ⚠️ The séances only follow when **nothing has been recorded** on them: `SetSteps` refuses dropping
         * a séance already carried out, so re-proposing the catalogue's list over a part-done act would make
         * the save fail outright.
         */
        const swapped = (l.procedureTypeId ?? null) !== pt.id
        const stepsAreRecorded = (l.steps ?? []).some((st) => st.done)
        const follows = swapped && !stepsAreRecorded
        const base: LineRow = follows ? { ...l, costTouched: false, stepsTouched: false } : l
        return {
          ...base,
          procedureTypeId: pt.id,
          designationFr: pt.name,
          plannedCost: repricedFor(base, pt),
          // The act's protocol, proposed — unless the dentist has already edited this row's séances.
          ...(base.stepsTouched ? {} : { steps: proposedStepsFor(pt) }),
        }
      }),
    )
    setPickerOpenIndex(null)
  }

  /*
   * "Detach from the catalogue" makes the line pure free text, so it drops the procedure link too — and with
   * it the protocol, which belonged to that procedure. A hand-typed line the dentist has already cut into
   * séances keeps them (`stepsTouched`): those are their own work, not the catalogue's.
   */
  const detachAct = (index: number) =>
    setLines((prev) =>
      prev.map((l, i) =>
        i === index
          ? { ...l, procedureTypeId: null, ...(l.stepsTouched ? {} : { steps: undefined }) }
          : l,
      ),
    )

  /** Tick or untick one proposed séance. Marks the row touched, so a later act change leaves it alone. */
  const toggleStepRow = (lineIndex: number, stepIndex: number) =>
    setLines((prev) =>
      prev.map((l, i) =>
        i === lineIndex
          ? {
              ...l,
              stepsTouched: true,
              steps: l.steps?.map((st, j) => (j === stepIndex ? { ...st, include: !st.include } : st)),
            }
          : l,
      ),
    )

  const updateStepRow = (lineIndex: number, stepIndex: number, patch: Partial<StepRow>) =>
    setLines((prev) =>
      prev.map((l, i) =>
        i === lineIndex
          ? {
              ...l,
              stepsTouched: true,
              steps: l.steps?.map((st, j) => (j === stepIndex ? { ...st, ...patch } : st)),
            }
          : l,
      ),
    )

  const addStepRow = (lineIndex: number) =>
    setLines((prev) =>
      prev.map((l, i) =>
        i === lineIndex
          ? {
              ...l,
              stepsTouched: true,
              steps: [...(l.steps ?? []), { id: null, label: "", duration: "", interval: "", include: true }],
            }
          : l,
      ),
    )

  const removeStepRow = (lineIndex: number, stepIndex: number) =>
    setLines((prev) =>
      prev.map((l, i) =>
        i === lineIndex
          ? { ...l, stepsTouched: true, steps: l.steps?.filter((_, j) => j !== stepIndex) }
          : l,
      ),
    )

  /** Puts an act's séances back to its procedure's protocol — the way out of any edit. */
  const resetStepRows = (lineIndex: number) =>
    setLines((prev) =>
      prev.map((l, i) =>
        i === lineIndex
          ? {
              ...l,
              stepsTouched: false,
              steps: proposedStepsFor(procedureTypes.find((pt) => pt.id === l.procedureTypeId)),
            }
          : l,
      ),
    )

  /** Take one of the diagnosis' other treatments. Reprices unless the dentist has typed a fee themselves. */
  const applyCandidate = (index: number, candidate: SeedCandidate) => {
    const line = lines[index]
    const cost = seedCost(candidate, line.toothNumbers.length)
    // Same rule as `selectProcedureType`: a chip that swaps the act reprices and re-proposes the séances,
    // one that re-picks the act already chosen leaves both alone. It used to reprice and never touch the
    // protocol at all, so swapping a one-séance act for a six-séance one left the line with no protocol.
    const swapped = (line.procedureTypeId ?? null) !== candidate.procedureTypeId
    const stepsAreRecorded = (line.steps ?? []).some((st) => st.done)
    const follows = swapped && !stepsAreRecorded
    const pt = procedureTypes.find((p) => p.id === candidate.procedureTypeId)
    updateLine(index, {
      procedureTypeId: candidate.procedureTypeId,
      designationFr: candidate.name,
      ...(follows ? { costTouched: false, stepsTouched: false, steps: proposedStepsFor(pt) } : {}),
      ...((follows || !line.costTouched) && cost != null ? { plannedCost: formatAmount(cost) } : {}),
    })
  }

  /**
   * One line per tooth, from a line carrying several.
   *
   * ⚠️ A grouped line is planned, booked and marked réalisé as a unit, and two teeth in opposite quadrants are
   * very often two sessions — so this is the escape hatch grouping needs, not a nicety. The fee is **divided**
   * for an act priced per tooth (the grouped line's cost was `unit × teeth`) and **kept whole** otherwise, which
   * is the same rule that built the line: a session fee does not shrink because the work was split in two.
   */
  const splitLine = (index: number) => {
    setLines((prev) => {
      const line = prev[index]
      if (line.toothNumbers.length < 2) return prev
      const procedure = procedureTypes.find((pt) => pt.id === line.procedureTypeId)
      const perTooth = procedure?.resultingCondition != null
      const total = parseAmountInput(line.plannedCost)
      const each =
        perTooth && Number.isFinite(total)
          ? formatAmount(Math.round((total / line.toothNumbers.length) * 1000) / 1000)
          : line.plannedCost
      const split = line.toothNumbers.map((tooth, position) => ({
        ...line,
        // A split line is a NEW act, never the one being edited — echoing one id on several rows would have the
        // server rewrite the same act N times and keep only the last.
        id: null,
        toothNumbers: [tooth],
        plannedCost: each,
        /*
         * ⚠️ **The protocol stays on the FIRST row only, and `{...line}` used to copy it onto every one.** So
         * the money was divided per tooth and the séances were multiplied by it: splitting a 3-step act across
         * four teeth quoted **twelve séances** for a bridge that takes three, each row claiming Préparation,
         * Empreinte and Scellement. And the catalogue actively invites the split — « Couronne / bridge (par
         * élément) », « Facette (par élément) » — so the button sits right beside a per-element act.
         *
         * A protocol describes the ACT, not each tooth. Keeping it on the first row and giving the rest a fresh
         * `id: null` step list means the dentist confirms the séances once, on the line that carries them, and
         * can still cut the others up by hand if this really is four separate courses of treatment.
         */
        steps:
          position === 0
            ? line.steps?.map((st) => ({ ...st, id: null }))
            : undefined,
        stepsTouched: position === 0 ? line.stepsTouched : false,
        diagnosisLabel: line.diagnosisCondition
          ? `${conditionStyle(line.diagnosisCondition).label} — dent ${tooth}`
          : line.diagnosisLabel,
      }))
      return [...prev.slice(0, index), ...split, ...prev.slice(index + 1)]
    })
  }

  const updateInstallment = (index: number, patch: Partial<InstallmentRow>) => {
    setInstallmentsTouched(true)
    setInstallments((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }
  const addInstallment = () => {
    setInstallmentsTouched(true)
    setInstallments((prev) => [
      ...prev,
      { id: null, dueDate: todayLocalIso(), amount: "", amountPaid: 0 },
    ])
  }
  const removeInstallment = (index: number) => {
    setInstallmentsTouched(true)
    setInstallments((prev) => prev.filter((_, i) => i !== index))
  }

  // What the patient owes: each fee minus the remise already granted on it (F2).
  const total = planLinesTotal(lines)

  /** « Répartir le solde sur N mois » — paid rows keep what they took, the rest is spread monthly (F10). */
  const [spreadMonths, setSpreadMonths] = useState("3")
  const spreadBalance = () => {
    const months = Number.parseInt(spreadMonths, 10)
    if (!Number.isFinite(months) || months < 1 || months > 60) {
      setError("Indiquez un nombre de mois entre 1 et 60.")
      return
    }
    const paid = installments
      .filter((r) => r.amountPaid > 0)
      .map((r) => ({ ...r, amount: formatAmount(r.amountPaid) }))
    const collected = paid.reduce((sum, r) => sum + r.amountPaid, 0)
    const remaining = Math.round((total - collected) * 1000) / 1000
    const rows: InstallmentRow[] = [...paid]
    if (remaining > 0) {
      const share = Math.floor((remaining * 1000) / months) / 1000
      const start = parseISO(todayLocalIso())
      for (let i = 0; i < months; i++) {
        const amount = i === months - 1 ? Math.round((remaining - share * (months - 1)) * 1000) / 1000 : share
        rows.push({ id: null, dueDate: format(addMonths(start, i), "yyyy-MM-dd"), amount: formatAmount(amount), amountPaid: 0 })
      }
    }
    setInstallmentsTouched(true)
    setInstallments(rows)
  }

  const installmentsSum = installments.reduce((sum, r) => {
    const amt = parseAmountInput(r.amount)
    return Number.isFinite(amt) ? sum + amt : sum
  }, 0)

  const installmentsMatch = installments.length === 0 || Math.abs(installmentsSum - total) < 0.0005

  /** The title the devis takes when none is typed. */
  const derivedTitle = useMemo(() => derivedPlanTitle(lines), [lines])
  /** The field's placeholder: what the page will CALL it (« Couronne + 1 acte »), never « Plan de traitement ». */
  const titlePlaceholder = useMemo(() => {
    const named = lines.filter((l) => l.designationFr.trim() !== "")
    return named.length > 0
      ? treatmentName({ items: named.map((l) => ({ designationFr: l.designationFr.trim(), toothNumbers: l.toothNumbers })) })
      : "Ex. Réhabilitation prothétique"
  }, [lines])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void save(false)
  }

  /** The whole save. Re-entered by « Créer quand même » on a possible duplicate, with that answer granted. */
  const save = async (allowDuplicatePatient: boolean) => {
    // AC-3.2: the first save after the app switched server is refused once; « Recharger » keeps the typing.
    if (carried.consumeSwitch()) {
      if (editingPlan) conflict.raise(carried.switchRefusal)
      else setError(carried.switchRefusal)
      return
    }
    // Pressing Enregistrer is the answer to « refaites votre modification ».
    setTakenOver([])
    // An empty field over a stored placeholder title saves that title unchanged — never a rename, and an
    // otherwise untouched form still answers « Aucune modification demandée ».
    const submittedTitle =
      title.trim() === "" && storedPlaceholderTitleRef.current ? storedPlaceholderTitleRef.current : title
    // ⚠️ `clearMessage`, never `setError(null)`: that one resets the consecutive-conflict counter, so a form
    // clearing its banner at the top of every submit can never reach a second 409 (`use-conflict.ts`).
    conflict.clearMessage()

    if (!isNewPatient && !patientId) {
      setError("Veuillez sélectionner un patient.")
      return
    }
    if (isNewPatient) {
      const invalid = newPatient.validate()
      if (invalid) {
        setError(invalid)
        return
      }
    }

    /*
     * ⚠️ An amendment is built by `buildAmendRequest` — the same builder the page's in-place price editor uses —
     * so both send every act with its id, every step with its id and `minDaysAfterPrevious`, the échéancier only
     * when edited, and the version this form's copy was read at (F3).
     */
    if (isAmending && editingPlan) {
      const built = buildAmendRequest(
        editingPlan,
        { lines, installments, installmentsTouched, title: submittedTitle, notes },
        hydratedVersionRef.current || editingPlan.version,
      )
      if (!built.ok) {
        setError(built.error)
        return
      }

      setLoading(true)
      try {
        const amended = await withRefund((refundMethod) =>
          treatmentPlansApi.amend(editingPlan.id, { ...built.value, refundMethod }),
        )
        // « Retour » on the rendu question: nothing was saved and the form stays as typed.
        if (amended === REFUND_DECLINED) return
        toast.success("Traitement modifié")
        onSuccess?.()
        onOpenChange(false)
      } catch (err) {
        // A non-conflict failure may still have moved the row; a real 409 is left alone, or the retry would
        // silently overwrite the colleague who caused it — « Recharger » on the banner is their door instead.
        if (!conflict.capture(err, "Échec de la modification du traitement.")) await resync()
      } finally {
        setLoading(false)
      }
      return
    }

    // The title is derived rather than demanded — it was once the sole required field.
    const effectiveTitle = submittedTitle.trim() || derivedTitle
    if (!effectiveTitle) {
      setError("Ajoutez au moins un acte, ou saisissez un titre.")
      return
    }
    const parsedLines = parsePlanLines(lines)
    if (!parsedLines.ok) {
      setError(parsedLines.error)
      return
    }
    const parsedInstallments = parsePlanInstallments(installments, total, true)
    if (!parsedInstallments.ok) {
      setError(parsedInstallments.error)
      return
    }

    setLoading(true)
    try {
      if (isEditing && editingPlan) {
        const payload: UpdateTreatmentPlanRequest = {
          title: effectiveTitle,
          notes: notes.trim() || null,
          items: parsedLines.value,
          installments: parsedInstallments.value,
        }
        await treatmentPlansApi.update(editingPlan.id, {
          ...payload,
          version: hydratedVersionRef.current || editingPlan.version,
        })
        toast.success("Traitement mis à jour")
      } else {
        // The patient last, once every check on the devis has passed — a refused devis must not leave a
        // patient behind. A retry books onto the one already created (`useInlineNewPatient`).
        let targetPatientId = patientId
        if (isNewPatient) {
          const created = await newPatient.ensureCreated(allowDuplicatePatient)
          if (created.kind === "duplicate") {
            setDuplicatePatientPrompt(created.message)
            return
          }
          if (created.kind === "failed") {
            setError(created.error)
            return
          }
          targetPatientId = created.id
        }
        const payload: CreateTreatmentPlanRequest = {
          patientId: targetPatientId,
          title: effectiveTitle,
          notes: notes.trim() || null,
          items: parsedLines.value,
          installments: parsedInstallments.value,
          doctorId: groupPractice && planDoctorId ? planDoctorId : undefined,
        }
        const created = await treatmentPlansApi.create(payload)
        // Names the number: the evidence the devis is already live.
        toast.success(created.number ? `Devis ${created.number} créé` : "Devis créé")
      }
      onSuccess?.()
      onOpenChange(false)
    } catch (err) {
      if (!conflict.capture(err, "Échec de l'enregistrement du traitement.")) await resync()
    } finally {
      setLoading(false)
    }
  }


  return (
    <>
    {/* Only the ROOT and « Annuler » route through the guard — the save path calls the raw prop (AC-23). */}
    <Dialog open={open} onOpenChange={guard.onOpenChange}>
      <DialogContent mobile="sheet" className="md:max-h-[90dvh] md:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {/* The same words the workspace uses — « Tout modifier » opens this. */}
            {isAmending ? "Tout modifier" : isEditing ? "Modifier le traitement" : "Nouveau traitement"}
          </DialogTitle>
          {/*
            Who it is for, as a fact — the patient is not a field here (a disabled input said the same thing and
            « Changer de patient » lives in the workspace's menu). A new devis is numbered on creation.
          */}
          <DialogDescription>
            {(presetPatientId || isEditing) && (
              <b className="text-foreground">{presetPatientName ?? editingPlan?.patientName ?? "Patient"}</b>
            )}
            {isAmending
              ? editingPlan?.number && <> · Devis n° {editingPlan.number}</>
              : !isEditing && <>{presetPatientId ? " · " : ""}Numéroté dès sa création</>}
          </DialogDescription>
        </DialogHeader>

        {/*
          ⚠️ The one thing that used to be REFUSED and is now merely stated. A devis already bridged to a note
          d'honoraires can be corrected — the owner's call, « le médecin doit pouvoir tout corriger » — but the
          note was raised from the old total and does not follow, so the pair diverges the moment this is saved.
          Refusing the edit asked a dentist to reverse a numbered fiscal document in order to fix a plan; saying
          so here puts the fact where the decision is made, and names the correction.

          It is `role="status"`, not `alert`: nothing has gone wrong and nothing is being refused.
        */}
        {isAmending && editingPlan?.linkedInvoiceNumber && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-wash p-3"
          >
            <ReceiptText className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink" aria-hidden="true" />
            <p className="text-xs text-warning-ink">
              <b>Facturé sur la note {editingPlan.linkedInvoiceNumber}</b> · la note ne suit pas : avoir si le
              montant change
            </p>
          </div>
        )}

        {/* The form owns the remaining height so `DialogBody` scrolls and the footer stays on screen (AC-21). */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4">
          <DialogBody className="space-y-4">
          {/*
            ⚠️ **The « Recharger » that makes a 409 recoverable.** `resync` re-reads the plan and updates the
            version the form saves with — and the user's own input is deliberately left untouched, so they
            re-read what they typed and press Enregistrer again rather than losing it. Without this the banner
            said « rechargez » with no control to do it, which is half a fix.
          */}
          <FormErrorBanner
            message={error}
            action={
              conflict.isConflict
                ? {
                    label: "Recharger",
                    onClick: () => {
                      // Reconciled with the server's copy, never its version alone — that let the stale form
                      // overwrite the colleague on the next press (F3) — and never a re-hydration, which dropped
                      // every edit (`plan-form-merge.ts`).
                      if (!editingPlan) return
                      void treatmentPlansApi.get(editingPlan.id)
                        .then((row) => { reconcileWith(row); conflict.clearMessage() })
                        .catch(() => undefined)
                    },
                    disabled: loading,
                  }
                : undefined
            }
          />
          {takenOver.length > 0 && (
            <p role="status" className="rounded-md bg-warning-wash px-3 py-2 text-sm text-warning-ink">
              {takenOverSentence(takenOver)}
            </p>
          )}

          {/* One notice for the three picker reads: they load together, they fail together in practice, and three
              separate banners over one form would say the same thing three times. */}
          {pickersFailed && (
            <LoadFailureNotice
              message="Les listes de sélection n'ont pas pu être chargées."
              detail="Patients et actes peut-être incomplets."
              onRetry={() => {
                void loadPickers()
                catalogue.retry()
              }}
            />
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {!(presetPatientId || isEditing) && (
            <div className={cn("space-y-1.5", isNewPatient && "sm:col-span-2")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {isNewPatient ? (
                  <p className="text-sm font-medium">
                    Patient <span className="text-destructive">*</span>
                  </p>
                ) : (
                  <Label htmlFor="patient">
                    Patient <span className="text-destructive">*</span>
                  </Label>
                )}
                {/* Locked once the patient is created: switching back would orphan a real record. */}
                <ModeSegmented
                  ariaLabel="Type de patient"
                  size="sm"
                  disabled={newPatient.alreadyCreated || loading}
                  value={isNewPatient ? "new" : "existing"}
                  onChange={(mode) => {
                    const isNew = mode === "new"
                    setIsNewPatient(isNew)
                    if (isNew) setPatientId("")
                    else newPatient.clearFields()
                  }}
                  options={[
                    { value: "existing", label: "Patient existant" },
                    { value: "new", label: "Nouveau patient" },
                  ]}
                />
              </div>
              {isNewPatient ? (
                <NewPatientFields patient={newPatient} idPrefix="plan-" savedWhat="le devis" disabled={loading} />
              ) : (
                <Select value={patientId} onValueChange={setPatientId} disabled={loading}>
                  <SelectTrigger id="patient">
                    <SelectValue placeholder="Sélectionner un patient" />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.firstName} {p.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            )}
            <div className={cn("space-y-1.5", (presetPatientId || isEditing || isNewPatient) && "sm:col-span-2")}>
              <Label htmlFor="title">
                Titre
              </Label>
              <Input
                id="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={titlePlaceholder}
                disabled={loading}
              />
            </div>
            {/* Cabinet de groupe A6 — a devis typed at the desk is credited to the dentist named here. */}
            {!isEditing && groupPractice && (
              <PractitionerSelect
                id="plan-doctor"
                label="Praticien"
                value={planDoctorId}
                onChange={setPlanDoctorChoice}
                allDoctors={allDoctors}
                disabled={loading}
              />
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes"
              rows={2}
              disabled={loading}
            />
          </div>

          {/* Act lines */}
          <div className="space-y-2">
            <Label>Actes</Label>
            <div className="space-y-3">
              {lines.map((line, index) => {
                // Every field of an existing act is editable in amend mode — the endpoint now takes in-place
                // edits, and a réalisé or booked act is precisely the one whose price cannot be corrected any
                // other way, since it refuses removal. Only *removal* is still gated (`removalBlocked`).
                const removalBlocked = removalBlockerFor(line.id)
                const focused = !!line.id && line.id === focusItemId
                return (
                <div
                  key={index}
                  ref={(el) => {
                    if (line.id) lineRefs.current.set(line.id, el)
                  }}
                  className={cn(
                    "rounded-lg border p-3 space-y-2",
                    // A ring rather than a colour: the line is not in a state, it is the one being pointed at.
                    focused && "ring-2 ring-primary/40",
                  )}
                >
                  {/*
                    ⚠️ **`min-w-0` on both flex children, or « Supprimer l'acte » leaves the screen.** A flex
                    item's `min-width` is `auto`, and an `<Input>`'s intrinsic width comes from its placeholder
                    — « Désignation de l'acte (ou choisir au catalogue) » — so the column refused to shrink
                    below ~316 px inside a 215 px box and pushed the row 62 px past the dialog's scrollport.
                    Measured at 320 px: the delete button's right edge at **343** against a port ending at
                    **296**, i.e. the only way to remove a line was a sideways drag nobody tries (§ 0/§ 11).
                    The magnifier beside the field went the same way. Releasing the floor lets the field
                    truncate its own placeholder, which is what it is for.
                  */}
                  <div className="flex min-w-0 items-start gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <Input
                          className="min-w-0"
                          value={line.designationFr}
                          onChange={(e) => updateLine(index, { designationFr: e.target.value })}
                          placeholder="Désignation de l'acte (ou choisir au catalogue)"
                          disabled={loading}
                        />
                        {/*
                          ⚠️ **Typing an act's name instead of picking it silently opts out of the entire
                          feature.** The field is labelled « ou choisir au catalogue » so free text is a
                          first-class option, and the magnifier beside it is icon-only — but a typed line carries
                          no `procedureTypeId`, and `TreatmentPlanItemPricing` resolves by that id alone (« les
                          lignes en texte libre ne sont pas touchées »), `TreatmentPlanStepProtocol` needs it to
                          find a protocol, and the séances panel had nothing to render. So a dentist who types
                          « Implant dentaire » gets a one-line devis at whatever price they typed, with no
                          protocol and no fee prefill, and nothing tells them the six researched séances exist.
                          The two paths look equivalent on screen. This offers the match rather than applying
                          it — the typed name may deliberately be a bespoke act.
                        */}
                        {catalogueMatchFor(line) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9 shrink-0 gap-1 border-dashed px-2 text-2xs text-primary"
                            disabled={loading}
                            onClick={() => selectProcedureType(index, catalogueMatchFor(line)!)}
                            title={`Utiliser ${quoteFr(catalogueMatchFor(line)!.name)} du catalogue`}
                          >
                            <Check className="h-3.5 w-3.5" />
                            Utiliser le catalogue
                          </Button>
                        )}
                        <Popover
                          open={pickerOpenIndex === index}
                          onOpenChange={(o) => setPickerOpenIndex(o ? index : null)}
                          modal
                        >
                          <PopoverTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-9 px-3 shrink-0"
                              disabled={loading}
                              title="Choisir un acte du catalogue"
                            >
                              <Search className="h-4 w-4" />
                              <span className="sr-only">Choisir un acte du catalogue</span>
                            </Button>
                          </PopoverTrigger>
                          {/*
                            The same list the booking dialog offers — grouped by discipline, with the act's
                            own colour and, crucially, **how many séances it takes**. It was a flat run of the
                            whole catalogue carrying a name and a price, so « Implant dentaire » sat between
                            « Greffe osseuse » and « Contention » with nothing saying that picking it proposes
                            six visits; the dentist learned that after the pick, which is the wrong order on a
                            document a patient signs. `groupProceduresByCategory` is shared with that picker
                            and the fiche's, so the three cannot disagree about where an act lives.

                            ⚠️ The price is shown here and the duration there, deliberately: a devis is about
                            money and a booking is about the diary.
                          */}
                          <PopoverContent
                            className="p-0 w-[min(22rem,calc(100vw-2rem))]"
                            align="end"
                          >
                            <Command>
                              <CommandInput placeholder="Rechercher un acte…" />
                              <CommandList>
                                <CommandEmpty>Aucun acte trouvé.</CommandEmpty>
                                {procedureGroups.map(({ label, items }) => (
                                  <CommandGroup key={label} heading={label}>
                                    {items.map((pt) => (
                                      <CommandItem
                                        key={pt.id}
                                        /* cmdk matches on `value` alone, so the discipline goes in it too —
                                           « endo » has to reach « Traitement de canal ». */
                                        value={pt.category ? `${pt.name} ${pt.category}` : pt.name}
                                        onSelect={() => selectProcedureType(index, pt)}
                                        className="coarse:py-3"
                                      >
                                        <span
                                          className="me-2 size-3 shrink-0 rounded-full"
                                          style={{ backgroundColor: pt.colorHex }}
                                          aria-hidden
                                        />
                                        <span className="min-w-0 flex-1">
                                          <span className="block truncate text-sm font-medium">{pt.name}</span>
                                          {pt.defaultCost != null && pt.defaultCost > 0 && (
                                            <span className="block text-xs text-muted-foreground">
                                              {formatDT(pt.defaultCost)}
                                            </span>
                                          )}
                                        </span>
                                        {(pt.defaultSteps?.length ?? 0) > 1 && (
                                          <span className="ms-2 shrink-0 rounded-full bg-primary/10 px-1.5 text-2xs font-medium text-primary">
                                            {pt.defaultSteps!.length} séances
                                          </span>
                                        )}
                                      </CommandItem>
                                    ))}
                                  </CommandGroup>
                                ))}
                              </CommandList>
                            </Command>
                          </PopoverContent>
                        </Popover>
                      </div>

                      {/* The diagnosis that motivated this line — context, not content. It used to BE the
                          designation, so the devis billed « Carie — dent 15 » as an act. Now the field opens
                          empty for a pathology and this says what to treat. */}
                      {line.diagnosisLabel && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <span className="text-xs text-muted-foreground">Diagnostic :</span>
                          <span
                            className={cn(
                              "rounded border px-1.5 py-0.5 text-xs font-medium",
                              conditionStyle(line.diagnosisCondition ?? "").box,
                            )}
                          >
                            {line.diagnosisLabel}
                          </span>
                        </div>
                      )}

                      {/* The acts that treat it, least invasive first — the answer to « et on fait quoi ? »,
                          which the odontogram could not give at all for a pathology. One tap fills the line.
                          Nothing is auto-applied when several share the first rank: choosing between a simple
                          and a surgical extraction is a judgement about access, not a tie to break. */}
                      {(line.candidates?.length ?? 0) > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="shrink-0 text-xs text-muted-foreground">Traitements proposés :</span>
                          {line.candidates!.map((candidate) => {
                            const chosen = candidate.procedureTypeId === line.procedureTypeId
                            const cost = seedCost(candidate, line.toothNumbers.length)
                            return (
                              <Button
                                key={candidate.procedureTypeId}
                                type="button"
                                variant={chosen ? "default" : "outline"}
                                size="sm"
                                /* ⚠️ All four of these, and `max-w-full` is the one that actually does it.
                                   `buttonVariants` is `whitespace-nowrap shrink-0`, so « Extraction chirurgicale
                                   (sagesse / dent incluse) 400,000 DT » measured ~400 px and became the act
                                   block's min-content width: at 320 px the line could not shrink below it and the
                                   dialog's own scroller took 160 px of sideways travel, clipping every chip.
                                   `whitespace-normal` alone still left the chip at its max-content width (348 px)
                                   because nothing bounded it — the cap is what makes the label break. An act's
                                   name is the control's name, so it wraps rather than truncates (§ 10.1). */
                                className="h-auto min-h-7 max-w-full flex-wrap gap-x-1.5 gap-y-0 whitespace-normal py-1 text-left text-xs coarse:min-h-11"
                                aria-pressed={chosen}
                                disabled={loading}
                                onClick={() => applyCandidate(index, candidate)}
                              >
                                {candidate.name}
                                {cost != null && (
                                  <span className={cn("tabular-nums", chosen ? "opacity-80" : "text-muted-foreground")}>
                                    {formatDT(cost)}
                                  </span>
                                )}
                              </Button>
                            )
                          })}
                        </div>
                      )}

                      {/*
                        The procedure the line is performed as, and the only « détacher du catalogue » control.
                        The act's name is shown ONCE: the chip repeats it only when the typed désignation differs
                        from the catalogue act it is linked to.
                      */}
                      {line.procedureTypeId && (() => {
                        const linked = procedureTypes.find((pt) => pt.id === line.procedureTypeId)
                        const same = linked ? fold(linked.name) === fold(line.designationFr) : false
                        return (
                          <Badge variant="secondary" className="gap-1 text-xs">
                            {same ? "Acte du catalogue" : (linked?.name ?? "Acte du catalogue")}
                            <button
                              type="button"
                              onClick={() => detachAct(index)}
                              className="touch-target ms-1 rounded-full hover:text-destructive"
                              aria-label="Détacher du catalogue"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        )
                      })()}
                      {removalBlocked && (
                        <p className="text-xs text-muted-foreground">{removalBlocked}</p>
                      )}

                      {/* Grouping is the default because two caries are one decision; splitting is one tap
                          because two caries in opposite quadrants are two appointments — a grouped line is
                          booked and marked réalisé as a unit. `basis-full` so it takes its own row rather than
                          sitting beside the catalogue badge, where the two read as one control. */}
                      {line.toothNumbers.length > 1 && (
                        // A wrapper, not `basis-full`: the parent is a `space-y-*` block, so the flex basis did
                        // nothing and the link sat beside the catalogue badge where the two read as one control.
                        <div>
                          <button
                            type="button"
                            onClick={() => splitLine(index)}
                            disabled={loading}
                            className="touch-target text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
                          >
                            Séparer par dent — {line.toothNumbers.length} actes distincts
                          </button>
                        </div>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => requestRemoveLine(index)}
                      disabled={loading || lines.length === 1 || !!removalBlocked}
                      aria-label="Supprimer l'acte"
                      title={removalBlocked ?? "Supprimer l'acte"}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {/* The teeth button wraps its list (« Dents : 14, 15, 16, 17 ») rather than overflowing the card. */}
                    <div className="min-w-0 max-w-full [&_button]:h-auto [&_button]:min-h-9 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:text-start">
                      <ToothMultiSelect
                        value={line.toothNumbers}
                        onChange={(teeth) => updateLineTeeth(index, teeth)}
                        disabled={loading}
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor={`plan-line-cost-${index}`} className="text-xs font-normal text-muted-foreground">
                        Prix (DT)
                      </Label>
                      {/* `text` + `inputMode="decimal"`, never `type="number"` (J8): a number input refuses the
                          comma this product prints with, and a rejected keystroke returns an EMPTY value — so an
                          act looked priced and the devis planned 0 for it. The keypad still appears. */}
                      <Input
                        id={`plan-line-cost-${index}`}
                        type="text"
                        inputMode="decimal"
                        value={line.plannedCost}
                        // Typing a fee claims it: from here on it is the dentist's number and no later
                        // catalogue pick overwrites it.
                        onChange={(e) => updateLine(index, { plannedCost: e.target.value, costTouched: true })}
                        className="w-32"
                        disabled={loading}
                      />
                      {(line.discount ?? 0) > 0 && (
                        <span className="text-xs text-muted-foreground">remise −{formatDT(line.discount)}</span>
                      )}
                    </div>
                  </div>
                </div>
                )
              })}
            </div>
            <Button type="button" variant="outline" size="sm" onClick={addLine} disabled={loading} className="gap-2">
              <Plus className="h-4 w-4" /> Ajouter un acte
            </Button>
          </div>

          <div className="flex justify-end text-sm">
            <span className="text-muted-foreground">Prix du traitement :&nbsp;</span>
            <span className="font-semibold">{formatDT(total)}</span>
          </div>

          {/*
            « Séances » — what each act will be carried out over, shown before the devis is accepted so the
            dentist confirms them rather than discovering them afterwards.

            ⚠️ Every named act appears, including the ones the catalogue does not cut up: a protocol-less act
            gets « + Découper en séances » rather than being absent, because absence read as « this act has no
            steps » when the truth was « you cannot set them here ». An act left as one séance costs one grey
            line, so the panel still does not become a step everyone clicks past.

            ⚠️ The séances carry **no money** — the act's fee is the act's, whatever it is split into — and the
            panel says so, because a list of five lines under a 1 000 DT act invites exactly the opposite
            reading.
          */}
          {stepProposals.length > 0 && (
            <div className="space-y-2 rounded-md border border-dashed bg-muted/20 p-3">
              {/* No caption: each act's own row below says how many séances it has. */}
              <Label className="text-sm">Séances</Label>

              {stepProposals.map(({ index, line }) => {
                const steps = line.steps ?? []
                const kept = steps.filter((st) => st.include).length
                const editing = editingStepsFor === index
                return (
                  <div key={index} className="rounded-md border bg-card p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      {/*
                        ⚠️ **`basis-full sm:flex-1`, never a bare `flex-1`** — § 10.1, and it was measured here
                        rather than assumed. `flex-1` is `flex: 1 1 0%`, so the name's hypothetical size is zero
                        and the row can never wrap: at 320 px it kept ~63 px beside the counter and the
                        « Modifier » button, and `[overflow-wrap:anywhere]` then broke « Prothèse amovible
                        (partielle / complète) » to **one word per line** — nine lines of a 160 px row. That is
                        `plan-act-row`'s own recorded defect, in a second place. With a real basis the name takes
                        its own line below `sm:` and the two controls wrap under it, so the label breaks at
                        spaces like ordinary prose.
                      */}
                      <span className="min-w-0 basis-full text-sm font-medium [overflow-wrap:anywhere] sm:basis-auto sm:flex-1">
                        {line.designationFr || "Acte sans nom"}
                      </span>
                      {steps.length > 0 ? (
                        <>
                          {/* ⚠️ « incluses » is visible: this counts the séances TICKED for the devis — a count in
                              words, never a bare fraction (N31). */}
                          <span className="shrink-0 text-2xs text-muted-foreground">
                            {kept} sur {steps.length} {kept > 1 ? "incluses" : "incluse"}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 shrink-0 text-xs coarse:h-11"
                            onClick={() => setEditingStepsFor(editing ? null : index)}
                          >
                            {editing ? "Terminer" : "Modifier"}
                          </Button>
                        </>
                      ) : (
                        <>
                          <span className="shrink-0 text-2xs text-muted-foreground">une séance</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 shrink-0 gap-1 text-xs text-primary coarse:h-11"
                            onClick={() => {
                              addStepRow(index)
                              setEditingStepsFor(index)
                            }}
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Découper en séances
                          </Button>
                        </>
                      )}
                    </div>

                    <ul className="mt-1.5 space-y-1">
                      {steps.map((step, stepIndex) => (
                        <li key={stepIndex} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {/* Grown, not overlaid: these sit in a stack and a 44 px pseudo-element would
                              overhang its neighbours and steal their taps (§ 2). */}
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={step.include}
                            aria-label={`Inclure la séance ${quoteFr(step.label || String(stepIndex + 1))}`}
                            // A réalisé séance cannot be dropped: the row holds the only link to the fiche
                            // that evidences it, and the aggregate refuses it. Disabled with the reason on the
                            // control rather than as a refusal after the save.
                            disabled={step.done}
                            onClick={() => !step.done && toggleStepRow(index, stepIndex)}
                            className={cn(
                              "flex size-9 flex-none items-center justify-center rounded-md coarse:size-11",
                              step.include ? "text-primary" : "text-muted-foreground",
                              step.done && "cursor-not-allowed opacity-60",
                            )}
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                "flex size-4 items-center justify-center rounded-[5px] border-[1.5px]",
                                step.include ? "border-primary bg-primary" : "border-border",
                              )}
                            >
                              {step.include && (
                                <Check className="size-2.5 text-primary-foreground" strokeWidth={4} />
                              )}
                            </span>
                          </button>

                          {editing ? (
                            <>
                              <Input
                                value={step.label}
                                onChange={(e) => updateStepRow(index, stepIndex, { label: e.target.value })}
                                placeholder="ex. : Empreinte"
                                aria-label={`Nom de la séance ${stepIndex + 1}`}
                                className="min-w-0 flex-1 md:text-sm"
                              />
                              <Input
                                value={step.duration}
                                onChange={(e) => updateStepRow(index, stepIndex, { duration: e.target.value })}
                                inputMode="numeric"
                                placeholder="30"
                                aria-label={`Durée de la séance ${stepIndex + 1}, en minutes`}
                                className="w-20 text-end font-mono tabular-nums md:text-sm"
                              />
                              {/* The interval — « après », not « pendant ». The first séance has none. */}
                              {stepIndex > 0 && (
                                <Input
                                  value={step.interval ?? ""}
                                  onChange={(e) =>
                                    updateStepRow(index, stepIndex, { interval: e.target.value })
                                  }
                                  inputMode="numeric"
                                  placeholder="7 j"
                                  aria-label={`Délai avant la séance ${stepIndex + 1}, en jours`}
                                  className="w-20 text-end font-mono tabular-nums md:text-sm"
                                />
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-9 shrink-0 text-muted-foreground coarse:size-11"
                                aria-label={`Supprimer la séance ${quoteFr(step.label || String(stepIndex + 1))}`}
                                disabled={step.done}
                                onClick={() => removeStepRow(index, stepIndex)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <span
                                className={cn(
                                  "min-w-0 flex-1 text-xs [overflow-wrap:anywhere]",
                                  step.include ? "text-foreground" : "text-muted-foreground line-through",
                                )}
                              >
                                {step.label || `Séance ${stepIndex + 1}`}
                              </span>
                              {/* Visible, not a `title`: a done séance cannot be unticked or removed. */}
                              {step.done && <span className="shrink-0 text-2xs font-medium text-success">faite</span>}
                              <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                                {step.duration ? `${step.duration} min` : "—"}
                              </span>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>

                    {editing && (
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1 text-xs coarse:h-11"
                          onClick={() => addStepRow(index)}
                        >
                          <Plus className="h-3.5 w-3.5" /> Ajouter une séance
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 text-xs text-muted-foreground coarse:h-11"
                          onClick={() => resetStepRows(index)}
                        >
                          Rétablir le protocole
                        </Button>
                      </div>
                    )}

                    {kept === 0 && (
                      <p className="mt-1.5 text-2xs text-muted-foreground" role="status">
                        <b className="text-foreground">Une seule séance</b>
                      </p>
                    )}
                  </div>
                )
              })}

              <p className="text-2xs text-muted-foreground">
                Les séances ne portent <b className="text-foreground">aucun prix</b>
              </p>
            </div>
          )}

          {/* Installments */}
          <div className="space-y-2">
            <Label>Échéancier</Label>
            <div className="space-y-2">
              {installments.length === 0 && (
                /*
                  ⚠️ **« facultatif » was true and misleading.** Leaving this empty does not mean « no
                  schedule »: the server writes ONE échéance for the full total dated at the creation instant,
                  so a 1 500 DT implant running six visits over months is recorded as payable the day the devis
                  is signed. The consequence is stated, with the one-press way out beside it.

                  ⚠️ **It no longer says « qui apparaîtra en retard dès demain », and that sentence must not
                  come back.** It described the behaviour `InstallmentLateness` exists to have removed: an
                  auto-raised row is never compared against its own fabricated date, it renders as
                  « Solde à régler » with no date at all, and it goes red only once the work is finished and the
                  balance unpaid. Warning about a badge the product stopped showing teaches the dentist to
                  distrust a badge that now means something.
                */
                <div className="space-y-2 rounded-md border border-dashed p-2.5">
                  <p className="text-sm text-muted-foreground">
                    Sans échéancier : <b className="text-foreground">tout est dû en une fois</b>
                  </p>
                  {total > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1 text-xs coarse:h-11"
                      disabled={loading}
                      onClick={addInstallment}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Échelonner {formatDT(total)}
                    </Button>
                  )}
                </div>
              )}
              {installments.map((row, index) => {
                // AC-P2.6: an échéance that has collected cash is locked against deletion and against being
                // lowered — the user sees which rows and why *before* submitting, not as an API refusal.
                const collected = row.amountPaid > 0
                return (
                <div key={index} className="space-y-1">
                  {/*
                    ⚠️ **`flex-wrap` + a real `basis-*`, identical to `revise-installments-modal`'s row.** With
                    no wrap, a `flex-1` `type="date"` (~120 px intrinsic minimum) beside a `w-36` amount and a
                    40 px bin cannot reach its floor in the ~90 px left at 320 px, and the dialog scrolls
                    sideways. `min-w-0` on both, since `Input` does not shrink past its intrinsic width alone.
                  */}
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 flex-1 basis-40 space-y-1">
                      {index === 0 && <span className="text-xs text-muted-foreground">Échéance</span>}
                      <Input
                        type="date"
                        value={row.dueDate}
                        onChange={(e) => updateInstallment(index, { dueDate: e.target.value })}
                        disabled={loading}
                        aria-label="Date de l'échéance"
                      />
                    </div>
                    <div className="min-w-0 flex-1 basis-28 space-y-1 sm:max-w-36">
                      {index === 0 && <span className="text-xs text-muted-foreground">Montant (DT)</span>}
                      {/* Same conversion as « Prix » above (J8). The `min` it drops was never the real guard:
                          the server refuses an échéance below what it has already collected, and the locked-row
                          note above says so before submit. */}
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={row.amount}
                        onChange={(e) => updateInstallment(index, { amount: e.target.value })}
                        disabled={loading}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeInstallment(index)}
                      disabled={loading || collected}
                      aria-label="Supprimer l'échéance"
                      title={
                        collected
                          ? "Échéance déjà encaissée — elle ne peut pas être supprimée."
                          : "Supprimer l'échéance"
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  {collected && (
                    <p className="text-xs text-muted-foreground">
                      Déjà payé <b className="text-foreground">{formatDT(row.amountPaid)}</b> — montant minimum,
                      non supprimable
                    </p>
                  )}
                </div>
                )
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={addInstallment} disabled={loading} className="gap-2">
                <Plus className="h-4 w-4" /> Ajouter une échéance
              </Button>
              {total > 0 && (
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="spread-months" className="text-xs font-normal text-muted-foreground">
                    Répartir le solde sur
                  </Label>
                  <Input
                    id="spread-months"
                    type="text"
                    inputMode="numeric"
                    value={spreadMonths}
                    onChange={(e) => setSpreadMonths(e.target.value)}
                    className="w-16"
                    disabled={loading}
                  />
                  <span className="text-xs text-muted-foreground">mois</span>
                  <Button type="button" variant="outline" size="sm" onClick={spreadBalance} disabled={loading}>
                    Répartir
                  </Button>
                </div>
              )}
            </div>
            {installments.length > 0 && (
              <div className="flex justify-end text-xs">
                {/* Token, not `amber-600` + a `dark:` twin — same reasoning as `revise-installments-modal`:
                    `--warning-ink` is the amber step that stays legible at this size and follows the palette. */}
                <span className={installmentsMatch ? "text-muted-foreground" : "text-warning-ink"}>
                  Échéances <b>{formatDT(installmentsSum)}</b> · prix <b>{formatDT(total)}</b>
                  {!installmentsMatch && (isAmending && !installmentsTouched
                    ? " — le reste suivra le nouveau prix"
                    : " — la dernière sera ajustée")}
                </span>
              </div>
            )}
          </div>
          </DialogBody>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => guard.onOpenChange(false)} disabled={loading}>
              Annuler
            </Button>
            <Button type="submit" disabled={loading}>
              {loading
                ? "Enregistrement…"
                : isAmending
                  ? "Enregistrer"
                  : isEditing
                    ? "Enregistrer"
                    : "Créer le devis"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <DiscardChangesDialog guard={guard} />
    {refundDialog}
    <DuplicatePatientDialog
      message={duplicatePatientPrompt}
      patientName={newPatient.typedName}
      busy={loading}
      onDismiss={() => setDuplicatePatientPrompt(null)}
      onPickExisting={() => {
        setIsNewPatient(false)
        newPatient.clearFields()
      }}
      onCreateAnyway={() => {
        setDuplicatePatientPrompt(null)
        void save(true)
      }}
    />
    <AlertDialog
      open={pendingRemoval !== null}
      onOpenChange={(o) => !o && setPendingRemoval(null)}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Retirer cet acte du devis ?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <Consequences
              items={[
                <b key="rdv" className="text-foreground">{pendingRemoval?.label}</b>,
                <>Rien n&apos;est enregistré avant <b className="text-foreground">Enregistrer</b></>,
              ]}
            />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Garder l&apos;acte</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              if (pendingRemoval) removeLine(pendingRemoval.index)
              setPendingRemoval(null)
            }}
          >
            Retirer l&apos;acte
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  )
}
