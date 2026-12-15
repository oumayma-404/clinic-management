"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useCarriedDraft } from "@/lib/hooks/use-carried-draft"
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
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { Input } from "@/components/ui/input"
import { useDirtyGuard } from "@/lib/hooks/use-dirty-guard"
import { DiscardChangesDialog } from "@/components/ui/discard-changes-dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { TimeField } from "@/components/ui/time-field"
import { format, parseISO } from "date-fns"
import { CalendarIcon, Stethoscope, FileText, Check, ChevronsUpDown, ChevronDown, FlaskConical, History } from "lucide-react"
import { FreeDayPicker, FreeDayTimes, isoDay } from "@/components/free-slot-picker"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { useBookingFreeSlots } from "@/lib/hooks/use-free-slots"
import { cn } from "@/lib/utils"
import {
  AppointmentRecap,
  BookingPromptFacts,
  bookingSlotLabel,
  formatDurationFr,
  type AppointmentRecapModel,
} from "@/components/appointment-recap"
import { ModeSegmented } from "@/components/ui/mode-segmented"
import { appointmentsApi } from "@/lib/api/appointments"
import { patientsApi } from "@/lib/api/patients"
import { useAddProcedureTypeToCache, useProcedureTypes } from "@/lib/hooks/use-catalogues"
import {
  AppointmentActsPicker, actLabelsOf, continuationToSelectedAct, hasInvalidAgreedCost, negotiatedTotalOf,
  presetToSelectedAct, protocolError, toProcedurePayloads, totalActsDuration,
  type SelectedAct,
} from "@/components/appointment-acts-picker"
import { getErrorMessage } from "@/lib/errors"
import type { PresetPlanAct } from "@/components/appointment-acts-picker"

// Re-exported for the callers that have always imported it from this module. Its home is now
// `appointment-acts-picker`, beside `SelectedAct`.
export type { PresetPlanAct }
import type { ContinuableActDto, PatientDto, ProcedureTypeDto, TreatmentPlanDto } from "@/lib/api/types"
import { ApiError } from "@/lib/api/client"
import { planItemToPreset } from "@/components/treatment-plans/plan-next-action"
import type { PlanStepSuggestion } from "@/components/treatment-plans/plan-next-action"
import {
  usePatientPlanActs,
  resolveAttachedPlanId,
  materialiseTreatments,
  discardUnbookedTreatments,
} from "@/components/treatment-plans/use-patient-plan-acts"
import { ContinueTreatmentList, allPlanSuggestions } from "@/components/treatment-plans/plan-step-suggestion-notice"
import { useBookingPlanSteps } from "@/components/treatment-plans/use-booking-plan-steps"
import {
  DEFAULT_NEXT_LABEL,
  useContinuableActs,
  type ContinuationChoice,
} from "@/components/treatment-plans/continue-session-dialog"
import { toast } from "sonner"
import { useDoctors } from "@/lib/hooks/use-doctors"
import { useAppointmentOverlap } from "@/lib/hooks/use-appointment-overlap"
import { ApiErrorCode } from "@/lib/api/client"
import {
  legacyBookingNewPatient,
  useInlineNewPatient,
  type InlineNewPatientSnapshot,
} from "@/lib/hooks/use-inline-new-patient"
import { NewPatientFields } from "@/components/patients/new-patient-fields"
import { DuplicatePatientDialog } from "@/components/patients/duplicate-patient-dialog"
import { specialtyLabel } from "@/lib/specialties"
import {
  CABINET_WIDE,
  PRACTITIONER_REQUIRED_MESSAGE,
  initialDoctorId,
  practitionerRequired,
} from "@/lib/appointments/practitioner"

/**
 * A treatment-plan act offered for booking, as the plan workspace hands it over.
 *
 * <p>An array rather than the old single `presetPlanItemId`, because grouping is the point: « ces deux actes dans
 * la même séance » is one dialog opening with two entries, and « séparément » is two openings with one each. The
 * caller decides which — this dialog just books what it is given.</p>
 */

/**
 * The three refusals this dialog can talk the user through, and whether they have already said yes to each.
 *
 * <p>One object rather than three positional booleans on `performCreate`, because they compose: a booking can be
 * double-booked *and* out of hours *and* for a patient who looks like somebody already on file, and each
 * confirmation re-submits. Merging a partial grant into what was already given is what keeps the sequence from
 * looping back to a question the user has answered.</p>
 */
type CreateOverrides = {
  /** `allowOutsideWorkingHours` — the practitioner is closed then, and the user accepts the exception. */
  hours: boolean
  /** `allowOverlap` — the slot already holds a booking (a second chair, an emergency squeezed in). */
  overlap: boolean
  /** `allowDuplicate` on the patient create — a genuine namesake, not the patient already on file. */
  duplicatePatient: boolean
}

const NO_OVERRIDES: CreateOverrides = { hours: false, overlap: false, duplicatePatient: false }

/**
 * The offered visit lengths. Named because the row now also has to answer « is the current duration one of
 * these? » — a summed act list routinely is not, and before this that case highlighted nothing at all.
 */
const DURATION_PRESETS = [15, 30, 45, 60, 90, 120]

/**
 * The next quarter-hour on the wall clock, as the form's two time fields — the default for a caller that names
 * no time. Rolls to 00:00 past the last quarter of the day, which is a date the user is choosing anyway.
 *
 * <p>The browser's own clock is right for this and `todayLocalIso`'s caveat does not apply: the value is a
 * *wall-clock time* the user is about to see and correct, not a calendar day derived from an instant.</p>
 */
function nextQuarterHour(now: Date = new Date()): { hour: string; minute: string } {
  const next = new Date(now)
  next.setSeconds(0, 0)
  next.setMinutes(Math.ceil((next.getMinutes() + 1) / 15) * 15)
  return {
    hour: String(next.getHours()).padStart(2, "0"),
    minute: String(next.getMinutes()).padStart(2, "0"),
  }
}

/** What the booking dialog hands the shell (`clinic-pc-copy` D23). */
interface CarriedBooking {
  isBusySlot: boolean
  isNewPatient: boolean
  selectedPatientId: string
  /** The walk-in's fields and, once created, its id — booked onto after the switch, never created twice. */
  newPatient: InlineNewPatientSnapshot
  acts: SelectedAct[]
  durationTouched: boolean
  /** The bon this booking is the « RDV de pose » of — the agenda reopens the draft without the lab page's prop. */
  labOrder?: PresetLabOrder | null
  day: string | null
  doctorId: string
  startHour: string
  startMinute: string
  useEndTime: boolean
  endHour: string
  endMinute: string
  duration: string
  notes: string
  showNotes: boolean
}

interface CreateAppointmentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultDate?: Date
  defaultTime?: string
  /**
   * A calendar **day** to open on, for a caller that has no opinion about the hour — the step-interval booking,
   * whose due date is a day and nothing more. The time then defaults exactly as it does on an empty form.
   *
   * ⚠️ **Not interchangeable with `defaultDate`, and the difference is invisible in the value.** `defaultDate`
   * is an *instant*: the dialog reads its hour and minute as the time to book. A day-only value is midnight, so
   * passing one as `defaultDate` opens the form on **00:00** — a time no clinic books, silently, with no error
   * until « Créer » is pressed. `defaultDate` wins when both are supplied.
   */
  defaultDay?: Date
  /**
   * The visit's length, when the caller already knows it — today only the agenda's drag-across-hours does.
   *
   * ⚠️ **Supplying it also stops the acts' sum from overwriting the field.** A dragged span is an explicit
   * statement about how long the visit is, exactly like typing the number by hand, so it arrives with
   * `durationTouched` already true; without that the first act picked would silently replace the two hours the
   * user just painted with the catalogue's 30 minutes. It is still an ordinary editable field.
   */
  defaultDurationMinutes?: number
  /**
   * The appointment was created. Carries the booked **instant**, so the agenda can stay on the day the RDV was
   * booked for — see the note at the call site in `app/appointments/page.tsx`.
   */
  onSuccess?: (appointmentDateTime: Date) => void
  /** Fires with the new appointment's id after a successful create (e.g. waiting-list promote-and-book). */
  onCreated?: (appointmentId: string) => void
  /** Preselect an existing patient when booking from a patient's page ("Planifier un rendez-vous"). */
  defaultPatientId?: string
  /**
   * The dentist this booking is for, when the caller knows — the agenda's « Praticien » filter, a waiting-list
   * entry's preferred dentist. Ignored when not on the active roster; a carried draft and a choice made in the
   * form both win over it (cabinet-de-groupe US-1).
   */
  defaultDoctorId?: string
  /** When scheduling a treatment-plan step ("Planifier"): fixes the patient and links the appointment. */
  presetPatientId?: string
  presetPatientName?: string
  presetPlanId?: string
  /**
   * The plan acts this séance carries out — one entry books a single step, several book them **together in one
   * visit**, each keeping its own devis link so the plan reports all of them as planned.
   */
  presetPlanActs?: PresetPlanAct[]
  /**
   * A continuation the caller has ALREADY chosen — « Planifier la suite » on « Suites à planifier ».
   *
   * ⚠️ **It goes through the same builder as the in-dialog « Continuer » (`continuationToSelectedAct`)**, so
   * this is a second *pre-filler* and not a second materialiser: the devis is still minted by
   * `materialiseTreatments` when the booking is saved. The séance's name and « Prix du reste » are typed on the
   * row's own card. A door that created the plan itself
   * would be the trap `use-patient-plan-acts` records — one materialiser, not two — and it would also re-open
   * the defect the in-dialog door already paid for, where pressing « Annuler » on the booking left a numbered,
   * accepted devis for a séance nobody booked.
   *
   * ⚠️ Supply `presetPatientId` with it. The worklist row knows the patient, and a continuation whose patient
   * changes mid-dialog mints the FIRST patient's devis and is then refused.
   */
  presetContinuation?: ContinuationChoice
  /**
   * « Planifier la pose » from a bon de prothèse (`lab-order-fitting-booking`): fixes the patient, names the bon,
   * and sends its id so the booking and the « RDV de pose » link are one save — a refusal of either leaves both
   * untouched, so a « créer quand même » retry links exactly once. Supply `presetPatientId` with it.
   */
  presetLabOrder?: PresetLabOrder
}

/** The bon a booking is the « RDV de pose » of — what the dialog names and links. */
export interface PresetLabOrder {
  id: string
  /** « Couronne céramique · 46 ». */
  label: string
}

/**
 * A refusal that also says which devis this attempt already created, when it created one.
 *
 * ⚠️ Only on a refusal the user cannot confirm past. « Créneau occupé » and « heure dans le passé » re-enter
 * `performCreate` with the devis reused from `createdPlansRef`, so naming it there would announce a problem
 * that the very next click resolves.
 */
function withMintedDevis(message: string, numbers: string[]): string {
  if (numbers.length === 0) return message
  const which = numbers.length === 1 ? `le devis ${numbers[0]} a` : `les devis ${numbers.join(", ")} ont`
  return `${message} — ${which} déjà été créé ; le rendez-vous, non. Réessayez, ou fermez pour l'annuler.`
}

export function CreateAppointmentDialog({
  open,
  onOpenChange,
  defaultDate,
  defaultTime,
  defaultDay,
  defaultDurationMinutes,
  onSuccess,
  onCreated,
  defaultPatientId,
  defaultDoctorId,
  presetPatientId,
  presetPatientName,
  presetPlanId,
  presetPlanActs,
  presetContinuation,
  presetLabOrder,
}: CreateAppointmentDialogProps) {
  // True when this dialog was opened to schedule treatment-plan steps.
  const planActs = presetPlanActs ?? []
  const isPlanScheduling = planActs.length > 0

  /**
   * The patient is decided by the CALLER and this dialog may not change it.
   *
   * <p>Two openings are of that shape: scheduling a devis act from the workspace, and « Planifier la suite » on
   * « Suites à planifier ». Both name a patient the row already knows, and in both the séance is *about* that
   * patient's own record.</p>
   *
   * <p>⚠️ <b>It is a fixed identity and not merely a prefill, which is why a continuation does not go through
   * `defaultPatientId`.</b> A continuation carries a `pendingContinuation` keyed on one patient's fiche, so
   * changing patient mid-dialog either drops that row or — worse — saves and mints the FIRST patient's devis,
   * which the appointment is then refused for. Withholding the control is the only version of « don't do that »
   * that cannot be ignored.</p>
   *
   * <p>⚠️ It governs the patient block ALONE. `isPlanScheduling` additionally hides the acts picker, withholds
   * the continuation door and decides where `treatmentPlanId` comes from — none of which is true here: a
   * continuation is an ordinary séance that may carry other acts, and its card is where it is named and
   * priced.</p>
   */
  // A draft carried across a switch of server reopens on the agenda, whose dialog has no `presetLabOrder`.
  const [carriedLabOrder, setCarriedLabOrder] = useState<PresetLabOrder | null>(null)
  const labOrder = presetLabOrder ?? carriedLabOrder
  // A bon de prothèse names its patient too, and a pose booked for somebody else is refused server-side anyway.
  const patientIsFixed = isPlanScheduling || presetContinuation != null || labOrder != null
  // Patient state
  const [isBusySlot, setIsBusySlot] = useState(false)
  const [isNewPatient, setIsNewPatient] = useState(false)
  const [selectedPatientId, setSelectedPatientId] = useState("")
  /** « Nouveau patient »: the fields, their check and the create-once memory — shared with the devis form. */
  const newPatient = useInlineNewPatient()
  const [patients, setPatients] = useState<PatientDto[]>([])
  const [loadingPatients, setLoadingPatients] = useState(false)

  // Procedure type state
  // The tab's shared act catalogue — cached, so a reopened dialog no longer re-reads it.
  const catalogue = useProcedureTypes()
  const procedureTypes = catalogue.items
  const addProcedureTypeToCache = useAddProcedureTypeToCache()
  /** The acts of this séance — several are the normal case, not the exception. */
  const [selectedActs, setSelectedActs] = useState<SelectedAct[]>([])

  /*
   * The patient's own live devis — loaded HERE, from the patient picked in this dialog, which is the whole of
   * the gap this closes. Booking from the agenda is how anyone in a hurry books, and that path could not see a
   * devis at all: the acts were offered from the catalogue only, so a bridge's scellement went in as a loose act
   * and the devis went on reporting it as unplanned.
   *
   * ⚠️ Disabled while `isPlanScheduling` — the devis workspace's own « Planifier » already handed us the acts
   * (`presetPlanActs`) and the plan they belong to, so re-reading would be a second answer to a settled question.
   */
  const {
    plans: patientPlans,
    planActs: offeredPlanActs,
    planIdByItem,
    register: registerPlan,
    saveActTotal: saveTreatmentTotal,
  } = usePatientPlanActs(selectedPatientId, !isPlanScheduling && !isBusySlot)
  // « + Ajouter une séance au traitement » under a treatment act's « Séances » — the treatment page's own window.
  const planSteps = useBookingPlanSteps(patientPlans, registerPlan, isPlanScheduling ? presetPlanId : null)

  /**
   * « La suite » of a séance already done — the third door, for work that never had a devis. Loaded for a real
   * patient; offered while no devis act is on the séance (an appointment carries ONE treatment).
   */
  const continuable = useContinuableActs(selectedPatientId, open && !isBusySlot && !isPlanScheduling)
  const continuationOffered =
    !isBusySlot && !isPlanScheduling && !!selectedPatientId && !selectedActs.some((a) => a.treatmentPlanItemId)

  /**
   * The act the dialog offers unprompted, or null.
   *
   * <p>⚠️ Withdrawn the moment ANY devis act is on the séance — the dentist is plainly dealing with the plan and
   * a reminder about it becomes an obstacle — and withdrawn for good once dismissed. Dismissal is keyed on the
   * patient, so choosing a different one asks the question again about a different mouth.</p>
   */
  const [dismissedSuggestionFor, setDismissedSuggestionFor] = useState<string | null>(null)
  const suggestions = useMemo(() => {
    if (isPlanScheduling || isBusySlot || !selectedPatientId) return null
    // ⚠️ And withdrawn for a pending continuation too — that row already holds the one treatment an appointment
    // can carry, so offering the suggestion beside it would be inviting the refusal `protocolError` now raises.
    if (selectedActs.some((a) => a.treatmentPlanItemId || a.pendingContinuation)) return null
    return allPlanSuggestions(patientPlans)
  }, [isPlanScheduling, isBusySlot, selectedPatientId, selectedActs, patientPlans])

  /**
   * Put one devis act — with the step it is waiting on — onto the séance being booked. The shared tail of all
   * doors: the « Continuer un traitement » cards, « Créer le devis et planifier la 1re séance », and the save.
   *
   * <p>⚠️ <b>`registerPlan` is not optional.</b> The act carries a `treatmentPlanItemId`, and
   * `resolveAttachedPlanId` reads `planIdByItem` to fill the appointment's own `treatmentPlanId`; a plan created
   * seconds ago is in neither, so without this the save is refused outright with « Le plan de traitement est
   * requis pour lier l'acte. » — the feature turned down by its own client, on the one booking it exists for.
   * Registering a plan the hook already loaded is a harmless no-op, which is what lets one path serve all three.</p>
   *
   * <p>⚠️ <b>The item is a parameter, never `plan.items[0]`.</b> A devis may carry several acts and the
   * suggestion names one of them; taking the first would book the wrong act with entirely plausible screens.</p>
   */
  const attachPlanAct = useCallback(
    (
      plan: TreatmentPlanDto,
      item: TreatmentPlanDto["items"][number],
      /** Replaces a matching row rather than appending — the protocol offer rewrites the act it was pressed on. */
      replace?: (previous: SelectedAct) => boolean,
    ) => {
      registerPlan(plan)
      const act = presetToSelectedAct(
        planItemToPreset(plan, item, (i) => i.procedureTypeId ?? undefined),
        procedureTypes,
      )
      setSelectedActs((prev) =>
        replace && prev.some(replace) ? prev.map((a) => (replace(a) ? act : a)) : [...prev, act],
      )
    },
    [registerPlan, procedureTypes],
  )

  /**
   * The treatments this dialog has already created, keyed on the catalogue act.
   *
   * ⚠️ A ref, and it survives a failed attempt on purpose — `performCreate` runs again from the top on every
   * confirmation the server asks for (slot taken, out of hours, past time). Without it, one « créer quand
   * même » on a taken slot would leave the patient with two identical treatments. Exactly
   * the created patient's reason (`useInlineNewPatient`), one object over. See {@link materialiseTreatments}.
   */
  const createdPlansRef = useRef<Map<string, TreatmentPlanDto>>(new Map())
  /** True once the visit is saved — a close before that undoes every plan in `createdPlansRef` (E4). */
  const visitSavedRef = useRef(false)

  /**
   * A pending continuation belongs to the patient whose fiche it continues, so changing patient drops it.
   *
   * ⚠️ Without this the row survives the switch and the save creates the FIRST patient's devis, then has the
   * booking refused because the plan is not the second patient's — the orphan this whole change removes,
   * through the one door still open to it. A devis act picked from « Actes du devis » is the other row keyed to
   * a patient's own record, and it goes too: kept, the save was refused « Plan de traitement introuvable » for
   * a devis the new patient does not have. So does the plan memo, which is keyed on the act and not the patient.
   */
  const continuationPatientRef = useRef(selectedPatientId)
  useEffect(() => {
    if (continuationPatientRef.current === selectedPatientId) return
    continuationPatientRef.current = selectedPatientId
    // A fixed patient is being SEEDED, not changed — its preset devis acts are the booking.
    if (patientIsFixed) return
    if (createdPlansRef.current.size > 0) void discardUnbookedTreatments(createdPlansRef.current)
    createdPlansRef.current = new Map()
    setSelectedActs((prev) =>
      prev.some((a) => a.pendingContinuation || a.treatmentPlanItemId)
        ? prev.filter((a) => !a.pendingContinuation && !a.treatmentPlanItemId)
        : prev,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPatientId])

  /**
   * Accepting one of them: that act (and the step it is waiting on) becomes this séance's act.
   *
   * <p>⚠️ Takes the suggestion it was pressed on. With several treatments listed, reading « the » suggestion
   * would book the top row whichever button was pressed — and every row is a plausible, priced devis act, so
   * the mistake would be found by whoever later wondered why the wrong treatment advanced.</p>
   *
   * <p>Accepting any row withdraws the whole notice, because the séance then carries a devis act — which is
   * also what keeps a dentist from attaching two devis to one visit, a state `resolveAttachedPlanId` refuses
   * at save time.</p>
   */
  const acceptSuggestion = useCallback(
    (suggestion: PlanStepSuggestion) => {
      // Appended, never a replacement: a dentist who has already picked « Consultation » is adding the
      // scellement to that visit, not booking a different one.
      attachPlanAct(suggestion.plan, suggestion.item)
    },
    [attachPlanAct],
  )

  /**
   * « Continuer » on a past séance: its row goes on the séance at once. **Nothing is created here** — the
   * devis is minted by `materialiseTreatments` on save, so « Annuler » leaves nothing behind.
   *
   * ⚠️ **Replaces, never appends.** An appointment carries ONE `TreatmentPlanId`, so a second continuation
   * would mint two devis and only then be refused.
   */
  const addContinuation = (act: ContinuableActDto) => {
    setSelectedActs((prev) => {
      const row = continuationToSelectedAct(act, DEFAULT_NEXT_LABEL, null, procedureTypes)
      const at = prev.findIndex((a) => a.pendingContinuation)
      return at >= 0 ? prev.map((a, i) => (i === at ? row : a)) : [...prev, row]
    })
    toast.success("Séance ajoutée — son devis sera créé à l'enregistrement du RDV.")
  }
  const loadingProcedureTypes = catalogue.loading
  /** Has the catalog read SETTLED — loaded or failed? See the plan-act seeding effect. */
  const procedureTypesLoaded = !catalogue.loading
  // AC-P3.31 — why the acte list is empty, so an unreachable server is not mistaken for an empty catalogue. Not
  // blocking (the dialog still saves), so an inline explanation next to the list rather than a form-level error.
  const procedureTypesError = catalogue.failed
    ? getErrorMessage(catalogue.error, "La liste des actes n'a pas pu être chargée.")
    : null
  /**
   * Has the user set the duration themselves? Until they do, it follows the **sum** of the chosen acts. After they
   * do it is left alone: auto-summing over a hand-typed 45 min would silently undo an explicit decision, and the
   * summed default is a convenience, not a rule.
   *
   * ⚠️ A dragged span starts it **true**. Painting 09:00 → 11:00 on the agenda is the same kind of decision as
   * typing 120, so it must survive picking the acts — otherwise the first act chosen replaces the two hours the
   * user just drew with the catalogue's 30 minutes, which is the one thing that would make the gesture pointless.
   */
  const [durationTouched, setDurationTouched] = useState(defaultDurationMinutes !== undefined)

  // Appointment details
  const [date, setDate] = useState<Date | undefined>(defaultDate || defaultDay || new Date())
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>("")
  // `appointmentType` removed with the `Type: ` prefix (AC-P1.51). It had no input control of its own — it was
  // only ever set from `presetProcedureName` when scheduling a plan act, purely to build that prefix. The act
  // reaches the appointment through `procedureTypeId`, which `presetProcedureTypeId` already preselects.
  
  // Load doctors list
  const { doctors, currentUserDoctor, isLoading: loadingDoctors } = useDoctors()

  /**
   * Has the dentist been decided for this opening — by the seed below, a carried draft or the user? Once it has,
   * nothing re-seeds it: a « créneau occupé » set to « Tout le cabinet » must stay empty.
   */
  const doctorDecidedRef = useRef(false)
  /**
   * Has the time been decided for this opening — by the free-slot seed below, a pick, a typed time or a carried
   * draft? Until it has, a booking opened without a time may be moved onto the first free start.
   */
  const slotDecidedRef = useRef(false)
  /** The seed has just moved the date: the window effect's render still holds the old day. */
  const slotJustSeededRef = useRef(false)

  // The dentist a new booking opens on, decided once the roster is read: the caller's (the agenda filter), else the
  // signed-in dentist, else the cabinet's only one. A secretary used to start on an empty field, which is how 90 of
  // 121 secretary-booked RDV on prod named no dentist (cabinet-de-groupe US-1).
  useEffect(() => {
    if (!open || doctorDecidedRef.current || loadingDoctors) return
    doctorDecidedRef.current = true
    const seed = initialDoctorId(doctors, defaultDoctorId, currentUserDoctor?.id)
    if (seed) setSelectedDoctorId(seed)
  }, [open, loadingDoctors, doctors, defaultDoctorId, currentUserDoctor])

  /**
   * The time the form opens on: the caller's, else **the next quarter-hour from now**.
   *
   * <p>⚠️ The fallback was a hardcoded <b>09:00</b>, and it is what made « Planifier l'étape » — the feature's
   * own booking entry point, and the action a dentist repeats most — the one place in the app whose time default
   * is wrong for most of the working day. That path supplies neither a date nor a time, so at 11:43 the sheet
   * opened on 09:00 and « Créer le rendez-vous » answered « Heure dans le passé », then « Créneau déjà occupé »,
   * because 09:00 is both past *and* taken: three modals and three POSTs to book one séance. The agenda's
   * « Nouveau » has always passed the current time, which is why it never showed this. The sharper risk is
   * habituation — a dentist who taps « Continuer » past « Heure dans le passé » out of habit has just booked the
   * next séance of an implant into a morning that has gone.</p>
   */
  const getInitialTime = () => {
    if (defaultDate) {
      return {
        hour: String(defaultDate.getHours()).padStart(2, "0"),
        minute: String(defaultDate.getMinutes()).padStart(2, "0")
      }
    }
    if (defaultTime) {
      const [hour, minute] = defaultTime.split(":")
      return {
        hour: hour || nextQuarterHour().hour,
        minute: minute || nextQuarterHour().minute
      }
    }
    return nextQuarterHour()
  }

  const initialTime = getInitialTime()
  const [startHour, setStartHour] = useState(initialTime.hour)
  const [startMinute, setStartMinute] = useState(initialTime.minute)
  const [useEndTime, setUseEndTime] = useState(false)
  const [endHour, setEndHour] = useState("10")
  const [endMinute, setEndMinute] = useState("00")
  const [duration, setDuration] = useState(defaultDurationMinutes ? String(defaultDurationMinutes) : "30")

  const [notes, setNotes] = useState("")
  /**
   * Is « Notes et options » open? Closed by default: a titled card with an icon for one optional textarea cost as
   * much height as the patient, on the form whose whole problem was that it did not fit.
   */
  const [showNotes, setShowNotes] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [patientPickerOpen, setPatientPickerOpen] = useState(false)
  const [showPastTimeConfirm, setShowPastTimeConfirm] = useState(false)
  // The server's out-of-hours reason (« Dr X : Le cabinet est fermé le samedi. ») while the confirm is open,
  // or null. Holds the message rather than a boolean so the prompt can name the closed period the server
  // actually objected to, instead of a vague « en dehors des horaires ».
  const [outsideHoursPrompt, setOutsideHoursPrompt] = useState<string | null>(null)
  // Double-booking prompt — the collision is advisory, exactly like the out-of-hours one below.
  const [slotTakenPrompt, setSlotTakenPrompt] = useState<string | null>(null)
  /**
   * « Ce patient existe déjà : … » — the server's own refusal while the confirm is open, or null. Same advisory
   * shape as the two above: the message names who was matched and why, so the prompt shows it verbatim instead of
   * inventing a vaguer sentence.
   */
  const [duplicatePatientPrompt, setDuplicatePatientPrompt] = useState<string | null>(null)
  /**
   * Overrides the user has already granted in this submit sequence.
   *
   * <p>Needed because the server checks the collision BEFORE the working hours, so a booking that is both
   * double-booked and out-of-hours prompts twice. Without carrying the first grant forward, confirming the overlap
   * and then confirming the hours would retry with `allowOverlap` lost and prompt for the overlap again — a loop.
   * `performCreate` merges into this rather than replacing it, so each grant survives the next prompt; a fresh
   * `handleSubmit` resets it, because a re-submit after editing the time deserves to be asked again.</p>
   */
  const grantedOverridesRef = useRef<CreateOverrides>({ ...NO_OVERRIDES })

  /**
   * ⚠️ `performCreate` is re-entered by design — the slot-taken, out-of-hours and past-time confirmations all call it
   * again — so the patient it creates is created ONCE and reused by every retry (`useInlineNewPatient`'s ref). That
   * is the fix for a walk-in booked into a taken slot ending up on /patients twice.
   */
  const patientAlreadyCreated = newPatient.alreadyCreated


  // Load patients when the dialog opens (the act catalogue is the shared cached read above).
  useEffect(() => {
    if (open) {
      loadPatients()
    }
  }, [open])

  // When opened to schedule a plan step, fix the patient. The act name no longer goes into the notes
  // (AC-P1.51) — the effect below preselects `procedureTypeId`, which is where the act belongs.
  //
  // ⚠️ **Gated on `patientIsFixed`, never on `isPlanScheduling`** — that was a real defect, reported the first
  // time the worklist's « Planifier la suite » was pressed. A caller handing in a `presetContinuation` has no
  // plan acts (the devis does not exist yet, `materialiseTreatments` mints it on save), so `isPlanScheduling`
  // is false and `presetPatientId` was read by nothing: the dialog opened with an empty patient picker on a
  // row that knows exactly whose act it is.
  useEffect(() => {
    if (open && patientIsFixed) {
      setIsBusySlot(false)
      setIsNewPatient(false)
      if (presetPatientId) setSelectedPatientId(presetPatientId)
    }
  }, [open, patientIsFixed, presetPatientId])

  /**
   * Seed the act list from the plan acts once the catalog has loaded (it arrives async, so this cannot live in the
   * effect above).
   *
   * <p>An act whose procedure is **not** in the loaded catalog — a stale id, or a devis line the clinic never
   * turned into a catalog act — is seeded as a **link-only** row rather than dropped. It carries no duration or
   * colour, but it does carry its devis link, which is the whole reason the visit is being booked.</p>
   *
   * <p>Only fills an untouched list, so reopening the dialog never overwrites acts the user just added.</p>
   *
   * <p>⚠️ <b>It must wait for the catalog to have SETTLED.</b> The `selectedActs.length > 0` guard makes this a
   * seed-once effect, so the first pass — which runs on the same tick the fetch is *started*, against an empty
   * `procedureTypes` — used to win: every act was seeded link-only, the later pass bailed out, and the séance
   * kept the default 30 minutes however many acts it held. « Planifier ensemble » on three acts therefore
   * booked a 30-minute slot and double-booked whatever followed. `procedureTypesLoaded` also flips on
   * *failure*, so an unreachable catalog still seeds link-only rows and the devis link survives.</p>
   */
  useEffect(() => {
    if (!open || !isPlanScheduling || !procedureTypesLoaded || selectedActs.length > 0) return
    // One mapping, shared with the edit dialog's « Actes du devis » group — see `presetToSelectedAct`.
    setSelectedActs(planActs.map((a) => presetToSelectedAct(a, procedureTypes)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isPlanScheduling, procedureTypes, procedureTypesLoaded])

  /**
   * The same seed-once effect for a continuation handed in by « Suites à planifier » — see
   * {@link CreateAppointmentDialogProps.presetContinuation}.
   *
   * <p>⚠️ It waits for `procedureTypesLoaded` for the plan seed's reason: `continuationToSelectedAct` resolves
   * the original act's `procedureTypeId` against the catalogue for its name, its colour and its duration, and a
   * pass against an empty list seeds a nameless row. `procedureTypesLoaded` flips on **failure** too, so an
   * unreachable catalogue still seeds the row and the continuation survives.</p>
   *
   * <p>⚠️ `selectedActs.length > 0` makes it seed once, so re-opening the dialog never overwrites what the user
   * has since picked — and it is what keeps the in-dialog door authoritative when both are used.</p>
   */
  useEffect(() => {
    if (!open || !presetContinuation || !procedureTypesLoaded || selectedActs.length > 0) return
    setSelectedActs([
      continuationToSelectedAct(
        presetContinuation.previous,
        presetContinuation.nextStepLabel,
        presetContinuation.remainingWorkCost,
        procedureTypes,
      ),
    ])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetContinuation, procedureTypes, procedureTypesLoaded])

  /**
   * The visit's length follows the sum of its acts until the user says otherwise. This is what makes grouping
   * usable: three acts booked into one séance need the room for three, and a séance that inherited only the first
   * act's 30 minutes would collide with whatever is booked after it on every calendar it appears on.
   */
  useEffect(() => {
    if (!open || durationTouched || useEndTime) return
    const total = totalActsDuration(selectedActs, procedureTypes)
    if (total > 0) setDuration(String(total))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedActs, procedureTypes, durationTouched, useEndTime])

  // Booking from a patient's page ("Planifier un rendez-vous"): preselect that patient (existing patient,
  // not a busy slot / not the inline-new-patient form). Plan scheduling takes precedence when both apply.
  useEffect(() => {
    if (open && !isPlanScheduling && defaultPatientId) {
      setIsBusySlot(false)
      setIsNewPatient(false)
      setSelectedPatientId(defaultPatientId)
    }
  }, [open, isPlanScheduling, defaultPatientId])

  // Update date and time when the caller's date/day/time changes (when dialog is open)
  useEffect(() => {
    if (!open || !(defaultDate || defaultTime || defaultDay)) return
    if (defaultDate) {
      // An instant: the day for the picker, and its own hour and minute as the time.
      const dateOnly = new Date(defaultDate)
      dateOnly.setHours(0, 0, 0, 0)
      setDate(dateOnly)
      setStartHour(String(defaultDate.getHours()).padStart(2, "0"))
      setStartMinute(String(defaultDate.getMinutes()).padStart(2, "0"))
      return
    }
    if (defaultDay) {
      // A day, and nothing about the hour: the time keeps the form's own default.
      const dayOnly = new Date(defaultDay)
      dayOnly.setHours(0, 0, 0, 0)
      setDate(dayOnly)
    }
    if (defaultTime) {
      const [hour, minute] = defaultTime.split(":")
      const fallback = nextQuarterHour()
      setStartHour(hour || fallback.hour)
      setStartMinute(minute || fallback.minute)
    }
  }, [open, defaultDate, defaultTime, defaultDay])

  /*
   * A dragged span, applied on open. Separate from the date/time effect above because it must also fire for a
   * caller that supplies a duration and no date — and because it is the one prop that arrives already *touched*.
   */
  useEffect(() => {
    if (!open || defaultDurationMinutes === undefined) return
    setDuration(String(defaultDurationMinutes))
    setUseEndTime(false)
    setDurationTouched(true)
  }, [open, defaultDurationMinutes])

  // Reset form when dialog closes
  useEffect(() => {
    if (!open) {
      // ⚠️ `isBusySlot` belongs in this list and was the one field missing from it: the switch stayed on across
      // openings, so the booking right after a « créneau occupé » silently offered no patient at all.
      setIsBusySlot(false)
      setIsNewPatient(false)
      setSelectedPatientId("")
      // The created-patient memory ends with the dialog too: a new booking starts from a blank new-patient form, and
      // reusing an id across two openings would attach an unrelated appointment to whoever was created last.
      newPatient.reset()
      setSelectedDoctorId("")
      doctorDecidedRef.current = false
      slotDecidedRef.current = false
      slotJustSeededRef.current = false
      setSelectedActs([])
      setCarriedLabOrder(null)
      // Back to the caller's own defaults, not to the hardcoded pair: this dialog is a long-lived instance the
      // agenda re-opens with a different span each time, so resetting to « 30 · untouched » would discard the
      // duration the very next drag is about to supply.
      setDurationTouched(defaultDurationMinutes !== undefined)
      const initialTime = getInitialTime()
      setStartHour(initialTime.hour)
      setStartMinute(initialTime.minute)
      setUseEndTime(false)
      setEndHour("10")
      setEndMinute("00")
      setDuration(defaultDurationMinutes ? String(defaultDurationMinutes) : "30")
      setNotes("")
      setShowNotes(false)
      setError(null)
      setPatientPickerOpen(false)
      setShowPastTimeConfirm(false)
      setSlotTakenPrompt(null)
      setOutsideHoursPrompt(null)
      setDuplicatePatientPrompt(null)
      // Same reason, and the consequence is worse: a treatment reused across two openings would attach a
      // second patient's séance to the first patient's plan. One that no visit was saved for is undone.
      if (!visitSavedRef.current && createdPlansRef.current.size > 0) {
        void discardUnbookedTreatments(createdPlansRef.current)
      }
      visitSavedRef.current = false
      createdPlansRef.current = new Map()
      grantedOverridesRef.current = { ...NO_OVERRIDES }
      // Reset date to the caller's instant, else its day, else today
      setDate(defaultDate || defaultDay || new Date())
    }
  }, [open])

  const loadPatients = async () => {
    try {
      setLoadingPatients(true)
      const data = await patientsApi.list()
      setPatients(data)
    } catch (err) {
      console.error("Failed to load patients:", err)
      if (err instanceof ApiError) {
        setError(`Échec du chargement des patients : ${err.message}`)
      } else {
        setError("Échec du chargement des patients. Veuillez réessayer.")
      }
    } finally {
      setLoadingPatients(false)
    }
  }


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

  /*
   * « Créneaux libres » — « Reporter »'s list, for a booking opened WITHOUT a time (the patient file, a treatment, a
   * bon de prothèse…). An agenda click already chose its time, and a « créneau occupé » is not a visit to fit in.
   * It reads the form's own practitioner and length, and a pick writes into the Date and Heure fields above, which
   * stay the way to type any other time.
   */
  const offersFreeSlots = open && !defaultDate && !defaultTime && !isBusySlot
  const dateIso = date ? isoDay(date) : isoDay(new Date())
  const [slotWindowFrom, setSlotWindowFrom] = useState<string | undefined>(undefined)
  const freeSlots = useBookingFreeSlots({
    doctorId: selectedDoctorId || undefined,
    durationMinutes: calculatedDuration,
    from: slotWindowFrom,
    enabled: offersFreeSlots,
  })
  /*
   * Opened without a time, the form starts on the next quarter-hour — which after hours, on a closed day or in a full
   * morning is no free time at all, so « Créer » met an out-of-hours prompt (QA run 1, F-1). Land where « Reporter »
   * lands: the first free start — on the caller's day when it named one (a step's due date), else the first free day.
   * Once per opening, and never over a time somebody chose. Declared BEFORE the window effect, which it tells to wait.
   */
  useEffect(() => {
    if (!offersFreeSlots || slotDecidedRef.current || freeSlots.loading || !freeSlots.days) return
    const target = defaultDay
      ? freeSlots.days.find((d) => d.date === isoDay(defaultDay))
      : freeSlots.days.find((d) => d.state === "Open" && d.starts.length > 0)
    // The caller's day is outside the window read so far: the effect below reads a window starting there.
    if (defaultDay && !target) return
    slotDecidedRef.current = true
    const start = target?.starts[0]
    if (!target || !start) return
    if (!defaultDay && target.date !== dateIso) {
      slotJustSeededRef.current = true
      setDate(parseISO(target.date))
    }
    const [hour, minute] = start.split(":")
    setStartHour(hour)
    setStartMinute(minute)
  }, [offersFreeSlots, freeSlots.loading, freeSlots.days, defaultDay, dateIso])
  // A date typed outside the window read so far: read a window starting there, so its times can be listed.
  useEffect(() => {
    if (!offersFreeSlots || freeSlots.loading || !freeSlots.days) return
    if (slotJustSeededRef.current) {
      slotJustSeededRef.current = false
      return
    }
    if (!freeSlots.days.some((d) => d.date === dateIso)) setSlotWindowFrom(dateIso)
  }, [offersFreeSlots, freeSlots.loading, freeSlots.days, dateIso])
  useEffect(() => {
    if (!open) setSlotWindowFrom(undefined)
  }, [open])

  // Display name of the currently-selected patient (for the searchable picker trigger).
  const selectedPatientName = useMemo(() => {
    const patient = patients.find((p) => p.id === selectedPatientId)
    return patient ? `${patient.firstName} ${patient.lastName}` : ""
  }, [patients, selectedPatientId])

  // Overlap detection: a same-practitioner clash blocks Save (mirrors the server guard); an
  // other-practitioner overlap stays an advisory amber hint.
  const { warning: overlapWarning, samePractitioner: overlapSamePractitioner } = useAppointmentOverlap({
    enabled: open,
    date,
    startHour,
    startMinute,
    durationMinutes: calculatedDuration,
    doctorId: selectedDoctorId || undefined,
  })

  /**
   * The acts' names for the récapitulatif, from the picker's own shared resolver — so the pane cannot name an
   * act differently from the list the user is reading beside it, and a bridge booked across two steps is one
   * entry naming both (« Couronne / bridge — Préparation, Empreinte ») rather than the act's name twice.
   */
  const actNames = useMemo(
    () => actLabelsOf(selectedActs, procedureTypes),
    [selectedActs, procedureTypes],
  )


  /** The lead act's colour — what the agenda will actually paint this block with. */
  const leadColorHex = useMemo(() => {
    const lead = selectedActs.find((a) => a.procedureTypeId)
    if (!lead) return null
    return procedureTypes.find((p) => p.id === lead.procedureTypeId)?.colorHex ?? null
  }, [selectedActs, procedureTypes])

  const selectedDoctorName = useMemo(
    () => doctors.find((d) => d.id === selectedDoctorId)?.name ?? null,
    [doctors, selectedDoctorId],
  )

  /**
   * What the récapitulatif states — every field derived from the form beside it, nothing fetched and nothing
   * invented. See `appointment-recap.tsx` for why that constraint is load-bearing rather than incidental.
   */
  const recapModel: AppointmentRecapModel = {
    kind: isBusySlot ? "busy" : "patient",
    patientName: isBusySlot
      ? null
      : isPlanScheduling
        ? presetPatientName ?? null
        : isNewPatient
          ? newPatient.typedName
          : selectedPatientName || null,
    colorHex: leadColorHex,
    date,
    startHour,
    startMinute,
    durationMinutes: calculatedDuration,
    actNames,
    negotiatedTotal: negotiatedTotalOf(selectedActs, procedureTypes),
    doctorName: selectedDoctorName,
    doctorId: selectedDoctorId || null,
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

  // Synchronous validation; sets an error message and returns false on the first failure.
  const validateForm = (): boolean => {
    if (!isBusySlot) {
      if (isNewPatient) {
        // A name is required, a number only if given (`useInlineNewPatient.validate`).
        const invalid = newPatient.validate()
        if (invalid) {
          setError(invalid)
          return false
        }
      } else if (!selectedPatientId) {
        setError("Sélectionnez un patient.")
        return false
      }

      // A patient RDV in a cabinet of several dentists names one — the server refuses it otherwise.
      if (practitionerRequired(doctors, true) && !selectedDoctorId) {
        setError(PRACTITIONER_REQUIRED_MESSAGE)
        return false
      }
    }

    if (!date) {
      setError("Sélectionnez une date.")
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

    // Refused here rather than sent: `agreedCostOf` reads an unparseable amount as null, so a typo like « 12O »
    // would book the visit silently at the catalogue tarif — the one figure the user was overriding.
    if (selectedActs.some(hasInvalidAgreedCost)) {
      setError("Prix d'un acte invalide — par exemple 120,000.")
      return false
    }

    // ⚠️ Refused here, before the patient is created: a blank séance name reaches `SetSteps` as a refusal on
    // the *treatment*, by which point the walk-in has a record and the booking is half-made.
    const protocol = protocolError(selectedActs)
    if (protocol) {
      setError(protocol)
      return false
    }

    return true
  }

  // Performs the actual create (patient creation + appointment). Called directly, or from either
  // confirmation dialog once the user confirms (past time, AC-2; out-of-hours, AC-P1.31).
  const performCreate = async (overrides: Partial<CreateOverrides> = {}) => {
    // Merge, never replace: a grant given to an earlier prompt in this same sequence must survive the next one.
    const granted: CreateOverrides = { ...grantedOverridesRef.current, ...overrides }
    grantedOverridesRef.current = granted
    const { hours: allowOutsideWorkingHours, overlap: allowOverlap } = granted
    setError(null)
    setLoading(true)

    /*
     * The devis this attempt minted, named in the refusal below if the booking then fails.
     *
     * ⚠️ Declared OUTSIDE the try so the catch can read it. A continuation's devis is numbered and accepted,
     * so it cannot be un-minted — and the window between creating it and the appointment landing is the one
     * place that is still true. The form keeps the rewritten rows (they now carry the real number), but a
     * dentist reading a server refusal has no reason to look at them, and pressing Annuler on that screen is
     * exactly the gesture this whole change exists to make safe. So the refusal says it outright.
     */
    let mintedNumbers: string[] = []

    try {
      let patientId: string | null = null

      // Create new patient if needed (only if not a busy slot)
      if (!isBusySlot) {
        patientId = selectedPatientId
        if (isNewPatient) {
          /*
           * ⚠️ Reuse before create. This block runs again on every confirmation the server asks for — slot taken,
           * out of hours, past time — and it used to call `patientsApi.create` each time, which is exactly how the
           * reported duplicate happened: one « créer quand même » on a taken slot, two patients on /patients.
           *
           * The already-created patient is committed and cannot be withdrawn, so the retry books the appointment
           * onto it. Nothing else in this function needs to know a retry is in progress.
           */
          const created = await newPatient.ensureCreated(granted.duplicatePatient)
          if (created.kind === "duplicate") {
            // « Ce patient existe déjà » is a question, not a dead end — two people really can share a name.
            setDuplicatePatientPrompt(created.message)
            setLoading(false)
            return
          }
          if (created.kind === "failed") {
            setError(created.error)
            setLoading(false)
            return
          }
          patientId = created.id
        }
      }

      const appointmentDateTime = buildAppointmentDateTime()
      if (!appointmentDateTime) {
        setError("Sélectionnez une date.")
        setLoading(false)
        return
      }

      // AC-P1.51: the `Type: ` prefix writer is gone — the act is carried by `procedureTypeId` alone.
      //
      // This dialog was the source of the divergence: when scheduling a plan step it wrote
      // `Type: <presetProcedureName>` unconditionally, while `procedureTypeId` was filled by a *separate*
      // guarded effect that could no-op (a stale or cross-clinic id) or bail (the user had already picked
      // something). The note then said one act and the column another.
      const appointmentNotes = notes.trim()

      /*
       * The treatments, before the appointment that carries them. An act the dentist left split becomes an
       * un-numbered draft treatment here, and a séance they chose to continue becomes a numbered devis — each
       * of their rows then becomes that treatment's séance.
       *
       * ⚠️ **Here and not when the act was picked**, which is the whole design — see
       * `SelectedAct.plannedProtocol` and `SelectedAct.pendingContinuation`. `patientId` above may have been
       * created seconds ago (« Nouveau patient »), and that case had no way to follow a treatment at all; and
       * « Annuler » must leave nothing behind, which is what the continuation door did not do.
       *
       * ⚠️ A failure here stops the booking rather than booking a visit whose treatment does not exist: the
       * act would be saved at its catalogue tarif with no séances behind it, which is a silently different
       * appointment from the one on screen.
       */
      let actsToSend = selectedActs
      let freshPlanIds: Record<string, string> = {}
      if (!isBusySlot && patientId) {
        try {
          const materialised = await materialiseTreatments(
            selectedActs, procedureTypes, patientId, createdPlansRef.current, selectedDoctorId,
          )
          actsToSend = materialised.acts
          freshPlanIds = materialised.planIdByItem
          materialised.plans.forEach(registerPlan)
          // Only a NUMBERED one is worth naming: « Suivre ce traitement » makes an un-numbered Draft that is
          // clinically live and financially inert, and there is nothing for the dentist to go and cancel.
          mintedNumbers = materialised.plans.map((x) => x.number).filter((n): n is string => !!n)
          // Kept in state too, so a server refusal below leaves the form showing what actually exists.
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

      // The séance's acts. A « créneau occupé » carries none by definition — no patient, so no clinical act.
      // A row with a null procedure is a devis link with no catalog act behind it; the server accepts those and
      // names them from the plan step's désignation.
      const procedures = isBusySlot ? [] : toProcedurePayloads(actsToSend)

      // Create appointment
      /*
       * ⚠️ The devis this séance belongs to, derived from the acts the user attached — NOT from `presetPlanId`
       * alone. That scalar only exists when the dialog was opened from a devis workspace, and an act picked from
       * « Actes du devis » or accepted from the suggestion belongs to a devis this dialog was never told about:
       * without deriving it the server refuses the save with « Le plan de traitement est requis pour lier
       * l'acte. » — the feature turned down by its own client.
       */
      // ⚠️ Merged, not `planIdByItem` alone: a treatment created moments ago cannot be in the read this hook
      // did when the patient was picked, and `registerPlan` above is a state write this tick cannot see.
      const attachedPlan = resolveAttachedPlanId(actsToSend, { ...planIdByItem, ...freshPlanIds })
      if (attachedPlan.error) {
        setError(attachedPlan.error)
        setLoading(false)
        return
      }

      const created = await appointmentsApi.create({
        patientId,
        appointmentDateTime: appointmentDateTime.toISOString(),
        durationMinutes: calculatedDuration,
        doctorId: selectedDoctorId || undefined,
        notes: appointmentNotes || undefined,
        // The devis links ride on the act rows, so the single-act `treatmentPlanItemId` is deliberately not sent:
        // the server derives that scalar from the list, and sending both risks naming a different lead act.
        procedures,
        treatmentPlanId: isPlanScheduling ? presetPlanId : attachedPlan.planId,
        allowOutsideWorkingHours: allowOutsideWorkingHours || undefined,
        allowOverlap: allowOverlap || undefined,
        labWorkOrderIds: labOrder ? [labOrder.id] : undefined,
      })

      visitSavedRef.current = true
      onCreated?.(created.id)
      onSuccess?.(appointmentDateTime)
      onOpenChange(false)
    } catch (err) {
      if (err instanceof ApiError) {
        // Out-of-hours is a warning, not a refusal: offer to proceed instead of leaving the user stuck. Guarded
        // on `!allowOutsideWorkingHours` so a re-submit that somehow still refuses surfaces as a real error
        // rather than reopening the same prompt forever.
        if (err.code === ApiErrorCode.SlotTaken && !allowOverlap) {
          setSlotTakenPrompt(err.message)
        } else if (err.code === ApiErrorCode.OutsideWorkingHours && !allowOutsideWorkingHours) {
          setOutsideHoursPrompt(err.message)
        } else {
          setError(withMintedDevis(err.message, mintedNumbers))
        }
      } else {
        setError(withMintedDevis("Échec de la création du rendez-vous", mintedNumbers))
      }
    } finally {
      setLoading(false)
    }
  }

  /*
   * `clinic-pc-copy` D23 / AC-3.2 — a booking being typed survives the app switching server. It reopens on the agenda
   * (`?newAppointment=1`) whichever screen it was started from: nothing it holds needs the host — the devis it books
   * is derived from its acts. The first save after a switch is refused once; nothing was stored, so the next one saves.
   */
  const carried = useCarriedDraft<CarriedBooking>({
    form: "appointment-new",
    formKey: "new",
    path: "/appointments?newAppointment=1",
    open,
    dirty: true,
    state: {
      isBusySlot, isNewPatient, selectedPatientId,
      newPatient: newPatient.snapshot(),
      acts: selectedActs, durationTouched,
      labOrder,
      day: date ? date.toISOString() : null,
      doctorId: selectedDoctorId,
      startHour, startMinute, useEndTime, endHour, endMinute, duration,
      notes, showNotes,
    },
    restore: (s, draft) => {
      // Seeded, not changed: the patient-change effect must not drop the devis acts restored with it.
      continuationPatientRef.current = s.selectedPatientId
      setIsBusySlot(s.isBusySlot)
      setIsNewPatient(s.isNewPatient)
      setSelectedPatientId(s.selectedPatientId)
      // A patient already created before the switch is booked onto, never created a second time — and one created
      // on the other server just before the switch may not exist here (`restore` drops it on a 404).
      newPatient.restore(s.newPatient ?? legacyBookingNewPatient(s), draft.origin !== window.location.origin)
      setSelectedActs(s.acts)
      setDurationTouched(s.durationTouched)
      setCarriedLabOrder(s.labOrder ?? null)
      if (s.day) setDate(new Date(s.day))
      slotDecidedRef.current = true
      doctorDecidedRef.current = true
      setSelectedDoctorId(s.doctorId)
      setStartHour(s.startHour)
      setStartMinute(s.startMinute)
      setUseEndTime(s.useEndTime)
      setEndHour(s.endHour)
      setEndMinute(s.endMinute)
      setDuration(s.duration)
      setNotes(s.notes)
      setShowNotes(s.showNotes)
    },
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // AC-3.2: the first save after the app switched server is refused once — nothing is sent.
    if (carried.consumeSwitch()) {
      setError(carried.switchRefusal)
      return
    }
    setError(null)
    // A fresh submit re-asks every question: the user may have changed the time, the practitioner or the patient
    // since the last one, so a grant given about the previous attempt says nothing about this one. (The created
    // patient is deliberately NOT reset — see `useInlineNewPatient`.)
    grantedOverridesRef.current = { ...NO_OVERRIDES }

    if (!validateForm()) return

    // Past-time guard (AC-2): warn before creating an appointment in the past; the form stays intact
    // so the user can cancel and adjust. Confirming proceeds via performCreate(). Floor "now" to the
    // current minute so booking the current slot (buildAppointmentDateTime zeroes seconds) isn't
    // treated as past.
    const appointmentDateTime = buildAppointmentDateTime()
    const nowFloored = new Date()
    nowFloored.setSeconds(0, 0)
    if (appointmentDateTime && appointmentDateTime.getTime() < nowFloored.getTime()) {
      setShowPastTimeConfirm(true)
      return
    }

    await performCreate()
  }


  /*
   * A typed booking is not discarded by a stray tap (J9). Below `md:` this is a full-screen sheet, so the strip
   * above it is a live dismiss target over a form that can hold a patient, several acts, a doctor and a time.
   *
   * Only the ROOT and « Annuler » route through the guard; every save path calls the raw prop, and so do the
   * AlertDialog escalations below — a confirmation the user just accepted must not then ask whether to discard.
   */
  const guard = useDirtyGuard(open, onOpenChange)

  return (
    <>
    <Dialog open={open} onOpenChange={guard.onOpenChange}>
      {/*
        The form scrolls; the header and the footer do not.

        Before, `overflow-y-auto` was on the DialogContent itself, so « Créer le rendez-vous » sat at the
        bottom of a four-section form and had to be scrolled to — on the app's most repeated action. (The
        error banner had already been moved down beside it to compensate, which was evidence of the layout
        problem rather than a fix for it; with a pinned footer it can stay there and always be visible.)
        `sm:max-w-2xl` rather than a bare `max-w-2xl`, so the width cap no longer overrides the primitive's
        own `max-w-[calc(100%-2rem)]` mobile guard.
      */}
      {/*
        `lg:max-w-4xl` is what makes room for the récapitulatif pane, and the hinge is `lg:` rather than `md:` on
        purpose: an iPad portrait is 820 px, so at `md:` the two panes would share ~645 px and neither would be
        readable. Below `lg:` the pane becomes the strip above the footer instead. Both caps are prefixed — an
        unprefixed one would cancel the primitive's own mobile gutter (frontend rules § 4).
      */}
      <DialogContent
        mobile="sheet"
        className="gap-0 overflow-hidden p-0 md:max-h-[90dvh] md:max-w-2xl lg:max-w-4xl"
        data-guide="booking-dialog"
      >
        {/*
          The subtitle is `sr-only` at every width rather than deleted: Radix wants a description, and « Planifier
          un nouveau rendez-vous pour un patient » restates the title under a segmented that already says what is
          being booked. Measured: keeping it visible left the form 36 px past its own scroll height at 1440×900 —
          i.e. this one redundant line was the difference between a form that fits and a form that scrolls.
        */}
        <DialogHeader className="flex-shrink-0 gap-2 px-6 pb-3 pt-5">
          <DialogTitle className="text-lg md:text-2xl">Nouveau rendez-vous</DialogTitle>
          <DialogDescription className="sr-only">
            Planifier un nouveau rendez-vous pour un patient
          </DialogDescription>
          {/*
            The « Créneau occupé » switch, promoted out of the Patient card and turned into half of a two-way
            choice. It is the first decision — *what* is being booked — so it belongs above the form rather than
            floating at the right edge of the first field. Absent when scheduling a devis act: that opening books
            a patient's plan step, and a block would have nothing to link to.
          */}
          {!patientIsFixed && (
            <ModeSegmented
              ariaLabel="Nature du créneau"
              className="mt-1 max-w-sm"
              disabled={loading}
              value={isBusySlot ? "busy" : "patient"}
              onChange={(mode) => {
                const busy = mode === "busy"
                setIsBusySlot(busy)
                if (busy) {
                  setIsNewPatient(false)
                  setSelectedPatientId("")
                  newPatient.clearFields()
                  // A busy slot has no patient, so it has no clinical acts either.
                  setSelectedActs([])
                }
              }}
              options={[
                { value: "patient", label: "Patient" },
                { value: "busy", label: "Créneau occupé" },
              ]}
            />
          )}
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          {/* The split: form on the left, récapitulatif on the right from `lg:`. One flex row, so the pane costs
              no height arithmetic and the form column keeps its own scroll. */}
          <div className="flex min-h-0 flex-1 lg:flex-row">
          {/* `DialogBody`, not a hand-rolled `min-h-0 flex-1 overflow-y-auto`: those classes are identical, but
              only the `data-slot` makes the scroller VISIBLE to the primitive, which otherwise keeps its own
              `md:overflow-y-auto` armed on top of it. `check:responsive`'s `dialog-owns-one-scroller` holds it. */}
          <DialogBody className="space-y-4 px-6 pb-4">
          {/*
            1 — Patient. First, because it is the first thing decided and the field every other one depends on.
            The card chrome is gone: four bordered boxes of identical weight said nothing about which decision
            mattered, and cost ~120 px of the height that made this form scroll.
          */}
          <div className="space-y-3" data-guide="booking-patient">

            {patientIsFixed ? (
              <div className="space-y-2">
                <div className="rounded-md border bg-background p-3">
                  {/* ⚠️ `[overflow-wrap:anywhere]`, not `truncate`: this is the one statement of WHOSE séance
                      this is, and a name clipped at 320 px is the half the reader needs. */}
                  <p className="text-sm font-medium [overflow-wrap:anywhere]">
                    {presetPatientName ?? (selectedPatientName || "Patient")}
                  </p>
                  {/* One badge per act, so a grouped séance says up front which steps of the devis it covers —
                      « Acte du plan : X » in the singular would have hidden the other two. */}
                  <div className="mt-1 flex flex-wrap gap-1">
                    {planActs.map((act) => (
                      <Badge key={act.planItemId} variant="secondary" className="gap-1 text-xs">
                        <Stethoscope className="h-3 w-3" />
                        {act.label}
                      </Badge>
                    ))}
                    {/* The continuation's own badge. It names the act being finished rather than a devis act,
                        because there is no devis yet — `materialiseTreatments` mints it when this booking is
                        saved. */}
                    {presetContinuation && (
                      <Badge variant="secondary" className="gap-1 text-xs">
                        <History className="h-3 w-3" />
                        Suite de : {presetContinuation.previous.procedureName}
                      </Badge>
                    )}
                    {/* `whitespace-normal`: a lab description is free text, and a Badge does not wrap by default. */}
                    {labOrder && (
                      <Badge variant="secondary" className="h-auto gap-1 whitespace-normal text-start text-xs">
                        <FlaskConical className="h-3 w-3 shrink-0" aria-hidden="true" />
                        Pose : {labOrder.label}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>
            ) : !isBusySlot ? (
              <>
                <Label className="text-sm">Patient *</Label>
                {/*
                  The second of the two switches, and the same reasoning: « existant » and « nouveau » are one
                  question with two answers, so they are one control. Locked once the patient has actually been
                  created — switching back would clear the fields and book onto whoever is picked instead,
                  silently orphaning a real patient record.
                */}
                <ModeSegmented
                  ariaLabel="Type de patient"
                  size="sm"
                  disabled={patientAlreadyCreated || loading}
                  value={isNewPatient ? "new" : "existing"}
                  onChange={(mode) => {
                    const isNew = mode === "new"
                    setIsNewPatient(isNew)
                    if (isNew) {
                      setSelectedPatientId("")
                    } else {
                      newPatient.clearFields()
                    }
                  }}
                  options={[
                    { value: "existing", label: "Patient existant" },
                    { value: "new", label: "Nouveau patient" },
                  ]}
                />

                {isNewPatient ? (
                  <NewPatientFields patient={newPatient} />
                ) : (
                  <div className="space-y-2">
                    {/* Visually hidden: the « Patient * » heading two rows up already names this field, and a
                        second visible label under a segmented that says « Patient existant » is noise. The
                        association still has to exist for the combobox, hence a real Label rather than none. */}
                    <Label htmlFor="patient" className="sr-only">
                      Sélectionner un patient
                    </Label>
                    {/* Searchable patient picker (AC-5): type to filter patients by name. */}
                    {/* modal: the parent Dialog is modal and disables pointer events outside its
                        content; a non-modal Popover portals its list to <body> and inherits
                        pointer-events:none, so suggestions can't be clicked (only keyboard-selected).
                        modal makes the Popover manage its own pointer layer so clicks work. */}
                    <Popover open={patientPickerOpen} onOpenChange={setPatientPickerOpen} modal>
                      <PopoverTrigger asChild>
                        <Button
                          id="patient"
                          type="button"
                          variant="outline"
                          role="combobox"
                          aria-expanded={patientPickerOpen}
                          disabled={loadingPatients || loading}
                          /* Radix focuses the first tabbable element in the dialog, which was the « Créneau
                             occupé » switch — so booking always started with a reach for the mouse. The
                             patient is the first decision in this form, so it gets the focus. */
                          autoFocus
                          className="w-full h-10 justify-between bg-card font-normal"
                        >
                          <span className={cn("truncate", !selectedPatientId && "text-muted-foreground")}>
                            {selectedPatientName ||
                              (loadingPatients
                                ? "Chargement des patients…"
                                : patients.length === 0
                                  ? "Aucun patient ne correspond"
                                  : "Choisir un patient…")}
                          </span>
                          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="p-0" align="start" style={{ width: "var(--radix-popover-trigger-width)" }}>
                        <Command>
                          <CommandInput placeholder="Rechercher un patient…" />
                          <CommandList>
                            <CommandEmpty>Aucun patient ne correspond.</CommandEmpty>
                            <CommandGroup>
                              {patients.map((patient) => {
                                const fullName = `${patient.firstName} ${patient.lastName}`
                                return (
                                  <CommandItem
                                    key={patient.id}
                                    value={fullName}
                                    onSelect={() => {
                                      setSelectedPatientId(patient.id)
                                      setPatientPickerOpen(false)
                                    }}
                                  >
                                    <Check
                                      className={cn(
                                        "mr-2 h-4 w-4",
                                        selectedPatientId === patient.id ? "opacity-100" : "opacity-0",
                                      )}
                                    />
                                    {fullName}
                                  </CommandItem>
                                )
                              })}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                  </div>
                )}
              </>
            ) : (
              /*
                ⚠️ The copy states what the server actually does now, and it used to state the opposite of it.
                « Aucun patient ne pourra être assigné à cette période » was a promise the product could not keep:
                a block carries no patient and, until L2b, `FindCollisionAsync` returned "no collision" for any
                candidate with no `DoctorId` — so a « créneau occupé » with no practitioner prevented **nothing**,
                and the database could not help either (its exclusion constraint is predicated on
                `DoctorId IS NOT NULL`). L2b made an unassigned booking compete with everything in the clinic,
                which is what finally makes a lunch break protectable.
                Two wordings, because the scope genuinely differs — and neither says « aucun … ne pourra », since
                the guard is advisory: a colleague can still book over it by confirming « Continuer quand même »,
                and the row is then recorded as a deliberate overlap.
              */
              <div className="p-3 rounded-lg bg-warning-wash border border-warning/30">
                <p className="text-sm text-warning-ink">
                  {selectedDoctorId ? "Bloqué pour ce praticien." : "Bloqué pour tout le cabinet."}
                </p>
              </div>
            )}

            {/*
              ⚠️ **Directly under the patient field, and it used to sit above the acts picker — two sections
              lower.** That position read well on paper (« after the field whose value it depends on, where
              qu'est-ce qu'on fait aujourd'hui is being answered ») and put it **below the fold on a phone**:
              measured at 390×844 the sheet's scrolling region is y = 126–619 and the notice rendered at
              y = 612–796, so **7 of its 184 px were on screen** — the dashed top border and nothing else. This
              is the feature's only proactive reminder, and its own design note says the case it exists for is
              « the dentist books from the agenda, in a hurry ». In a hurry, on a phone, nobody scrolls a form
              they have already filled — so on the device where the reminder is most needed it was the one place
              it was never seen.

              It belongs here on the content, too: the suggestion is derived from the PATIENT and from nothing
              else on the form. Under the acts it read as a footnote to a decision already made.
            */}
            {!isBusySlot && selectedPatientId && (
              <ContinueTreatmentList
                suggestions={suggestions}
                onAccept={acceptSuggestion}
                continuable={continuationOffered ? continuable : null}
                pendingActId={selectedActs.find((a) => a.pendingContinuation)?.pendingContinuation?.actId}
                onContinue={addContinuation}
                dismissed={dismissedSuggestionFor === selectedPatientId}
                onDismiss={() => setDismissedSuggestionFor(selectedPatientId)}
                // The act it inserts is priced and named from the catalogue, so accepting before it has loaded
                // would produce a row whose procedure does not resolve.
                disabled={loadingProcedureTypes}
              />
            )}
          </div>

          {/* 2 — Quand. */}
          <div className="space-y-3" data-guide="booking-when">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Date Picker */}
              <div className="space-y-2">
                <Label htmlFor="create-appt-date" className="text-sm">Date *</Label>
                <Popover modal>
                  <PopoverTrigger asChild>
                    <Button
                      id="create-appt-date"
                      variant="outline"
                      className={cn(
                        // ⚠️ `bg-card`, not the variant's own `bg-background`: this dialog paints on
                        // `--background`, so an outline control here is the same value as the surface behind it
                        // and reads as transparent. Its own neighbour — the `TimeField` — is already `bg-card`,
                        // so without this the two halves of one row are different whites.
                        "w-full h-10 justify-start bg-card text-left font-normal",
                        !date && "text-muted-foreground",
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {date ? format(date, "dd/MM/yyyy") : "Choisir une date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={date}
                      onSelect={(day) => {
                        slotDecidedRef.current = true
                        setDate(day)
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>

              {/* Start Time — one typeable field. Was two Selects, the second listing all sixty minutes. */}
              <div className="space-y-2">
                <Label htmlFor="create-appt-start-time" className="text-sm">Heure de début *</Label>
                <TimeField
                  id="create-appt-start-time"
                  hour={startHour}
                  minute={startMinute}
                  onChange={({ hour, minute }) => {
                    slotDecidedRef.current = true
                    setStartHour(hour)
                    setStartMinute(minute)
                  }}
                  disabled={loading}
                  required
                />
              </div>
            </div>

            {/* Durée — a label and its presets, no longer a bordered sub-row with a switch at the far edge. */}
            <div className="space-y-2">
              <Label className="text-sm">Durée</Label>
              {useEndTime ? (
                <div className="space-y-2 sm:max-w-[50%]">
                  <Label htmlFor="create-appt-end-time" className="sr-only">Heure de fin *</Label>
                  <TimeField
                    id="create-appt-end-time"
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
                /*
                 * ⚠️ `Button` is `shrink-0 whitespace-nowrap`, so these can neither shrink nor wrap a label.
                 * Hinged on the ROW's width (`@container`), not the viewport's: one row once the six labels fit
                 * (~315 px of min-content — a 390 px phone's body is 342), else two rows of three (320 px). A 7th
                 * chip (a non-preset length) needs ~370 px, so it takes the single row later.
                 */
                <div className="@container">
                  <div
                    className={cn(
                      "grid grid-cols-3 gap-2",
                      !DURATION_PRESETS.includes(calculatedDuration) && calculatedDuration > 0
                        ? "@min-[24rem]:flex @min-[24rem]:gap-1"
                        : "@min-[21rem]:flex @min-[21rem]:gap-1",
                    )}
                  >
                    {/*
                      The summed length as a chip of its own, active, when it is not one of the presets.
                      Before this the acts could sum to 70 min and *no* preset was highlighted, so the row read
                      as « aucune durée choisie » while a badge elsewhere said otherwise. Pressing it is a real
                      action — « garder cette longueur » — which is why it also sets `durationTouched`.
                    */}
                    {!DURATION_PRESETS.includes(calculatedDuration) && calculatedDuration > 0 && (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={() => { setDurationTouched(true); setDuration(String(calculatedDuration)) }}
                        className="flex-1 px-1.5 coarse:h-11"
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
                        // Picking a duration by hand stops the act-sum from overwriting it — see `durationTouched`.
                        onClick={() => { setDurationTouched(true); setDuration(String(mins)) }}
                        // `bg-card` on the unselected ones for the reason the date trigger states.
                        className={cn("flex-1 px-1.5 coarse:h-11", duration !== String(mins) && "bg-card")}
                      >
                        {formatDurationFr(mins)}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {/*
                The « Définir l'heure de fin » switch, demoted to the text control it always was. A `Switch` at
                the far edge of its own bordered row spent a full row of height announcing a mode almost nobody
                uses; as a link under the presets it costs one line and reads as the alternative it is.

                It grows its own box rather than taking `.touch-target`: the overlay would reach up into the
                8 px gap above and overhang the preset row, and the later sibling paints last (frontend
                rules § 2).
              */}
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

            {offersFreeSlots && (
              <div className="space-y-3 rounded-md border bg-card p-3">
                {freeSlots.failed && (
                  <LoadFailureNotice message="Les heures libres n'ont pas pu être chargées." onRetry={freeSlots.reload} />
                )}
                {freeSlots.days?.some((d) => d.state === "Unrestricted") ? (
                  <p className="text-sm text-muted-foreground">Aucun horaire n&apos;est enregistré pour ce cabinet.</p>
                ) : (
                  !freeSlots.failed && (
                    <>
                      <FreeDayPicker
                        label="Créneaux libres"
                        calendar={false}
                        days={freeSlots.days}
                        loading={freeSlots.loading}
                        day={dateIso}
                        onPick={(iso) => {
                          slotDecidedRef.current = true
                          setDate(parseISO(iso))
                        }}
                        onWindowFrom={setSlotWindowFrom}
                        disabled={loading}
                      />
                      <FreeDayTimes
                        days={freeSlots.days}
                        loading={freeSlots.loading}
                        day={dateIso}
                        dayWasPicked
                        value={`${startHour}:${startMinute}`}
                        onPick={(time) => {
                          slotDecidedRef.current = true
                          const [hour, minute] = time.split(":")
                          setStartHour(hour)
                          setStartMinute(minute)
                        }}
                        disabled={loading}
                      />
                    </>
                  )
                )}
              </div>
            )}
            {/*
              ⚠️ The overlap warning is NOT here any more, and the ~60 px `min-h-[2.5rem]` reservation that used
              to hold its place is gone with it. That reservation existed so an appearing message would not shove
              the form under the cursor — a real problem, solved by giving the clash a permanent home in the
              récapitulatif instead. Empty most of the time, it read as a rendering fault at every width.
            */}
          </div>

          {/* 3 & 4 — les actes, puis le praticien. */}
          <div className="space-y-4">
            {/*
              The acts come FIRST, above the practitioner, and are no longer filed under a heading called
              « Détails ». They decide the duration, the colour the agenda paints the block with and the fiche de
              soins proposal; the practitioner decides none of those and, in a single-chair cabinet, is already
              filled in. A « créneau occupé » has no acts by definition.
            */}
            {!isBusySlot && (
              <div data-guide="booking-acts">
              <AppointmentActsPicker
                procedureTypes={procedureTypes}
                loading={loadingProcedureTypes}
                error={procedureTypesError}
                onRetry={catalogue.retry}
                value={selectedActs}
                onChange={setSelectedActs}
                disabled={loading}
                onProcedureCreated={addProcedureTypeToCache}
                fallbackDurationMinutes={calculatedDuration}
                idPrefix="create-appt"
                // « Actes du devis » — the same group the edit dialog offers. It is the un-hurried half of the
                // suggestion above: the reminder names ONE act, this holds every one the patient has outstanding.
                // Off in the workspace « Planifier » flow, where the séances window's `register` fills the plan list.
                planActs={isPlanScheduling ? undefined : offeredPlanActs}
                // An act's price is editable from here too — see `onTotalChange`. It saves to the TREATMENT
                // (the act is priced once) and the échéancier re-spreads itself server-side.
                onTotalChange={saveTreatmentTotal}
                onEditPlanSteps={planSteps.onEditPlanSteps}
                canEditPlanSteps={planSteps.canEditPlanSteps}
              />
              </div>
            )}

            <div className="grid grid-cols-1 gap-4">
              <div className="space-y-2">
                <Label htmlFor="doctor" className="text-sm">
                  Praticien
                </Label>
                <Select
                  // A « créneau occupé » with no dentist blocks the whole cabinet, and says so — a Radix item cannot
                  // carry "", hence the sentinel.
                  value={isBusySlot && !selectedDoctorId ? CABINET_WIDE : selectedDoctorId}
                  onValueChange={(value) => {
                    doctorDecidedRef.current = true
                    setSelectedDoctorId(value === CABINET_WIDE ? "" : value)
                  }}
                  disabled={loadingDoctors || loading}
                >
                  <SelectTrigger className="h-10 w-full" id="doctor">
                    <SelectValue placeholder={loadingDoctors ? "Chargement des médecins…" : doctors.length === 0 ? "Aucun médecin enregistré" : "Choisir un médecin…"} />
                  </SelectTrigger>
                  <SelectContent className="max-h-[200px]">
                    {isBusySlot && doctors.length > 0 && (
                      <SelectItem value={CABINET_WIDE}>Tout le cabinet</SelectItem>
                    )}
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

          {/* 5 — Notes, folded away. */}
          <div className="border-t pt-3">
            <button
              type="button"
              onClick={() => setShowNotes((v) => !v)}
              aria-expanded={showNotes}
              aria-controls="create-appt-notes"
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
              <div id="create-appt-notes" className="pt-2">
                <Textarea
                  placeholder="Ajouter des notes ou des instructions particulières…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="min-h-[80px] resize-none"
                />
              </div>
            )}
          </div>

            {/* At the end of the scrolling body, not the top — but « Créer le rendez-vous » is in a PINNED
                footer outside this scroller, so `FormErrorBanner` scrolls itself into view to be seen. */}
            {/* The shared primitive, not a hand-rolled red box: this is the busiest form in the app and it was
                reporting failures in a slightly different red from the eighteen dialogs that route through
                `FormErrorBanner` — which now renders on `--destructive` tokens and needs no `dark:` twin. */}
            <FormErrorBanner message={error} />
          </DialogBody>

          {/* The pane. `flex` rather than `block` so its own `overflow-y-auto` gets a height to scroll within. */}
          <AppointmentRecap model={recapModel} variant="rail" className="hidden w-[272px] shrink-0 lg:flex" />
          </div>

          {/* …and the same model as a strip, below `lg:`. Never both: one is `hidden lg:flex`, the other
              `lg:hidden`. It sits between the scrolling form and the footer, so it stays visible while the
              patient, the time and the acts are being filled in above it. */}
          <AppointmentRecap model={recapModel} variant="bar" className="lg:hidden" />

          <DialogFooter className="flex-shrink-0 gap-2 border-t bg-background px-6 py-4">
            <Button type="button" variant="outline" onClick={() => guard.onOpenChange(false)} disabled={loading}>
              Annuler
            </Button>
            {/* No longer disabled on an overlap: the collision is advisory and the server offers the override.
                Blocking here made the warning a dead end and hid the fact that proceeding is allowed. */}
            <Button type="submit" disabled={loading} data-guide="booking-submit">
              {loading ? "Création…" : "Créer le rendez-vous"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    {/* Past-time confirmation (AC-2): blocking; confirming proceeds, cancelling leaves the form intact. */}
    <AlertDialog open={showPastTimeConfirm} onOpenChange={setShowPastTimeConfirm}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Créer ce rendez-vous dans le passé ?</AlertDialogTitle>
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
              performCreate()
            }}
            disabled={loading}
          >
            Continuer
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>


    {/*
      Double-booking confirmation. Same shape as the out-of-hours confirm below, and for the same reason: an overlap
      with the same practitioner is a legitimate thing a clinic does (a second chair, an assistant preparing one
      patient while the dentist starts another, an emergency squeezed in), so it warns and lets the user proceed.

      Driven by the server's `slot_taken` code rather than the local overlap hook, because the server is the
      authority — and because confirming here sets `allowOverlap`, which is what records the acknowledgement and
      exempts the row from the database's exclusion constraint. Without that flag the write is impossible, so a
      purely client-side "ignore the warning" would fail at the database.
    */}
    <AlertDialog
      open={slotTakenPrompt !== null}
      onOpenChange={(o) => { if (!o) setSlotTakenPrompt(null) }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Créer ce rendez-vous sur un créneau déjà pris ?</AlertDialogTitle>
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
              void performCreate({ overlap: true })
            }}
            disabled={loading}
          >
            Continuer
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    {/*
      Out-of-hours confirmation. Same shape as the past-time confirm above, and deliberately so: booking outside
      the posted hours is a legitimate thing a clinic does (an emergency, a favour, a Saturday not yet in the
      settings), so it warns and lets the user proceed rather than refusing.

      Driven by the server's `outside_working_hours` code, not a client-side hours check — the rule resolves a
      doctor override against the clinic's hours in clinic-local time, and duplicating that in the browser is how
      the two would drift.
    */}
    <AlertDialog
      open={outsideHoursPrompt !== null}
      onOpenChange={(o) => { if (!o) setOutsideHoursPrompt(null) }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          {/* « disponibilités », not « heures d'ouverture »: the same code also carries a practitioner's congé. */}
          <AlertDialogTitle>Créer ce rendez-vous en dehors des disponibilités ?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <BookingPromptFacts message={outsideHoursPrompt} />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>Annuler</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setOutsideHoursPrompt(null)
              // `true` makes the server record the booking as a deliberate out-of-hours exception
              // (Appointment.MarkBookedOutsideWorkingHours) rather than just letting it through unmarked.
              void performCreate({ hours: true })
            }}
            disabled={loading}
          >
            Continuer
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    {/*
      « Ce patient existe déjà » — the third advisory refusal, and the one this dialog needed most: its quick-add form
      collects a name and a phone, so the patient it creates is exactly the kind that is hard to tell apart from
      somebody already on file, and nothing here used to check.

      ⚠️ The destructive-looking option is « Créer quand même », not « Annuler ». A duplicate cannot be merged or
      deleted afterwards, so it is the irreversible choice and is styled as one — the ordinary answer is to close this,
      turn « Nouveau patient » off and pick the existing patient from the list.
    */}
    <DuplicatePatientDialog
      message={duplicatePatientPrompt}
      patientName={recapModel.patientName}
      busy={loading}
      onDismiss={() => setDuplicatePatientPrompt(null)}
      onPickExisting={() => {
        setIsNewPatient(false)
        newPatient.clearFields()
      }}
      onCreateAnyway={() => {
        setDuplicatePatientPrompt(null)
        void performCreate({ duplicatePatient: true })
      }}
    />

    {planSteps.stepsDialog}
      <DiscardChangesDialog guard={guard} />
    </>
  )
}
