"use client"

import type React from "react"
import { useCallback, useState, useEffect, useMemo, useRef } from "react"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { useConflict } from "@/lib/hooks/use-conflict"
import { useCarriedDraft } from "@/lib/hooks/use-carried-draft"
import { mergeSections, takenOverSentence } from "@/lib/forms/form-merge"
import {
  APPOINTMENT_SECTIONS,
  APPOINTMENT_SECTION_LABEL,
  appointmentSnapshot,
  type AppointmentSection,
} from "@/components/appointment-merge"
import { InitialsAvatar } from "@/components/ui/initials-avatar"
import { useDirtyGuard } from "@/lib/hooks/use-dirty-guard"
import { canRecordFiche, ficheHref } from "@/lib/visits/fiche-door"
import { DiscardChangesDialog } from "@/components/ui/discard-changes-dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { TimeField } from "@/components/ui/time-field"
import { format, parseISO } from "date-fns"
import { fr } from "date-fns/locale"
import { CalendarIcon, FileText, Save, Receipt, ChevronDown, Trash2, MoreHorizontal, CircleX, Loader2 } from "lucide-react"
import { cn, parseDurationToMinutes } from "@/lib/utils"
import {
  AppointmentRecap,
  BookingPromptFacts,
  bookingSlotLabel,
  formatDurationFr,
  type AppointmentRecapModel,
} from "@/components/appointment-recap"
import { appointmentsApi } from "@/lib/api/appointments"
import { useAddProcedureTypeToCache, useProcedureTypes } from "@/lib/hooks/use-catalogues"
import {
  AppointmentActsPicker, actLabelsOf, continuationToSelectedAct, hasInvalidAgreedCost, negotiatedTotalOf,
  presetToSelectedAct,
  protocolError,
  toProcedurePayloads,
  totalActsDuration,
  type PresetPlanAct,
  type SelectedAct,
} from "@/components/appointment-acts-picker"
import { getErrorMessage, showErrorToast } from "@/lib/errors"
import { formatAmount, formatDT, localDayIso, quoteFr, todayLocalIso } from "@/lib/format"
import { toast } from "sonner"
import type { AppointmentDto, ContinuableActDto, ProcedureTypeDto, SeanceToCollectDto, TreatmentPlanDto } from "@/lib/api/types"
import { useMoneyVisibility } from "@/lib/money-visibility/money-visibility-context"
import { useSeanceCollection } from "@/components/visits/use-seance-collection"
import { ApiError } from "@/lib/api/client"
import type { PlanStepSuggestion } from "@/components/treatment-plans/plan-next-action"
import {
  usePatientPlanActs,
  resolveAttachedPlanId,
  materialiseTreatments,
  discardUnbookedTreatments,
} from "@/components/treatment-plans/use-patient-plan-acts"
import { DEFAULT_NEXT_LABEL, useContinuableActs } from "@/components/treatment-plans/continue-session-dialog"
import { ContinueTreatmentList, allPlanSuggestions } from "@/components/treatment-plans/plan-step-suggestion-notice"
import { useBookingPlanSteps } from "@/components/treatment-plans/use-booking-plan-steps"
import { planItemToPreset } from "@/components/treatment-plans/plan-next-action"
import { doctorsForPicker, useDoctors } from "@/lib/hooks/use-doctors"
import { useAppointmentOverlap } from "@/lib/hooks/use-appointment-overlap"
import { ApiErrorCode } from "@/lib/api/client"
import { specialtyLabel } from "@/lib/specialties"
import { PRACTITIONER_REQUIRED_MESSAGE, initialDoctorId, practitionerRequired } from "@/lib/appointments/practitioner"
import Link from "next/link"
import { MANUALLY_SETTABLE_STATUSES, admitsLateArrival, appointmentStatusLabel } from "@/components/appointment-labels"
import { LateArrivalChips } from "@/components/appointment-late-arrival-chips"
import { ArrivalButton, useArrivalAction } from "@/components/staff-chat/arrival-action"
import { PatientReplyPanel } from "@/components/visits/patient-reply-panel"
import { AppointmentLabOrders } from "@/components/lab-orders/appointment-lab-orders"

/**
 * Sentinel for "no practitioner" in the Radix Select, which cannot hold an empty-string value. Mapped to `""`
 * in state and sent to the API as an explicit `null`, which unassigns the practitioner.
 */
const UNASSIGNED_DOCTOR = "__unassigned__"

/** The offered visit lengths — see the create dialog, which asks the same « is this one of them? » question. */
const DURATION_PRESETS = [15, 30, 45, 60, 90, 120]

/**
 * The devis-derived half of a stored act row: what makes its price read-only 0 with the « Inclus dans le traitement » tag,
 * and what makes the « Étapes de cette séance » chips render.
 *
 * <p>Resolved through <b>the same builder the add paths use</b> — `presetToSelectedAct` over the preset the
 * devis read already produced — rather than re-derived here, because a second derivation of « what does a devis
 * act carry » is exactly how one surface keeps the guard and another loses it. Returns nothing for an act with
 * no plan link (the ordinary case) and nothing when the devis has not loaded yet, so an act stays merely
 * un-annotated rather than being silently re-priced.</p>
 */
function planFieldsFor(
  treatmentPlanItemId: string | null | undefined,
  planActs: readonly PresetPlanAct[],
  procedureTypes: ProcedureTypeDto[],
): Partial<SelectedAct> {
  if (!treatmentPlanItemId) return {}
  const preset = planActs.find((a) => a.planItemId === treatmentPlanItemId)
  if (!preset) return {}
  const resolved = presetToSelectedAct(preset, procedureTypes)
  return { billedOnPlan: resolved.billedOnPlan, stepOptions: resolved.stepOptions }
}

interface EditAppointmentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  appointment: AppointmentDto | null
  onSuccess?: () => void
}

/**
 * Which acts a séance holds, ignoring prices and ticked séances — see the picker's `onChange` below. A pending
 * continuation is keyed on its act: its name follows « Nom de la séance », which is not a change of acts.
 */
function actSetKey(acts: readonly SelectedAct[]): string {
  return [
    ...new Set(
      acts.map((a) =>
        a.pendingContinuation
          ? `suite:${a.pendingContinuation.actId}`
          : `${a.procedureTypeId ?? ""}:${a.treatmentPlanItemId ?? ""}:${a.fallbackName ?? ""}`,
      ),
    ),
  ]
    .sort()
    .join("|")
}

/** What the edit dialog hands the shell (`clinic-pc-copy` D23): the screen, and the copy it was opened against. */
interface CarriedAppointment {
  day: string | null
  startHour: string
  startMinute: string
  useEndTime: boolean
  endHour: string
  endMinute: string
  duration: string
  durationTouched: boolean
  status: string
  /** Optional: a form carried by an older build has none. */
  lateArrivalMinutes?: number | null
  doctorId: string
  acts: SelectedAct[]
  notes: string
  showNotes: boolean
  opened: AppointmentDto | null
}

export function EditAppointmentDialog({ open, onOpenChange, appointment, onSuccess }: EditAppointmentDialogProps) {
  // State for all appointment fields
  const [patientName, setPatientName] = useState("")
  const [date, setDate] = useState<Date | undefined>(new Date())
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>("")
  // `appointmentType` removed with the `Type: ` prefix (AC-P1.51) — the act is `procedureTypeId` alone.
  const [status, setStatus] = useState<string>("scheduled")
  /** H1: a visit still cancelled cannot be moved — only « Planifié » (a reactivation) unlocks its date. */
  const dateLocked = appointment?.status === "Cancelled" && status !== "scheduled"
  /**
   * The statut this form was hydrated with — the baseline the save compares against.
   *
   * ⚠️ Not cosmetic. `status` is a controlled Select seeded from the appointment, so a user who only moves the date
   * still leaves it holding « Absent » — and the payload used to re-post that verbatim, which made the server
   * re-mark a rescheduled no-show absent (and, worse, skip the double-booking guard, so the freed slot could be
   * given away twice). The statut is now sent **only when it actually changed**.
   */
  const [hydratedStatus, setHydratedStatus] = useState<string>("scheduled")
  /** « Retard », and the value the save compares it with — sent only when it changed, like the statut. */
  const [lateArrival, setLateArrival] = useState<number | null>(null)
  const [hydratedLateArrival, setHydratedLateArrival] = useState<number | null>(null)

  // Load doctors list
  const { allDoctors, currentUserDoctor, isLoading: loadingDoctors } = useDoctors()

  // Procedure type state
  // The tab's shared act catalogue — cached, so a reopened dialog no longer re-reads it.
  const catalogue = useProcedureTypes()
  const procedureTypes = catalogue.items
  const addProcedureTypeToCache = useAddProcedureTypeToCache()
  /** The acts of this séance — several are the normal case, not the exception. */
  const [selectedActs, setSelectedActs] = useState<SelectedAct[]>([])
  /**
   * Has the user set the duration by hand *during this editing session*? Until they do, it follows the sum of the
   * acts; afterwards it is left alone. Seeded true when the form hydrates, because a booked visit's stored
   * duration is already a decision someone made — re-deriving it from the acts on open would silently rewrite the
   * length of every appointment merely opened for a look.
   */
  const [durationTouched, setDurationTouched] = useState(true)
  const loadingProcedureTypes = catalogue.loading

  /**
   * The patient's outstanding devis acts, offered in the acts picker so a visit booked from the agenda can be
   * attached to a devis **afterwards**.
   *
   * ⚠️ This is the whole of gap #2. A plan link was settable only at creation, from the devis workspace — so a
   * dentist who books from the agenda (which is how anyone in a hurry books) had no route in, and an act that
   * turned out to need a second séance could not be brought onto a devis at all.
   *
   * ⚠️ `planIdByItem` exists because an appointment carries **one** `treatmentPlanId` while a patient may have
   * several live devis: the id has to be derived from whatever the user attached, and two devis in one séance
   * has to be refused *here*, in French, rather than reaching the server as a validation error.
   */
  // AC-P3.31 / C-4 — why the acte list is empty: « Aucun type d'acte disponible » on a failed read is a different fact.
  const procedureTypesError = catalogue.failed
    ? getErrorMessage(catalogue.error, "La liste des actes n'a pas pu être chargée.")
    : null

  // Time state
  const [startHour, setStartHour] = useState("09")
  const [startMinute, setStartMinute] = useState("00")
  const [useEndTime, setUseEndTime] = useState(false)
  const [endHour, setEndHour] = useState("10")
  const [endMinute, setEndMinute] = useState("00")
  const [duration, setDuration] = useState("30")

  const [notes, setNotes] = useState("")
  /**
   * Is « Notes et options » open? Opened on hydration when the visit **has** notes — folding away a note somebody
   * wrote would hide it from the person who opened the visit to read it, which is the opposite of the point.
   */
  const [showNotes, setShowNotes] = useState(false)
  const [loading, setLoading] = useState(false)
  /**
   * The form's error state, which knows about 409s.
   *
   * <p>⚠️ Not a plain `useState` any more, and the difference is what a client hit in production on 2026-09-05:
   * a refused save wrote its sentence here and left the dialog with **no way out**. `source` is read once when
   * the dialog opens and never again, so every further click re-sent the same version and was refused
   * identically — six times over eighty-one minutes, three of them on « Annuler le rendez-vous », before the
   * user gave up and reloaded the page. `useConflict` keeps the sentence on screen, distinguishes the conflict
   * so « Recharger » can be offered, and escalates the wording once reloading has already been tried.</p>
   */
  const conflict = useConflict()
  const { error, setError, clearMessage: clearBanner, reset: resetConflict } = conflict
  const [showCancelDialog, setShowCancelDialog] = useState(false)
  // « Libérer le créneau » (`patient-replies`): the motif the patient gave, sent with the ordinary cancel.
  const [releaseMotif, setReleaseMotif] = useState<string | null>(null)
  /**
   * « Supprimer (créé par erreur) » — deliberately NOT a second door to « Annulé ». A séance nobody ever booked
   * on purpose is not an absence, and `Cancelled` counts in the « taux d'absence », so tidying the agenda that
   * way is what makes a cabinet's own figures describe a month it did not have.
   */
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [showPastTimeConfirm, setShowPastTimeConfirm] = useState(false)
  // The server's out-of-hours reason while its confirm is open, or null. See create-appointment-dialog.
  const [outsideHoursPrompt, setOutsideHoursPrompt] = useState<string | null>(null)
  // Double-booking prompt — the collision is advisory, exactly like the out-of-hours one below.
  const [slotTakenPrompt, setSlotTakenPrompt] = useState<string | null>(null)
  /**
   * Overrides the user has already granted in this submit sequence.
   *
   * <p>Needed because the server checks the collision BEFORE the working hours, so a booking that is both
   * double-booked and out-of-hours prompts twice. Without carrying the first grant forward, confirming the overlap
   * and then confirming the hours would retry with `allowOverlap` lost and prompt for the overlap again — a loop.</p>
   */
  const grantedOverridesRef = useRef({ hours: false, overlap: false })

  /**
   * The appointment as the **server** has it, re-read each time this dialog opens.
   *
   * <p>⚠️ The `appointment` prop is a snapshot the page took when the row was clicked and **never refreshes**
   * (`app/appointments/page.tsx` sets `selectedAppointment` once), so the `Version` sent with the save could be
   * older than the stored row — at which point `SetExpectedVersion` refuses with a **409** and « Cet
   * enregistrement a été modifié par quelqu'un d'autre », on an appointment nobody else touched. The likeliest
   * writer is our own post-commit Google-Calendar push, which stamps `GoogleCalendarEventId` after the response
   * has already gone out, so the refetch that follows a save can land *before* it and cache a stale version.</p>
   *
   * <p>Falls back to the prop on a failed read: a snapshot is still better than a dialog that will not open, and
   * the save's own 409 remains the backstop.</p>
   */
  const [refreshed, setRefreshed] = useState<AppointmentDto | null>(null)
  const source = refreshed ?? appointment

  /*
   * « À encaisser » for THIS séance (`seance-au-fauteuil`): the dentist saved the fiche with « Payé » empty, so the
   * desk takes the money here. The row is the server's (the fiche's total, or the note's balance) — the same read
   * as « À clôturer »'s « À encaisser » tab, so the two cannot disagree. Hidden while « Mode discret » hides money.
   */
  const { moneyShown } = useMoneyVisibility()
  const [collectRow, setCollectRow] = useState<SeanceToCollectDto | null>(null)
  const collectDay = source?.appointmentDateTime ? localDayIso(source.appointmentDateTime) : ""
  const collectVisitId = source?.patientId ? source.id : null
  const loadCollectRow = useCallback(async () => {
    if (!open || !moneyShown || !collectVisitId || !collectDay) {
      setCollectRow(null)
      return
    }
    try {
      const rows = await appointmentsApi.toCollect(collectDay)
      setCollectRow(rows.find((row) => row.appointmentId === collectVisitId) ?? null)
    } catch {
      // No row rather than a wrong one: the line below falls back to what the visit itself says.
      setCollectRow(null)
    }
  }, [open, moneyShown, collectVisitId, collectDay])
  useEffect(() => {
    void loadCollectRow()
  }, [loadCollectRow])
  const collection = useSeanceCollection(() => {
    void loadCollectRow()
    onSuccess?.()
  })

  // ⚠️ Loaded through the SHARED hook, not an effect of its own. The create dialog needs the same three
  // derivations — the acts, which devis each belongs to, and the one to suggest — and a second copy of
  // `schedulablePlanItems` + `planItemToPreset` beside this one is the defect shape this repository produces
  // most: two call sites, one of which quietly stops agreeing with the rule.
  const {
    plans: patientPlans, planActs, planIdByItem, heldPlanActs, planIdByAnyItem,
    register: registerPlan, saveActTotal: saveTreatmentTotal,
  } = usePatientPlanActs(source?.patientId, open)
  // « + Ajouter une séance au traitement » under a treatment act's « Séances » — the treatment page's own window.
  const planSteps = useBookingPlanSteps(patientPlans, registerPlan)
  /**
   * The version the séances window's own save left on THIS visit, tied to the version it replaced.
   *
   * <p>⚠️ Removing a séance booked here makes the server rewrite this visit's rows (the booking is released),
   * which spends the token this form holds — the next « Enregistrer » was a 409 on a visit nobody else touched,
   * and « Recharger » then threw away every unsaved edit. So only the token is re-read, never the form. Keyed on
   * the version it replaced: any re-hydration (« Recharger », the open-time re-read) supersedes it.</p>
   */
  const [ownWriteVersion, setOwnWriteVersion] = useState<{ from: number; to: number } | null>(null)
  const versionToSend = (a: AppointmentDto) =>
    ownWriteVersion && ownWriteVersion.from === a.version ? ownWriteVersion.to : a.version
  const planStepsOnEdit = planSteps.onEditPlanSteps
  const onEditPlanSteps = planStepsOnEdit
    ? async (treatmentPlanItemId: string) => {
        const steps = await planStepsOnEdit(treatmentPlanItemId)
        const current = source
        if (steps && current) {
          try {
            const fresh = await appointmentsApi.get(current.id)
            if (fresh.version !== current.version) setOwnWriteVersion({ from: current.version, to: fresh.version })
          } catch {
            /* the save's own 409 and « Recharger » remain the backstop */
          }
        }
        return steps
      }
    : undefined

  /**
   * The treatments this dialog has already created, keyed on the catalogue act — see
   * {@link materialiseTreatments}. `performUpdate` re-runs on every confirmation the server asks for
   * (slot taken, out of hours), so without this one « enregistrer quand même » leaves two identical treatments.
   */
  const createdPlansRef = useRef<Map<string, TreatmentPlanDto>>(new Map())
  /** True once the update carrying those plans is saved — a close before that undoes them (E4). */
  const visitSavedRef = useRef(false)

  /**
   * « Ce patient a un traitement en cours » — the same reminder the create dialog gives, for the case the client
   * described: a séance booked as a one-off that turns out to be part of a treatment. Opening the RDV is where
   * that is realised, so it is where the offer belongs.
   *
   * <p>⚠️ Withdrawn as soon as the visit carries any devis act — the question is answered — and once dismissed.</p>
   */
  const [suggestionDismissed, setSuggestionDismissed] = useState(false)
  const suggestions = useMemo(() => {
    if (!source?.patientId) return null
    // A pending continuation already holds the one treatment this visit can carry — as on create.
    if (selectedActs.some((a) => a.treatmentPlanItemId || a.pendingContinuation)) return null
    return allPlanSuggestions(patientPlans)
  }, [source?.patientId, selectedActs, patientPlans])

  /**
   * « La suite » of a séance already done — the create dialog's third door, here too (H11): a visit already in
   * the agenda can become the continuation of an earlier séance. Same row, same materialiser on save.
   */
  const continuable = useContinuableActs(source?.patientId, open)
  const continuationOffered = !!source?.patientId && !selectedActs.some((a) => a.treatmentPlanItemId)

  /** Any act of this séance is priced by a devis, so the visit itself is not what gets billed. */
  const carriedByDevis = useMemo(
    () => selectedActs.some((a) => a.billedOnPlan != null),
    [selectedActs],
  )

  /**
   * ⚠️ Takes the suggestion it was pressed on, never « the » suggestion: several treatments are listed now, and
   * reading a single one would attach the top row whichever button was pressed — a priced, plausible devis act
   * on the wrong treatment.
   */
  const acceptSuggestion = useCallback(
    (suggestion: PlanStepSuggestion) => {
      const preset = planItemToPreset(suggestion.plan, suggestion.item, (i) => i.procedureTypeId ?? undefined)
      // Appended and `durationTouched` untouched — a booked visit's length is already somebody's decision, which
      // is the same reason hydration starts that flag true.
      setSelectedActs((prev) => [...prev, presetToSelectedAct(preset, procedureTypes)])
    },
    [procedureTypes],
  )

  /**
   * « Continuer » on a past séance — the row goes on the visit at once, and nothing is written until the save.
   * Replaces, never appends: a visit carries ONE devis.
   */
  const addContinuation = (act: ContinuableActDto) => {
    setSelectedActs((prev) => {
      const row = continuationToSelectedAct(act, DEFAULT_NEXT_LABEL, null, procedureTypes)
      const at = prev.findIndex((a) => a.pendingContinuation)
      return at >= 0 ? prev.map((a, i) => (i === at ? row : a)) : [...prev, row]
    })
    setDurationTouched(false)
    toast.success("Séance ajoutée — son devis sera créé à l'enregistrement du RDV.")
  }

  /**
   * Back-fill the devis half of an already-hydrated act row once the patient's devis and the catalogue land.
   *
   * <p>⚠️ Hydration runs on open and deliberately does **not** re-run when other data arrives — a re-hydration
   * would clobber whatever the user has typed since. But `planActs` is an async read, so on the first pass
   * `planFieldsFor` has nothing to resolve against and every stored devis act would hydrate without
   * `billedOnPlan`: the price field editable, the « Inclus dans le traitement » tag absent, the séance strip gone. This
   * writes only those two derived fields and only where they are still missing, so it is idempotent and cannot
   * touch a price, a step or a name the user has changed.</p>
   */
  useEffect(() => {
    if (!open || heldPlanActs.length === 0 || procedureTypes.length === 0) return
    setSelectedActs((prev) => {
      let changed = false
      const next = prev.map((act) => {
        if (!act.treatmentPlanItemId || act.billedOnPlan) return act
        // `heldPlanActs`, never `planActs`: an act already recorded, or on a devis since closed, is not bookable
        // any more and is still this visit's act — resolved against the bookable ones it lost its locked price.
        const fields = planFieldsFor(act.treatmentPlanItemId, heldPlanActs, procedureTypes)
        if (!fields.billedOnPlan && !fields.stepOptions) return act
        changed = true
        return { ...act, ...fields }
      })
      return changed ? next : prev
    })
  }, [open, heldPlanActs, procedureTypes])


  useEffect(() => {
    if (!open || !appointment?.id) return
    let cancelled = false
    appointmentsApi
      .get(appointment.id)
      .then((fresh) => { if (!cancelled) setRefreshed(fresh) })
      .catch(() => { /* keep the prop — see above */ })
    return () => { cancelled = true }
  }, [open, appointment?.id])

  /**
   * « Signaler l'arrivée » here also writes THIS visit (it enters the salle d'attente and its statut may move), which
   * spends the version the form holds: the next « Enregistrer » was refused as « modifié par quelqu'un d'autre » —
   * 4 times at one cabinet, 2026-12-07 and 12-09. So the row is re-read and reconciled as on open: what only the
   * server changed is taken, the typing is kept, and the statut the arrival moved is never named as « quelqu'un
   * d'autre ». Dropped if the window has moved on, or it would hydrate the next visit.
   */
  const openVisitIdRef = useRef<string | null>(null)
  openVisitIdRef.current = open ? (appointment?.id ?? null) : null
  const rereadAfterArrival = useCallback(async () => {
    const id = openVisitIdRef.current
    if (!id) return
    try {
      const fresh = await appointmentsApi.get(id)
      if (openVisitIdRef.current !== id) return
      reconcileRef.current(fresh, ["status"])
      setRefreshed(fresh)
    } catch {
      /* the save's own 409 and « Recharger » remain the backstop */
    }
  }, [])
  const arrival = useArrivalAction(appointment, open, () => {}, rereadAfterArrival)
  /** Until the arrival and its re-read are done, a save would still carry the old version (QA F-1, 2026-12-09). */
  const arrivalInFlight = arrival.control?.sending === true

  /**
   * « Recharger » — the way out of a real conflict, and the only one this dialog had been missing.
   *
   * <p>Re-reads the row and lets the hydration effect run again (it depends on `refreshed?.version`), so the
   * form shows the server's current state and the user re-applies their change deliberately. That costs what
   * they had typed, which is exactly what the server's own sentence promises — « Rechargez pour voir la
   * version à jour, puis appliquez à nouveau votre modification » — and it is the only recovery that cannot
   * silently overwrite the colleague whose save caused the conflict.</p>
   *
   * <p>⚠️ Deliberately a BUTTON and never automatic on a 409. Refreshing the version behind the user's back
   * would turn their next click into precisely the lost update the token exists to stop — see
   * `use-fresh-version.ts`, which says the same thing about `resync`.</p>
   */
  const reloadFromServer = useCallback(async () => {
    if (!appointment?.id) return
    setLoading(true)
    try {
      // Reconciled HERE, not left to the effect: the effect only runs when the version moved, and a carried form
      // (AC-3.2) must be reconciled with the server it landed on even when nobody else wrote since.
      const fresh = await appointmentsApi.get(appointment.id)
      reconcileRef.current(fresh)
      setRefreshed(fresh)
      resetConflict()
    } catch {
      setError("Impossible de recharger ce rendez-vous. Vérifiez votre connexion.")
    } finally {
      setLoading(false)
    }
    /*
     * ⚠️ It deliberately does NOT call `onSuccess` — and calling it was a real defect, caught in the browser:
     * that is the parent's *saved* callback, and on this page it bumps `refreshKey`, which took the dialog down
     * with it. So « Recharger » closed the form and returned to the agenda — after a refusal, and looking
     * exactly like a save that had worked. Nothing succeeded here; the row was re-read, which is this dialog's
     * own business. The agenda behind refreshes on the realtime broadcast and again when the form closes.
     */
  }, [appointment?.id, resetConflict, setError])


  // Calculate duration from end time
  const calculatedDuration = useMemo(() => {
    if (useEndTime) {
      const startTotalMinutes = Number.parseInt(startHour) * 60 + Number.parseInt(startMinute)
      const endTotalMinutes = Number.parseInt(endHour) * 60 + Number.parseInt(endMinute)
      const diff = endTotalMinutes - startTotalMinutes
      return diff > 0 ? diff : 0
    }
    return Number.parseInt(duration)
  }, [useEndTime, startHour, startMinute, endHour, endMinute, duration])

  // « 1 h 10 » — the same words as the presets and the récapitulatif.
  const durationDisplay = formatDurationFr(calculatedDuration)

  /**
   * The statuses this appointment may move to, plus its current one so the Select always has a value for what
   * it is showing. Falls back to the manually-settable set only when the server did not send the field (an older
   * cached payload) — never to a client-side re-derivation of the rules.
   *
   * ⚠️ The fallback is `MANUALLY_SETTABLE_STATUSES`, not every status: « Séance passée » is written by the
   * progress job alone, so offering it here would let a user assert that a slot has ended when it has not.
   * The *current* status is still prepended below, so a visit already in it renders correctly.
   *
   * ⚠️ That filter used to guard **this branch only** — the one taken when the server sends nothing — while the
   * live branch below returned `allowedNextStatuses` verbatim, and the server projected it straight from the
   * domain's transition table, where « Séance passée » is legal from `Scheduled`, `Confirmed` and `InProgress`.
   * So the option the note above forbids was in the dropdown on essentially every open visit, and picking it
   * returned 200 having changed nothing. The server now sends the manually-settable set
   * (`Appointment.ManualNextStatusesFrom`) and refuses the status outright, so both branches agree. Deliberately
   * NOT re-filtered here: that would be the second, drifting copy of the rules this comment warns against.
   */
  const statusOptions = useMemo(() => {
    const current = source?.status
    const allowed = source?.allowedNextStatuses
    if (!allowed || allowed.length === 0) {
      return current && !MANUALLY_SETTABLE_STATUSES.includes(current as (typeof MANUALLY_SETTABLE_STATUSES)[number])
        ? [current, ...MANUALLY_SETTABLE_STATUSES]
        : [...MANUALLY_SETTABLE_STATUSES]
    }
    return current && !allowed.includes(current) ? [current, ...allowed] : allowed
  }, [source?.status, source?.allowedNextStatuses])

  // Advisory overlap warning (AC-3): excludes the appointment being edited; non-blocking.
  const { warning: overlapWarning, samePractitioner: overlapSamePractitioner } = useAppointmentOverlap({
    enabled: open,
    date,
    startHour,
    startMinute,
    durationMinutes: calculatedDuration,
    doctorId: selectedDoctorId || undefined,
    excludeAppointmentId: source?.id,
  })

  /** The acts' names, resolved exactly as `AppointmentActsPicker` resolves them — see the create dialog. */
  /**
   * The acts' names for the récapitulatif, from the picker's own shared resolver — so the pane cannot name an
   * act differently from the list the user is reading beside it, and a bridge booked across two steps is one
   * entry naming both (« Couronne / bridge — Préparation, Empreinte ») rather than the act's name twice.
   */
  const actNames = useMemo(
    () => actLabelsOf(selectedActs, procedureTypes),
    [selectedActs, procedureTypes],
  )

  const leadColorHex = useMemo(() => {
    const lead = selectedActs.find((a) => a.procedureTypeId)
    if (!lead) return null
    return procedureTypes.find((p) => p.id === lead.procedureTypeId)?.colorHex ?? null
  }, [selectedActs, procedureTypes])

  // The picker: the active roster plus this visit's own practitioner, even retired (I3).
  const doctors = useMemo(() => doctorsForPicker(allDoctors, selectedDoctorId), [allDoctors, selectedDoctorId])
  const activeDoctors = useMemo(() => allDoctors.filter((d) => d.isActive !== false), [allDoctors])
  // A patient RDV with no dentist is saved with the cabinet's only one: show and send that, derived so opening changes nothing.
  const effectiveDoctorId = selectedDoctorId || (source?.patientId ? initialDoctorId(activeDoctors) : "")
  // « Aucun praticien » stays for a « créneau occupé » (blocks every chair) and a cabinet with no dentist (D3).
  const offersUnassigned = !source?.patientId || !activeDoctors.some((d) => d.id)
  const selectedDoctorName = useMemo(
    () => allDoctors.find((d) => d.id === effectiveDoctorId)?.name ?? null,
    [allDoctors, effectiveDoctorId],
  )

  /** Everything the récapitulatif states, all of it derived from this form. See `appointment-recap.tsx`. */
  const recapModel: AppointmentRecapModel = {
    // A saved appointment with no `patientId` genuinely IS a « créneau occupé » — unlike the create form, where
    // an empty patient only means nobody has picked one yet.
    kind: source?.patientId ? "patient" : "busy",
    patientName: source?.patientId ? source.patientName : null,
    colorHex: leadColorHex,
    date,
    startHour,
    startMinute,
    durationMinutes: calculatedDuration,
    actNames,
    negotiatedTotal: negotiatedTotalOf(selectedActs, procedureTypes),
    doctorName: selectedDoctorName,
    doctorId: effectiveDoctorId || null,
    warning: overlapWarning
      ? { message: overlapWarning, samePractitioner: overlapSamePractitioner }
      : null,
  }

  // Build the appointment start Date from the current date + start time, or null if no date.
  const buildAppointmentDateTime = (): Date | null => {
    if (!date) return null
    const dt = new Date(date)
    dt.setHours(Number.parseInt(startHour), Number.parseInt(startMinute), 0, 0)
    return dt
  }

  /**
   * Editing the act list re-proposes the summed duration — but only once the user has actually touched the acts
   * (`durationTouched` starts true on hydration). Adding a second act to a 30-min visit should offer the room for
   * it; merely opening that visit should not silently relengthen it.
   */
  useEffect(() => {
    if (!open || durationTouched || useEndTime) return
    const total = totalActsDuration(selectedActs, procedureTypes)
    if (total > 0) setDuration(String(total))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedActs, procedureTypes, durationTouched, useEndTime])

  /*
   * The form, section by section, as it is loaded from a stored copy — on open, and when « Recharger » or the
   * open-time re-read takes a colleague's version (`lib/forms/form-merge.ts`). ONE loader per section, so opening a
   * visit and taking over a section cannot fill a field two different ways.
   */
  // The whole séance. Falls back to the lead-act scalar for a response that predates `procedures` (or a server that
  // has not been updated), so an older appointment still shows the act it was booked with instead of an empty list
  // that the next save would then persist.
  const actsOf = (appointment: AppointmentDto): SelectedAct[] =>
      appointment.procedures && appointment.procedures.length > 0
        ? appointment.procedures
            .slice()
            .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
            .map((p) => ({
              procedureTypeId: p.procedureTypeId ?? null,
              treatmentPlanItemId: p.treatmentPlanItemId ?? null,
              planLabel: p.treatmentPlanItemId ? "devis" : undefined,
              fallbackName: p.name ?? undefined,
              // A negotiated price hydrates as **typed**, so it is re-sent on save. Leaving it undefined would
              // show the catalogue tarif in the field and the next save — rescheduling, changing the note,
              // anything — would quietly restore every act to that tarif, since the list replaces the acts.
              agreedCost: p.agreedCost != null ? formatAmount(p.agreedCost) : undefined,
              // ⚠️ The step must hydrate for exactly the reason the price must: `SetProcedures` replaces the
              // whole list, so a save that omitted it would drop « c'est la séance du scellement » from a
              // booked visit — and, on a séance holding two steps of one act, the server would then see the
              // same act twice and refuse the save outright.
              treatmentPlanItemStepId: p.treatmentPlanItemStepId ?? null,
              /*
               * ⚠️ **`billedOnPlan` and `stepOptions`, the two fields this mapper forgot — and forgetting the
               * first removed the only guard against pricing a devis act twice.**
               *
               * `agreedCostOf` returns a hard 0 for an act carrying `billedOnPlan`, and that single client
               * function is what makes « a devis act adds no honoraires » true. Without it here, re-opening a
               * booked séance — which is what moving an appointment *is* — made the price field editable
               * again, dropped the « Déjà facturé » notice and the « facturé sur le devis » caption, and
               * offered « remettre au tarif (60,000 DT) »: the *catalogue* figure, not even the devis' own
               * 120,000 for that act. Proven on one act minutes apart: created at 0,000 read-only, re-opened
               * editable, typed 120, saved 200, `AgreedCost` 0.000 → 120.000. The fiche then bills whatever it
               * finds. `presetToSelectedAct` sets both fields on the two *add* paths; hydration was the third.
               *
               * `stepOptions` is the same omission one level down: without it the séance strip's
               * séances do not render, so which step a booked visit is for cannot be changed at all.
               */
              ...planFieldsFor(p.treatmentPlanItemId, heldPlanActs, procedureTypes),
              // ⚠️ A stored act is already decided. Left `undefined`, the picker's default splits any act with
              // a catalogue protocol into séances, so merely moving an implant visit created a new treatment
              // and zeroed the visit's price on save.
              plannedProtocol: null,
            }))
        : appointment.procedureTypeId
          ? [
              {
                procedureTypeId: appointment.procedureTypeId,
                treatmentPlanItemId: appointment.treatmentPlanItemId ?? null,
                /*
                 * ⚠️ Explicitly null, and it has to be stated rather than left undefined. This is the
                 * lead-act-scalar fallback, for a response predating the `procedures` collection — and the
                 * parent's scalars have **no step twin** by design (nothing reads a lead step, so a fifth
                 * derived column would be one more field to keep in sync for no reader). So a visit hydrated
                 * through this branch genuinely knows no step, and saying so here is what stops the next
                 * reader assuming the field was forgotten.
                 */
                treatmentPlanItemStepId: null,
                planLabel: appointment.treatmentPlanItemId ? "devis" : undefined,
                fallbackName: appointment.procedureTypeName ?? undefined,
                // Same reason as the branch above: this row's price must stay locked at 0 on a devis act.
                ...planFieldsFor(appointment.treatmentPlanItemId, heldPlanActs, procedureTypes),
                plannedProtocol: null,
              },
            ]
          : []

  const doctorIdOf = (appointment: AppointmentDto): string => {
    // Try to find doctor by ID first, then by name as fallback
    if ((appointment as any).doctorId) return (appointment as any).doctorId
    if (appointment.doctorName && allDoctors.length > 0) {
      return allDoctors.find((d) => d.name === appointment.doctorName)?.id || ""
    }
    return ""
  }

  const applySection: Record<AppointmentSection, (appointment: AppointmentDto) => void> = {
    when: (appointment) => {
      const appointmentDate = parseISO(appointment.appointmentDateTime)
      setDate(appointmentDate)
      setStartHour(String(appointmentDate.getHours()).padStart(2, "0"))
      setStartMinute(String(appointmentDate.getMinutes()).padStart(2, "0"))
      const durationMinutes = parseDurationToMinutes(appointment.duration)
      setDuration(String(durationMinutes))
      const endTotalMinutes = appointmentDate.getHours() * 60 + appointmentDate.getMinutes() + durationMinutes
      setEndHour(String(Math.floor(endTotalMinutes / 60) % 24).padStart(2, "0"))
      setEndMinute(String(endTotalMinutes % 60).padStart(2, "0"))
      setUseEndTime(false)
    },
    status: (appointment) => {
      setStatus(appointment.status.toLowerCase())
      setLateArrival(appointment.lateArrivalMinutes ?? null)
    },
    doctor: (appointment) => setSelectedDoctorId(doctorIdOf(appointment)),
    acts: (appointment) => {
      setSelectedActs(actsOf(appointment))
      setDurationTouched(true)
    },
    // AC-P1.51: the `Type: ` prefix READER is gone, in the same change as the writer below. The act now lives only
    // in `procedureTypeId` (the `MigrateAppointmentTypePrefix` migration moved it there), so the notes are just the
    // notes.
    notes: (appointment) => {
      setNotes(appointment.notes ?? "")
      setShowNotes(!!appointment.notes)
    },
  }

  /** A stored copy as the merge compares it. */
  const storedSnapshot = (appointment: AppointmentDto) => {
    const at = parseISO(appointment.appointmentDateTime)
    return appointmentSnapshot({
      day: format(at, "yyyy-MM-dd"),
      start: format(at, "HH:mm"),
      minutes: parseDurationToMinutes(appointment.duration),
      status: appointment.status.toLowerCase(),
      lateArrivalMinutes: appointment.lateArrivalMinutes ?? null,
      doctorId: doctorIdOf(appointment),
      acts: actsOf(appointment),
      notes: appointment.notes ?? "",
    })
  }

  /** The screen as the merge compares it — the « mine » of the three ways. */
  const screenSnapshot = () =>
    appointmentSnapshot({
      day: date ? format(date, "yyyy-MM-dd") : "",
      start: `${startHour}:${startMinute}`,
      minutes: calculatedDuration,
      status,
      lateArrivalMinutes: lateArrival,
      doctorId: selectedDoctorId,
      acts: selectedActs,
      notes,
    })

  /**
   * The server's copy the screen was last hydrated or reconciled with — its version is the one the save sends, and it
   * only moves together with the content merged against it. Null until this opening's first hydration.
   */
  const openedRef = useRef<AppointmentDto | null>(null)
  /** What a colleague's save replaced over typing, named until the next save. */
  const [takenOver, setTakenOver] = useState<AppointmentSection[]>([])

  /**
   * Takes, section by section, what only the server changed — and names what both changed (`form-merge.ts`).
   * `ownWrite`: the sections this window's own action just wrote — taken, never named as « quelqu'un d'autre ».
   */
  const reconcileWith = (server: AppointmentDto, ownWrite: readonly AppointmentSection[] = []) => {
    const opened = openedRef.current
    if (!opened) return
    const { take, takenOver: named } = mergeSections(APPOINTMENT_SECTIONS, storedSnapshot(opened), screenSnapshot(), storedSnapshot(server))
    for (const section of take) applySection[section](server)
    // The save compares the statut with what the SERVER holds, so this follows the server whatever was kept.
    setHydratedStatus(server.status.toLowerCase())
    setHydratedLateArrival(server.lateArrivalMinutes ?? null)
    openedRef.current = server
    const others = named.filter((section) => !ownWrite.includes(section))
    if (others.length > 0) setTakenOver((prev) => [...new Set([...prev, ...others])])
  }
  const reconcileRef = useRef(reconcileWith)
  reconcileRef.current = reconcileWith

  /*
   * `clinic-pc-copy` D23 / AC-3.2 — the visit being edited survives the app switching server: the screen goes to the
   * shell as it is typed, comes back here with the copy it was opened against (so the reconcile above works across
   * the two servers), and the first save after a switch is refused once.
   */
  const carried = useCarriedDraft<CarriedAppointment>({
    form: "appointment",
    formKey: appointment?.id ? `appointment:${appointment.id}` : null,
    path: appointment?.id ? `/appointments?appointmentId=${appointment.id}` : "/appointments",
    open,
    dirty: true,
    state: {
      day: date ? date.toISOString() : null,
      startHour, startMinute, useEndTime, endHour, endMinute, duration, durationTouched,
      status, lateArrivalMinutes: lateArrival, doctorId: selectedDoctorId, acts: selectedActs, notes, showNotes,
      opened: openedRef.current,
    },
    restore: (s) => {
      if (s.day) setDate(new Date(s.day))
      setStartHour(s.startHour)
      setStartMinute(s.startMinute)
      setUseEndTime(s.useEndTime)
      setEndHour(s.endHour)
      setEndMinute(s.endMinute)
      setDuration(s.duration)
      setDurationTouched(s.durationTouched)
      setStatus(s.status)
      setLateArrival(s.lateArrivalMinutes ?? null)
      setSelectedDoctorId(s.doctorId)
      setSelectedActs(s.acts)
      setNotes(s.notes)
      setShowNotes(s.showNotes)
      if (s.opened && s.opened.id === appointment?.id) {
        openedRef.current = s.opened
        setHydratedStatus(s.opened.status.toLowerCase())
        setHydratedLateArrival(s.opened.lateArrivalMinutes ?? null)
      }
    },
  })

  // Populate the form once per opening — keyed on the appointment's ID, not the object. The calendar
  // refetches on every realtime `appointments` event and hands down a fresh object each time; depending
  // on it meant a peer booking an unrelated slot reset this form under the user's hands.
  //
  // ⚠️ When the server's own copy lands (`refreshed?.version`) — the open-time re-read, « Recharger », a version moved
  // by our own write — it is RECONCILED, never re-hydrated: a re-hydration threw away whatever had been typed in
  // the meantime, and after a switch of server (`clinic-pc-copy` AC-3.2) it would throw away the carried form.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    const appointment = source
    if (!appointment || !open) return
    if (openedRef.current && openedRef.current.id === appointment.id) {
      reconcileRef.current(appointment)
      return
    }
    setPatientName(appointment.patientName)
    // Remembered so the save can tell « the user changed the statut » from « the form is echoing what it was
    // hydrated with ». See the `status` key in `performUpdate`.
    setHydratedStatus(appointment.status.toLowerCase())
    setHydratedLateArrival(appointment.lateArrivalMinutes ?? null)
    for (const section of APPOINTMENT_SECTIONS) applySection[section](appointment)
    openedRef.current = appointment
    setTakenOver([])
  }, [appointment?.id, open, refreshed?.version])

  // Reset form when dialog closes
  useEffect(() => {
    if (!open) {
      // `reset`, not `setError(null)`: it also clears the consecutive-conflict counter, so a fresh dialog on a
      // different visit cannot open already escalated to « quelqu'un travaille probablement dessus ».
      resetConflict()
      setUseEndTime(false)
      setShowCancelDialog(false)
      setShowPastTimeConfirm(false)
      // The server's copy belongs to the appointment that was open — keeping it would hydrate the next one
      // from the previous patient's row.
      setRefreshed(null)
      openedRef.current = null
      setTakenOver([])
      // Both belong to the visit that was open. The page keeps ONE instance of this dialog, so a kept plan memo
      // re-used visit A's treatment on visit B (another patient's → « Plan de traitement introuvable »), and a
      // kept dismissal hid the suggestion on every later visit until reload.
      if (!visitSavedRef.current && createdPlansRef.current.size > 0) {
        void discardUnbookedTreatments(createdPlansRef.current)
      }
      visitSavedRef.current = false
      createdPlansRef.current = new Map()
      setSuggestionDismissed(false)
    }
  }, [open])

  // Synchronous validation; sets an error message and returns false on the first failure.
  const validateForm = (): boolean => {
    if (!appointment) {
      setError("Aucun rendez-vous sélectionné")
      return false
    }

    // A patient RDV in a cabinet of several dentists names one — the server refuses it otherwise. With exactly one,
    // the server fills it in, so an old RDV with none saves as it is (cabinet-de-groupe US-1).
    if (practitionerRequired(activeDoctors, Boolean(source?.patientId)) && !selectedDoctorId) {
      setError(PRACTITIONER_REQUIRED_MESSAGE)
      return false
    }

    if (useEndTime) {
      const startTotalMinutes = Number.parseInt(startHour) * 60 + Number.parseInt(startMinute)
      const endTotalMinutes = Number.parseInt(endHour) * 60 + Number.parseInt(endMinute)
      if (endTotalMinutes <= startTotalMinutes) {
        setError("L'heure de fin doit être postérieure à l'heure de début")
        return false
      }
    }

    if (calculatedDuration <= 0) {
      setError("La durée doit être supérieure à 0")
      return false
    }

    if (!date) {
      setError("Sélectionnez une date.")
      return false
    }

    // Same guard as the create dialog: an unparseable amount reads as null and would silently put the act back
    // to its catalogue tarif on save.
    if (selectedActs.some(hasInvalidAgreedCost)) {
      setError("Prix d'un acte invalide — par exemple 120,000.")
      return false
    }

    // The same refusal as on create — a blank séance name must not reach `SetSteps` after the save has begun.
    const protocol = protocolError(selectedActs)
    if (protocol) {
      setError(protocol)
      return false
    }

    return true
  }

  // Performs the actual update. Called directly, or from either confirmation dialog once the user
  // confirms (past time, AC-2; out-of-hours, AC-P1.31).
  const performUpdate = async (allowOutsideWorkingHours = false, allowOverlap = false) => {
    grantedOverridesRef.current = { hours: allowOutsideWorkingHours, overlap: allowOverlap }
    const appointment = source
    if (!appointment) return
    // `clearBanner`, never `setError(null)`: that one zeroes the consecutive-conflict counter, so the escalated
    // wording on a second 409 in a row could never be reached — which is precisely the situation the client was in.
    clearBanner()
    setLoading(true)

    try {
      const appointmentDateTime = buildAppointmentDateTime()
      if (!appointmentDateTime) {
        setError("Sélectionnez une date.")
        setLoading(false)
        return
      }

      // AC-P1.51: the `Type: ` prefix WRITER is gone. The act is carried by `procedureTypeId` alone — writing
      // the name into the notes as well is what let the two disagree, and the divergence was persisted forward
      // on every save.
      const appointmentNotes = notes.trim()

      // Update appointment via API.
      // Every nullable field here is tri-state on the server: omitting a key leaves the field untouched, an
      // explicit null clears it. So these must send `null`, not `undefined` — `JSON.stringify` drops undefined
      // keys entirely, which is why emptying the notes box or unassigning the practitioner used to be a
      // silent no-op.
      /*
       * The devis the attached acts belong to. An appointment carries one, so acts from two different devis in
       * one séance is refused here — in French, before the round trip — rather than surfacing as the server's
       * own validation error on a save the user thought had worked.
       */
      /*
       * The treatments, before the appointment that carries them — the same materialisation the create dialog
       * does, and it must be here too. This dialog offered NO way to follow a multi-séance act at all: the
       * picker's protocol card rendered as a statement with no control, because the control was a prop only the
       * create dialog passed. « J'ai vu « cet acte se fait en 3 séances », mais pas de bouton » is that.
       *
       * ⚠️ Refused rather than booked half-done, for the create dialog's reason: an act saved at its catalogue
       * tarif with no séances behind it is a different appointment from the one on screen.
       */
      let actsToSend = selectedActs
      let freshPlanIds: Record<string, string> = {}
      if (appointment.patientId) {
        try {
          const materialised = await materialiseTreatments(
            selectedActs, procedureTypes, appointment.patientId, createdPlansRef.current, effectiveDoctorId,
          )
          actsToSend = materialised.acts
          freshPlanIds = materialised.planIdByItem
          materialised.plans.forEach(registerPlan)
          if (materialised.plans.length > 0) setSelectedActs(materialised.acts)
        } catch (err) {
          setError(
            err instanceof ApiError
              ? `Le traitement n'a pas pu être préparé : ${err.message}`
              : "Le traitement n'a pas pu être préparé.",
          )
          setLoading(false)
          return
        }
      }

      // Merged: a treatment created moments ago cannot be in `planIdByItem`, whose read predates it.
      // `planIdByAnyItem` first: an act the visit already held keeps resolving to its devis even once that act is
      // recorded or its devis closed — the server accepts the unchanged link, it only needs the id.
      const attachedPlan = resolveAttachedPlanId(actsToSend, { ...planIdByAnyItem, ...planIdByItem, ...freshPlanIds })
      if (attachedPlan.error) {
        setError(attachedPlan.error)
        setLoading(false)
        return
      }

      await appointmentsApi.update(appointment.id, {
        appointmentDateTime: appointmentDateTime.toISOString(),
        durationMinutes: calculatedDuration,
        // Omitted when nothing is attached, so a séance that never had a devis link keeps not having one —
        // every nullable field on this payload is tri-state.
        treatmentPlanId: attachedPlan.planId,
        doctorId: effectiveDoctorId || null,
        notes: appointmentNotes || null,
        /*
         * ⚠️ Sent **only when the user changed it** — omitted otherwise, which the server reads as "leave the
         * statut alone".
         *
         * This is the root cause of L2a, and fixing it here fixes the class rather than the instance. Every other
         * field on this payload is already deliberate about the difference between "clear this" and "leave this
         * alone"; the statut was the one that always re-asserted whatever the form happened to be holding. So
         * moving a « Absent » appointment to next Tuesday posted `status: "noshow"` alongside the new date, and the
         * server dutifully re-marked the patient absent for a visit nobody had missed yet.
         */
        status: status !== hydratedStatus ? status : undefined,
        // Same rule as the statut, and only while the statut chosen can carry one — the server erases it otherwise.
        lateArrivalMinutes:
          admitsLateArrival(status) && lateArrival !== hydratedLateArrival ? lateArrival : undefined,
        // Replaces the whole list. `[]` is a real instruction here (« ce rendez-vous n'a plus d'acte ») and the
        // server distinguishes it from an omitted key, which is why this dialog always sends it and the cancel
        // path — which posts { status } alone — never does.
        procedures: toProcedurePayloads(actsToSend),
        allowOutsideWorkingHours: allowOutsideWorkingHours || undefined,
        allowOverlap: allowOverlap || undefined,
        // The version this form was hydrated from (or the one our own séances-window save left — see above).
        version: versionToSend(appointment),
      })

      visitSavedRef.current = true
      onSuccess?.()
      onOpenChange(false)
    } catch (err) {
      if (err instanceof ApiError) {
        // Moving an appointment out of hours warns rather than refuses — same reasoning as on create. Guarded on
        // `!allowOutsideWorkingHours` so a re-submit that still refuses shows a real error instead of looping.
        if (err.code === ApiErrorCode.SlotTaken && !allowOverlap) {
          setSlotTakenPrompt(err.message)
        } else if (err.code === ApiErrorCode.OutsideWorkingHours && !allowOutsideWorkingHours) {
          setOutsideHoursPrompt(err.message)
        } else {
          // `capture`, not `setError`: a 409 has a recovery this form can offer and a plain string does not.
          conflict.capture(err, "Échec de la mise à jour du rendez-vous")
        }
      } else {
        conflict.capture(err, "Échec de la mise à jour du rendez-vous")
      }
    } finally {
      setLoading(false)
    }
  }

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault()
    // Enter in a field submits too, past the disabled button: wait for the arrival's re-read like the button does.
    if (arrivalInFlight) return
    // AC-3.2: the first save after the app switched server is refused once; « Recharger » keeps the typing.
    if (carried.consumeSwitch()) {
      conflict.raise(carried.switchRefusal)
      return
    }
    clearBanner()
    // Pressing Enregistrer is the answer to « refaites votre modification ».
    setTakenOver([])

    if (!validateForm()) return

    // Past-time guard (AC-2): only nag when the start is *moved* to a past time. Editing an
    // already-past appointment without changing its start does not trigger the confirmation.
    // Compare on minute granularity: buildAppointmentDateTime zeroes seconds, so normalize
    // originalStart (which keeps the stored seconds, e.g. from a Google-synced appointment) and
    // floor "now" to the current minute — otherwise a no-op save on a sub-minute start would
    // spuriously nag, and re-selecting the current minute would be treated as past.
    const appointmentDateTime = buildAppointmentDateTime()
    const originalStart = source ? parseISO(source.appointmentDateTime) : null
    originalStart?.setSeconds(0, 0)
    const nowFloored = new Date()
    nowFloored.setSeconds(0, 0)
    const movedToPast =
      appointmentDateTime !== null &&
      appointmentDateTime.getTime() < nowFloored.getTime() &&
      (originalStart === null || appointmentDateTime.getTime() !== originalStart.getTime())
    if (movedToPast) {
      setShowPastTimeConfirm(true)
      return
    }

    await performUpdate()
  }

  const handleCancelAppointment = async () => {
    const appointment = source
    if (!appointment) return

    setLoading(true)
    try {
      await appointmentsApi.update(appointment.id, {
        status: "cancelled",
        version: versionToSend(appointment),
        ...(releaseMotif ? { cancellationReason: releaseMotif } : {}),
      })

      setShowCancelDialog(false)
      onSuccess?.()
      onOpenChange(false)
    } catch (err) {
      // Three of the six refusals the client hit on 2026-09-05 were this button, on a visit the progress job
      // had advanced under them — so this path needs the recovery just as much as the save above.
      conflict.capture(err, "Échec de l'annulation du rendez-vous")
      setShowCancelDialog(false)
    } finally {
      setLoading(false)
      setReleaseMotif(null)
    }
  }

  /**
   * Take a mis-booked séance out of the agenda, the patient's history and the dashboard's figures, without
   * claiming the patient cancelled or failed to come. The server's own mark, the one « À clôturer » uses.
   *
   * On failure only the CONFIRMATION closes — the form behind it keeps every field the user typed (§ 13). The one
   * refusal this can meet (the séance carries a fiche or a live note d'honoraires) is a real answer with no
   * override, so it goes to the toast, which is the app's live region and reads the server's own sentence.
   */
  const handleDeleteAppointment = async () => {
    const appointment = source
    if (!appointment) return

    setLoading(true)
    try {
      await appointmentsApi.disregardVisit(appointment.id)

      setShowDeleteDialog(false)
      toast.success("Rendez-vous supprimé", {
        description: `Récupérable dans ${quoteFr("À clôturer")}.`,
      })
      onSuccess?.()
      onOpenChange(false)
    } catch (err) {
      setShowDeleteDialog(false)
      showErrorToast(err, "Échec de la suppression du rendez-vous")
    } finally {
      setLoading(false)
    }
  }

  /*
   * A typed booking is not discarded by a stray tap (J9). Below `md:` this is a full-screen sheet, so the strip
   * above it is a live dismiss target over a form that can hold a patient, several acts, a doctor and a time.
   *
   * Only the ROOT and « Annuler » route through the guard; every save path calls the raw prop, and so do the
   * AlertDialog escalations below — a confirmation the user just accepted must not then ask whether to discard.
   *
   * ⚠️ **Above the `!appointment` early return, and that placement is the whole of a crash fix.** This is the
   * only hook in the file that sat *below* it, and the page mounts this dialog permanently with
   * `appointment={null}` — so the first render recorded a hook list that stopped short, and the very first click
   * on an appointment rendered one hook longer. React answers that with « Rendered more hooks than during the
   * previous render », which is a throw during render: the whole agenda was replaced by `app/error.tsx`. Every
   * other hook here already precedes the return; a hook must never sit after a conditional return.
   */
  const guard = useDirtyGuard(open, onOpenChange)

  /*
   * What the deletion confirm names (§ 13 — « Êtes-vous sûr ? » cannot say which of a day's séances is going).
   * ⚠️ Branches on `patientId`, not on the name: `AppointmentDto.patientName` is the server's own « Occupé » for a
   * blocked slot, so the obvious one-line template reads « Le rendez-vous de Occupé ».
   */
  const deletionTarget = source
    ? `${source.patientId ? `Le rendez-vous de ${patientName}` : "Le créneau occupé"} du `
      + format(parseISO(source.appointmentDateTime), "d MMMM à HH:mm", { locale: fr })
    : ""

  if (!appointment) return null

  // AC-P1.41/1.44: was a string-mangler whose ([A-Z]) branch was dead (the value is lower-cased at
  // hydration), so « Inprogress » and « Noshow » reached the screen. One shared map now.

  return (
    <>
      <Dialog open={open} onOpenChange={guard.onOpenChange}>
        {/* Scrolling body, pinned header and footer — see the create dialog for why. */}
        <DialogContent mobile="sheet" className="gap-0 overflow-hidden p-0 md:max-h-[90dvh] md:max-w-2xl lg:max-w-4xl">
          {/*
            ⚠️ The patient is an IDENTITY here, not a field — this replaced a whole bordered card whose entire
            contents were one **disabled** input holding the name and the sentence « Le nom du patient ne peut pas
            être modifié ». That is a fact about the record, not something anyone edits, and spending a card on it
            pushed everything that *is* editable further down a form that already scrolled. A dialog about a
            rendez-vous should say whose it is before it says anything else — and the link to their fiche is the
            thing staff actually reach for from here.
          */}
          <DialogHeader className="flex-shrink-0 gap-2 px-6 pb-4 pt-5">
            <DialogTitle className="text-lg md:text-2xl">Rendez-vous</DialogTitle>
            <DialogDescription className="sr-only">
              Mettez à jour les détails du rendez-vous ou changez son statut
            </DialogDescription>
            {source?.patientId ? (
              /*
                The patient's name IS the link to their fiche. It replaced a separate « Ouvrir la fiche » button
                that sat at the end of this row: with the name itself clickable the two were a second door to the
                same place, adjacent, which is what this dialog's own « Annuler le rendez-vous » note argues
                against — the name is where a reader looks for the person, so that is where the door belongs.

                ⚠️ `coarse:min-h-11` on the link, not `.touch-target`: it now carries the *only* path to the fiche
                and it sits directly above the date line, where an overlay would overhang and steal taps.

                ⚠️ Navigating away abandons any unsaved edit, exactly as the button it replaces did — the dirty
                guard covers closing the dialog, not following a link out of it. Unchanged behaviour, stated here
                because the affordance is now more inviting than a small link at the row's end.
              */
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <InitialsAvatar name={patientName} />
                <div className="min-w-0 flex-1 basis-40">
                  {/* ⚠️ Underlined AT REST, not only on hover: this is the sole path to the fiche now, and a name
                      that reveals itself as a link only when a mouse is already on it is not discoverable at all
                      — least of all on a touch screen, which has no hover. The accessible name keeps the wording
                      the button carried, so what a screen reader announces did not get quieter either. */}
                  <Link
                    href={`/patients/${source.patientId}`}
                    aria-label={`Ouvrir la fiche de ${patientName}`}
                    title={`Ouvrir la fiche de ${patientName}`}
                    className="inline-flex max-w-full items-center rounded-sm text-sm font-semibold leading-tight underline decoration-muted-foreground/50 underline-offset-2 transition-colors hover:text-primary hover:decoration-primary coarse:min-h-11"
                  >
                    <span className="truncate">{patientName}</span>
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {date ? format(date, "EEEE d MMMM yyyy", { locale: fr }) : "Date à définir"}
                  </p>
                </div>
                {/* « Signaler l'arrivée » is the first thing reception does with today's visit: a real button here,
                    not an entry in the « ⋯ » menu (owner's call, 2026-10-15). */}
                {arrival.control && <ArrivalButton control={arrival.control} className="basis-full sm:basis-auto" />}
                {/* The fiche of THIS visit, written while the patient is in the chair (`seance-au-fauteuil`): it
                    opens the visit's existing fiche when there is one, a new one otherwise. */}
                {canRecordFiche(source, todayLocalIso()) && (
                  <Button asChild variant="outline" size="sm" className="basis-full sm:basis-auto coarse:min-h-11">
                    <Link href={ficheHref(source.patientId, source.id)}>Fiche de soins</Link>
                  </Button>
                )}
                {/* The bons this visit is the « RDV de pose » of (`lab-order-fitting-booking`). Full width, under
                    the identity: it says what the visit is FOR, which the acts below may not. */}
                <div className="basis-full empty:hidden">
                  <AppointmentLabOrders
                    orders={source.labOrders}
                    started={parseISO(source.appointmentDateTime).getTime() <= Date.now()}
                    patientName={patientName}
                  />
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Créneau occupé — aucun patient</p>
            )}
          </DialogHeader>

          <form onSubmit={handleUpdate} className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 lg:flex-row">
            {/* `DialogBody`, not a hand-rolled `min-h-0 flex-1 overflow-y-auto`: those classes are identical, but
                only the `data-slot` makes the scroller VISIBLE to the primitive, which otherwise keeps its own
                `md:overflow-y-auto` armed on top of it. `check:responsive`'s `dialog-owns-one-scroller` holds it. */}
            <DialogBody className="space-y-4 px-6 pb-4">

            {source?.patientId && (
              <PatientReplyPanel
                appointmentId={source.id}
                appointmentStart={source.appointmentDateTime}
                appointmentStatus={source.status}
                patientId={source.patientId}
                open={open}
                disabled={loading}
                onRelease={(motif) => {
                  setReleaseMotif(motif)
                  setShowCancelDialog(true)
                }}
              />
            )}

            {/*
              Statut — FIRST, and one tap per option rather than a Select buried below the acts picker.

              Opening this dialog usually means « le patient est arrivé » / « c'est terminé » / « il n'est pas
              venu », so the status was the one field that had to be scrolled to. As buttons the whole set is
              also *visible*, which a Select is not: a collapsed control cannot show that « Terminé » is one tap
              away, nor that the options are exactly what this appointment may become.

              ⚠️ The options are still `statusOptions` — the server's own `allowedNextStatuses` — so this cannot
              offer a move the API then refuses. `h-11` gives the 44 px floor on every pointer, not only a coarse
              one: this is the dialog's primary action and it is used at the chair.
            */}
            <div className="space-y-2">
              {/*
                ⚠️ The Badge that used to sit here is gone: the *selected button* is the badge. Two live
                statements of one value in one box is how they end up disagreeing, and the second one bought
                nothing — a pastille reading « Terminé » directly above a highlighted « Terminé » button says
                the same thing twice. The statut it now appears in is the récapitulatif, which is a different
                claim (what the visit currently *is*, beside what the form would save).
              */}
              <div className="flex items-baseline gap-2">
                <Label className="text-sm">Statut</Label>
                {/* Nothing is saved until « Enregistrer » — a control that looks like a toggle invites the
                    opposite belief, so the fact is stated, in two words. */}
                {status !== hydratedStatus && (
                  <span role="status" className="text-2xs font-medium text-warning-ink">
                    non enregistré
                  </span>
                )}
              </div>
              <div role="radiogroup" aria-label="Statut du rendez-vous" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {statusOptions.map((s) => {
                  const value = s.toLowerCase()
                  const active = value === status
                  return (
                    <Button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      variant={active ? "default" : "outline"}
                      onClick={() => setStatus(value)}
                      disabled={loading}
                      className={cn("h-11", !active && "bg-card")}
                    >
                      {appointmentStatusLabel(s)}
                    </Button>
                  )
                })}
              </div>
              {admitsLateArrival(status) && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-baseline gap-2">
                    <Label className="text-sm">Retard</Label>
                    {lateArrival !== hydratedLateArrival && (
                      <span role="status" className="text-2xs font-medium text-warning-ink">
                        non enregistré
                      </span>
                    )}
                  </div>
                  <LateArrivalChips value={lateArrival} onChange={setLateArrival} withNone disabled={loading} />
                </div>
              )}
            </div>

            {/*
              The « Informations du patient » card is gone — see the identity line in the header for why. The
              patient's name is still held in state: the cancellation confirmation names them.
            */}

            {/*
              ⚠️ Moved up here from above the acts picker, for the create dialog's reason: at 390 px the notice
              rendered below the sheet's scrolling fold, showing 7 of its 184 px. It is derived from the patient
              and nothing else on this form, so directly under the identity is where it belongs.
            */}
            {source?.patientId && (
              <ContinueTreatmentList
                suggestions={suggestions}
                onAccept={acceptSuggestion}
                continuable={continuationOffered ? continuable : null}
                pendingActId={selectedActs.find((a) => a.pendingContinuation)?.pendingContinuation?.actId}
                onContinue={addContinuation}
                dismissed={suggestionDismissed}
                onDismiss={() => setSuggestionDismissed(true)}
                disabled={loadingProcedureTypes}
              />
            )}

            {/* Quand. */}
            <div className="space-y-3">
              {/* H1: a cancelled visit moves only by being put back to « Planifié » — the server refuses the move
                  by name; locking the field here says so before the press instead of after it. */}
              {dateLocked && (
                <p className="text-xs text-muted-foreground">
                  Annulé : repassez en {quoteFr("Planifié")} pour changer la date.
                </p>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Date Picker */}
                <div className="space-y-2">
                  <Label htmlFor="edit-appt-date" className="text-sm">Date *</Label>
                  <Popover modal>
                    <PopoverTrigger asChild>
                      <Button
                        id="edit-appt-date"
                        variant="outline"
                        className={cn(
                          // `bg-card` — see the same control in the create dialog: `outline` is `bg-background`,
                          // which is the surface this dialog paints on.
                          "w-full h-10 justify-start bg-card text-left font-normal",
                          !date && "text-muted-foreground",
                        )}
                        disabled={loading || dateLocked}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {date ? format(date, "dd/MM/yyyy") : "Choisir une date"}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar mode="single" selected={date} onSelect={setDate} initialFocus />
                    </PopoverContent>
                  </Popover>
                </div>

                {/* Start Time — one typeable field, as in the create dialog. */}
                <div className="space-y-2">
                  <Label htmlFor="edit-appt-start-time" className="text-sm">Heure de début *</Label>
                  <TimeField
                    id="edit-appt-start-time"
                    hour={startHour}
                    minute={startMinute}
                    onChange={({ hour, minute }) => {
                      setStartHour(hour)
                      setStartMinute(minute)
                    }}
                    disabled={loading || dateLocked}
                    required
                  />
                </div>
              </div>

              {/* Durée — see the create dialog for why this is a label and its presets rather than a bordered
                  sub-row with a Switch at the far edge. */}
              <div className="space-y-2">
                <Label className="text-sm">Durée</Label>
                {useEndTime ? (
                  <div className="space-y-2 sm:max-w-[50%]">
                    <Label htmlFor="edit-appt-end-time" className="sr-only">Heure de fin *</Label>
                    <TimeField
                      id="edit-appt-end-time"
                      hour={endHour}
                      minute={endMinute}
                      onChange={({ hour, minute }) => {
                        setEndHour(hour)
                        setEndMinute(minute)
                      }}
                      disabled={loading}
                      required
                    />
                  </div>
                ) : (
                  /* One row once the labels fit the ROW, else two rows of three — see the note on the same
                     control in `create-appointment-dialog.tsx`. */
                  <div className="@container">
                    <div
                      className={cn(
                        "grid grid-cols-3 gap-2",
                        !DURATION_PRESETS.includes(calculatedDuration) && calculatedDuration > 0
                          ? "@min-[24rem]:flex @min-[24rem]:gap-1"
                          : "@min-[21rem]:flex @min-[21rem]:gap-1",
                      )}
                    >
                      {/* The summed length as its own active chip when it is not a preset — see the create
                          dialog. Pressing it is « garder cette longueur », so it also stops the act-sum from
                          re-proposing over it. */}
                      {!DURATION_PRESETS.includes(calculatedDuration) && calculatedDuration > 0 && (
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          onClick={() => { setDurationTouched(true); setDuration(String(calculatedDuration)) }}
                          className="flex-1 px-1.5 coarse:h-11"
                          disabled={loading}
                        >
                          {durationDisplay}
                        </Button>
                      )}
                      {DURATION_PRESETS.map((mins) => (
                        <Button
                          key={mins}
                          type="button"
                          variant={duration === String(mins) ? "default" : "outline"}
                          size="sm"
                          onClick={() => { setDurationTouched(true); setDuration(String(mins)) }}
                          className={cn("flex-1 px-1.5 coarse:h-11", duration !== String(mins) && "bg-card")}
                          disabled={loading}
                        >
                          {formatDurationFr(mins)}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    const next = !useEndTime
                    setUseEndTime(next)
                    if (next) {
                      const startTotalMinutes = Number.parseInt(startHour) * 60 + Number.parseInt(startMinute)
                      const endTotalMinutes = startTotalMinutes + Number.parseInt(duration)
                      const newEndHour = Math.floor(endTotalMinutes / 60) % 24
                      const newEndMinute = endTotalMinutes % 60
                      setEndHour(String(newEndHour).padStart(2, "0"))
                      setEndMinute(String(newEndMinute).padStart(2, "0"))
                    }
                  }}
                  className="inline-flex min-h-9 items-center text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline coarse:min-h-11"
                >
                  {useEndTime ? "Utiliser une durée" : "Définir l'heure de fin"}
                </button>
              </div>
              {/* ⚠️ The overlap warning and its ~60 px reserved slot are gone from here — the clash now has a
                  permanent home in the récapitulatif. See `appointment-recap.tsx`. */}
            </div>

            {/* Les actes, puis le praticien — the acts first, for the reason the create dialog states. */}
            <div className="space-y-4">
              <AppointmentActsPicker
                procedureTypes={procedureTypes}
                loading={loadingProcedureTypes}
                error={procedureTypesError}
                onRetry={catalogue.retry}
                value={selectedActs}
                onChange={(acts) => {
                  // Only a change of ACTS re-proposes the summed length — a typed price or a ticked séance is
                  // not a reason to relengthen a booked visit (E8).
                  if (actSetKey(acts) !== actSetKey(selectedActs)) setDurationTouched(false)
                  setSelectedActs(acts)
                }}
                disabled={loading}
                onProcedureCreated={addProcedureTypeToCache}
                fallbackDurationMinutes={calculatedDuration}
                idPrefix="edit-appt"
                planActs={planActs}
                // An act's price is editable from here too — see `onTotalChange`. It saves to the TREATMENT
                // (the act is priced once) and the échéancier re-spreads itself server-side.
                onTotalChange={saveTreatmentTotal}
                onEditPlanSteps={onEditPlanSteps}
                canEditPlanSteps={planSteps.canEditPlanSteps}
              />

              <div className="grid grid-cols-1 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="doctor" className="text-sm">
                    Praticien
                  </Label>
                  <Select
                    value={effectiveDoctorId || (offersUnassigned ? UNASSIGNED_DOCTOR : "")}
                    onValueChange={(value) =>
                      setSelectedDoctorId(value === UNASSIGNED_DOCTOR ? "" : value)
                    }
                    disabled={loadingDoctors || loading}
                  >
                    <SelectTrigger className="h-10 w-full" id="doctor">
                      <SelectValue placeholder={loadingDoctors ? "Chargement des médecins…" : doctors.length === 0 ? "Aucun médecin enregistré" : "Choisir un médecin…"} />
                    </SelectTrigger>
                    <SelectContent className="max-h-[200px]">
                      {/* Unassigning is now a real operation server-side (an explicit null clears DoctorId),
                          so it needs an option. Radix Select cannot hold value="" — hence the sentinel. */}
                      {offersUnassigned && <SelectItem value={UNASSIGNED_DOCTOR}>Aucun praticien</SelectItem>}
                      {doctors.length === 0 && !loadingDoctors ? (
                        <div className="px-2 py-1.5 text-sm text-muted-foreground">Aucun médecin disponible</div>
                      ) : (
                        doctors.map((doctor) => (
                          <SelectItem key={doctor.id || doctor.name} value={doctor.id || ""}>
                            {doctor.name} {doctor.specialty ? `- ${specialtyLabel(doctor.specialty)}` : ""}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* Facturation (AC-P6.13) — a visit says which note d'honoraires bills it. The link was write-only before:
                the column existed, nothing populated it, and no screen read it, so « cette consultation a-t-elle été
                facturée ? » had no answer anywhere. ⚠️ It no longer RAISES one: « Facturer cette consultation » made a
                hand-typed draft before the fiche existed, which then blocked the fiche's « Payé » and billed its own
                amount instead of the dentist's acts. The fiche makes the note (owner's review, 2026-11-19). */}
            {/*
              One line rather than a titled card. The *action* stays in this column deliberately: the
              récapitulatif states the billing status too, but a pane that disappears below `lg:` must never be
              the only place an action lives (`appointment-recap.tsx`).
            */}
            {source?.patientId && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-3 text-sm">
                <Receipt className="h-4 w-4 shrink-0 text-muted-foreground" />
                {collectRow ? (
                  <>
                    <span className="font-medium">À encaisser</span>
                    <span className="font-semibold tabular-nums">{formatDT(collectRow.amountDue)}</span>
                    {collectRow.invoiceNumber && (
                      <span className="text-muted-foreground">· note n° {collectRow.invoiceNumber}</span>
                    )}
                    {collectRow.kind === "Treatment" && collectRow.treatmentPlanNumber && (
                      <span className="text-muted-foreground">· devis n° {collectRow.treatmentPlanNumber}</span>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 coarse:min-h-11"
                      onClick={() => void collection.collect(collectRow)}
                      disabled={loading || collection.opening !== null}
                    >
                      Encaisser
                    </Button>
                  </>
                ) : source.invoiceId ? (
                  <>
                    <span className="font-medium">Facturé</span>
                    <span className="text-muted-foreground">
                      {source.invoiceNumber
                        ? `· n° ${source.invoiceNumber}`
                        : /* A draft consumes no number yet — say so rather than printing an empty « n° ». */
                          "· brouillon de note d'honoraires"}
                    </span>
                    <Button asChild type="button" variant="link" size="sm" className="h-auto p-0 text-xs">
                      <Link href="/factures">Ouvrir dans « Factures »</Link>
                    </Button>
                  </>
                ) : carriedByDevis ? (
                  /*
                    ⚠️ A séance whose acts are carried by a devis must not offer « Facturer cette consultation ».
                    The fee is on the devis and is billed once, at the end, through « Facturer le devis » — a
                    note raised here would be the same money a second time, and the offer appeared precisely on
                    the re-opened séance where the devis notice had also gone missing.
                  */
                  <span className="text-muted-foreground">Inclus dans le traitement</span>
                ) : (
                  <>
                    <span className="text-muted-foreground">Non facturé</span>
                  </>
                )}
              </div>
            )}

            {/* Notes, folded away — but opened on hydration when this visit already carries one. */}
            <div className="border-t pt-3">
              <button
                type="button"
                onClick={() => setShowNotes((v) => !v)}
                aria-expanded={showNotes}
                aria-controls="edit-appt-notes"
                className="flex min-h-9 w-full items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground coarse:min-h-11"
              >
                <FileText className="h-4 w-4" />
                Notes et options
                {notes.trim().length > 0 && (
                  <Badge variant="secondary" className="ms-1">1</Badge>
                )}
                <ChevronDown className={cn("ms-auto h-4 w-4 transition-transform duration-200", showNotes && "rotate-180")} />
              </button>
              {showNotes && (
                <div id="edit-appt-notes" className="pt-2">
                  <Textarea
                    placeholder="Ajouter des notes ou des instructions particulières…"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="min-h-[80px] resize-none"
                    disabled={loading}
                  />
                </div>
              )}
            </div>

            {/*
              ⚠️ The refusal belongs at the END of this scrolling body — it used to sit at the top, five
              sections up, which is the whole of the reported « the modal does not close and I don't
              understand the error »: every refusal here leaves the dialog open **by design** (that is what
              lets you correct the time and retry), and the sentence explaining why was off-screen.

              Moving it down was necessary but not sufficient: « Enregistrer » is in a PINNED footer, outside
              this scroller, so the banner is still below the fold unless you happen to be scrolled to the
              bottom. `FormErrorBanner` therefore scrolls itself into view — do not re-solve it by hand here.
            */}
            <FormErrorBanner
              message={error}
              action={
                conflict.isConflict
                  ? { label: "Recharger", onClick: () => void reloadFromServer(), disabled: loading }
                  : undefined
              }
            />
            {takenOver.length > 0 && (
              <p role="status" className="rounded-md bg-warning-wash px-3 py-2 text-sm text-warning-ink">
                {takenOverSentence(takenOver.map((s) => APPOINTMENT_SECTION_LABEL[s]))}
              </p>
            )}

            </DialogBody>

            {/* The pane. Its statut and facturation sections went: both restated the form column beside it. */}
            <AppointmentRecap model={recapModel} variant="rail" className="hidden w-[272px] shrink-0 lg:flex" />
            </div>

            <AppointmentRecap model={recapModel} variant="bar" className="lg:hidden" />

            {/*
              ⚠️ **Three controls, one row at every width.** « Annuler » used to sit beside « Fermer » and meant
              « cancel the RDV » one button from « close the form » — the trap. Both destructive outcomes live in
              the « ⋯ » now, each behind its own confirmation; « Annulé » is also one of the statut buttons above.
              `flex-row` and `[&>*]:w-auto` replace the primitive's stacked phone layout (same tailwind-merge
              groups, caller wins).
            */}
            <DialogFooter className="flex-shrink-0 flex-row items-center gap-2 border-t bg-background px-6 py-4 [&>*]:w-auto">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="me-auto min-w-9 bg-card coarse:size-11 coarse:min-w-11"
                    disabled={loading || arrivalInFlight}
                    aria-label="Autres actions sur le rendez-vous"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top" className="w-56">
                  <DropdownMenuItem disabled={status === "cancelled"} onSelect={() => { setReleaseMotif(null); setShowCancelDialog(true) }}>
                    <CircleX className="h-4 w-4" />
                    Annuler le rendez-vous
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => setShowDeleteDialog(true)}>
                    <Trash2 className="h-4 w-4" />
                    Supprimer
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                type="button"
                variant="outline"
                className="flex-1 bg-card md:flex-none"
                onClick={() => guard.onOpenChange(false)}
                disabled={loading}
              >
                Fermer
              </Button>
              {/* Not disabled on an overlap: the collision is advisory and the server offers the override. */}
              {/* One label in flight too — « Enregistrement… » pushed the row past 320 px on a coarse pointer. */}
              <Button type="submit" className="flex-1 md:flex-none" disabled={loading || arrivalInFlight} aria-busy={loading}>
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="hidden h-4 w-4 sm:inline-block" aria-hidden="true" />
                )}
                Enregistrer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* « Encaisser » on this visit's row opens its dialogs here, as a sibling — nesting a Dialog inside a Dialog
          fights over the focus trap. */}
      {source?.patientId && collection.dialogs}

      {arrival.dialog}

      <AlertDialog
        open={showCancelDialog}
        onOpenChange={(next) => {
          setShowCancelDialog(next)
          if (!next) setReleaseMotif(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Annuler le rendez-vous ?</AlertDialogTitle>
            <AlertDialogDescription>
              {deletionTarget} sera annulé. Réversible : statut {quoteFr("Planifié")}.
              {releaseMotif && (
                <>
                  <br />
                  Motif : {releaseMotif}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>Non, conserver</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCancelAppointment}
              disabled={loading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {loading ? "Annulation…" : "Oui, annuler le rendez-vous"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* « Supprimer (créé par erreur) » — names the patient and the slot, because « Êtes-vous sûr ? » cannot say
          which of a day's séances is about to leave the agenda (§ 13). */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce rendez-vous ?</AlertDialogTitle>
            <AlertDialogDescription>
              {deletionTarget} : retiré de l&apos;agenda{source?.patientId ? " et du dossier" : ""}, sans compter
              comme annulation. Récupérable dans {quoteFr("À clôturer")} › séances retirées.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>Non, conserver</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteAppointment}
              disabled={loading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {loading ? "Suppression…" : "Oui, supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Past-time confirmation (AC-2): only shown when the start is moved to a past time. */}
      <AlertDialog open={showPastTimeConfirm} onOpenChange={setShowPastTimeConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enregistrer ce rendez-vous dans le passé ?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <BookingPromptFacts
                extra={[<><b className="text-foreground">{bookingSlotLabel(recapModel)}</b> : heure déjà passée</>]}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowPastTimeConfirm(false)
                performUpdate()
              }}
              disabled={loading}
            >
              Continuer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/*
        Double-booking confirmation — same shape as the out-of-hours confirm below, and for the same reason: an
        overlap with the same practitioner is a legitimate thing a clinic does (a second chair, an assistant
        preparing one patient while the dentist starts another, an emergency squeezed in), so it warns and lets the
        user proceed instead of refusing.

        Driven by the server's `slot_taken` code rather than the local overlap hook, because the server is the
        authority — and because confirming here sets `allowOverlap`, which records the acknowledgement and exempts
        the row from the database's exclusion constraint. Without that flag the write is impossible, so a purely
        client-side "ignore the warning" would just fail at the database.
      */}
      <AlertDialog
        open={slotTakenPrompt !== null}
        onOpenChange={(o) => { if (!o) setSlotTakenPrompt(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enregistrer sur un créneau déjà pris ?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <BookingPromptFacts
                message={slotTakenPrompt}
                extra={[<>Noté comme <b className="text-foreground">double rendez-vous voulu</b></>]}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setSlotTakenPrompt(null)
                // `true` makes the server record it via Appointment.MarkBookedWithOverlap() rather than letting it
                // through unmarked — the flag is both the audit trail and the constraint exemption.
                void performUpdate(grantedOverridesRef.current.hours, true)
              }}
              disabled={loading}
            >
              Continuer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/*
        Out-of-hours confirmation — same shape as the past-time confirm above, and deliberately so: moving a visit
        outside the posted hours is something clinics legitimately do, so it warns and lets the user proceed.
        Driven by the server's `outside_working_hours` code rather than a client-side hours check, so the rule
        (doctor override → clinic → unrestricted, in clinic-local time) stays in one place.
      */}
      <AlertDialog
        open={outsideHoursPrompt !== null}
        onOpenChange={(o) => { if (!o) setOutsideHoursPrompt(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            {/* « disponibilités », not « heures d'ouverture »: the same code also carries a practitioner's congé. */}
            <AlertDialogTitle>Enregistrer ce rendez-vous en dehors des disponibilités ?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <BookingPromptFacts message={outsideHoursPrompt} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setOutsideHoursPrompt(null)
                // `true` records the move as a deliberate exception (MarkBookedOutsideWorkingHours).
                void performUpdate(true, grantedOverridesRef.current.overlap)
              }}
              disabled={loading}
            >
              Continuer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {planSteps.stepsDialog}
      <DiscardChangesDialog guard={guard} />
    </>
  )
}


