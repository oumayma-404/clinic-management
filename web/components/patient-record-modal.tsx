"use client"

import Link from "next/link"
import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { Button } from "@/components/ui/button"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SeanceStrip } from "@/components/treatment-plans/seance-strip"
import { planDevisLabel } from "@/components/treatment-plans/treatment-plan-labels"
import { cn } from "@/lib/utils"
import { useDirtyGuard } from "@/lib/hooks/use-dirty-guard"
import { DiscardChangesDialog } from "@/components/ui/discard-changes-dialog"
import { Trash2, Plus, Stethoscope, ChevronDown, ChevronRight } from "lucide-react"
import { PatientAlertPanel } from "@/components/patient/patient-alert-panel"
import { dentalRecordsApi } from "@/lib/api/dental-records"
import { useDoctors } from "@/lib/hooks/use-doctors"
import { PractitionerSelect, isGroupPractice } from "@/components/practitioner-select"
import { useMedications, useProcedureTypes } from "@/lib/hooks/use-catalogues"
import { odontogramApi } from "@/lib/api/odontogram"
import { useToothDragSelect } from "@/components/tooth-drag-select"
import { showErrorToast } from "@/lib/errors"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { useConflict } from "@/lib/hooks/use-conflict"
import { toast } from "sonner"
import type {
  ProcedureTypeDto,
  DentalRecordDto,
  DentalActInput,
  PatientDto,
  ToothStateDto,
  AppointmentDto,
  AppointmentProcedureDto,
  TreatmentPlanItemStepDto,
} from "@/lib/api/types"
import { formatAmount, formatDT, parseAmountInput, quoteFr, roundMillimes, todayLocalIso } from "@/lib/format"
import type { BilledNoteFigures } from "@/lib/fiche-note-figures"
import { conditionStyle, needsTreatment, serializeSurfaces } from "@/components/odontogram-conditions"
import { ARCH_QUADRANTS_BY_VIEW, FDI_BY_VIEW, isAdultTooth } from "@/components/tooth-multiselect"
import { dentitionViewFor, dentitionViewForTeeth, type DentitionView } from "@/lib/dentition"
import { DentitionViewSwitch } from "@/components/dentition-view-switch"
import { RecordToothChart, type ToothPaint } from "@/components/record-tooth-chart"
import { ApiError } from "@/lib/api/client"
import { CorrectInvoiceDialog, DEFAULT_CORRECTION_REASON, type CorrectionPreview } from "@/components/factures/correct-invoice-dialog"
import { ActCard } from "@/components/record/act-card"
import { RecordSection } from "@/components/record/record-section"
import { dictationsApi } from "@/lib/api/dictations"
import { PrescriptionSection } from "@/components/record/prescription-section"
import {
  DocumentPreviewDialog,
  type DocumentPreviewTarget,
} from "@/components/documents/document-preview-dialog"
import { medicalDocumentsApi } from "@/lib/api/medical-documents"
import { appointmentsApi } from "@/lib/api/appointments"
import { printPdfBlob } from "@/lib/print"
import { ficheHref, isSeanceRunning } from "@/lib/visits/fiche-door"
import { PRESCRIPTION_KINDS, prescriptionKind, type PrescriptionKind, type PrescriptionLine } from "@/lib/documents"
import type { MedicationDto } from "@/lib/api/types"
import {
  actTotal, actsFromCarried, carriedActs, hasInvalidPrice, isActNamed, isActTouched, useSessionActs,
  type BookedActPrefill, type PlanItemPrefill, type SessionAct, type SessionAction,
} from "@/components/record/use-session-acts"
import { FicheQuickEntry } from "@/components/record/fiche-quick-entry"
import {
  applyFicheReading,
  type BookedActEntry,
  type FicheFillOptions,
  type FillMoneyRule,
} from "@/components/record/apply-fiche-reading"
import { treatmentMoneyRule } from "@/components/record/treatment-money-rule"
import type { FicheReadingDto } from "@/lib/api/fiche-reading"
import { useCarriedDraft } from "@/lib/hooks/use-carried-draft"
import {
  CHEQUE_METHOD,
  ChequeFields,
  EMPTY_CHEQUE_FIELDS,
  chequePaymentFields,
  type ChequeFieldsValue,
} from "@/components/factures/cheque-fields"
import {
  CASH_METHOD,
  FICHE_SECTIONS,
  ficheFormValuesOf,
  ficheSnapshot,
  mergeVerdict,
  prescriptionSnapshot,
  takenOverNotice,
  type FicheFormValues,
  type FicheSection,
  type ReconciledPart,
} from "@/components/record/fiche-merge"

/**
 * The methods a séance can be settled with, and their French labels — the same four `PaymentMethod` storage keys
 * the till and the échéancier offer, because a payment recorded at the chair is the same kind of row as one
 * recorded at the desk and lands in the same ledger.
 *
 * <p>`Cash` is the default rather than an empty « choisir… »: it is overwhelmingly the common case in a Tunisian
 * cabinet, and a required extra tap on every fiche is how a field gets ignored.</p>
 */
const FICHE_PAYMENT_METHODS: { value: string; label: string }[] = [
  { value: CASH_METHOD, label: "Espèces" },
  { value: CHEQUE_METHOD, label: "Chèque" },
  { value: "Card", label: "Carte" },
  { value: "Transfer", label: "Virement" },
]

/**
 * Fallback colours for an act the catalogue cannot colour — a free-text act, or one whose catalogue hue another
 * act in the same séance already wears. Chosen to stay apart from each other at a glance and to read on both
 * themes; the chart tints them, so they are never text on a background.
 */
const ACT_PALETTE = ["#7c5cd6", "#0f9b8e", "#c9376d", "#b8792f", "#3b82f6", "#5d7186"]

// Sentinel for "not linked to a treatment-plan step".
const NO_PLAN_ITEM = "__none__"

/** An open treatment-plan step offered for linking a dental record (closes the plan→record loop). */
export interface PlanItemOption {
  itemId: string
  planId: string
  /** What the treatment is called on the band and in « Changer » — « Couronne · dent 16 ». */
  label: string
  /** Plan-step designation — prefilled into the composer on link (P0-1, carry-forward). */
  designationFr?: string
  /**
   * What the patient owes for the whole act — its tarif minus any remise — prefilled into the composer on link.
   *
   * <p>⚠️ <b>The net, never the tarif.</b> It was `plannedCost` and it was fed straight from
   * `TreatmentPlanItemDto.plannedCost`, so the two sentences below stated « L'acte entier est chiffré 400,000
   * DT » on an act quoted 400 with 50 given away — the devis, its échéancier and every balance all saying 350.
   * Producers read `itemNetCost(item)`; the name says which figure this is, because the bug was that it
   * did not. N40 holds it.</p>
   */
  netCost?: number
  /** Plan-step teeth — become the chart selection on link. */
  toothNumbers?: number[]
  /** The devis number — the band's « Devis n° … » chip. */
  planNumber?: string | null
  /** The note d'honoraires that holds this devis' money, when one does. */
  billedOnInvoiceNumber?: string | null
  /** That note's TTC and what it still awaits — the figures a later séance collects against. */
  billedOnInvoiceTotal?: number | null
  billedOnInvoiceOutstanding?: number | null
  /**
   * The note that already collects **this act** while the devis stays live — what a continuation leaves behind,
   * and the reason such an act sits on the devis at 0.
   *
   * <p>⚠️ **Not `billedOnInvoiceNumber` above, which is the opposite arrangement**: that note represents the
   * whole devis (so the devis collects nothing more), this one collects one act beside a devis that is still
   * collecting the rest. It is what makes the act's card say « Sur la note n° N » rather than imply a
   * 90 DT act a patient has already paid 50 towards was free.</p>
   */
  carriedOnNoteNumber?: string | null
  /** What that note bills for this act. `0` when it could not be recovered — then the note is named alone. */
  carriedOnNoteAmount?: number
  /**
   * The act this one **continues**, when it is the second half of a continuation — « Traitement de canal
   * (dévitalisation) ». Null on every ordinary act, including the carried one itself.
   */
  continuationOf?: string | null
  /** The treatment's money across both documents, served. Null when nothing is carried. */
  treatmentTotal?: number | null
  /** @see treatmentTotal */
  treatmentOutstanding?: number | null
  /** What is still to collect on the whole devis — meaningless once `billedOnInvoiceNumber` is set. */
  planOutstanding?: number
  /**
   * The devis' own total (`totalPlanned`, net of remises) — « Prix » in the footer's three figures. With
   * `planOutstanding` it gives « Déjà payé » without any sum done here.
   */
  planTotal?: number
  /**
   * The act's protocol — every séance it is cut into, with the ones already carried out dated.
   *
   * <p>⚠️ <b>The steps themselves, and not the two counts this used to carry.</b> It was `stepsTotal` +
   * `stepsDone`, from which the fiche printed « Séance 2 sur 3 » as <code>stepsDone + 1</code> — a rank derived
   * from a count, which is only the séance being recorded when the séances happen in order. A dentist may
   * legitimately book the scellement before the essayage, and `DentalRecordLinker` says exactly which steps
   * this fiche will close: the ones the <b>appointment's own rows</b> name. Counts cannot answer that, and they
   * cannot answer the question that was actually asked either — <i>which</i> séance is this? « Séance 1 sur 3 »
   * names a position and never the work, so the fiche said nothing the dentist did not already know.</p>
   *
   * <p>Absent or empty for an act with no protocol, which is most acts, and the fiche's band then draws no
   * séance strip at all — a one-sitting act looks as it always did.</p>
   */
  steps?: TreatmentPlanItemStepDto[]
  /**
   * The catalogue act this devis line is priced on. Carried so a REOPENED fiche can tell which of its acts the
   * devis pays for — see the `markBilledOnPlan` effect. Absent (a hand-typed devis line) falls back to the
   * single-act case, which is unambiguous.
   */
  procedureTypeId?: string | null
}

/**
 * What linking a devis act may carry into the séance — and, crucially, what it may **not**.
 *
 * <p>⚠️ <b>This is the fix for the worst defect in the feature: the fiche charged the act's whole fee again at
 * every séance.</b> `plannedCost` is the fee of the WHOLE act, and the appointment's own row already prices this
 * visit — at 0, because a devis act adds no honoraires. Both effects ran on an untouched séance and each no-ops
 * on a non-empty one, so whichever landed first won: with the plan item first, it named the act (making the
 * session « non-empty »), the appointment prefill bailed, and its correct 0,000 row was demoted to a
 * « remettre ? » chip while the plan's 150,000 became the active, billed line. Measured end to end: a patient
 * paid 300,000 DT for a 150,000 DT act, in cash, on the default button, with the duplicate note carrying no plan
 * link — so none of the de-duplication machinery that protects every aggregate figure could see it. A six-visit
 * implant at 1 500 DT would have billed six times.</p>
 *
 * <p>So when the appointment prices the act, only the <b>teeth</b> travel: the séance's own rows are the
 * authority on both the act and its price, and `applyAppointment` reads them. With no such row — a fiche
 * recorded against no visit, or a visit booked before the act joined the devis — the plan is still the best
 * source and everything is carried, exactly as before.</p>
 */
function planItemPrefill(item: PlanItemOption, appointment?: AppointmentDto | null): PlanItemPrefill {
  const pricedByAppointment = (appointment?.procedures ?? []).some(
    (row) => row.treatmentPlanItemId === item.itemId,
  )
  return pricedByAppointment
    ? { toothNumbers: item.toothNumbers }
    : {
        designationFr: item.designationFr,
        // ⚠️ The catalogue identity travels with the désignation. Without it this branch stored a free-text act,
        // which is what `PlanCarriedAct.IndexIn` fails to match — see `PlanItemPrefill.procedureTypeId`.
        procedureTypeId: item.procedureTypeId ?? null,
        // The fiche's own cost field takes the NET — what the patient owes for the act.
        plannedCost: item.netCost,
        toothNumbers: item.toothNumbers,
        /*
         * ⚠️ **Always true here, and its absence made this whole branch a dead end.** Linking a devis step means
         * the devis carries the act's fee — `PlanCarriedActPricing` imposes 0 server-side whenever
         * `treatmentPlanItemId` is set, with no exception. The appointment branch above never needed the flag
         * because `applyAppointment` had already set it from the booked row; this branch is the fiche opened
         * with no appointment at all (« Ajouter un acte dentaire »), and it had nothing to set it from.
         */
        billedOnPlan: true,
      }
}

/**
 * The devis act the band names when none of the séance's acts is it — or null.
 *
 * <p>⚠️ <b>Mirrors `PlanCarriedAct.NamesAnActTheFicheDoesNotHold` term for term, and the server is still the
 * authority.</b> ONE rule, read twice: by the save guard (so the refusal arrives before the round trip) and by the
 * band, live, the moment the act is changed or deleted. Changing the act on a devis-carried card used to leave the
 * link standing, and the save then marked the devis' OLD act done against a fiche recording a different one.</p>
 *
 * <p>⚠️ The narrowing matters as much as the rule: a devis line naming no catalogue act, or a fiche holding a
 * hand-typed one, is unidentifiable rather than wrong — every fiche recorded before `planItemPrefill` carried a
 * `procedureTypeId` is in that state, and refusing them would make an old plan fiche impossible to reopen.</p>
 */
function missingPlanAct(linked: PlanItemOption | null | undefined, namedActs: readonly SessionAct[]): PlanItemOption | null {
  if (!linked?.procedureTypeId) return null
  if (!namedActs.every((a) => a.procedureTypeId)) return null
  return namedActs.some((a) => a.procedureTypeId === linked.procedureTypeId) ? null : linked
}

/** One booked row as the fiche prefills it — the open effect's mapping, shared with « Remettre ». */
function bookedPrefillOf({ row, procedure }: { row: AppointmentProcedureDto; procedure: ProcedureTypeDto }): BookedActPrefill {
  return {
    procedure,
    // ⚠️ From the ROW, never `defaultCost` — a visit booked at a negotiated 120 DT would open at the 150 DT tarif.
    agreedCost: row.agreedCost ?? null,
    // The row's own devis link is the authority: with it, the 0 is a rule and the card must not read it as a
    // discount or offer to undo it.
    billedOnPlan: row.treatmentPlanItemId != null,
  }
}

interface PatientRecordModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  patientName?: string
  patientId?: string
  record?: DentalRecordDto | null // Record to edit, null for a new record
  /** True when the record is already billed by a (non-cancelled) invoice — its payment is invoice-managed. */
  isInvoiced?: boolean
  /** The note's own figures when it bills this fiche alone — money taken on the note never updates the fiche. */
  billedNote?: BilledNoteFigures | null
  /** Patient — used to surface allergy / flag / medical-history alerts at the point of care. */
  patient?: PatientDto | null
  /** Open treatment-plan steps the record can complete (marks the step "réalisé" on save). */
  planItems?: PlanItemOption[]
  /** Optional appointment this record documents — completing it + dismissing its post-visit prompt on save. */
  appointmentId?: string | null
  /**
   * The appointment being documented, when known. Its booked `procedureTypeId` PROPOSES the act, so the
   * common visit is "tap the teeth, confirm". Nothing is committed from it — see `ActSlot`.
   */
  appointment?: AppointmentDto | null
  /** Opens with « Notes de séance » unfolded and scrolled into view — the notes strip's per-line pencil. */
  focusNotes?: boolean
  onSuccess?: () => void
}

const NOTES_SECTION_ANCHOR = "record-notes-section"

/**
 * What a press of the footer asks for (`seance-au-fauteuil`): « Enregistrer » during a séance saves and keeps the
 * fiche open (`stay`), « Terminer la séance » saves, closes the visit and the window (`finish`), and the one
 * button a fiche written after the séance has saves and closes (`close`).
 */
type SaveMode = "stay" | "close" | "finish"

const EMPTY_PLAN_ITEMS: PlanItemOption[] = []

/** The lines a save sends: a line nobody named is not a prescription. One owner for the save and the adoption. */
function sentPrescriptionLines(lines: PrescriptionLine[]): PrescriptionLine[] {
  return lines.filter((line) => line.name?.trim()).map((line) => ({ ...line, name: line.name.trim() }))
}

/** What the fiche hands the shell (`clinic-pc-copy` D23): the reconciled sections, the ordonnance, the copy they were opened against. */
type CarriedFiche = Omit<FicheFormValues, "acts"> & {
  acts: unknown[]
  prescriptionLines: PrescriptionLine[]
  prescriptionBase: string | null
  base: DentalRecordDto | null
}

/**
 * Confirm-first dental-record entry. The act comes first — proposed from the appointment when there is one,
 * otherwise picked from the catalogue — then the chart says which teeth, then « Enregistrer la séance » saves. Everything
 * the two-pane form carried (tarif and per-tooth pricing, état résultant, faces, notes, montant payé, several
 * acts per session, mixed dentition) is still here, folded into sections whose headers state their own
 * contents so nothing is hidden by being collapsed.
 */
/**
 * The refusals a correction can get past. Mirrors `DentalRecordBillingRefusals.IsCorrectable` on the server —
 * the two are codes, not sentences, precisely so rewording a French refusal cannot change what this offers.
 */
const CORRECTABLE_CODES = new Set(["dental_record_acts_changed_after_billing", "dental_record_payment_lowered"])

export function PatientRecordModal({
  open,
  onOpenChange,
  patientName: initialPatientName = "",
  patientId,
  record: recordProp,
  isInvoiced = false,
  billedNote,
  patient,
  planItems: planItemsProp = EMPTY_PLAN_ITEMS,
  appointmentId,
  appointment,
  focusNotes = false,
  onSuccess,
}: PatientRecordModalProps) {
  /*
   * ── The fiche this window saved IN PLACE ──────────────────────────────────────────────────────────────────
   *
   * « Enregistrer » during a séance, and « Imprimer l'ordonnance », save without closing (`seance-au-fauteuil`).
   * From then on the window edits THAT fiche while the page's prop still names what it was opened with — so the
   * effects that hydrate on opening read `recordProp`, and everything that saves, merges or reloads reads
   * `record`. Re-hydrating from the saved copy instead would disarm the act being charted and drop the
   * ordonnance's lines from the screen between two presses of « Enregistrer ».
   */
  const [savedRecord, setSavedRecord] = useState<DentalRecordDto | null>(null)
  const record = savedRecord && (!recordProp || savedRecord.id === recordProp.id) ? savedRecord : recordProp
  /**
   * The devis act an in-place save linked. The page's list holds the OPEN steps, so it drops this one once its
   * step is done — and a re-save naming no act releases every act the fiche evidenced (« Aucun » really
   * detaches). Kept on offer here, the way the page itself adds a reopened fiche's own acts.
   */
  const [keptPlanItem, setKeptPlanItem] = useState<PlanItemOption | null>(null)
  const planItems = useMemo(
    () =>
      keptPlanItem && !planItemsProp.some((p) => p.itemId === keptPlanItem.itemId)
        ? [...planItemsProp, keptPlanItem]
        : planItemsProp,
    [planItemsProp, keptPlanItem],
  )
  /** When the last in-place save landed — « Enregistré à 10:32 ». */
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  /** The documents an in-place save just wrote (`ids|reload`), so the ordonnance read does not re-read them. */
  const adoptedDocumentsRef = useRef<string | null>(null)
  /** Which press a correctable refusal interrupted, so « Corriger la note » finishes it the same way. */
  const correctionModeRef = useRef<SaveMode>("close")
  const [patientName, setPatientName] = useState(initialPatientName)
  /*
   * ⚠️ `todayLocalIso()`, never `new Date().toISOString().split("T")[0]` (AC-P6.5).
   *
   * `toISOString` converts to UTC first, so between 00:00 and 01:00 in Tunis (UTC+1) it pre-filled *yesterday* —
   * and on the 1st, the previous month. This particular date is not cosmetic: it is inherited by
   * `POST /invoices/from-dental-record` as the note d'honoraires' date and by every `ToothState.treatmentDate`
   * the fiche writes, so it is a money date AND a clinical one, landing in the form as a plausible value nobody
   * re-reads.
   */
  const [interventionDate, setInterventionDate] = useState(todayLocalIso())
  /**
   * Cabinet de groupe A2 — who did this séance. Null = nobody picked, so the control shows the dentist the save
   * will name (the fiche's own › the RDV's › the signed-in dentist › the only one), derived on render.
   */
  const [chosenDoctorId, setChosenDoctorId] = useState<string | null>(null)
  /**
   * Which dentition the chart displays — **seeded, then the user's**.
   *
   * <p>Three states, and the distinction between them is the whole fix. It began as a local Adulte/Enfant switch
   * defaulting to Adulte (so a child's visit started by noticing the chart was wrong), which was then replaced by a
   * pure derivation from the patient — and *that* is what made the mixed stage unchartable: an eight-year-old
   * charted `Child` had no way to record a permanent 36, and one charted `Adult` had no way to record a remaining
   * 75. The server always allowed both (`DentalRecordActParser`), so the UI was the narrower half.</p>
   *
   * <p>`chosenView === null` means "the user has not chosen", **not** "adult" — the same distinction
   * `ToothArchLayout` draws for `defaultArch`, and for the same reason: `patient` arrives from an async read, so
   * seeding `useState(...)` would freeze the answer at the frame before the data existed. Resolving at render lets
   * a late seed land, and any deliberate tap wins from then on.</p>
   *
   * <p>The seed keeps what the old derivation protected: a fiche saved on baby teeth reopens on baby teeth, or its
   * acts would all read as "on the other dentition" and the chart would open empty. It reads the record's **own
   * acts** rather than its `isAdultTeeth` flag, so a fiche that genuinely spans both dentitions reopens on Mixte —
   * which the flag, being one boolean over a whole session, cannot say.</p>
   */
  const [chosenView, setChosenView] = useState<DentitionView | null>(null)
  const seededView = useMemo<DentitionView>(
    () =>
      recordProp
        ? (dentitionViewForTeeth(recordProp.toothNumbers, isAdultTooth) ?? (recordProp.isAdultTeeth ? "adult" : "child"))
        : dentitionViewFor(patient?.dentition),
    [recordProp, patient?.dentition],
  )
  const dentitionView = chosenView ?? seededView
  const [amountPaid, setAmountPaid] = useState("")
  /*
   * The séance's OTHER money: what the patient handed over towards a multi-séance act priced once on its
   * treatment. Its own field, never folded into « Payé », because they settle two different things — see
   * `CreateDentalRecordCommand.AmountCollectedOnPlan`. Cumulative for the séance, like « Payé », so re-saving a
   * fiche adds the difference or nothing.
   */
  const [collectedOnPlan, setCollectedOnPlan] = useState("")
  /** Set when a save was refused for a reason a correction can get past — drives the confirm dialog. */
  const [correction, setCorrection] = useState<CorrectionPreview | null>(null)
  const [paidDirty, setPaidDirty] = useState(false)
  /**
   * How the séance was settled, and — for a cheque — which cheque.
   *
   * <p>The payment this save produces used to be booked as cash unconditionally, so a patient handing over a
   * post-dated cheque at the end of a session produced a payment indistinguishable from notes in the drawer:
   * absent from « Chèques à encaisser », counted under « dont espèces ». A cheque at the chair is exactly as
   * common here as at the till.</p>
   */
  const [paymentMethod, setPaymentMethod] = useState<string>(CASH_METHOD)
  const [cheque, setCheque] = useState<ChequeFieldsValue>(EMPTY_CHEQUE_FIELDS)
  const [notes, setNotes] = useState<string[]>([])
  const [importantNotes, setImportantNotes] = useState<string[]>([])
  /*
   * The shared act catalogue, read on the first open and cached after. ⚠️ A failure is `catalogFailed`, never `[]`:
   * an empty picker falls through to free text, and the fiche is then saved with no `procedureTypeId` — no tarif,
   * no état résultant, nothing for the odontogram to paint or the note d'honoraires to price.
   */
  const { items: procedureTypes, failed: catalogFailed, retry: loadCatalog } = useProcedureTypes({ enabled: open })
  const [priorStates, setPriorStates] = useState<ToothStateDto[]>([])
  const [linkedPlanItemId, setLinkedPlanItemId] = useState<string>(NO_PLAN_ITEM)
  /** The devis act a card of this séance has carried since the fiche opened — see `planActNotice`. */
  const [heldPlanItemId, setHeldPlanItemId] = useState<string | null>(null)
  /**
   * Which séance of the linked act this NEW fiche records, when no booked visit says so. Without it a walk-in
   * fiche could only ever close the next pending séance, so a dentist doing séance 2 before séance 1 could not
   * record it. Null = the server's own default (the next pending one).
   */
  const [chosenStepId, setChosenStepId] = useState<string | null>(null)
  /** Which record's stored devis link has already been hydrated into the band — see the effect below. */
  const hydratedPlanLinkRef = useRef<string | null>(null)
  // Only « Notes de séance » folds now. The acts are the point of this dialog and are always open — the old
  // « Actes de la séance » fold, shut by default, is where an act appeared to vanish when a second one was added.
  const [notesOpen, setNotesOpen] = useState(false)
  // « Dictée de séance »: the dictations whose text filled this form. Marked used only once the fiche
  // saves, so a fiche closed without saving offers the draft again (features/seance-dictation).
  const addedDictationIdsRef = useRef<Set<string>>(new Set())
  // The chart's condition legend. Folded by default — the colours stay visible collapsed, so what folds is the
  // labelling, and a dentist who knows the palette does not pay a permanent nine-entry row for it.
  const [legendOpen, setLegendOpen] = useState(false)
  /*
   * ── « Prescription » ──────────────────────────────────────────────────────────────────────────────────────
   *
   * What this séance prescribed, and the ordonnance it becomes. Folded by default like « Notes de séance »,
   * and auto-opened on a fiche that already carries one (below) — the same rule, for the same reason: a value
   * on record must not need a click to be discovered.
   */
  const [prescriptionOpen, setPrescriptionOpen] = useState(false)
  const [prescriptionLines, setPrescriptionLines] = useState<PrescriptionLine[]>([])
  /** The lines as the documents held them when last read (`prescriptionSnapshot`), or null before the first read. */
  const prescriptionBaseRef = useRef<string | null>(null)
  // Read by the document effect when a re-read lands, which must compare against what is on screen THEN.
  const prescriptionLinesRef = useRef(prescriptionLines)
  prescriptionLinesRef.current = prescriptionLines
  /** Exactly one line is being typed. Null when every line is at rest — which is how a reopened fiche opens. */
  const [armedPrescriptionIndex, setArmedPrescriptionIndex] = useState<number | null>(null)
  /**
   * The ordonnance this fiche already issued, if any. Read from the DOCUMENT rather than trusted from the
   * history row that opened this modal: the same ordonnance is editable at `/documents/prescription`, so a
   * copy carried in on a list read can be stale, and re-saving it would overwrite whatever that door wrote.
   */
  const [prescriptionDocumentId, setPrescriptionDocumentId] = useState<string | null>(null)
  /**
   * The demande d'examens this fiche already issued, if any — a <b>second</b> document, because a médicament
   * and an examen may not share a sheet. Tracked separately for the same reason the id above is: the fiche
   * updates the document it already owns rather than minting another.
   */
  const [examensDocumentId, setExamensDocumentId] = useState<string | null>(null)
  /**
   * The two documents' concurrency tokens, as read when this modal opened, round-tripped on save.
   *
   * ⚠️ **The document's own xmin does not cover this.** The server loads the document inside the fiche's
   * transaction, so its copy always carries the current token; the stale one is here. Measured: a
   * colleague's correction made in `/documents/prescription` while this modal sat open was silently
   * reverted by the next save. 0 means « not read », which turns the check off.
   */
  const [prescriptionDocumentVersion, setPrescriptionDocumentVersion] = useState(0)
  const [examensDocumentVersion, setExamensDocumentVersion] = useState(0)
  /** Bumped by « Recharger » so the document read runs again with the versions the server now holds. */
  const [prescriptionReload, setPrescriptionReload] = useState(0)
  /**
   * The sheet being looked at, if any. « Aperçu » renders what is about to be saved — composed by the SERVER
   * through the emitter's own path, so the letterhead cannot differ from the real paper (see
   * `PreviewFicheOrdonnanceQuery`). It works before the first save, which is when it is asked for.
   */
  const [previewTarget, setPreviewTarget] = useState<DocumentPreviewTarget | null>(null)
  // The shared medication catalogue, filtered in the browser like the ordonnance editor's; a failed read is
  // `medicationCatalogFailed`, for `catalogFailed`'s reason — a free-texted drug loses its DCI snapshot.
  const {
    items: medicationCatalog,
    failed: medicationCatalogFailed,
    retry: retryMedicationCatalog,
  } = useMedications({ enabled: open })
  /**
   * The ordonnance exists but could not be READ. Distinct from « nothing prescribed », which is what an empty
   * list would otherwise assert on the one screen where a wrong answer gets re-saved over the right one.
   */
  const [prescriptionReadFailed, setPrescriptionReadFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  // « Remplir la fiche » changes the fiche with a press, which fires no `input`: without this a fiche filled only by
  // a dictation closed on Escape with no « Abandonner ? ».
  const [filledFromBox, setFilledFromBox] = useState(false)
  // A dictation being recorded, sent or waiting for « Réessayer » fires no `input` either.
  const [dictationActive, setDictationActive] = useState(false)
  const guard = useDirtyGuard(open, onOpenChange, filledFromBox || dictationActive)
  // A save conflict stays in the form; everything else keeps the existing toast.
  const conflict = useConflict()
  /*
   * The server's copy of this fiche that the screen was last reconciled with — null until the first read lands,
   * when the page's own list row stands in. Its version is the one the save sends, and it only ever moves together
   * with the content merged against it: a version adopted WITHOUT its content is how « Recharger » used to let the
   * next save overwrite a colleague's work (see `fiche-merge.ts`). It is also what every stored figure below is
   * read from (« déjà encaissé », the devis link), so a merge cannot leave those quoting the older copy.
   */
  const [baseRecord, setBaseRecord] = useState<DentalRecordDto | null>(null)
  // Only ever this fiche's copy: one modal instance serves every fiche of the page.
  const stored = baseRecord && record && baseRecord.id === record.id ? baseRecord : record
  const storedPrescriptionId = stored?.prescriptionDocumentId
  const storedExamensId = stored?.examensDocumentId
  const { doctors, allDoctors, currentUserDoctor } = useDoctors()
  /** Cabinet de groupe: the « Praticien » control exists, and the save names a dentist, only at 2+ active ones. */
  const groupPractice = isGroupPractice(doctors)
  const isActiveDoctor = (id: string | null | undefined) => Boolean(id && doctors.some((d) => d.id === id))
  const seededDoctorId =
    stored?.doctorId
    ?? (isActiveDoctor(appointment?.doctorId) ? appointment?.doctorId : null)
    ?? (isActiveDoctor(currentUserDoctor?.id) ? currentUserDoctor?.id : null)
    ?? (doctors.length === 1 ? doctors[0].id : null)
    ?? ""
  const effectiveDoctorId = chosenDoctorId ?? seededDoctorId
  // Dropped on close, so a reopened fiche never starts from the copy an earlier session merged against.
  useEffect(() => {
    if (open) return
    setBaseRecord(null)
    setSavedRecord(null)
    setKeptPlanItem(null)
    setSavedAt(null)
    adoptedDocumentsRef.current = null
  }, [open])
  /** What a colleague's save replaced over typing, named until the next save — see `takenOverNotice`. */
  const [takenOver, setTakenOver] = useState<ReconciledPart[]>([])
  const markTakenOver = useCallback((parts: readonly ReconciledPart[]) => {
    if (parts.length > 0) setTakenOver((prev) => [...new Set([...prev, ...parts])])
  }, [])
  /** Bumped whenever the acts are (re)loaded, so the devis-link mark below runs again on the new cards. */
  const [hydrationEpoch, setHydrationEpoch] = useState(0)

  /** The server's copy now. There is no GET-by-id for a fiche, so the patient's own list is the read. */
  const readStored = useCallback(async (): Promise<DentalRecordDto | null> => {
    if (!patientId || !record) return null
    return (await dentalRecordsApi.list(patientId)).find((r) => r.id === record.id) ?? null
  }, [patientId, record])

  /** Assigned once every piece of form state exists, below — a read lands after hydration and needs all of it. */
  const reconcileRef = useRef<(server: DentalRecordDto) => void>(() => {})

  /**
   * What « Recharger » does: read the server's copy, reconcile every section with it, re-read both ordonnances
   * (reconciled the same way, by their own effect), then take the banner down. `clearMessage` rather than
   * `setError(null)` on purpose - it keeps the consecutive-conflict count, so a second 409 still escalates.
   */
  const reloadFromServer = useCallback(async () => {
    // A new fiche has no stored copy — the only refusal it can carry is the switch's (AC-3.2), and the typing stays.
    if (!record) {
      conflict.clearMessage()
      return
    }
    let server: DentalRecordDto | null
    try {
      server = await readStored()
    } catch (err) {
      showErrorToast(err, "Impossible de recharger la fiche.")
      return
    }
    if (!server) {
      toast.error("Cette fiche a été supprimée entre-temps.")
      return
    }
    reconcileRef.current(server)
    setPrescriptionReload((n) => n + 1)
    conflict.clearMessage()
  }, [readStored, conflict, record])

  /**
   * The refusal that blocked the last save, **anchored to the act that caused it**.
   *
   * <p>All three of this dialog's validation refusals used to be toasts and nothing else. On a phone sonner lands
   * bottom-centre — directly over this dialog's own footer, i.e. over the button just pressed — and is gone in
   * four seconds, so the dentist presses « Enregistrer la séance » again and gets the same flash. Nothing on the
   * form itself ever said which field was wrong; « Montant invalide » does not say *which act's* montant, and the
   * offending one may be three sections down and folded shut.</p>
   *
   * <p>The toast is kept as the *secondary* announcement (it is what a user glancing away notices), but the
   * authority is now the inline message: it persists, and it is rendered **inside the offending act's own card**
   * rather than at the top of a region — with several acts on screen, « Montant invalide » anywhere else does not
   * say which one. `aria-invalid` lives on the individual inputs in `ActCard`, where a screen reader expects it.</p>
   */
  const [saveError, setSaveError] = useState<{ actKey: string | null; message: string } | null>(null)
  const actsAnchorRef = useRef<HTMLDivElement>(null)
  /** The refusal banner that names no card — see `refuseSave` for why it needs a target of its own. */
  const pileSaveErrorRef = useRef<HTMLParagraphElement>(null)


  const {
    acts, namedActs, grandTotal, planAdditionActs, planAdditionTotal, focusedAct, focusKey, nextKey, dispatch,
  } = useSessionActs(recordProp)

  /**
   * What is being typed into « Total », or `null` when the field simply shows the derived figure.
   *
   * <p>It has to be held separately for the length of the edit: the displayed value is `formatAmount(grandTotal)`,
   * so writing straight through would reformat every keystroke — « 1 » becoming « 1,000 » with the caret behind
   * it, which makes the field impossible to type a second digit into. Clearing the draft on commit is also what
   * re-syncs the field afterwards: once it is `null` the input is again a pure read of the acts, so correcting an
   * act's tarif by hand moves the total with no further wiring.</p>
   */
  const [totalDraft, setTotalDraft] = useState<string | null>(null)

  /**
   * How each reconciled section is loaded from a stored copy — on open, and when a colleague's version is taken
   * (`fiche-merge.ts`). The ONE loader per section, so opening a fiche and taking over a section cannot fill a
   * field two different ways.
   */
  const applySection = useMemo<Record<FicheSection, (values: FicheFormValues, from: DentalRecordDto) => void>>(
    () => ({
      date: (v) => setInterventionDate(v.interventionDate),
      acts: (v, from) => {
        dispatch({ type: "reset", record: from })
        setTotalDraft(null)
        // A link the « Changer » menu can offer is set here; any other is left to the plan-link effect, which
        // waits for the plan acts to arrive and reads `stored`.
        setLinkedPlanItemId(v.planItemId ?? NO_PLAN_ITEM)
        hydratedPlanLinkRef.current = v.planItemId ? from.id : null
        setHydrationEpoch((n) => n + 1)
      },
      payment: (v) => {
        setAmountPaid(v.amountPaid)
        setCollectedOnPlan(v.collectedOnPlan)
        setPaidDirty(true) // a saved amount is the user's, never re-mirrored from the total
        setPaymentMethod(v.paymentMethod)
        setCheque(v.cheque)
      },
      notes: (v) => {
        setNotes(v.notes)
        setImportantNotes(v.importantNotes)
        // A section holding a value opens itself, so editing can never look like it lost data.
        if (v.notes.length > 0 || v.importantNotes.length > 0) setNotesOpen(true)
      },
    }),
    [dispatch],
  )

  /** The reconciled sections as the screen holds them right now — the « mine » of the three-way comparison. */
  const onScreen: FicheFormValues = {
    interventionDate,
    acts,
    planItemId: linkedPlanItemId === NO_PLAN_ITEM ? null : linkedPlanItemId,
    amountPaid,
    paymentMethod,
    cheque,
    collectedOnPlan,
    notes,
    importantNotes,
  }
  reconcileRef.current = (server) => {
    const opened = stored
    if (!opened) return
    // Both stored copies are read against the acts the menu can offer NOW, so neither looks edited for it.
    const offered = new Set(planItems.map((p) => p.itemId))
    const theirs = ficheFormValuesOf(server, offered)
    const before = ficheSnapshot(ficheFormValuesOf(opened, offered))
    const after = ficheSnapshot(theirs)
    const mine = ficheSnapshot(onScreen)
    const named: FicheSection[] = []
    for (const section of FICHE_SECTIONS) {
      const verdict = mergeVerdict(before[section], mine[section], after[section])
      if (verdict === "keep") continue
      applySection[section](theirs, server)
      if (verdict === "takeOver") named.push(section)
    }
    setBaseRecord(server)
    markTakenOver(named)
  }

  /*
   * `clinic-pc-copy` D23 / AC-3.2 — the fiche survives the app switching server. The screen goes to the shell as it is
   * typed; after a switch it comes back here, with the copy it was opened against (so « Recharger » on the other server
   * reconciles three ways exactly as it does here), and its first save is refused once.
   */
  const restoredFromCarryRef = useRef(false)
  const carried = useCarriedDraft<CarriedFiche>({
    form: "fiche",
    formKey: patientId ? (record ? `record:${record.id}` : `new:${patientId}:${appointmentId ?? "-"}`) : null,
    path: patientId
      ? record
        ? `/patients/${patientId}?editRecord=${record.id}`
        : ficheHref(patientId, appointmentId)
      : "/",
    open,
    dirty: true,
    state: {
      ...onScreen,
      acts: carriedActs(onScreen.acts),
      prescriptionLines,
      prescriptionBase: prescriptionBaseRef.current,
      base: stored ?? null,
    },
    restore: (s) => {
      const restoredActs = actsFromCarried(s.acts)
      if (!restoredActs) return
      restoredFromCarryRef.current = true
      setInterventionDate(s.interventionDate)
      dispatch({ type: "restoreActs", acts: restoredActs })
      setTotalDraft(null)
      setLinkedPlanItemId(s.planItemId ?? NO_PLAN_ITEM)
      hydratedPlanLinkRef.current = s.planItemId && record ? record.id : null
      setHydrationEpoch((n) => n + 1)
      setAmountPaid(s.amountPaid)
      setCollectedOnPlan(s.collectedOnPlan)
      setPaidDirty(true)
      setPaymentMethod(s.paymentMethod)
      setCheque(s.cheque)
      setNotes(s.notes)
      setImportantNotes(s.importantNotes)
      if (s.notes.length > 0 || s.importantNotes.length > 0) setNotesOpen(true)
      setPrescriptionLines(s.prescriptionLines)
      prescriptionBaseRef.current = s.prescriptionBase
      if (s.prescriptionLines.length > 0) setPrescriptionOpen(true)
      setArmedPrescriptionIndex(null)
      if (s.base && record && s.base.id === record.id) setBaseRecord(s.base)
    },
  })
  useEffect(() => {
    if (!open) restoredFromCarryRef.current = false
  }, [open])

  /**
   * Commit the typed total onto the acts. An unusable or negative entry is dropped and the field snaps back to
   * the real total — the number visibly returning is the refusal, and there is nothing to report beyond it.
   */
  const commitTotal = useCallback(() => {
    setTotalDraft((draft) => {
      if (draft === null) return null
      const parsed = parseAmountInput(draft)
      if (Number.isFinite(parsed) && parsed >= 0) dispatch({ type: "setTotal", total: parsed })
      return null
    })
  }, [dispatch])

  /*
   * The ordonnance this fiche already issued, read from the DOCUMENT.
   *
   * ⚠️ Read fresh rather than hydrated from `record.prescriptionSummary`: that summary is row-sized labels for
   * the history, not the lines, and the document is editable from `/documents/prescription` — so the only
   * honest source for what to put back in the form is the document itself. Same reasoning as `useFreshVersion`
   * one field over, and the same failure rule as the two catalogues: a failed read leaves the section EMPTY and
   * says nothing was prescribed, which would be a lie, so it is recorded as a failure instead.
   */
  useEffect(() => {
    if (!open) return
    // From the reconciled copy, so an ordonnance a colleague's save created while this was open is read too —
    // left unread, this save would write its lines over that document with no version to refuse it.
    const documentId = storedPrescriptionId ?? null
    const examensId = storedExamensId ?? null
    // The documents this window's own in-place save just wrote are on screen already, with their versions:
    // re-reading them would merge the screen against itself. « Recharger » bumps the reload and reads again.
    if (adoptedDocumentsRef.current === `${documentId ?? ""}|${examensId ?? ""}|${prescriptionReload}`) return
    if (!documentId && !examensId) {
      setPrescriptionDocumentId(null)
      setExamensDocumentId(null)
      return
    }

    let cancelled = false
    void (async () => {
      try {
        /*
         * ⚠️ BOTH sheets, in parallel, and one section holding the union of their lines. A médicament and an
         * examen may not share a document, but they are one thing to the dentist — « qu'est-ce que j'ai
         * prescrit à cette séance » — so the split is the server's business and the form stays single. Reading
         * only the médicament one is how a reopened fiche would silently drop every examen and then, on save,
         * leave a demande d'examens on file that the section had never shown.
         */
        const [doc, examensDoc] = await Promise.all([
          documentId ? medicalDocumentsApi.get(documentId) : Promise.resolve(null),
          examensId ? medicalDocumentsApi.get(examensId) : Promise.resolve(null),
        ])
        if (cancelled) return

        const content = JSON.parse(doc?.contentJson || "{}") as {
          medications?: unknown
        }
        // The array shape is what both writers persist. A pre-array ordonnance holds one plain string; it
        // becomes a single free-text médicament line rather than being dropped, which is how the document
        // editor absorbs the same legacy shape.
        //
        // ⚠️ `prescriptionKind(line.kind)` is what makes the split need no migration: an ordonnance written
        // before it holds its examens here, each marked `kind: "examen"`, and they come back as examen lines —
        // so the next save moves them onto their own sheet. Dropping the kind read would print a panoramique
        // on a médicament form for ever.
        const medicationLines: PrescriptionLine[] = Array.isArray(content.medications)
          ? (content.medications as PrescriptionLine[]).map((line) => ({
              ...line,
              kind: prescriptionKind(line.kind),
            }))
          : typeof content.medications === "string" && content.medications.trim()
            ? [
                {
                  kind: PRESCRIPTION_KINDS.medicament,
                  name: content.medications.trim(),
                  dosage: "",
                  timesPerDay: "",
                  duration: "",
                },
              ]
            : []

        const examensContent = JSON.parse(examensDoc?.contentJson || "{}") as { examens?: unknown }
        // One field per entry, by design — an examen is a sentence. The blanks are what `emptyPrescriptionLine`
        // writes, so a line read back is indistinguishable from one just typed.
        const examenLines: PrescriptionLine[] = Array.isArray(examensContent.examens)
          ? (examensContent.examens as { name?: unknown }[])
              .map((entry) => (typeof entry?.name === "string" ? entry.name.trim() : ""))
              .filter((name) => name.length > 0)
              .map((name) => ({
                kind: PRESCRIPTION_KINDS.examen,
                name,
                dosage: "",
                timesPerDay: "",
                duration: "",
              }))
          : []

        const lines = [...medicationLines, ...examenLines]
        setPrescriptionDocumentId(documentId)
        setExamensDocumentId(examensId)
        // The tokens are adopted with the lines reconciled against them, never alone — see `fiche-merge.ts`.
        setPrescriptionDocumentVersion(doc?.version ?? 0)
        setExamensDocumentVersion(examensDoc?.version ?? 0)
        const opened = prescriptionBaseRef.current
        const server = prescriptionSnapshot(lines)
        prescriptionBaseRef.current = server
        const verdict =
          opened === null ? "take" : mergeVerdict(opened, prescriptionSnapshot(prescriptionLinesRef.current), server)
        if (verdict !== "keep") {
          setPrescriptionLines(lines)
          // A section holding a value opens itself — « Notes de séance »' rule, one section over.
          setPrescriptionOpen((wasOpen) => (opened === null ? lines.length > 0 : wasOpen || lines.length > 0))
          setArmedPrescriptionIndex(null)
        }
        if (verdict === "takeOver") markTakenOver(["prescription"])
      } catch {
        if (cancelled) return
        // Both ids are kept: the fiche still HAS these documents, and forgetting that would let the next save
        // mint duplicates. The section is told the read failed so it can say so rather than show an empty list.
        setPrescriptionDocumentId(documentId)
        setExamensDocumentId(examensId)
        setPrescriptionReadFailed(true)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [open, record?.id, storedPrescriptionId, storedExamensId, prescriptionReload, markTakenOver])

  // Load the patient's odontogram so the chart shows what is already on record (incl. « à traiter »
  // diagnoses) while the dentist charts today's work. Failure is silent — it is an overlay, not a gate.
  useEffect(() => {
    if (!open || !patientId) return
    let cancelled = false
    odontogramApi
      .get(patientId)
      .then((data) => {
        if (!cancelled) setPriorStates(data || [])
      })
      .catch(() => {
        if (!cancelled) setPriorStates([])
      })
    return () => {
      cancelled = true
    }
  }, [open, patientId])

  // Reset (create) or prefill (edit) the form when the modal opens — one explicit dispatch, so no effect
  // can later overwrite something the user typed.
  useEffect(() => {
    if (!open) return
    setPatientName(initialPatientName)
    setChosenDoctorId(null)
    setLinkedPlanItemId(NO_PLAN_ITEM)
    setHeldPlanItemId(null)
    setChosenStepId(null)
    // A fresh open starts from the fiche's stored devis link again, whatever the last session chose.
    hydratedPlanLinkRef.current = null
    // Back to the seed: an arch the user picked for the *previous* fiche must not decide this one's.
    setChosenView(null)
    // A fresh open reconciles against the page's row until the server's own copy lands (the read below).
    setBaseRecord(null)
    setTakenOver([])
    setNotesOpen(false)
    setFilledFromBox(false)
    // Dictations added to the LAST opening but never saved stay on offer; they must not be marked used by this one.
    addedDictationIdsRef.current = new Set()

    if (recordProp) {
      // Every reconciled section goes through its one loader — the same one that takes a colleague's version.
      // No plan act is offered yet: the devis link is hydrated by its own effect once they arrive.
      const values = ficheFormValuesOf(recordProp, new Set())
      for (const section of FICHE_SECTIONS) applySection[section](values, recordProp)
      // The prescription is hydrated by its own effect (it needs a second read); this only clears what a
      // previous opening left behind, so a fiche with no ordonnance never shows the last one's lines.
      // With no document there is nothing to read, so the empty section IS what the fiche was opened with.
      prescriptionBaseRef.current =
        recordProp.prescriptionDocumentId || recordProp.examensDocumentId ? null : prescriptionSnapshot([])
      setPrescriptionLines([])
      setPrescriptionOpen(false)
      setArmedPrescriptionIndex(null)
      setPrescriptionReadFailed(false)
      setPrescriptionDocumentVersion(0)
      setExamensDocumentVersion(0)
      setPreviewTarget(null)
    } else {
      dispatch({ type: "reset", record: recordProp })
      setHydrationEpoch((n) => n + 1)
      prescriptionBaseRef.current = prescriptionSnapshot([])
      setInterventionDate(todayLocalIso())
      setAmountPaid("")
      setCollectedOnPlan("")
      setPaidDirty(false)
      setPaymentMethod(CASH_METHOD)
      setCheque(EMPTY_CHEQUE_FIELDS)
      setNotes([])
      setImportantNotes([])
      setNotesOpen(false)
      setPrescriptionLines([])
      setPrescriptionOpen(false)
      setArmedPrescriptionIndex(null)
      setPrescriptionDocumentId(null)
      setExamensDocumentId(null)
      setPrescriptionDocumentVersion(0)
      setExamensDocumentVersion(0)
      setPrescriptionReadFailed(false)
      setPreviewTarget(null)
    }
  }, [open, initialPatientName, recordProp, dispatch, applySection])

  // The page's row can be older than the server's copy (a colleague saved after the list was read), so the
  // server's copy is reconciled in as soon as it lands — through the same merge as « Recharger », never by
  // adopting its version alone.
  useEffect(() => {
    if (!open || !recordProp || savedRecord) return
    let cancelled = false
    void (async () => {
      try {
        const server = await readStored()
        if (!cancelled && server) reconcileRef.current(server)
      } catch {
        // Nothing renders empty: the row in hand stays on screen and still saves, with its own 409 as backstop.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, recordProp, savedRecord, readStored])

  // Declared after the hydration above so it wins; two frames so the dialog has laid out before scrolling.
  useEffect(() => {
    if (!open || !focusNotes) return
    setNotesOpen(true)
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        document.getElementById(NOTES_SECTION_ANCHOR)?.scrollIntoView({ block: "start", behavior: "auto" })
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
    }
  }, [open, focusNotes, recordProp])

  // AC-9: an appointment booked FROM a plan step already knows which act this visit is for, so opening the
  // record from it pre-selects that step — the dentist no longer has to find it in the dropdown to close the
  // loop. Runs before the procedure proposal below so the plan act wins when both are available: the plan
  // step is the more specific truth (it carries the agreed désignation, cost and teeth), and both dispatches
  // no-op on a non-empty draft, so whichever lands first keeps it.
  //
  // Only pre-selects a step that is actually in `planItems` — that list holds the plan's OPEN steps, so an
  // act already marked réalisé (or on a cancelled plan) correctly falls through to the normal flow.
  useEffect(() => {
    if (!open || record || !appointment?.treatmentPlanItemId || restoredFromCarryRef.current) return
    const linked = planItems.find((p) => p.itemId === appointment.treatmentPlanItemId)
    if (!linked) return

    setLinkedPlanItemId(linked.itemId)
    dispatch({ type: "applyPlanItem", item: planItemPrefill(linked, appointment) })
  }, [open, record, appointment, planItems, dispatch])

  /*
   * The twin of the effect above, for a fiche being EDITED — and its absence was a money defect, not a missing
   * convenience.
   *
   * ⚠️ **`linkedPlanItemId` had three writers and none of them was the record.** The open effect resets it to
   * `NO_PLAN_ITEM`, the appointment effect is guarded by `if (… || record || …) return`, and the page passes no
   * appointment when a record is being edited (`recordAppointment` is null for `editingRecord`, on its own
   * stated reasoning). So a reopened fiche of a devis-carried act had `billedPlanItem == null`, which made
   * `carriedByDevis` false, which meant: « Acte planifié : Aucun » on a fiche the server has linked, no
   * « Suivi comme traitement » / « Déjà facturé » notice, no « Encaissé sur le traitement » field at all — so
   * the séance could not take the patient's money — and, worst, `markBilledOnPlan` could never fire, so the act
   * card read its stored 0 against the catalogue tarif and announced « geste de 500,000 DT » beside a
   * « remettre au tarif » link. A discount nobody granted, one press from re-charging the devis, and that
   * back-fill's own docstring says it exists to prevent exactly it. Measured on a live fiche at 1440 px.
   *
   * ⚠️ **It only ever SELECTS; it never dispatches a prefill.** `applyPlanItem` carries the act's designation,
   * its `plannedCost` and its teeth into the séance — right when a *new* fiche is being composed, and wrong
   * here: the stored acts are what happened, and `use-session-acts`' own note records that the prefill charged
   * a treatment's whole fee at every séance (300,000 DT taken for a 150,000 DT act). Selecting is enough,
   * because `markBilledOnPlan` below is what the flag needs.
   *
   * ⚠️ **Guarded on `planItems`, the same rule as its twin**: that list holds the plan's *open* acts, so an act
   * on a cancelled plan, or one already fully réalisé, falls through to exactly the behaviour it has today
   * rather than selecting an option the « Changer » menu does not offer.
   */
  /*
   * ⚠️ **Once per open, tracked in a ref — never « whenever the value is NO_PLAN_ITEM ».**
   *
   * The guard here was `if (linkedPlanItemId !== NO_PLAN_ITEM) return`, with `linkedPlanItemId` in the deps,
   * and its comment said « never overwrite a choice already made ». The intent was right and the test cannot
   * express it: **« Aucun » IS a choice**, and it is indistinguishable from « not hydrated yet ». So choosing
   * it re-fired this effect and put the devis act straight back — « Aucun » was unselectable on every
   * reopened devis-carried fiche, measured in the browser 2026-09-22.
   *
   * That was a nuisance until the save began refusing a fiche whose acts no longer include the devis' act
   * (`PlanCarriedAct.NamesAnActTheFicheDoesNotHold`), whose refusal names this very control as the remedy —
   * at which point the fiche became **uneditable**, with the message telling the dentist to do something the
   * form would not let them do. That is the shape `DentalRecordBillingGuard.Snapshot.StillBillsTheWork` was
   * written to remove, one screen over.
   *
   * ⚠️ The ref holds the record's id rather than a bare boolean, so a modal reused for a different fiche
   * hydrates again; and it is **not** set when `planItems` has not arrived yet, because that list loads after
   * the modal opens and an early bail must not count as « hydrated ».
   */
  useEffect(() => {
    // `stored`, not `record`: after a colleague's acts are taken over, their link is the one to hydrate.
    if (!open || !stored?.treatmentPlanItemId) return
    if (hydratedPlanLinkRef.current === stored.id) return
    const linked = planItems.find((p) => p.itemId === stored.treatmentPlanItemId)
    if (!linked) return

    hydratedPlanLinkRef.current = stored.id
    setLinkedPlanItemId(linked.itemId)
  }, [open, stored, planItems])

  /**
   * Every act booked into this séance, in the dentist's order, resolved against the catalogue.
   *
   * <p>⚠️ The booked ROW travels with the catalogue entry, not just its id — the agreed price lives on the row,
   * and resolving to a bare `ProcedureTypeDto` is what would price a negotiated act from the tarif.</p>
   */
  /*
   * ⚠️ **Two STEPS of one devis act are two rows on the wire and ONE act in the fiche.** The server keys a
   * séance's duplicate rule on the (act, step) *pair* — that is what makes « préparation + empreinte dans la
   * même séance » expressible — so a two-step séance arrives here as two rows carrying the same
   * `procedureTypeId` and the same `treatmentPlanItemId`. Mapped straight through they became two identical
   * cards: the fiche read « Actes de la séance **2 actes** » for one act, offered the same act back twice in
   * the « remettre » row (two chips with one React key, hence « two children with the same key »), and on a
   * non-devis act would have doubled the fee.
   *
   * Grouped on `treatmentPlanItemId`, exactly as `groupActs` does in `appointment-acts-picker` — the same rule
   * because it answers the same question, and grouping on the *procedure* instead would wrongly merge two
   * distinct devis lines that happen to quote the same act (two teeth, priced separately).
   */
  const bookedActs = useMemo(() => {
    const out: { row: AppointmentProcedureDto; procedure: ProcedureTypeDto }[] = []
    const seenPlanItem = new Set<string>()
    for (const row of (appointment?.procedures ?? []).slice().sort((a, b) => a.sequenceNumber - b.sequenceNumber)) {
      /*
       * ⚠️ **A LINK-ONLY row falls back to its devis act, and without that the fiche proposes nothing at all.**
       * A booked row carries no `procedureTypeId` when the devis line it books had none — which every
       * continuation's second line did, and every hand-typed line still does. Skipped outright, the séance the
       * app itself arranged opened on « Choisissez l'acte réalisé… » with « aucun acte » above it. Reported
       * from use on the second séance of a traitement de canal.
       *
       * Resolved from the plan item rather than repaired in the appointment row, deliberately: it covers every
       * booking already on file as well as every future one, and a row whose devis line is *still* un-catalogued
       * (a genuinely hand-typed act) keeps behaving exactly as it did — skipped, with the dentist asked.
       */
      const planActProcedureId = row.treatmentPlanItemId
        ? planItems.find((p) => p.itemId === row.treatmentPlanItemId)?.procedureTypeId ?? null
        : null
      const procedureId = row.procedureTypeId ?? planActProcedureId
      const procedure = procedureId
        ? procedureTypes.find((pt) => pt.id === procedureId)
        : undefined
      if (!procedure) continue
      if (row.treatmentPlanItemId) {
        if (seenPlanItem.has(row.treatmentPlanItemId)) continue
        seenPlanItem.add(row.treatmentPlanItemId)
      }
      out.push({ row, procedure })
    }
    return out
  }, [appointment?.procedures, procedureTypes, planItems])

  // Propose EVERY act booked into the séance. Guarded twice over: `applyAppointment` is a no-op unless the
  // session is a single untouched card, so it can never clobber a saved record or work in progress.
  useEffect(() => {
    if (!open || record || procedureTypes.length === 0 || restoredFromCarryRef.current) return
    // ⚠️ Prices come from the appointment's own act ROWS, never from `defaultCost` — a visit booked at a
    // negotiated 120 DT would otherwise open the fiche at the 150 DT tarif.
    const prefill: BookedActPrefill[] = bookedActs.map(bookedPrefillOf)
    // A response predating `procedures` carries only the lead-act scalar; without this fallback such a visit
    // would propose nothing at all.
    if (prefill.length === 0 && appointment?.procedureTypeId) {
      const lead = procedureTypes.find((p) => p.id === appointment.procedureTypeId)
      if (lead) prefill.push({ procedure: lead, agreedCost: null, billedOnPlan: appointment.treatmentPlanItemId != null })
    }
    if (prefill.length > 0) dispatch({ type: "applyAppointment", procedures: prefill })
  }, [open, record, appointment?.procedureTypeId, bookedActs, procedureTypes, dispatch])

  /*
   * ⚠️ « Payé » starts EMPTY and fills only when somebody says so (« Tout payé », or a typed amount) —
   * `seance-au-fauteuil`, the owner's call of 2026-11-18. It used to mirror the running total, mode « Espèces »,
   * so saving untouched recorded a cash payment nobody had received: wrong whenever the secretary takes the
   * money, and wrong on every save made during the séance, where it billed half the work on a numbered note.
   * An empty « Payé » is the honest default — the séance then waits for whoever takes the money.
   */

  // Latest recorded state per tooth, EXCLUDING the record being edited — its own tooth states are this
  // session's output, and painting them as "prior state" would double-count them on the chart.
  const priorByTooth = useMemo(() => {
    const map = new Map<number, ToothStateDto>()
    for (const state of priorStates) {
      if (record && state.dentalRecordId === record.id) continue
      const current = map.get(state.toothNumber)
      if (!current || new Date(state.treatmentDate).getTime() > new Date(current.treatmentDate).getTime()) {
        map.set(state.toothNumber, state)
      }
    }
    return map
  }, [priorStates, record])

  /**
   * Teeth this patient has open work on: their most recent charted state is a **diagnosis** *and* that diagnosis
   * calls for treatment.
   *
   * <p>The `needsTreatment` half is the fix for a banner that over-claimed. It filtered on `source` alone, so a
   * tooth charted « Obturation » or « Couronne » — an observation that the tooth is *already restored* — was
   * counted as « à traiter » and bulk-selected alongside the real caries. « 5 dents à traiter » listed teeth that
   * needed nothing, which is the kind of number a dentist stops trusting after the first time.</p>
   */
  const openDiagnosisTeeth = useMemo(
    () =>
      Array.from(priorByTooth.entries())
        .filter(([, s]) => s.source === "Diagnosis" && needsTreatment(s.condition))
        .map(([tooth]) => tooth)
        .sort((a, b) => a - b),
    [priorByTooth],
  )

  /**
   * One colour per act of the séance — the card's rail, its tooth chips, and its teeth on the chart.
   *
   * <p>⚠️ **Distinctness is enforced here rather than hoped for.** The chart paints every act at once now, and
   * « quelles dents pour quel acte ? » is answered by matching a card to the teeth wearing its colour — which
   * stops working the moment two acts share one. That happens easily: the same procedure recorded twice, two
   * catalogue entries a clinic gave the same hue, or two free-text acts with no colour at all. An act whose
   * catalogue colour is already taken falls through to the palette.</p>
   *
   * <p>It replaced painting each act in its <em>resulting condition</em>'s colour, which is the odontogram's own
   * language and not an act's: two obturations — or, more commonly, two acts with no état résultant at all —
   * were the same colour on the chart, so the séance could not be read back off it.</p>
   */
  const actColors = useMemo(() => {
    const map = new Map<string, string>()
    const used = new Set<string>()
    let next = 0
    for (const act of acts) {
      const catalogue = act.procedureTypeId
        ? procedureTypes.find((p) => p.id === act.procedureTypeId)?.colorHex
        : null
      let chosen = catalogue && !used.has(catalogue.toLowerCase()) ? catalogue : null
      while (!chosen) {
        const candidate = ACT_PALETTE[next % ACT_PALETTE.length]
        next += 1
        // Bounded: past one full lap every entry is spoken for and a repeat is the honest outcome.
        if (!used.has(candidate) || next > ACT_PALETTE.length) chosen = candidate
      }
      used.add(chosen.toLowerCase())
      map.set(act.key, chosen)
    }
    return map
  }, [acts, procedureTypes])

  /**
   * **Drag across the arch to put a run of teeth on the armed act.**
   *
   * ⚠️ **No mode, unlike the patient page's odontogramme**, and the asymmetry is deliberate: a tap here has
   * exactly one meaning — add this tooth to the armed act — so the drag is simply the plural of the tap and
   * there is nothing for a mode to disambiguate. Over there a tap must ALSO be able to open a tooth's editor,
   * which is why a selection readout survives on that side. Do not « unify » the two charts.
   *
   * ⚠️ `setTooth`, never `toggleTooth`: the hook decides the direction once from the anchor tooth and then
   * SETS each tooth of the range, so a toggle would un-tick every tooth the pointer re-crosses.
   *
   * ⚠️ Disabled with nothing armed, matching the chart's own `disabled` — a tapped tooth has to belong to
   * an act, and a drag that paints nothing must also not consume the click that follows.
   */
  const dragSelect = useToothDragSelect({
    enabled: !!focusedAct && !loading,
    isSelected: (tooth) => !!focusedAct?.toothNumbers.includes(tooth),
    onPaint: (tooth, present) => dispatch({ type: "setTooth", tooth, present }),
  })

  const focusedColor = focusedAct ? (actColors.get(focusedAct.key) ?? null) : null

  /*
   * Per-tooth paint: prior state as the outline, every act of the séance as the fill, the armed act on top.
   *
   * ⚠️ EVERY act paints now, not only the one being edited. The chart used to show the single draft, so the acts
   * already recorded in the séance were invisible on the one surface that exists to show where work was done —
   * and the count badge was the only hint a tooth carried more than one.
   */
  const toothPaint = useMemo(() => {
    const map = new Map<number, ToothPaint>()

    for (const [tooth, state] of priorByTooth) {
      map.set(tooth, {
        selected: false,
        color: null,
        count: 0,
        existingColor: conditionStyle(state.condition).color,
        existingIsDiagnosis: state.source === "Diagnosis",
      })
    }

    for (const act of namedActs) {
      const color = actColors.get(act.key) ?? null
      for (const tooth of act.toothNumbers) {
        const prev = map.get(tooth)
        map.set(tooth, {
          selected: prev?.selected ?? false,
          color: color ?? prev?.color ?? null,
          count: (prev?.count ?? 0) + 1,
          existingColor: prev?.existingColor ?? null,
          existingIsDiagnosis: prev?.existingIsDiagnosis,
        })
      }
    }

    // The armed act's colour WINS on its own teeth: it is what is being charted now, and the ring plus the count
    // badge are what still say the tooth carries another act. Arming a different card recomputes the map.
    for (const tooth of focusedAct?.toothNumbers ?? []) {
      const prev = map.get(tooth)
      map.set(tooth, {
        selected: true,
        color: focusedColor ?? prev?.color ?? null,
        count: prev?.count ?? 0,
        existingColor: prev?.existingColor ?? null,
        existingIsDiagnosis: prev?.existingIsDiagnosis,
      })
    }

    return map
  }, [priorByTooth, namedActs, focusedAct, focusedColor, actColors])

  const viewTeeth = FDI_BY_VIEW[dentitionView]
  const { upper: upperQuadrants, lower: lowerQuadrants } = ARCH_QUADRANTS_BY_VIEW[dentitionView]
  const teethInQuadrants = (quadrants: number[]) => viewTeeth.filter((t) => quadrants.includes(Math.floor(t / 10)))

  /** What a card at rest measures its teeth against, so a full arch reads as a phrase and not as 32 numbers. */
  const arch = useMemo(
    () => ({
      all: viewTeeth,
      upper: viewTeeth.filter((t) => upperQuadrants.includes(Math.floor(t / 10))),
      lower: viewTeeth.filter((t) => lowerQuadrants.includes(Math.floor(t / 10))),
    }),
    [viewTeeth, upperQuadrants, lowerQuadrants],
  )

  // Acts charted on teeth the current view does not draw — surfaced so nothing hides behind the switch. Tested
  // against the view's own tooth set rather than `isAdultTooth`, which is what makes the count read **zero** on
  // Mixte: that view draws both dentitions, so there is nothing left off-screen to warn about.
  const hiddenDentitionActs = useMemo(
    () => namedActs.filter((a) => a.toothNumbers.some((t) => !viewTeeth.includes(t))).length,
    [namedActs, viewTeeth],
  )

  // Linking a plan step carries its designation / cost / teeth into the first act, so the dentist does not
  // retype what the plan already knows. Only an untouched séance is prefilled.
  const handlePlanItemLink = (value: string) => {
    setLinkedPlanItemId(value)
    setChosenStepId(null)
    planItemLinkActions(value).forEach(dispatch)
  }

  /** What choosing `value` in the band does to the acts — « Remplir la fiche » runs the same list. */
  const planItemLinkActions = (value: string): SessionAction[] => {
    // Any change of devis act first lets the previous one go — its card had the devis' locked 0.
    const release: SessionAction[] =
      value !== linkedPlanItemId ? [{ type: "releaseBilledOnPlan", procedureTypes }] : []
    const item = value === NO_PLAN_ITEM ? undefined : planItems.find((p) => p.itemId === value)
    return item ? [...release, { type: "applyPlanItem", item: planItemPrefill(item, appointment) }] : release
  }

  /** The devis act this séance is carrying out, when the appointment says so — what A0's notice reads. */
  const billedPlanItem = useMemo(
    () => planItems.find((p) => p.itemId === linkedPlanItemId) ?? null,
    [planItems, linkedPlanItemId],
  )
  /**
   * True when the séance's own act rows carry this devis act — i.e. the fee is on the devis and this visit adds
   * no honoraires. The one fact the fiche needed and did not have.
   */
  /**
   * Does the APPOINTMENT say this séance carries the devis act? The booked row is the authority for a visit made
   * from the agenda, and it is what back-fills a reopened fiche below.
   */
  const carriedByAppointment = useMemo(
    () =>
      billedPlanItem != null &&
      (appointment?.procedures ?? []).some((row) => row.treatmentPlanItemId === billedPlanItem.itemId),
    [billedPlanItem, appointment?.procedures],
  )

  /*
   * ⚠️ **This used to BE the appointment test, while its own docstring said « the séance's own act rows ».** With
   * no appointment — a fiche opened from « Ajouter un acte dentaire » and linked to a devis step by hand — the
   * list is empty, so the séance read as un-carried: « Encaissé sur le traitement » was never offered and there
   * was no way to take the patient's money at that visit at all. The act rows are the honest source, and they
   * carry the flag from both doors now (`applyAppointment` from the booked row, `applyPlanItem` from the link).
   * The appointment stays in the OR for the reopened-fiche case, where the rows have not been marked yet.
   */
  const carriedByDevis =
    billedPlanItem != null && (acts.some((a) => a.billedOnPlan) || carriedByAppointment)


  /**
   * WHICH séance(s) of the treatment this fiche records — drawn as the current séance on the band's strip
   * (« Préparation ✓ · ● Empreinte aujourd'hui · ○ Scellement »).
   *
   * <p>⚠️ <b>The step, shown by name, never a rank.</b> A dentist recording the préparation of a couronne used to
   * see only « Couronne / bridge (par élément) », exactly what they would see on the scellement six weeks later,
   * and reported « nothing mentions the step that was done ». The strip names every séance and marks this one.</p>
   *
   * <p>⚠️ <b>Mirrors {@code DentalRecordLinker.ResolveStepsOfTheSeanceAsync} exactly, and that is the whole
   * point.</b> Which steps a fiche closes is decided server-side from the <b>appointment's own procedure
   * rows</b> — several of them when « préparation + empreinte » share one visit — falling back to the act's
   * next pending step when the séance names none (`TreatmentPlanItem.MarkDone`). Anything else here is a second
   * opinion about a fact the database already holds, and it would mark one séance while the save recorded
   * another.</p>
   */
  const seanceStepIds = useMemo<string[]>(() => {
    const steps = billedPlanItem?.steps ?? []
    // An act booked whole has no séance to mark.
    if (!billedPlanItem || steps.length <= 1) return []

    /*
     * ⚠️ **A REOPENED fiche answers from ITSELF, and the fallback below would mark the wrong séance.** The page
     * passes no appointment when a record is being edited, so « the next pending step » is the empreinte on a
     * fiche that recorded the préparation. The step this record evidences is the server's own link
     * (`linkedDentalRecordId`), then its read-back rank; with neither, nothing is marked rather than a guess.
     */
    if (stored) {
      const own = steps.filter((s) => s.linkedDentalRecordId === stored.id)
      if (own.length > 0) return own.map((s) => s.id)
      const byRank = stored.treatmentStepNumber
        ? steps.find((s) => s.sequenceNumber === (stored.treatmentStepNumber as number) - 1)
        : undefined
      return byRank ? [byRank.id] : []
    }

    const booked = new Set(
      (appointment?.procedures ?? [])
        .filter((row) => row.treatmentPlanItemId === billedPlanItem.itemId && row.treatmentPlanItemStepId)
        .map((row) => row.treatmentPlanItemStepId as string),
    )
    const named = steps.filter((s) => booked.has(s.id))
    const chosen = chosenStepId ? steps.filter((s) => s.id === chosenStepId) : []
    // The server's own fallback, not a guess: with no step on the booked row it advances `NextStep`.
    const target =
      named.length > 0 ? named : chosen.length > 0 ? chosen : steps.filter((s) => !s.doneDate).slice(0, 1)
    return target.map((s) => s.id)
  }, [stored, billedPlanItem, appointment?.procedures, chosenStepId])

  /**
   * « Séance 2 · Empreinte » — a reopened fiche's own step when the band cannot draw it (its act is not among
   * the patient's plan acts). The server's read-back, so it cannot disagree with the patient's history.
   */
  const recordStepFallback =
    !billedPlanItem && stored?.treatmentStepLabel && stored.treatmentStepNumber
      ? `Séance ${stored.treatmentStepNumber} · ${stored.treatmentStepLabel}`
      : null

  /**
   * The séances a new fiche may be recorded against when no booked visit names one — every séance not yet
   * carried out, in protocol order. Empty (so no picker) on a reopened fiche, on an act with one séance, and
   * whenever the booked visit already says which séance this is.
   */
  const pickableSteps = useMemo(() => {
    if (record || !billedPlanItem) return []
    const steps = billedPlanItem.steps ?? []
    if (steps.length <= 1) return []
    const bookedHere = (appointment?.procedures ?? []).some(
      (row) => row.treatmentPlanItemId === billedPlanItem.itemId && row.treatmentPlanItemStepId,
    )
    if (bookedHere) return []
    return steps.filter((st) => !st.doneDate).sort((a, b) => a.sequenceNumber - b.sequenceNumber)
  }, [record, billedPlanItem, appointment?.procedures])

  /** The act the treatment carries, when the séance has marked one — the card its note and « Suite de » go on. */
  // ⚠️ The LEAD act's card when several are carried (C4b) — the first carried card put the couronne's figures on a
  // détartrage.
  const planActKey = useMemo(() => {
    const carried = acts.filter((a) => a.billedOnPlan)
    const lead = billedPlanItem?.procedureTypeId
      ? carried.find((a) => a.procedureTypeId === billedPlanItem.procedureTypeId)
      : undefined
    return (lead ?? carried[0])?.key ?? null
  }, [acts, billedPlanItem])

  /**
   * What a carried card wears where its price would be. « Sur la note n° N » when a note holds the money —
   * the note this ACT is carried on (a continuation, lead card only), else the note the whole devis is billed
   * into — otherwise « Inclus dans le traitement ».
   *
   * <p>⚠️ Never a figure: a carried act's `plannedCost` is 0 by rule, so quoting it would say the act was free
   * (N34). « Prix » in the footer is the treatment's own total.</p>
   */
  const paidOnLabelFor = (actKey: string): string => {
    const note =
      (actKey === planActKey ? billedPlanItem?.carriedOnNoteNumber : null) ??
      billedPlanItem?.billedOnInvoiceNumber ??
      null
    return note ? `Sur la note n° ${note}` : "Inclus dans le traitement"
  }

  /*
   * Back-fill « this act is carried by the devis » onto a REOPENED fiche. `applyAppointment` carries it per act
   * for a fresh one, but a saved record is built before any plan data has loaded — and without it the reopened
   * card reads its stored 0 against the catalogue tarif and announces « geste de 120,000 DT » with a
   * « remettre au tarif » link, which is a discount nobody granted and one press from re-charging the devis.
   * The same back-fill shape as `edit-appointment-dialog`'s, and for the same reason: the hydration path is
   * where this family of defect reappears.
   */
  /*
   * ⚠️ **The RECORD is the second source, and it is the one that was missing.** A reopened fiche has no
   * appointment, so `carriedByAppointment` is false and this back-fill — the thing that stops the card
   * announcing the catalogue tarif as a « geste » — could never fire on the one path it was written for: a
   * *saved* record. The record's own server-side link says the same fact the booked row says.
   *
   * ⚠️ Still keyed on neither `carriedByDevis` nor `acts.some(billedOnPlan)`: both read the very flag this
   * dispatch sets, so either would make the back-fill depend on its own outcome. These two inputs are
   * independent of it, which is what keeps the effect a fixpoint (the reducer no-ops once every match is
   * marked).
   */
  const recordCarriesPlanItem =
    billedPlanItem != null && stored?.treatmentPlanItemId === billedPlanItem.itemId

  /*
   * ⚠️ The dentist's own pick is a third source, and it was missing: linking an act by hand to a card that
   * already held that act skips the prefill, so the card kept its tarif, the button read « Enregistrer — X DT »
   * and the server then saved 0. Whoever says so — the booking, the record, or the dentist — the séance
   * carries this devis act, so its card is marked.
   */
  /*
   * ⚠️ Not on the continuation's FIRST séance: its own note represents the devis and bills this act at its real
   * fee, so marking it zeroed the séance's total and refused its own « Payé » on every re-save
   * (`PlanCarriedActPricing`'s `billedOnANoteRepresentingThePlan` is the server half).
   *
   * ⚠️ Both continuation shapes: the note attached to the devis (`billedOnInvoiceNumber`), or — with a priced
   * « reste » — left unattached while this act sits on the devis at 0 « sur la note » (`carriedOnNoteNumber`).
   * Missing the second zeroed the act on reopen, and « Corriger la note » then cancelled the note (prod, 06/11/2026).
   */
  const billedMoney = treatmentMoneyRule({
    item: billedPlanItem,
    carried: carriedByDevis,
    isInvoiced,
    recordCarriesItem: recordCarriesPlanItem,
  })
  const ownNoteRepresentsThePlan = billedMoney.ownNoteRepresentsThePlan
  useEffect(() => {
    if (!open || !billedPlanItem || ownNoteRepresentsThePlan) return
    dispatch({ type: "markBilledOnPlan", procedureTypeId: billedPlanItem.procedureTypeId ?? null })
    // `hydrationEpoch`: reloaded acts read `billedOnPlan` back as false (`actFromDto`), so the mark is re-applied.
  }, [open, hydrationEpoch, carriedByAppointment, recordCarriesPlanItem, billedPlanItem, ownNoteRepresentsThePlan, dispatch])

  /*
   * C4b — the séance's OTHER acts of the same devis. Read from the saved fiche on a reopen (the DTO names every
   * carried line) and from the booking on a new one. Without it they were marked as acts being ADDED: their price
   * stayed editable and a price typed there was dropped by the server, which prices a carried act 0.
   * Every carried line is passed, the lead included, so two crowns of which both are on the devis mark two cards.
   */
  const carriedProcedureIds = useMemo(() => {
    if (!billedPlanItem) return [] as string[]
    const itemIds = stored
      ? (stored.treatmentPlanItemIds ?? [])
      : (appointment?.procedures ?? []).map((row) => row.treatmentPlanItemId).filter((id): id is string => !!id)
    return [...new Set(itemIds)]
      .map((id) => planItems.find((p) => p.itemId === id && p.planId === billedPlanItem.planId)?.procedureTypeId)
      .filter((id): id is string => !!id)
  }, [billedPlanItem, stored, appointment?.procedures, planItems])

  useEffect(() => {
    if (!open || carriedProcedureIds.length < 2) return
    dispatch({ type: "markCarriedOnPlan", procedureTypeIds: carriedProcedureIds })
  }, [open, carriedProcedureIds, acts, dispatch])

  /*
   * The treatment's act has left the séance — changed with « Changer d'acte », or deleted. Said on the band the
   * moment it happens, with both ways out, instead of by a refused save whose remedy lived in a toast and in the
   * band's « Changer ▾ » menu. `missingPlanAct` is the save guard's own rule.
   *
   * ⚠️ With no named act left it speaks only once the act HAD been on this séance: the fiche opens linked a beat
   * before the booked act is proposed, and a notice flashing on every open is noise.
   */
  const holdsPlanAct =
    billedPlanItem?.procedureTypeId != null &&
    namedActs.some((a) => a.procedureTypeId === billedPlanItem.procedureTypeId)
  useEffect(() => {
    if (holdsPlanAct && billedPlanItem) setHeldPlanItemId(billedPlanItem.itemId)
  }, [holdsPlanAct, billedPlanItem])
  const planActHeld = billedPlanItem != null && heldPlanItemId === billedPlanItem.itemId
  const absentPlanAct = missingPlanAct(billedPlanItem, namedActs)
  const planActNotice = absentPlanAct && (namedActs.length > 0 || planActHeld) ? absentPlanAct : null

  /** A booked row put back as the open prefill builds it: the devis act's teeth, then the séance's own row. */
  const restoreBookedActAction = (entry: BookedActEntry): SessionAction => {
    const item = planItems.find((p) => p.itemId === entry.row.treatmentPlanItemId)
    return {
      type: "restoreAct",
      planItem: item ? planItemPrefill(item, appointment) : {},
      booked: bookedPrefillOf(entry),
    }
  }

  const rowOfDevisOf = (row: AppointmentProcedureDto, itemId: string | null) => {
    const linked = itemId ? planItems.find((p) => p.itemId === itemId) : undefined
    return (
      linked != null &&
      row.treatmentPlanItemId != null &&
      planItems.some((p) => p.itemId === row.treatmentPlanItemId && p.planId === linked.planId)
    )
  }

  /**
   * A booked act put back on the pile — the « Aussi prévu » chip and « Remplir la fiche » both go through here.
   * A row of the LINKED devis goes back as the open prefill builds it — carried, at the devis' 0 — never as a new
   * act, which would be marked « Ajouté au traitement » and quoted twice. Unlinked, it is an ordinary act.
   */
  const bookedActBackAction = (entry: BookedActEntry, linkedItemId: string | null): SessionAction =>
    rowOfDevisOf(entry.row, linkedItemId)
      ? restoreBookedActAction(entry)
      : { type: "addFromProcedure", procedure: entry.procedure, agreedCost: entry.row.agreedCost ?? null }
  const putBookedActBack = (entry: BookedActEntry) =>
    dispatch(bookedActBackAction(entry, billedPlanItem?.itemId ?? null))

  /**
   * « Remettre « Couronne » » — on a reopened fiche the act as it was SAVED (a reopen has no appointment, so
   * rebuilding it from the devis line lost its état, faces, note, bridge roles and teeth); else the booked row when
   * it IS the devis act (another act there would leave the notice standing); else the devis act itself.
   */
  const planActActions = (item: PlanItemOption): SessionAction[] => {
    const saved = stored?.acts?.find((a) => a.procedureTypeId === item.procedureTypeId)
    if (saved) {
      // Read back unlocked, like every reopened act; the devis still carries it.
      return [
        { type: "reinsertAct", act: saved },
        { type: "markBilledOnPlan", procedureTypeId: item.procedureTypeId ?? null },
      ]
    }
    const entry = bookedActs.find(({ row }) => row.treatmentPlanItemId === item.itemId)
    if (entry && entry.procedure.id === item.procedureTypeId) return [restoreBookedActAction(entry)]
    return [{ type: "restoreAct", planItem: planItemPrefill(item, null), booked: null }]
  }
  const restorePlanAct = () => {
    if (billedPlanItem) planActActions(billedPlanItem).forEach(dispatch)
  }

  /**
   * The séances of `itemId` this fiche is already tied to — a saved fiche's own, else the booked visit's — or null
   * when any open séance may be chosen. What « Remplir la fiche » checks a séance the doctor named against.
   */
  const fixedStepIdsFor = (itemId: string): readonly string[] | null => {
    const steps = planItems.find((p) => p.itemId === itemId)?.steps ?? []
    if (stored) {
      const own = steps.filter((s) => s.linkedDentalRecordId === stored.id)
      if (own.length > 0) return own.map((s) => s.id)
      const byRank = stored.treatmentStepNumber
        ? steps.find((s) => s.sequenceNumber === (stored.treatmentStepNumber as number) - 1)
        : undefined
      return byRank ? [byRank.id] : []
    }
    const booked = (appointment?.procedures ?? [])
      .filter((row) => row.treatmentPlanItemId === itemId && row.treatmentPlanItemStepId)
      .map((row) => row.treatmentPlanItemStepId as string)
    return booked.length > 0 ? booked : null
  }

  /** The band's money rule for a line the séance would carry — `treatmentMoneyRule`, as the fill needs it. */
  const fillMoneyRule = (itemId: string, carriedByActs: boolean): FillMoneyRule => {
    const rule = treatmentMoneyRule({
      item: planItems.find((p) => p.itemId === itemId) ?? null,
      carried: carriedByActs || (appointment?.procedures ?? []).some((row) => row.treatmentPlanItemId === itemId),
      isInvoiced,
      recordCarriesItem: stored?.treatmentPlanItemId === itemId,
    })
    return {
      collectsOnTreatment: rule.collectsOnTreatment,
      addsActsToPlan: rule.addToPlanTarget !== null,
      marksItsAct: !rule.ownNoteRepresentsThePlan,
    }
  }


  const paidAmount = parseAmountInput(amountPaid) || 0
  const reste = Math.max(0, roundMillimes(grandTotal - paidAmount))
  // A billed fiche's reste is its note's: « Encaisser » pays the note and leaves this fiche's « Payé » behind.
  // Only what is typed above what the note already took is new money (the server's top-up rule).
  const invoicedReste = billedNote
    ? Math.max(0, roundMillimes(billedNote.outstanding - Math.max(0, paidAmount - billedNote.collected)))
    : reste

  /**
   * What the patient owes on the treatment **before** this séance — the plan's own outstanding, read from the
   * server, never derived here.
   *
   * <p>⚠️ <b>This replaced `plannedCost − paidAmount`, which was wrong from the second séance onwards.</b> That
   * expression subtracted only what is being typed *now*, so a 250 DT treatment with 150 already collected read
   * « 250 convenus · reste 250 » at the next visit — the figure a dentist would quote to the patient in front of
   * them. `planOutstanding` is `TotalPlanned − Σ collected` on the aggregate, so it already knows.</p>
   *
   * <p>⚠️ Falls back to the act's whole fee only when the server sent no outstanding at all — an un-numbered
   * treatment has no échéancier, so nothing has been collected on it and its full price *is* what remains.</p>
   */
  /**
   * Does the TREATMENT still collect its own money, or has a note d'honoraires taken it over?
   *
   * <p>⚠️ Once a note holds it (`billedOnInvoiceNumber`), the plan's `outstanding` is its untouched auto-échéance
   * and is simply false — the same trap `displayedOutstanding` and the acts picker both document. Offering to
   * collect against that figure would quote a balance the patient has already paid down elsewhere, so the field
   * is withdrawn and the banner's « Encaissement sur la note … » stands alone.</p>
   */
  /*
   * ⚠️ **Except on a LATER séance, which collects on that note.** A continuation attaches the first séance's
   * note to the devis, and the séance after it had no way to take the rest: « Payé » refused anything above its
   * 0 total, and the dentist had to leave for the devis' « Encaisser » (devis 2026-0011, 30/09/2026). The note's
   * own fiche (`isInvoiced`) keeps its « Payé » — that already is its collection.
   */
  const { bridgeNote, collectsOnNote, collectsOnTreatment } = billedMoney

  /**
   * How « Ajouter au devis » names the treatment it will amend, or null when the choice is not offered.
   *
   * <p>Offered exactly when this séance is carrying out a devis that still collects its own money: that is
   * the one treatment the fiche can amend without asking which, and it is the reported case — a second act
   * done during a séance of a multi-séance treatment, whose fee had nowhere to go but a note d'honoraires
   * the devis' balance never mentions.</p>
   *
   * <p>⚠️ <b>`collectsOnTreatment`, never `carriedByDevis`</b>, and that is the note-bridge trap rather than
   * a tidier gate. Once a note d'honoraires represents the plan, `PlanBillingRules.BilledPlanIds` drops the
   * plan <i>whole</i> from « Solde patient », « Créances », la caisse and the dashboard — so an act added to
   * it would be a live debt in the one place nothing looks. `AmendTreatmentPlanCommand` refuses that state in
   * as many words; withholding the control is how this screen keeps clear of it.</p>
   *
   * <p>⚠️ <b>A NUMBERED devis only, for now.</b> An un-numbered followed treatment has no échéancier, so the
   * respread an amendment triggers would build it one — giving a « Solde à régler » to a treatment nobody has
   * been quoted for. That is board row G10, an open defect of `RespreadSchedule` rather than of this control,
   * and routing new traffic into it would make it somebody's money. Revisit when G10 lands: the act can then
   * be added to a followed treatment too.</p>
   */
  const addToPlanTarget = billedMoney.addToPlanTarget

  /*
   * Every act this séance ADDS goes on the devis it is carrying out — no tick, no way out (owner's decision,
   * 2026-09-23: « if doctor chose to add another act, he's implicitly choosing to add it to treatment »).
   *
   * ⚠️ It has to run on `acts` as well as on the target, because an act added a minute later must be marked
   * too. That is safe here and would not be with an ordinary reducer: `markAddToPlan` returns the **identical
   * state object** when nothing moves, so `acts` keeps its reference and this effect does not re-fire itself.
   *
   * ⚠️ It must also run when the target goes away — « Changer › Sans traitement » un-marks every act,
   * which is the same arm `releaseBilledOnPlan` covers for the devis' own act.
   */
  useEffect(() => {
    if (!open) return
    dispatch({ type: "markAddToPlan", enabled: addToPlanTarget !== null })
  }, [open, addToPlanTarget, acts, dispatch])

  /**
   * « (séance) », for the figures that describe the séance's own note while the treatment's money is on
   * screen beside them — two scopes, each named, which is the rule the acts picker's own hint states.
   *
   * <p>⚠️ Reported from a mixed séance: « restera 1 000,000 DT sur ce traitement » and « Reste à payer :
   * 0,000 DT » one line apart, both true, and only one of them about the same money. A wholly-carried séance
   * already withdraws the séance figures, so this is the case that was left.</p>
   */
  const seanceScope = collectsOnTreatment ? " (séance)" : ""

  // On a bridged devis the NOTE's figures: the devis' own outstanding is an échéance that never sees a payment.
  const treatmentOutstandingBefore = billedPlanItem
    ? roundMillimes(
        collectsOnNote
          ? billedPlanItem.billedOnInvoiceOutstanding ?? 0
          : billedPlanItem.planOutstanding ?? billedPlanItem.netCost ?? 0,
      )
    : 0
  const collectedOnPlanAmount = parseAmountInput(collectedOnPlan) || 0
  /**
   * What this séance has ALREADY put on the treatment — served on every read, derived from the échéancier
   * ledger rather than stored beside the fiche, so voiding a payment corrects it too.
   *
   * <p>⚠️ Everything below is arithmetic on the **increment**, `typed − already`, because that is what the
   * server collects (`CollectOnTreatmentCommand`: « the request carries the séance's cumulative figure, so a
   * re-save must add the difference or nothing »). While the field was never hydrated this constant was
   * always 0 and the distinction cost nothing; with a real figure in the box, every one of these three
   * quantities is wrong without it.</p>
   */
  const alreadyCollectedOnPlan = roundMillimes(stored?.collectedOnTreatment ?? 0)
  /** What this save will actually add to the treatment. Negative means somebody is lowering it — see below. */
  const collectionDelta = roundMillimes(collectedOnPlanAmount - alreadyCollectedOnPlan)
  /**
   * What the devis will be worth to collect against once THIS save's additions have landed.
   *
   * <p>⚠️ <b>This is the whole complaint.</b> A séance carrying a 300 DT treatment with 100 collected offers
   * 200 to collect; the dentist does a second act for 150 the same day, and every figure below — and the
   * server's own cap — still said 200, so the 150 could not be taken and the save was disabled. The
   * amendment raises the treatment's total before the collection is recorded
   * (`CollectOnTreatmentCommand` runs post-commit, against the amended plan), so the room really is
   * 200 + 150 by the time the money moves, and quoting anything less here would refuse a collection the
   * server accepts.</p>
   */
  const treatmentOutstandingAfterAdditions = roundMillimes(
    treatmentOutstandingBefore + planAdditionTotal,
  )
  /** What will remain on the treatment once this séance's collection is recorded. */
  const treatmentRemaining = Math.max(
    0,
    roundMillimes(treatmentOutstandingAfterAdditions - Math.max(0, collectionDelta)),
  )
  /**
   * « Prix » before and after this save's additions — the devis' own served total, the act's net only when no
   * total was served.
   */
  const treatmentPriceBefore = billedPlanItem
    ? roundMillimes(
        (collectsOnNote ? billedPlanItem.billedOnInvoiceTotal : null) ??
          billedPlanItem.planTotal ??
          billedPlanItem.netCost ??
          0,
      )
    : 0
  const treatmentPrice = roundMillimes(treatmentPriceBefore + planAdditionTotal)
  /**
   * « Déjà payé » — what OTHER séances put on the treatment. This séance's own figure is the field beside it,
   * so Prix − Déjà payé − the field = Reste à payer, whatever was typed. Arithmetic on served figures only.
   */
  const treatmentPaidBefore = Math.max(
    0,
    roundMillimes(treatmentPriceBefore - treatmentOutstandingBefore - alreadyCollectedOnPlan),
  )
  /** The séance's date says which: « aujourd'hui » is false on a fiche reopened a week later. */
  const paidNowLabel = interventionDate === todayLocalIso() ? "Payé aujourd'hui" : "Payé à cette séance"
  /**
   * More than the treatment is worth. Refused server-side (`treatment_collection_exceeds_outstanding`), so the
   * field says so before the round trip — the same shape as `overpaid` one field over.
   *
   * ⚠️ Compared on the **delta**, exactly as the server does (`delta > plan.Outstanding`). Against the raw
   * typed figure it fired on every correct top-up the moment anything had been collected: 200 already in and
   * 100 left would refuse « 250 », which is a 50 DT collection the server accepts.
   */
  const overCollectedOnPlan =
    collectsOnTreatment && collectionDelta > treatmentOutstandingAfterAdditions
  /**
   * Somebody is lowering a collection, which is refused server-side
   * (`treatment_collection_lowered`) — money on a numbered devis is un-received by voiding the payment on the
   * échéancier, never by retyping a field.
   *
   * <p>⚠️ Said HERE, beside the field, rather than as a post-save toast. That refusal used to arrive after the
   * press with the fiche's other changes already written, so « il ne s'édite pas » was the reasonable reading;
   * the remedy is now named next to the control the user is typing into, and the save is disabled.</p>
   */
  const loweredOnPlan = collectsOnTreatment && collectionDelta < 0
  /**
   * Every act of this séance belongs to the devis, so « Payé » has nothing left to settle and is withdrawn.
   * Rendering it beside a 0 total is what sent a dentist to overtype the act's price: the only reachable money
   * field refused every amount they typed, and the act's tarif looked like the mistake.
   */
  /*
   * ⚠️ **Structural — « every act belongs to the treatment » — and NOT « the total came to zero ».** The old
   * test was `roundMillimes(grandTotal) === 0`, which is true of a séance holding a carried couronne *and* a
   * détartrage nobody has priced yet: « Payé » vanished exactly as the dentist was about to type the
   * détartrage's fee, on a fiche that will produce a real note d'honoraires. It now says what it means, so a
   * mixed séance keeps « Payé » and « Total » whatever the acts currently add up to.
   *
   * `namedActs.length > 0` because a fiche with no act yet is not « wholly on the treatment » — it is empty,
   * and `every` over nothing answers true.
   */
  /*
   * ⚠️ `addToPlan` counts as « on the treatment » here, and it has to: the séance's own honoraires are what
   * this withholds, and an act on its way onto the devis contributes none of them (`grandTotal` already
   * excludes it). Without this clause, adding the ONLY other act of a séance to the devis would put « Payé »,
   * « Mode » and « Total » back on screen over a séance that comes to 0 — the exact state whose zeros sent a
   * dentist to overtype an act's price, which is what `seanceIsWhollyOnTreatment` was written to stop.
   */
  const seanceIsWhollyOnTreatment =
    collectsOnTreatment && namedActs.length > 0 && namedActs.every((a) => a.billedOnPlan || a.addToPlan)

  /**
   * A stored « Payé » on a séance that is wholly carried by the treatment — so the field is **shown anyway**.
   *
   * <p>⚠️ <b>§ 0: hiding it would remove the only way to read or correct money that is already recorded.</b>
   * `seanceIsWhollyOnTreatment` withdraws « Payé », « Mode » and « Total » because on such a séance they can
   * only ever be 0 — true of a fiche composed today, and **false of one saved before that rule existed**. Those
   * fiches are the direct product of the defect this hydration fixes: with the devis link lost on reopen the
   * card offered a tarif and a price field, so somebody could and did put the patient's cash in « Payé ».
   * Measured on the dev database: <b>23</b> single-act fiches carry a non-zero `AmountPaid` on a plan-linked
   * act. The value is never lost either way — the save sends `amountPaid` back from state, not 0 — but unseen
   * money that cannot be corrected is worse than a field that reads 0.</p>
   *
   * <p>⚠️ Keyed on the <b>record's stored</b> figure, never on the live `amountPaid` state: keying on the state
   * would make the field un-hide itself as soon as a digit was typed into it, i.e. exactly when the rule wants
   * it gone. Typing 0 over it and saving therefore removes it from the next reopen, which is the correction.</p>
   */
  const hasStoredSeancePayment = (stored?.amountPaid ?? 0) > 0
  /**
   * A figure sitting in « Payé » right now, on a séance that has just become wholly the treatment's — so the
   * field is **shown anyway**, exactly as a stored one is.
   *
   * <p>⚠️ <b>Without this, « Ajouter au devis » is a dead end.</b> Type 150 into « Payé » for a détartrage,
   * then decide it goes on the devis instead: `grandTotal` drops to 0, so `overpaid` turns true and disables
   * the save — while `seanceIsWhollyOnTreatment` withdraws the very field holding the 150. Refused, with the
   * only control that could clear the refusal off screen. Measured as reachable on both the create and the
   * edit path.</p>
   *
   * <p>⚠️ <b>It cannot make the field un-hide itself, which is the objection the stored rule documents.</b>
   * The prefill effect writes `""` whenever `grandTotal` is 0, so an untouched séance never arrives here with
   * a figure; the only way one exists is that somebody typed it, and they could only type it while the field
   * was on screen.</p>
   */
  const hasTypedSeancePayment = roundMillimes(paidAmount) > 0
  /** The withhold, with its two exceptions applied. Every « Payé » / « Mode » / « Total » gate reads this. */
  const withholdSeanceMoneyFields =
    seanceIsWhollyOnTreatment && !hasStoredSeancePayment && !hasTypedSeancePayment
  /** Both « Payé » fields are on screen, so each label says what it pays: « (séance) » · « (traitement) ». */
  const twoPaidFields = collectsOnTreatment && !withholdSeanceMoneyFields
  /**
   * Collecting will mint the devis number — <c>CollectOnTreatmentCommand</c> issues one when the treatment has
   * none. A gapless number can only be released by a cancellation carrying a motif, so this is said on the
   * button before it is pressed rather than reported in a toast afterwards.
   */
  const collectionWillIssueDevis =
    collectsOnTreatment && !billedPlanItem?.planNumber && collectionDelta > 0

  // « Reste » clamps at 0, so an amount above the total was invisible here while the server refused it post-commit
  // and the fiche saved anyway. Stated inline and the save disabled, matching the avoir dialog's own pattern.
  //
  // ⚠️ It applies to a BILLED fiche too now. The « Payé » field used to be disabled once a note existed, so
  // `BillDentalRecordCommand`'s whole top-up branch — `ToppedUp` — was unreachable from the product: a patient
  // paying the rest of a balance in a second visit had to be taken to « Factures » and recorded there, on a screen
  // reception does not necessarily have. The server has always accepted it, and its guard is authoritative.
  const overpaid = roundMillimes(paidAmount) > roundMillimes(grandTotal)

  /**
   * The amount already on the note. Lowering it is a correction (`dental_record_payment_lowered` without a
   * reason): the button becomes « Corriger la note », which replaces the note.
   */
  // The server's own floor (`DentalRecordBillingGuard.Check`): the lower of the stored « Payé » and what the note
  // holds for this fiche — so « Corriger la note » is offered exactly when the save would be refused.
  const alreadyCollected = isInvoiced
    ? roundMillimes(Math.min(stored?.amountPaid ?? 0, stored?.collectedOnNote ?? stored?.amountPaid ?? 0))
    : 0
  const lowersBilledAmount = isInvoiced && roundMillimes(paidAmount) < alreadyCollected

  /**
   * The edit contradicts the note d'honoraires already carrying this séance — the state in which « Enregistrer »
   * becomes « Corriger la note » rather than going grey.
   *
   * <p>Both halves used to simply disable the button, which is how the correction became unreachable: lowering a
   * price greyed the save out with a sentence beside it, so the refusal that opens the correction could never
   * fire. Deliberately gated on `isInvoiced`: with no note there is nothing to correct against, and `overpaid` is
   * then a plain typo that should still block.</p>
   */
  const contradictsNote = isInvoiced && (overpaid || lowersBilledAmount)
  /**
   * Both save buttons' guard. ⚠️ `overCollectedOnPlan` and `loweredOnPlan` DISABLE rather than becoming
   * « Corriger » — there is no document to correct there, the server refuses outright with a remedy that lives on
   * another screen. On a BILLED fiche `overpaid` / `lowersBilledAmount` change what the press does instead
   * (« Corriger la note »); on an unbilled one `overpaid` is a plain typo.
   */
  const saveBlocked =
    loading
    || overCollectedOnPlan
    || loweredOnPlan
    || (!contradictsNote && (overpaid || lowersBilledAmount))

  /** « Corriger la note »'s figures, one builder for its two doors (the button and a refused save). */
  const correctionPreview = (): CorrectionPreview => ({
    previousTotal: stored?.cost ?? 0,
    nextTotal: grandTotal,
    previousCollected: billedNote?.collected ?? alreadyCollected,
    nextCollected: paidAmount,
  })

  /**
   * Refuse the save: mark the region, scroll it into view, and *also* toast.
   *
   * <p>Order matters — the state is set before the scroll so the message exists by the time the region is on
   * screen, and `block: "center"` rather than `"nearest"` because the offending field is often just above the
   * footer the user is looking at, where "nearest" would move nothing at all.</p>
   */
  const refuseSave = (actKey: string | null, message: string, description?: string) => {
    setSaveError({ actKey, message })
    /*
     * The offending card carries the message; the pile is what gets scrolled to, since a card may be one line.
     *
     * ⚠️ **A refusal that names no card renders AFTER the pile, so centring the anchor is not enough.**
     * Measured at 320 px on the devis-act mismatch: the anchor scrolled, and the banner landed at y 456 in a
     * scrollport ending at 437 — 19 px below the fold — with the toast already dismissed. The press looked
     * like it had done nothing, which is the failure this refusal exists to prevent. Deferred one frame
     * because the banner does not exist until this state has rendered.
     */
    if (actKey === null) {
      requestAnimationFrame(() =>
        (pileSaveErrorRef.current ?? actsAnchorRef.current)?.scrollIntoView({
          block: "center",
          behavior: "smooth",
        }),
      )
    } else {
      actsAnchorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" })
    }
    toast.error(message, description ? { description } : undefined)
  }

  // Any edit to the acts clears the refusal: an inline error that outlives the thing it described is worse than
  // none, because the next press is refused for a reason the message no longer names.
  // ⚠️ `linkedPlanItemId` too, since one refusal names that control as the remedy — a banner still standing
  // after « Sans traitement » has been chosen says the fix did not work.
  useEffect(() => {
    setSaveError(null)
  }, [acts, linkedPlanItemId])

  /*
   * Is the séance still running? It decides the footer: « Enregistrer » keeps the fiche open and « Terminer la
   * séance » closes it, the way a dentist charting as she works needs; after the séance there is one button, as
   * before. Read off the visit the page passed, or — a reopened fiche, which the page opens with no visit — off
   * the visit the fiche documents.
   */
  const [fetchedVisitStatus, setFetchedVisitStatus] = useState<string | null>(null)
  const visitToRead = appointment ? null : (recordProp?.appointmentId ?? null)
  useEffect(() => {
    setFetchedVisitStatus(null)
    if (!open || !visitToRead) return
    let cancelled = false
    appointmentsApi
      .get(visitToRead)
      .then((visit) => {
        if (!cancelled) setFetchedVisitStatus(visit.status)
      })
      .catch(() => {
        // Unread is not running: the footer falls back to today's single « Enregistrer », which always works.
      })
    return () => {
      cancelled = true
    }
  }, [open, visitToRead])
  const seanceRunning = isSeanceRunning(appointment?.status ?? fetchedVisitStatus)

  /**
   * After an in-place save the window edits the fiche it just saved — its version, its ordonnances and their
   * versions, the devis act it linked — so the next « Enregistrer » is an update that cannot 409 against itself.
   * The screen is NOT re-read: it is what was just saved.
   */
  const adoptSaved = (saved: DentalRecordDto, linkedItem: PlanItemOption | null) => {
    setSavedRecord(saved)
    setBaseRecord(saved)
    if (linkedItem) setKeptPlanItem(linkedItem)
    setPrescriptionDocumentId(saved.prescriptionDocumentId ?? null)
    setExamensDocumentId(saved.examensDocumentId ?? null)
    setPrescriptionDocumentVersion(saved.prescriptionDocumentVersion ?? 0)
    setExamensDocumentVersion(saved.examensDocumentVersion ?? 0)
    setPrescriptionReadFailed(false)
    prescriptionBaseRef.current = prescriptionSnapshot(sentPrescriptionLines(prescriptionLinesRef.current))
    adoptedDocumentsRef.current =
      `${saved.prescriptionDocumentId ?? ""}|${saved.examensDocumentId ?? ""}|${prescriptionReload}`
    guard.markClean()
    setFilledFromBox(false)
    setSavedAt(new Date())
  }

  /** A saved sheet, through `lib/print.ts`: a print dialog with a mouse, the system's PDF viewer with a finger. */
  const printDocument = async (documentId: string, kind: PrescriptionKind) => {
    const label = kind === PRESCRIPTION_KINDS.examen ? "Demande d'examens" : "Ordonnance"
    try {
      const blob = await medicalDocumentsApi.getPdf(documentId)
      const outcome = await printPdfBlob(blob, `${label}.pdf`)
      if (outcome === "delivered") toast.success(`${label} ouverte : imprimez-la depuis le lecteur PDF.`)
    } catch (err) {
      showErrorToast(err, "L'impression a échoué.")
    }
  }

  const handleSave = async (
    correctionReason?: string,
    mode: SaveMode = "close",
  ): Promise<DentalRecordDto | undefined> => {
    // AC-3.2: the first save after the app switched server is refused once; « Recharger » keeps the typing.
    if (carried.consumeSwitch()) {
      conflict.raise(carried.switchRefusal)
      return
    }
    // Pressing Enregistrer is the answer to « refaites votre modification ».
    setTakenOver([])
    // Only the guide's example fiche opens with no patient (`ExampleFicheHost`).
    if (!patientId) {
      toast("Fiche d'exemple : rien n'est enregistré.")
      return
    }

    if (namedActs.length === 0) {
      refuseSave(acts[0]?.key ?? null, "Ajoutez au moins un acte")
      return
    }

    /*
     * An unnamed card the dentist has nonetheless put teeth or a price into. A blank trailing card is dropped in
     * silence — that is what it is for — but one carrying work is refused, because dropping it would throw away
     * something visible on screen and the fiche would save fewer acts than were charted.
     */
    const unnamed = acts.find((a) => !isActNamed(a) && isActTouched(a))
    if (unnamed) {
      refuseSave(
        unnamed.key,
        "Un acte n'a pas de désignation",
        "Choisissez l'acte ou supprimez la carte.",
      )
      return
    }

    const badPrice = namedActs.find((a) => hasInvalidPrice(a.unitCost))
    if (badPrice) {
      refuseSave(badPrice.key, `Montant invalide pour ${quoteFr(badPrice.procedureName)}`)
      return
    }

    // The band names a devis act that none of the cards is — `missingPlanAct`, the one rule the band reads too.
    // `refuseSave(null, …)`: no card is at fault, so none wears the message; the banner carries both remedies.
    const linkedPlanAct = missingPlanAct(billedPlanItem, namedActs)
    if (linkedPlanAct) {
      refuseSave(
        null,
        `Aucun acte de la séance n'est ${quoteFr(linkedPlanAct.designationFr ?? "l'acte du devis")}`,
        "Remettez cet acte, ou « Séance sans traitement ».",
      )
      return
    }

    const parsedActs: DentalActInput[] = namedActs
      .map((a) => {
        // ⚠️ `parseAmountInput`, never `Number.parseFloat` (J8). The field prints « 90,500 » and `parseFloat`
        // stops at the comma, so the stored UNIT price was 90 while `cost` — which goes through
        // `parseAmountInput` — was the correct 181,000 for two teeth. Reopening the fiche then showed 90,000
        // per tooth, and re-saving it wrote that half-dinar loss into the note.
        const unit = parseAmountInput(a.unitCost)
        /*
         * ⚠️ **An act going ONTO the devis is recorded on the fiche at 0, and this is not a duplicate of the
         * server's own imposition.** `FicheExtraPlanActs` zeroes it too, once it is told the act is one of the
         * devis lines this fiche closes — but the fee has already been agreed on the devis by the time this
         * payload is built, and anything non-zero here is a second document claiming the same money. Left at
         * its typed cost it would land in `record.Cost` and, the moment « Payé » is anything at all, in a note
         * d'honoraires — the exact double charge the whole change removes, produced by the change itself.
         *
         * `unitCost` goes to 0 beside `cost`, never left behind: the fiche reopens a per-tooth act from its
         * unit price, so a stale one restores the fee on the next « Enregistrer » — `PlanCarriedActPricing`
         * records that same pairing for the same reason.
         */
        return {
          procedureTypeId: a.procedureTypeId,
          procedureName: a.procedureName.trim(),
          /*
           * ⚠️ The REAL fee, including for an act going onto the devis — the server copies it onto the new
           * devis line and zeroes the act itself (`FichePlanActAdditions`). Sending 0 here, as an earlier
           * client-side version of this feature did, would put the act on the devis at nothing: two numbers
           * that must agree, where one of them is the only one anybody typed.
           */
          cost: actTotal(a),
          unitCost: Number.isFinite(unit) ? roundMillimes(unit) : null,
          isPerTooth: a.perTooth && a.toothNumbers.length > 0,
          toothNumbers: a.toothNumbers,
          // ⚠️ Always sent, `[]` included. The server rebuilds every act from this payload, so omitting the key
          // on an act whose last pontique was just un-marked would leave the previous shape stored — the same
          // « an update DTO is tri-state » trap, on a field whose empty value is a real answer (« this bridge's
          // shape is not detailed »). The reducer already guarantees it is a subset of `toothNumbers` and empty
          // for a non-bridge act; the aggregate intersects again regardless.
          ponticToothNumbers: a.ponticTeeth,
          // Both role lists travel together. Sending one without the other flattens half a bridge's shape,
          // silently, on the next save — which is the `procedures`/`SetProcedures` trap on a second field.
          implantPilierToothNumbers: a.implantPilierTeeth,
          // ⚠️ Always sent, `false` included, and for the two lists' reason one field over. `SetActs` rebuilds
          // every act from this payload, so an omitted key marks the act FINISHED — which is a clinical claim
          // nobody made, produced by an ordinary re-save with no gesture behind it. The act then leaves
          // « Suites à planifier » and the séance nobody booked is chased by nothing.
          isUnfinished: a.isUnfinished,
          resultingCondition: a.resultingCondition, // null when "Aucun"
          surfaces: serializeSurfaces(a.surfaces) || null,
          note: a.note.trim() || null,
        }
      })

    // The record's dentition flag is derived, not read from the toggle: a session may legitimately chart both
    // dentitions, so it is only a display hint — "enfant" when every charted tooth is deciduous.
    const chartedTeeth = parsedActs.flatMap((a) => a.toothNumbers)
    const isAdultTeeth = chartedTeeth.length === 0 ? dentitionView !== "child" : chartedTeeth.some(isAdultTooth)

    setLoading(true)
    try {
      const linkedItem = planItems.find((p) => p.itemId === linkedPlanItemId)

      const recordData = {
        interventionDate,
        amountPaid: parseAmountInput(amountPaid) || 0,
        paymentMethod,
        // The one builder, shared with the till and the échéancier: it clears the three fields when the method is
        // not a cheque, so « the server refuses cheque details on a cash payment » is unreachable rather than
        // merely unlikely.
        ...chequePaymentFields(paymentMethod, cheque),
        isAdultTeeth,
        notes: notes.filter((n) => n.trim()).map((n) => n.trim()),
        importantNotes: importantNotes.filter((n) => n.trim()).map((n) => n.trim()),
        acts: parsedActs,
        treatmentPlanId: linkedItem?.planId ?? null,
        treatmentPlanItemId: linkedItem?.itemId ?? null,
        // Only ever sent with a plan: the server ignores it otherwise, and sending a stray figure would be a
        // number with nowhere to land. `|| 0` rather than `?? 0` — an unparseable field means « nothing typed ».
        amountCollectedOnPlan: collectsOnTreatment ? parseAmountInput(collectedOnPlan) || 0 : 0,
        /*
         * Which STEP of that act this fiche carried out, read off the séance the fiche documents.
         *
         * ⚠️ It is the appointment's row that knows, not the plan: the dentist may legitimately book the
         * scellement before the essayage, and without this the server would advance the act's *next pending*
         * step instead — marking « empreinte » done on the day the bridge was actually sealed. Omitting it is
         * still safe (that fallback is deliberate), which is why an appointment booked before steps existed
         * needs nothing here.
         */
        treatmentPlanItemStepId:
          appointment?.procedures?.find((p) => p.treatmentPlanItemId === linkedItem?.itemId)
            ?.treatmentPlanItemStepId
          ?? (chosenStepId && pickableSteps.some((st) => st.id === chosenStepId) ? chosenStepId : null),
        // The visit's other acts of the SAME devis, closed by this fiche too (C4). The server also keeps the ones
        // already linked to this fiche on a re-save, so a reopened fiche need not know them.
        additionalTreatmentPlanItems: linkedItem
          ? [...new Map<string, { treatmentPlanItemId: string; treatmentPlanItemStepId: string | null }>([
              ...(appointment?.procedures ?? [])
                .filter((row) =>
                  row.treatmentPlanItemId
                  && row.treatmentPlanItemId !== linkedItem.itemId
                  && planItems.some((p) => p.itemId === row.treatmentPlanItemId && p.planId === linkedItem.planId))
                .map((row) => [row.treatmentPlanItemId as string, {
                  treatmentPlanItemId: row.treatmentPlanItemId as string,
                  treatmentPlanItemStepId: row.treatmentPlanItemStepId ?? null,
                }] as const),
            ]).values()]
          : [],
        /*
         * The acts this séance is putting ON the devis, named by their position in `acts` — the only identity
         * an act has inside one save, since `SetActs` regenerates every id. The server amends the devis and
         * links the new lines in the fiche's own transaction, so a failed save leaves no orphan line behind.
         */
        planActAdditions: linkedItem
          ? parsedActs
              .map((_, i) => i)
              .filter((i) => namedActs[i]?.addToPlan === true)
              .map((actIndex) => ({ actIndex }))
          : [],
        // Only carried on create — links the new record to the appointment it documents (closes the prompt).
        appointmentId: appointmentId ?? null,
        // Cabinet de groupe A2 — sent only where there is a choice (undefined is dropped from the JSON). Absent, an
        // update keeps the fiche's dentist and a creation resolves it from the visit, exactly as before.
        doctorId: groupPractice && effectiveDoctorId ? effectiveDoctorId : undefined,
        // « Terminer la séance ». Otherwise the server decides by the clock (`FicheVisitCompletion`).
        finishSeance: mode === "finish",
        /*
         * What this séance prescribed. **Always sent**, `[]` included — the same discipline as `acts` and the
         * two bridge role lists above, and for the same reason: a field a routine re-save forgets is how this
         * product has lost data before. An empty list means « nothing prescribed », never « leave it alone »,
         * and it still does not delete an ordonnance already issued (see `FicheOrdonnanceEmitter`).
         *
         * ⚠️ A line with no name is dropped here rather than sent: a blank trailing row is the ordinary state
         * of a form somebody has just clicked « + Médicament » on, and refusing the save over it would be the
         * act list's own rejected behaviour.
         */
        prescription: {
          lines: sentPrescriptionLines(prescriptionLines),
          // The tokens read when this modal opened. Without them the server cannot tell that the document
          // changed underneath the section, and it silently writes this copy over the other door's edit.
          prescriptionDocumentVersion: prescriptionDocumentVersion || undefined,
          examensDocumentVersion: examensDocumentVersion || undefined,
        },
      }

      const saved = record
        ? await dentalRecordsApi.update(patientId, record.id, {
            ...recordData,
            // Only ever set by « Corriger la note » below — an ordinary save never retires a numbered document.
            ...(correctionReason ? { correctionReason } : {}),
            // The reconciled copy's version — it only ever moves together with the content merged against it.
            version: (stored ?? record).version,
          })
        : await dentalRecordsApi.create(patientId, recordData)

      // The dictations whose lines this save just recorded. Best-effort on purpose: a failed call leaves the
      // dictation « prête », so the next opening offers a draft already in the fiche — redundant, never lost.
      const usedDictations = [...addedDictationIdsRef.current]
      addedDictationIdsRef.current = new Set()
      for (const id of usedDictations) void dictationsApi.markUsed(id).catch(() => undefined)

      // « Montant payé » now becomes real money — the note d'honoraires is issued and the payment recorded on
      // save. Say which, and say it plainly: the whole reason that field was a trap is that it looked like a
      // receipt while nothing downstream read it, so the one thing this must never do is stay quiet.
      const base = record ? "Fiche de soins mise à jour" : "Fiche de soins enregistrée"
      // Every outcome is surfaced, and each one gets the tone it deserves (AC-3). The old version had three
      // branches and let AlreadyBilled fall into a plain green « enregistrée » — indistinguishable from a fiche
      // that had just put money in the till, on the one screen whose whole history is money silently not moving.
      switch (saved.billing?.outcome) {
        case "Billed":
          toast.success(base, {
            description: `Note n° ${saved.billing.invoiceNumber} émise — ${formatDT(
              saved.billing.amountCollected ?? 0,
            )} payés`,
          })
          break
        case "ToppedUp":
          // The edit this part exists for. It names the *increment*, not the note's new total: the dentist typed
          // a cumulative figure, and what they need confirmed is what this save moved.
          toast.success(base, {
            description: `${formatDT(saved.billing.amountCollected ?? 0)} payés en plus sur la note n° ${
              saved.billing.invoiceNumber
            }`,
          })
          break
        case "AlreadyBilled":
          // Informational, not plain green: nothing moved, and « enregistrée » on its own would let a dentist
          // believe an amount they just changed had reached the till.
          toast.info(base, {
            description:
              saved.billing.message ?? "Déjà facturée — rien de plus payé.",
          })
          break
        case "Refused":
          // A rule said no and the message names the next step (an avoir). ⚠️ The *record* is saved either way on
          // this path — the refusals that would leave the fiche disagreeing with its note are raised pre-commit
          // by the server and arrive as a thrown error, not here.
          toast.warning(base, {
            description: saved.billing.message ?? "La facturation a été refusée.",
            duration: 10000,
          })
          break
        case "Failed":
          // The record IS saved; only the money failed. Both halves have to be said, or the user either loses
          // work they still have or trusts cash that never landed.
          toast.warning(base, {
            description:
              saved.billing.message ??
              "La facturation a échoué — facturez la séance à la main.",
            duration: 10000,
          })
          break
        // NotCollected — a fiche with no payment. Not news: nothing was supposed to move.
        default:
          // ⚠️ Only when the treatment took nothing either, or a séance whose only money went to the devis would
          // report a bare « enregistrée » — the silence this whole feature exists to end.
          if (saved.treatmentCollection?.outcome !== "Collected") {
            toast.success(base)
          }
      }

      /*
       * The treatment's own money, reported separately and always — for `billing`'s reason, one quantity over. A
       * mixed séance legitimately produces both toasts: a note d'honoraires for the filling and an échéance
       * receipt for the bridge.
       */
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
              // The number this save minted, named. It cannot be released except by a cancellation with a motif,
              // so the dentist has to see that it happened even though they were warned before pressing.
              (collection.devisIssued ? " — devis créé" : "") +
              ` · reste à payer ${formatDT(collection.outstanding ?? 0)}`,
          })
          break
        }
        case "Refused":
          // A rule said no. The record is saved; the money is not — both halves have to be said.
          toast.warning(base, {
            description:
              saved.treatmentCollection.message ??
              "Le paiement sur le traitement a été refusé.",
            duration: 10000,
          })
          break
        // NotCollected / AlreadyCollected — nothing was supposed to move, or nothing moved on a re-save.
        default:
          break
      }

      /*
       * The ordonnances this save emitted, named — for the same reason the money is. A fiche that issues a legal
       * prescription and confirms « Fiche dentaire enregistrée » has told the dentist nothing about the document
       * now sitting in the patient's file, which is the silence the two switches above exist to end.
       *
       * ⚠️ It says which SHEETS, plural when both were written: two separate papers leave this save and the
       * patient hands one to the pharmacie and the other to the laboratoire. It is a toast with no action on
       * purpose — the fiche is closing, so the door is the séance's own row behind it, which opens the document
       * in place.
       */
      if (mode === "stay") {
        adoptSaved(saved, linkedItem ?? null)
        onSuccess?.()
        return saved
      }

      // Each sheet this save wrote, with its own « Imprimer » — the fiche is closing, and the paper is handed over
      // now, not after a trip to the patient's Documents tab (`seance-au-fauteuil`).
      const ordonnanceId = saved.prescriptionDocumentId
      if (ordonnanceId) {
        toast.success("Ordonnance au dossier", {
          action: { label: "Imprimer", onClick: () => void printDocument(ordonnanceId, PRESCRIPTION_KINDS.medicament) },
        })
      }
      const examensId = saved.examensDocumentId
      if (examensId) {
        toast.success("Demande d'examens au dossier", {
          action: { label: "Imprimer", onClick: () => void printDocument(examensId, PRESCRIPTION_KINDS.examen) },
        })
      }

      onSuccess?.()
      onOpenChange(false)
      return saved
    } catch (err) {
      // ── A refusal the fiche can be corrected out of ─────────────────────────────────────────────────────
      //
      // « Les actes … ne peuvent plus être modifiés. Établissez un avoir » used to be the end of the road: the
      // action it named lives in another page's row menu, and an avoir is the wrong document anyway — it records
      // money handed back, and a mis-keyed amount handed nothing back. So the refusal now opens the way out it
      // was describing. Branched on the CODE, never the sentence: rewording a refusal must not change behaviour.
      if (!correctionReason && err instanceof ApiError && CORRECTABLE_CODES.has(err.code ?? "")) {
        correctionModeRef.current = mode
        setCorrection(correctionPreview())
        setLoading(false)
        return
      }

      // A conflict is not a transient blip — a colleague saved this fiche while it was open — so it stays
      // in the form rather than flashing past in a toast.
      if (!conflict.capture(err, "L'enregistrement de la fiche a échoué.")) {
        // The fiche may have saved and only the billing failed, which leaves the row a version ahead of this
        // form. Reconciled rather than adopted: the user's own saved sections now match the screen, so they are
        // kept and only the version moves. Not on the conflict branch, which waits for « Recharger ».
        const server = await readStored().catch(() => null)
        if (server) reconcileRef.current(server)
        showErrorToast(err, "L'enregistrement de la fiche a échoué.")
      }
    } finally {
      setLoading(false)
    }
  }

  /**
   * « Imprimer l'ordonnance » / « Imprimer la demande d'examens », where the ordonnance is written. The fiche is
   * saved first, in place, every time: the paper printed is the document on file, never the screen.
   */
  const [printingKind, setPrintingKind] = useState<PrescriptionKind | null>(null)
  const printSheet = async (kind: PrescriptionKind) => {
    if (printingKind || saveBlocked) return
    if (contradictsNote) {
      correctionModeRef.current = "stay"
      setCorrection(correctionPreview())
      return
    }
    setPrintingKind(kind)
    try {
      const saved = await handleSave(undefined, "stay")
      if (!saved) return
      const documentId = kind === PRESCRIPTION_KINDS.examen ? saved.examensDocumentId : saved.prescriptionDocumentId
      if (!documentId) {
        toast.error(
          kind === PRESCRIPTION_KINDS.examen
            ? "Rien à imprimer : nommez au moins un examen."
            : "Rien à imprimer : nommez au moins un médicament.",
        )
        return
      }
      await printDocument(documentId, kind)
    } finally {
      setPrintingKind(null)
    }
  }

  /**
   * The acts header. Every card on screen is a real act, so this is a plain count and a plain sum — it used to
   * have to say « 1 acte + 1 en cours » because the act being typed was not yet one.
   */
  const actsSummary =
    namedActs.length === 0
      ? "aucun acte"
      : // ⚠️ **No figure at all when every act is carried by a treatment.** The sum is 0 by rule there, and
        // « 1 acte · 0,000 DT » directly above a card that no longer shows a price is the last of the zeros
        // the crowding complaint was about — a total that can only ever be zero states nothing and reads as a
        // fee that was forgotten. The count still earns its place: it says how many acts the séance holds.
        seanceIsWhollyOnTreatment
        ? `${namedActs.length} acte${namedActs.length > 1 ? "s" : ""}`
        : `${namedActs.length} acte${namedActs.length > 1 ? "s" : ""} · ${formatDT(grandTotal)}`

  /**
   * Acts naming the same procedure on the same teeth. Legitimate in principle (a dentist may genuinely do the
   * same thing twice), so it is flagged on the cards rather than blocked.
   */
  const duplicateKeys = useMemo(() => {
    const seen = new Map<string, string>()
    const dupes = new Set<string>()
    for (const a of namedActs) {
      const signature = `${a.procedureName.trim().toLowerCase()}|${a.toothNumbers.join(",")}`
      const first = seen.get(signature)
      if (first) {
        dupes.add(first)
        dupes.add(a.key)
      } else {
        seen.set(signature, a.key)
      }
    }
    return dupes
  }, [namedActs])

  const noteCount = notes.filter((n) => n.trim()).length
  const importantCount = importantNotes.filter((n) => n.trim()).length
  const notesSummary =
    noteCount + importantCount === 0
      ? "aucune note"
      : [noteCount > 0 ? `${noteCount} note${noteCount > 1 ? "s" : ""}` : null,
         importantCount > 0 ? `${importantCount} importante${importantCount > 1 ? "s" : ""}` : null]
          .filter(Boolean)
          .join(" · ")

  /**
   * The séance's other booked acts, resolved against the catalogue and minus anything already in this session
   * (charted or in the draft) — so the shortcuts thin out as the dentist works through the visit instead of
   * re-offering an act they have just recorded.
   */

  /**
   * Booked acts NOT in the pile. Now that every one is proposed on arrival this is normally empty, and it renders
   * for one case only: an act the dentist deleted. Offering it back is what keeps a mistaken deletion recoverable.
   */
  const otherBookedActs = useMemo(() => {
    const used = new Set<string>(acts.map((a) => a.procedureTypeId).filter((id): id is string => !!id))
    return bookedActs.filter((entry) => !used.has(entry.procedure.id))
  }, [bookedActs, acts])

  /** « Remplir la fiche »: the reading onto the fiche as it is now. The booked acts are the chip row's own offer. */
  const applyReading = (reading: FicheReadingDto, options?: FicheFillOptions) => {
    const outcome = applyFicheReading(reading, {
      acts,
      focusKey,
      nextKey,
      procedureTypes,
      bookedActs: record ? [] : otherBookedActs,
      dispatch,
      bookedActAction: bookedActBackAction,
      treatment: {
        items: planItems,
        linkedItemId: linkedPlanItemId === NO_PLAN_ITEM ? null : linkedPlanItemId,
        chosenStepId,
        mayLink: !record,
        fixedStepIds: fixedStepIdsFor,
        linkActions: planItemLinkActions,
        planActActions: (itemId) => {
          const item = planItems.find((p) => p.itemId === itemId)
          return item ? planActActions(item) : []
        },
        moneyRule: fillMoneyRule,
        setLink: (itemId, stepId) => {
          setLinkedPlanItemId(itemId ?? NO_PLAN_ITEM)
          setChosenStepId(stepId)
        },
      },
      amountPaid,
      paidDirty,
      collectedOnPlan,
      paidFloor: alreadyCollected,
      collectedOnPlanFloor: alreadyCollectedOnPlan,
      setAmountPaid: (value, dirty) => {
        setAmountPaid(value)
        setPaidDirty(dirty)
      },
      setCollectedOnPlan,
      notes,
      importantNotes,
      prescriptionLines,
      notesOpen,
      prescriptionOpen,
      armedPrescriptionIndex,
      setNotes,
      setImportantNotes,
      setPrescriptionLines,
      setNotesOpen,
      setPrescriptionOpen,
      setArmedPrescriptionIndex,
    }, options)
    if (outcome.undo) setFilledFromBox(true)
    return outcome
  }

  return (
    <>
    {/* Only the ROOT and « Annuler » route through the guard — the save path calls the raw prop, so a saved
        fiche closes without asking (AC-23). */}
    <Dialog open={open} onOpenChange={guard.onOpenChange}>
      {/* NOTE: the width override MUST be `md:max-w-*`. DialogContent's base class ends with `md:max-w-lg`,
          and tailwind-merge treats an unprefixed `max-w-*` as a different group — so a plain `max-w-3xl`
          silently loses to it at every viewport ≥768px and the dialog stays 512px wide. (The prefix was `sm:`
          until P4 moved the whole dialog split to `md:`, matching the rest of the feature.) */}
      <DialogContent
        mobile="sheet"
        className="gap-3 md:max-h-[92dvh] md:w-[min(96vw,780px)] md:max-w-[min(96vw,780px)]"
        data-guide="record-dialog"
      >
        {/* One title for create and edit, the date beside it — the patient is named here, so no read-only
            « Patient » field. `flex-wrap`: at 320 px the date takes the line under the title. */}
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <DialogTitle className="min-w-0 text-start">
              Fiche de soins{patientName ? ` · ${patientName}` : ""}
            </DialogTitle>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {/* Cabinet de groupe A2 — who did the séance; a correction re-issues its ordonnance and its note. */}
              {groupPractice && (
                <PractitionerSelect
                  id="record-doctor"
                  label="Praticien de la séance"
                  hideLabel
                  value={effectiveDoctorId}
                  onChange={setChosenDoctorId}
                  allDoctors={allDoctors}
                  keepId={stored?.doctorId}
                  disabled={loading}
                  placeholder="Praticien"
                  className="w-44 max-w-full space-y-0"
                />
              )}
            <div className="flex shrink-0 items-center">
              <Label htmlFor="date" className="sr-only">
                Date de la séance
              </Label>
              <Input
                id="date"
                type="date"
                className="h-9 w-auto"
                value={interventionDate}
                onChange={(e) => setInterventionDate(e.target.value)}
                disabled={loading}
              />
            </div>
            </div>
          </div>
          <DialogDescription className="sr-only">
            Actes, dents, notes, prescription et paiement de la séance.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-3">
        {/*
          ⚠️ « Recharger » is not decoration - without it a 409 leaves this form POISONED: the versions it holds
          never move, so every later press repeats the refusal, which is the trap the root guide describes (six
          refusals over 81 minutes until the user reloaded the page). Every other dialog in the app already
          offers this action and the fiche was the one that did not - which mattered less while the only 409 came
          from the fiche's own row, and matters now that a colleague editing the ordonnance through
          `/documents/prescription` raises one too.

          It re-reads the record AND both documents and reconciles each section three ways (`fiche-merge.ts`):
          what only the colleague changed is taken, what only this screen changed is kept, and a section both
          changed shows the colleague's version and is named below - which is what the server's own sentence
          asks for (« Rechargez pour voir la version a jour, puis appliquez a nouveau votre modification »).
          It used to take the VERSION alone, so the next save wrote this screen over the colleague's work.
        */}
        <FormErrorBanner
          message={conflict.error}
          action={
            conflict.isConflict
              ? { label: "Recharger", onClick: () => void reloadFromServer(), disabled: loading }
              : undefined
          }
        />
        {takenOver.length > 0 && (
          <p role="status" className="rounded-md bg-warning-wash px-3 py-2 text-sm text-warning-ink">
            {takenOverNotice(takenOver)}
          </p>
        )}

        {/* Point-of-care medical alerts — surfaced before treatment (safety). */}
        {/* Extracted to `patient/patient-alert-panel.tsx` — it lived here, inline, which is why the document editor
            (where an ordonnance is written) and the résumé modal had nothing of the kind. Two bugs it also fixed on
            the way out: the flag badge printed the raw enum (« HighPriority ») instead of going through
            `patientFlagLabel`, and the allergy line used `red-700` + a hand-maintained `dark:` twin rather than the
            `text-destructive` token. */}
        {patient && <PatientAlertPanel patient={patient} />}

        {/* « Remplir la fiche » — above the acts it fills. */}
        {patientId && (
          <FicheQuickEntry
            patientId={patientId}
            day={interventionDate}
            disabled={loading}
            loadedFrom={stored ?? null}
            onApply={applyReading}
            onDictationUsed={(id) => addedDictationIdsRef.current.add(id)}
            onDictationUndone={(id) => addedDictationIdsRef.current.delete(id)}
            onDictationActivity={setDictationActive}
          />
        )}

        {/*
          THE TREATMENT BAND — which treatment this fiche carries out, and which of its séances it records. It
          replaced two Selects (« Acte planifié (facultatif) » and « Séance ») and the « Cette séance : étape N
          sur M » line: the séance is SEEN on the strip rather than read. « Changer ▾ » holds exactly what the two
          Selects offered — every plan act, the séance choice (on the same condition), and « Sans traitement »,
          which un-links and is the only way out of the automatic devis add.
        */}
        {planItems.length > 0 && (
          <TreatmentBand
            options={planItems}
            linked={billedPlanItem}
            currentStepIds={seanceStepIds}
            currentLabel={interventionDate === todayLocalIso() ? "aujourd'hui" : "cette séance"}
            pickableSteps={pickableSteps}
            chosenStepId={chosenStepId}
            // ⚠️ A Select never fired for its own value, and `handlePlanItemLink` resets the séance choice — so
            // re-picking the current entry must stay a no-op.
            onPick={(value) => {
              if (value !== linkedPlanItemId) handlePlanItemLink(value)
            }}
            onPickStep={(id) => {
              if (id !== (chosenStepId ?? pickableSteps[0]?.id)) setChosenStepId(id)
            }}
            missing={
              planActNotice
                ? {
                    label: planActNotice.designationFr ?? planActNotice.label,
                    held: planActHeld,
                    onRestore: restorePlanAct,
                    onUnlink: () => handlePlanItemLink(NO_PLAN_ITEM),
                  }
                : null
            }
            disabled={loading}
          />
        )}

        {/* The arch follows the patient's stored dentition; an act charted on the other one is preserved and
            must still be visible. */}
        {hiddenDentitionActs > 0 && (
          <p className="text-2xs text-warning-ink">
            {hiddenDentitionActs} acte{hiddenDentitionActs > 1 ? "s" : ""} sur des dents hors de cette vue — vue
            « Mixte » pour {hiddenDentitionActs > 1 ? "les" : "le"} voir.
          </p>
        )}

        {/*
          THE ACTS — one card each, all of them real, all of them editable, and « Ajouter un autre acte » always
          last. There is no composer and no read-back list: those were two views of one act, and the split is what
          made adding a second act look like losing the first.
        */}
        <div ref={actsAnchorRef} className="space-y-2" data-guide="record-acts">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Label className="text-xs font-semibold">Actes de la séance</Label>
            <span className="text-2xs tabular-nums text-muted-foreground">{actsSummary}</span>
          </div>

          {/* A reopened fiche whose act the band cannot draw still says which séance it recorded. */}
          {recordStepFallback && (
            <p className="text-2xs font-semibold text-primary">{recordStepFallback}</p>
          )}

          {/* Above the cards, because that is where the consequence lands: an empty catalogue invites free text. */}
          {catalogFailed && (
            <LoadFailureNotice
              variant="inline"
              message="Le catalogue des actes n'a pas pu être chargé."
              onRetry={() => void loadCatalog()}
            />
          )}

          {acts.map((act, i) => (
            <ActCard
              key={act.key}
              act={act}
              index={i + 1}
              focused={act.key === focusKey}
              procedureTypes={procedureTypes}
              color={actColors.get(act.key) ?? ACT_PALETTE[0]}
              arch={arch}
              paidOnLabel={act.billedOnPlan ? paidOnLabelFor(act.key) : null}
              continuationOf={act.key === planActKey ? (billedPlanItem?.continuationOf ?? null) : null}
              // Withheld on the act the devis ALREADY carries — it is on the treatment, adding it again would
              // quote the same work twice. Every other act of a devis-carried séance may join it.
              addToPlanTarget={act.billedOnPlan ? null : addToPlanTarget}
              duplicate={duplicateKeys.has(act.key)}
              error={saveError?.actKey === act.key ? saveError.message : null}
              dispatch={dispatch}
              disabled={loading}
            />
          ))}

          {/*
            A refusal that named no card — « ajoutez au moins un acte » on an empty pile, and the devis-act
            mismatch, whose remedy is the band's « Changer » menu rather than any one act.

            ⚠️ It carries a ref because `refuseSave` scrolls to the acts ANCHOR, and this renders *after* the
            pile: measured at 320 px, centring the anchor left this banner at y 456 in a scrollport ending at
            437 — 19 px below the fold, with the toast already dismissed, so the press looked like it did
            nothing. A refusal nobody can see is the defect this whole feature exists to remove.
          */}
          {saveError && !acts.some((a) => a.key === saveError.actKey) && (
            <div className="space-y-1.5">
              <p ref={pileSaveErrorRef} role="alert" className="text-xs font-medium text-destructive">
                {saveError.message}
              </p>
              {/* The remedy on the page, not only in a toast that is gone before it is read. */}
              {planActNotice && (
                <PlanActRemedies
                  label={planActNotice.designationFr ?? planActNotice.label}
                  held={planActHeld}
                  onRestore={restorePlanAct}
                  onUnlink={() => handlePlanItemLink(NO_PLAN_ITEM)}
                  disabled={loading}
                />
              )}
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            className="w-full border-dashed coarse:min-h-11"
            onClick={() => dispatch({ type: "addAct" })}
            disabled={loading}
            data-guide="record-add-act"
          >
            <Plus className="mr-1 h-4 w-4" /> Ajouter un autre acte
          </Button>
        </div>

        {/*
          ⚠️ This used to be where every act after the first lived — a faint dashed row of « + » chips under the
          one card that had been proposed. It read as « un seul acte était prévu »: the séance's own header said
          « 1 acte » and showed one act's money for a visit booked for three, so the others were missed and never
          billed. Every booked act is a real card now, and this row is what is left over — an act the dentist
          deleted, offered back, so removing one by mistake is recoverable.
        */}
        {!record && otherBookedActs.length > 0 && (
          <div className="rounded-md border border-dashed bg-muted/30 px-3 py-2">
            <p className="text-xs text-muted-foreground">Aussi prévu à ce rendez-vous :</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {otherBookedActs.map(({ row, procedure }, i) => (
                <Button
                  // Not `procedure.id` alone: two acts of the same type are legitimately two rows (two fillings
                  // booked separately), and a shared key lets React drop one of the chips.
                  key={`${procedure.id}-${row.sequenceNumber}-${i}`}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  disabled={loading}
                  onClick={() => putBookedActBack({ row, procedure })}
                >
                  <Plus className="h-3 w-3" />
                  {procedure.name}
                  {/* The agreed price on the chip, because the whole point is that this act is not at its tarif
                      and the dentist should see that before tapping « Ajouter ». */}
                  {row.agreedCost != null && (
                    <span className="tabular-nums text-muted-foreground">
                      · {formatAmount(row.agreedCost)} DT
                    </span>
                  )}
                </Button>
              ))}
            </div>
          </div>
        )}

        {/* THE TEETH — full width, no longer competing with a form column for space. */}
        <div className="space-y-2" data-guide="record-chart">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            {/* A label, not an instruction (owner's rule): the drag and the tap need no sentence. */}
            <Label>Dents</Label>
            {/* The bulk selectors write to the armed act, so with nothing armed they have no subject and are
                disabled rather than silently doing nothing. `coarse:h-11` grows each box: siblings 6 px apart,
                so the Button's 44 px overlay must coincide with it rather than overhang a neighbour. */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-2xs coarse:h-11 coarse:px-3"
                disabled={loading || !focusedAct}
                onClick={() => dispatch({ type: "selectMany", teeth: teethInQuadrants(upperQuadrants), additive: true })}
              >
                Haut
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-2xs coarse:h-11 coarse:px-3"
                disabled={loading || !focusedAct}
                onClick={() => dispatch({ type: "selectMany", teeth: teethInQuadrants(lowerQuadrants), additive: true })}
              >
                Bas
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-2xs coarse:h-11 coarse:px-3"
                disabled={loading || !focusedAct}
                onClick={() => dispatch({ type: "selectMany", teeth: viewTeeth, additive: true })}
              >
                Toute la bouche
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-2xs coarse:h-11 coarse:px-3"
                disabled={loading || !focusedAct || focusedAct.toothNumbers.length === 0}
                onClick={() => dispatch({ type: "clearTeeth" })}
              >
                Vider
              </Button>
            </div>
          </div>

          {/* The dentition switch sits directly above the arch it changes — a control whose effect is one row
              down needs no explanation. Full width below `sm:` so the three segments keep their 44px on a phone. */}
          <DentitionViewSwitch
            value={dentitionView}
            onChange={setChosenView}
            disabled={loading}
            className="sm:max-w-xs"
          />

          <RecordToothChart
            view={dentitionView}
            paint={toothPaint}
            dragSelect={dragSelect}
            onToggleTooth={(tooth) => dispatch({ type: "toggleTooth", tooth })}
            // Inert until a card is armed. A tapped tooth has to belong to an act, and guessing which one is how
            // reopening a saved fiche would silently re-chart an act that is already on a numbered note.
            disabled={loading || !focusedAct}
            footer={
              /*
                The condition legend, inside the card it describes and folded by default. Collapsed it still
                carries the colours (the key is the hues, not the words); the « remplissage / contour » caption
                lives inside the fold only — an always-on caption is a hint nobody reads twice.
                `min-h-11` on a coarse pointer PAINTS the floor rather than overlaying it: the last row of teeth
                sits directly above, and a 44 px overlay centred on a ~20 px row would reach into it and steal taps.
              */
              <button
                type="button"
                onClick={() => setLegendOpen((v) => !v)}
                aria-expanded={legendOpen}
                className="flex w-full items-center gap-2 rounded text-left text-2xs text-muted-foreground hover:text-foreground coarse:min-h-11"
              >
                {legendOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span className="shrink-0 font-medium">Légende</span>
                {legendOpen ? (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {namedActs.length === 0 ? (
                      <span className="italic">aucun acte</span>
                    ) : (
                      namedActs.map((a) => (
                        <span key={a.key} className="flex items-center gap-1">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: actColors.get(a.key) }}
                          />
                          {a.procedureName}
                        </span>
                      ))
                    )}
                    <span className="flex items-center gap-1">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-muted-foreground/40" />
                      remplissage = l&apos;acte
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full border-2 border-dashed border-muted-foreground/70" />
                      contour pointillé = état déjà au dossier
                    </span>
                  </span>
                ) : (
                  /* `aria-hidden`: collapsed these dots are a preview of what expanding names, and a row of
                     unlabelled colours announced one by one is noise. The button's own name carries the action. */
                  <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                    {namedActs.map((a) => (
                      <span
                        key={a.key}
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: actColors.get(a.key) }}
                      />
                    ))}
                  </span>
                )}
              </button>
            }
          />

          {openDiagnosisTeeth.length > 0 && focusedAct && (
            <button
              type="button"
              disabled={loading}
              onClick={() =>
                dispatch({
                  type: "selectMany",
                  // Only the teeth the current view actually draws — selecting one that is off-screen would put a
                  // tooth in the act with nothing on the chart to show it.
                  teeth: openDiagnosisTeeth.filter((t) => viewTeeth.includes(t)),
                  additive: true,
                })
              }
              // `touch-target min-h-11`: a bare 28px banner that BULK-SELECTS every tooth needing treatment —
              // one of the highest-consequence taps in the fiche, and it was the smallest. `min-h-11` paints the
              // floor rather than only overlaying it, because the chart sits directly above and an overlay would
              // reach into the last row of teeth.
              className="touch-target flex min-h-11 w-full items-center gap-1.5 rounded-md border border-orange-300 bg-orange-50 px-2 py-1.5 text-left text-2xs text-orange-800 hover:bg-orange-100 disabled:cursor-not-allowed dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-200"
            >
              <Stethoscope className="h-3.5 w-3.5 shrink-0" />
              {/* The verb lives in the accessible name only — the button itself is the invitation. */}
              <span className="sr-only">Sélectionner : </span>
              <span>
                {openDiagnosisTeeth.length} dent{openDiagnosisTeeth.length > 1 ? "s" : ""} à traiter (
                {openDiagnosisTeeth.join(", ")})
              </span>
            </button>
          )}

          {/*
            Where a tapped tooth goes. The teeth themselves are chips on the act's own card — this line only has to
            answer « lequel ? », which is the one thing the chart cannot show while several acts are painted on it.
            With nothing armed it says so instead of leaving a chart that quietly ignores every tap.
          */}
          <div className="flex min-h-[24px] flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {focusedAct ? (
              <>
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: focusedColor ?? "var(--muted-foreground)" }}
                  aria-hidden="true"
                />
                <span className="text-muted-foreground">
                  <span className="font-semibold text-foreground">
                    {focusedAct.procedureName.trim() || `Acte ${acts.indexOf(focusedAct) + 1}`}
                  </span>
                  {focusedAct.toothNumbers.length > 0
                    ? ` · ${focusedAct.toothNumbers.length} dent${focusedAct.toothNumbers.length > 1 ? "s" : ""}`
                    : " · aucune dent"}
                </span>
                {/* No figure for an act the treatment prices: « 0,000 DT » reads as a free act (the card's tag says where). */}
                {!focusedAct.billedOnPlan && (
                  <span className="ms-auto tabular-nums text-muted-foreground">
                    {focusedAct.perTooth && focusedAct.toothNumbers.length > 0 && (
                      <>
                        {formatDT(parseAmountInput(focusedAct.unitCost) || 0)} × {focusedAct.toothNumbers.length} dent
                        {focusedAct.toothNumbers.length > 1 ? "s" : ""} ={" "}
                      </>
                    )}
                    <span className="font-semibold text-foreground">{formatDT(actTotal(focusedAct))}</span>
                  </span>
                )}
              </>
            ) : (
              /* The instruction is the chart's own label now; saying it here too put it twice on one screen. */
              <span role="status" className="italic text-muted-foreground">
                Aucun acte en saisie.
              </span>
            )}
          </div>

        </div>

        <div data-guide="record-notes">
        <RecordSection
          title="Notes de séance"
          anchorId={NOTES_SECTION_ANCHOR}
          summary={notesSummary}
          open={notesOpen}
          onToggle={() => setNotesOpen((v) => !v)}
          highlight={importantCount > 0}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-xs">Notes</Label>
              {notes.map((note, index) => (
                <div key={index} className="flex gap-2">
                  <Textarea
                    value={note}
                    onChange={(e) => {
                      const next = [...notes]
                      next[index] = e.target.value
                      setNotes(next)
                    }}
                    placeholder="Saisir une note…"
                    className="min-h-[70px] resize-y text-sm"
                    disabled={loading}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    onClick={() => setNotes(notes.filter((_, i) => i !== index))}
                    disabled={loading}
                    aria-label="Supprimer la note"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setNotes([...notes, ""])}
                className="w-full"
                disabled={loading}
              >
                <Plus className="mr-1 h-4 w-4" /> Ajouter une note
              </Button>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Notes importantes</Label>
              {importantNotes.map((note, index) => (
                <div key={index} className="flex gap-2">
                  <Textarea
                    value={note}
                    onChange={(e) => {
                      const next = [...importantNotes]
                      next[index] = e.target.value
                      setImportantNotes(next)
                    }}
                    placeholder="Saisir une note importante…"
                    className="min-h-[70px] resize-y border-amber-300 bg-amber-50/50 text-sm dark:border-amber-700 dark:bg-amber-950/20"
                    disabled={loading}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    onClick={() => setImportantNotes(importantNotes.filter((_, i) => i !== index))}
                    disabled={loading}
                    aria-label="Supprimer la note importante"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setImportantNotes([...importantNotes, ""])}
                className="w-full border-amber-300 dark:border-amber-700"
                disabled={loading}
              >
                <Plus className="mr-1 h-4 w-4" /> Ajouter une note importante
              </Button>
            </div>
          </div>
        </RecordSection>
        </div>

        {/*
          « Prescription » — the second folding section, deliberately AFTER the notes and last in the body.
          A séance is recorded before it is prescribed for, and the money band in the sticky footer is the one
          block already documented as barely fitting 320 px, so nothing new goes there.
        */}
        <div data-guide="record-prescription">
        <PrescriptionSection
          lines={prescriptionLines}
          armedIndex={armedPrescriptionIndex}
          open={prescriptionOpen}
          onToggle={() => setPrescriptionOpen((v) => !v)}
          onLinesChange={setPrescriptionLines}
          onArmedIndexChange={setArmedPrescriptionIndex}
          catalog={medicationCatalog}
          catalogFailed={medicationCatalogFailed}
          onRetryCatalog={retryMedicationCatalog}
          existingDocumentId={prescriptionDocumentId}
          existingExamensDocumentId={examensDocumentId}
          onPrint={patientId ? (kind) => void printSheet(kind) : undefined}
          printingKind={printingKind}
          // The allergy, the maladies and the médicaments, beside the box that acts on them — the banner at the
          // top of this dialog has scrolled away by the time anyone is typing a drug name. See the section.
          patient={patient}
          onPreview={
            patientId
              ? (kind) =>
                  setPreviewTarget({
                    mode: "apercu",
                    kind,
                    patientId,
                    // Served on the DTO precisely so the aperçu is issued in the same practitioner's name as
                    // the document the save will emit. Absent on a new fiche, where the server attributes it
                    // to the caller — which is what it will do on the save too.
                    doctorId: (groupPractice ? effectiveDoctorId : stored?.doctorId) || undefined,
                    // The save resolves the visit's dentist when nobody is named; the aperçu must too (A3).
                    appointmentId: stored?.appointmentId ?? appointmentId ?? undefined,
                    interventionDate,
                    lines: prescriptionLines,
                  })
              : undefined
          }
          readFailed={prescriptionReadFailed}
          disabled={loading}
        />
        </div>

        </DialogBody>

        {/*
          ⚠️ The totals live in the FOOTER, not at the end of `DialogBody`.

          Their old comment claimed « the number that will be saved, always on screen », and that was true only at
          ≥768px. `DialogBody` is the scrolling middle of the sheet, so on a phone the block sat roughly 330px
          below the tooth chart — off screen for the entire time the dentist is tapping teeth, which is exactly
          when the running total is the thing being watched. The footer is `shrink-0` and outside the scroll
          container, which is what « always on screen » actually requires.

          `flex-col`, overriding the primitive's `flex-col-reverse md:flex-row`: this footer has two stacked
          bands (figures, then actions) rather than one row of buttons.

          ⚠️ **Every part of this override must key on `md:`, because `DialogFooter` does.** It used to say
          `sm:flex-col sm:justify-start`, and `sm:` does not override `md:` — Tailwind emits `sm:` first, so at
          equal specificity the base's `md:flex-row md:justify-end` won by source order and the footer rendered as
          a ROW above 768 px. The second half was worse: the primitive's `md:[&>*]:w-auto` compiles to a `> *`
          selector of specificity (0,2,0), which beats the figures band's own `w-full` (0,1,0) — so the band
          collapsed to its content width and its `flex-wrap` children stacked into a narrow column with the
          buttons floating beside it. Hence `md:[&>*]:w-full`, which restores full-width bands at every size.
        */}
        <DialogFooter className="flex-col gap-3 md:flex-col md:justify-start md:[&>*]:w-full">
          {/*
            ⚠️ The money (figures + cheque) is capped below `md:` — and on a landscape phone, which is `md:` wide
            (`short-viewport.ts`) — and scrolls in its own box: on a mixed séance paid by cheque it grew to the
            whole phone screen and left the acts no room. The buttons stay outside.
          */}
          <div className="relative flex w-full flex-col gap-3 max-md:max-h-[38dvh] max-md:overflow-y-auto [@media(max-height:560px)]:max-h-[38dvh] [@media(max-height:560px)]:overflow-y-auto">
          <div
            className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/30 p-3"
            data-guide="record-payment"
          >
            {/*
              ⚠️ « Payé » settles THIS SÉANCE'S OWN ACTS and produces a note d'honoraires. It is withdrawn when
              every act belongs to the devis, because there is then nothing for it to settle: those acts are 0 by
              rule, so the field would refuse every amount typed into it — which is exactly how a dentist came to
              overtype an act's tarif to get money in, raising a second claim for work the treatment already
              prices. The treatment's own field sits below.

              It used to be relabelled « Encaissé aujourd'hui » here and left in place, which promised a
              mechanism that did not exist: nothing on this path could put that money anywhere.
            */}
            {!withholdSeanceMoneyFields && (
            // The longer « Payé (séance) » label takes a wider floor, so « Mode » wraps rather than the amount shrinking.
            <div className={cn("flex flex-1 items-center gap-2", twoPaidFields ? "min-w-[17rem]" : "min-w-[14rem]")}>
              <Label htmlFor="paid" className="shrink-0 text-xs text-muted-foreground">
                {twoPaidFields ? "Payé (séance)" : "Payé"}
              </Label>
              {/* `text` + `inputMode="decimal"`, never `type="number"` (J8): a number input refuses the comma
                  this product prints with, and a rejected keystroke returns an EMPTY value — so « Payé » looked
                  filled and saved nothing. The numeric keypad still appears on a phone. */}
              <div className="relative min-w-0 flex-1">
                <Input
                  id="paid"
                  type="text"
                  inputMode="decimal"
                  className="h-8 w-full pe-7 text-right tabular-nums"
                  value={amountPaid}
                  onChange={(e) => {
                    setPaidDirty(true)
                    setAmountPaid(e.target.value)
                  }}
                  placeholder="0,000"
                  disabled={loading}
                />
                <DtSuffix />
              </div>
              {/* « Payé » starts empty (nothing is paid until somebody says so); one press when it all was. */}
              {grandTotal > 0 && Math.abs((parseAmountInput(amountPaid) || 0) - grandTotal) > 0.0005 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading}
                  onClick={() => {
                    setPaidDirty(true)
                    setAmountPaid(formatAmount(grandTotal))
                  }}
                  className="h-8 shrink-0 px-2 text-xs coarse:h-11"
                >
                  Tout payé
                </Button>
              )}
            </div>
            )}
            {/* Beside the amount, because « combien » and « comment » are one answer. `min-w` + `flex-1` so it
                wraps to its own full-width line below ~360 px instead of squeezing the amount field.

                ⚠️ **It follows the money, and on a wholly-carried séance the money is « Encaissé sur le
                traitement » — so the field goes down there rather than staying here.** It was paired with
                « Total » while being sent with `amountCollectedOnPlan`: two fields that produce nothing on
                this séance, above the one that does, with the mode attached to the wrong pair. Reported as
                « les champs d'argent en bas ont l'air bizarres ». */}
            {!withholdSeanceMoneyFields && (
              <PaymentMethodField
                value={paymentMethod}
                onChange={setPaymentMethod}
                disabled={loading}
                className="min-w-[9rem] flex-1"
              />
            )}
            {/* The total is EDITABLE, and typing in it re-prices the acts (`setTotal` → `distributeSessionTotal`)
                rather than storing a figure of its own — the acts are what the note d'honoraires is built from.
                It is still `Σ actTotal` on the way out, which is why editing an act afterwards simply moves it
                again: there is no contest to resolve, and the last person to type always wins.

                ⚠️ **Withdrawn when every act is carried by the treatment**, for « Payé »'s reason one field
                over: the note d'honoraires it builds cannot exist, so the field can only ever read 0,000. It
                was worse than useless — `distributeSessionTotal` did not exclude carried acts, so typing here
                wrote the amount into the act's own READ-ONLY price field and the server discarded it on save.
                The distribution is fixed at its source; this hides the control that had no subject.

                ⚠️ **This one keeps `seanceIsWhollyOnTreatment` and takes NO stored-payment exception**, unlike
                « Payé » two fields up. The exception exists so already-recorded money stays readable and
                correctable; « Total » holds no recorded money — it re-prices the acts, and on a wholly-carried
                séance `distributeSessionTotal` has no act eligible to receive it. Un-hiding it would put back a
                control that visibly accepts a figure and changes nothing, which is the defect this hide was
                added for. */}
            {!seanceIsWhollyOnTreatment && (
            <div className="flex shrink-0 items-center gap-1.5 text-sm">
              <Label htmlFor="session-total" className="text-muted-foreground">
                Total
              </Label>
              {/* Same `text` + `inputMode="decimal"` as « Payé » directly above, and for the same J8 reason: a
                  `type="number"` refuses the comma this product prints with and hands back an EMPTY value. */}
              {/* `ps-2 pe-6` keeps « 1 250,000 » inside the 7 rem box beside the unit; wider, « Total » leaves « Mode »'s row at 390 px. */}
              <div className="relative w-28 shrink-0">
                <Input
                  id="session-total"
                  type="text"
                  inputMode="decimal"
                  className="h-8 w-full ps-2 pe-6 text-right text-base font-semibold tabular-nums"
                  value={totalDraft ?? formatAmount(grandTotal)}
                  onChange={(e) => setTotalDraft(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={commitTotal}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      commitTotal()
                    } else if (e.key === "Escape") {
                      setTotalDraft(null)
                    }
                  }}
                  aria-describedby="session-total-hint"
                  disabled={loading || namedActs.length === 0}
                  placeholder="0,000"
                />
                <DtSuffix />
              </div>
              <span id="session-total-hint" className="sr-only">
                Modifier ce total répartit le montant sur les actes de la séance.
              </span>
            </div>
            )}
            {/*
              THE TREATMENT'S OWN MONEY — its own field, on its own row, because it is a different quantity from
              « Payé » and no arithmetic is ever done between them. A multi-séance act is priced ONCE on its
              devis; each visit collects part of that one figure, and the amount typed here goes onto the
              treatment's échéancier rather than onto a note d'honoraires for this séance.

              ⚠️ Same field, same id, same caps and the same save-disabling refusals as « Encaissé sur le
              traitement » had — only the words changed (« Payé aujourd'hui » + three figures).
            */}
            {collectsOnTreatment && (
              // ⚠️ A rule above it whenever the séance keeps money of its own: the two live in one bordered box
              // and nothing said where one ended, which is how « reste 0,000 » was read as the treatment's.
              <div
                className={cn(
                  "flex w-full flex-wrap items-center gap-x-3 gap-y-2",
                  !withholdSeanceMoneyFields && "border-t border-border/70 pt-2.5",
                )}
              >
                {/* Below `sm:` each label sits over its field, so amount + mode share one row at 320 px. With the
                    mode up beside « Payé (séance) » this row holds the amount alone, so its label stays inline. */}
                <div
                  className={cn(
                    "flex min-w-0 flex-1",
                    withholdSeanceMoneyFields
                      ? "flex-col gap-1 sm:min-w-[11rem] sm:flex-row sm:items-center sm:gap-2"
                      : "flex-row items-center gap-2",
                  )}
                >
                  {/* Two « Payé » on screen: each names what it pays. One: the séance's date says which day. */}
                  <Label htmlFor="collected-on-plan" className="shrink-0 text-xs font-semibold text-foreground">
                    {twoPaidFields ? "Payé (traitement)" : paidNowLabel}
                  </Label>
                  {/* `text` + `inputMode="decimal"`, never `type="number"` (J8) — same reason as « Payé »: a
                      number input refuses the comma this product prints with and hands back an EMPTY value. */}
                  <div className="relative min-w-0 flex-1">
                    <Input
                      id="collected-on-plan"
                      type="text"
                      inputMode="decimal"
                      className={cn(
                        "h-8 w-full pe-7 text-right tabular-nums",
                        overCollectedOnPlan && "border-destructive",
                      )}
                      value={collectedOnPlan}
                      onChange={(e) => setCollectedOnPlan(e.target.value)}
                      placeholder="0,000"
                      disabled={loading}
                      aria-invalid={overCollectedOnPlan}
                      aria-describedby="collected-on-plan-hint"
                    />
                    <DtSuffix />
                  </div>
                </div>
                {/* The mode, beside the only amount this séance can take. Same field, same state, same payload
                    key — it moved here rather than being duplicated, so « comment » sits with « combien »
                    exactly as it does on an ordinary fiche.

                    ⚠️ **`withholdSeanceMoneyFields`, i.e. the exact complement of the « Payé » gate above, so
                    the two can never both render.** `PaymentMethodField` hard-codes `id="paid-method"` and
                    `htmlFor="paid-method"`, so a second instance is a duplicate id — one label pointing at two
                    controls over one piece of state, which is invalid and picks whichever the browser finds
                    first. Reachable the moment a wholly-carried séance keeps « Payé » for a stored payment. */}
                {withholdSeanceMoneyFields && (
                  <PaymentMethodField
                    value={paymentMethod}
                    onChange={setPaymentMethod}
                    disabled={loading}
                    className="min-w-0 flex-1 flex-col items-stretch gap-1 sm:min-w-[9rem] sm:flex-row sm:items-center sm:gap-2"
                  />
                )}
                {/* An act added this séance shows as « ~~250 DT~~ 400 DT » in the price itself — one price, not two.
                    « du traitement » always: beside « Inclus dans le traitement » a bare « Prix » read as the séance's. */}
                <dl id="collected-on-plan-hint" className="grid w-full grid-cols-3 gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <dt className="text-2xs text-muted-foreground">Prix du traitement</dt>
                    <dd role={planAdditionTotal > 0 ? "status" : undefined} className="text-xs font-semibold tabular-nums sm:text-sm">
                      {planAdditionTotal > 0 && (
                        <>
                          <s className="block font-normal text-muted-foreground">{formatDT(treatmentPriceBefore)}</s>
                          <span className="sr-only"> devient </span>
                        </>
                      )}
                      {formatDT(treatmentPrice)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-2xs text-muted-foreground">Déjà payé</dt>
                    <dd className="text-xs font-semibold tabular-nums sm:text-sm">{formatDT(treatmentPaidBefore)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-2xs text-muted-foreground">Reste à payer</dt>
                    <dd className="text-xs font-semibold tabular-nums text-primary sm:text-sm">{formatDT(treatmentRemaining)}</dd>
                  </div>
                </dl>
                {overCollectedOnPlan && (
                  <p role="status" className="w-full text-2xs font-medium text-destructive">
                    Il ne reste que {formatDT(treatmentOutstandingAfterAdditions)} à payer sur ce traitement.
                  </p>
                )}
                {loweredOnPlan && (
                  /*
                    ⚠️ The refusal beside the field, with its way out. Un-receiving money belongs on the devis'
                    échéancier, where the payment is voided with its motif and its author kept; retyping a figure
                    here would leave la caisse and the échéancier disagreeing.
                  */
                  <p role="status" className="w-full text-2xs font-medium text-destructive">
                    {formatDT(alreadyCollectedOnPlan)} déjà payés à cette séance · un encaissement ne se diminue pas
                    ici : annulez-le sur{" "}
                    {/* H8: the remedy is one click away — in a new tab, so this fiche and its edits stay open. */}
                    {collectsOnNote ? (
                      `la note n° ${bridgeNote}`
                    ) : billedPlanItem?.planId ? (
                      <Link
                        href={`/treatment-plans/${billedPlanItem.planId}`}
                        target="_blank"
                        rel="noopener"
                        className="underline underline-offset-2 hover:text-destructive/80"
                      >
                        l&apos;échéancier du devis{billedPlanItem.planNumber ? ` ${billedPlanItem.planNumber}` : ""}
                      </Link>
                    ) : (
                      "l'échéancier du devis"
                    )}
                  </p>
                )}
                {/*
                  ⚠️ Said BEFORE the press, never in a toast afterwards. Collecting on a treatment that has no
                  devis gives it one, and a gapless number can only be released by a cancellation carrying a
                  motif — so the one thing this must not do is happen quietly.
                */}
                {collectionWillIssueDevis && (
                  <p role="status" className="w-full text-2xs font-medium text-warning-ink">
                    Un devis sera créé.
                  </p>
                )}
              </div>
            )}
            {/*
              Wraps to its own line below `sm:` — three figures do not fit 342px, and « Reste à payer » is the
              one of the three that is a sentence rather than a number.

              ⚠️ Withdrawn entirely when every act is the treatment's, because it describes « Payé », which is
              itself withdrawn there. Left in, it rendered « Reste à payer : 0,000 DT » under a séance where the
              patient owes 100 on the treatment — a true statement about the séance read as a false one about
              the patient, directly beneath the field that says otherwise.
            */}
            {!withholdSeanceMoneyFields && (
            <div className="w-full text-xs sm:w-auto">
              {overpaid ? (
                <p role="status" className="font-medium text-destructive">
                  {twoPaidFields ? "« Payé (séance) »" : "« Payé »"} dépasse le total de la séance ({formatDT(grandTotal)}).{" "}
                  {/*
                    ⚠️ The generic remedy — « ajoutez l'acte manquant » — is actively wrong on a devis séance:
                    there is no missing act, and a dentist following it literally adds one, which prices the
                    treatment a second time. The treatment has its own field.
                  */}
                  <span className="font-normal text-muted-foreground">
                    {carriedByDevis
                      ? `Le traitement se paie à part${billedPlanItem?.planNumber ? ` (devis n° ${billedPlanItem.planNumber})` : ""}.`
                      : "Corrigez le montant ou ajoutez l'acte manquant."}
                  </span>
                </p>
              ) : lowersBilledAmount ? (
                <p role="status" className="font-medium text-warning-ink">
                  {/* Not a refusal: lowering « Payé » is what « Corriger la note » does — the old « ne se diminue
                      pas ici, établissez un avoir » contradicted the button under it (QA 07/11/2026, F-1). */}
                  {formatDT(alreadyCollected)} déjà payés sur la note · « Corriger la note » la remplace.
                </p>
              ) : isInvoiced ? (
                <p className="text-muted-foreground">
                  Facturé{invoicedReste > 0 ? ` — reste à payer${seanceScope} ${formatDT(invoicedReste)}` : ""}
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Reste à payer{seanceScope} :{" "}
                  {/* `--warning-ink`, not `text-amber-600`: that literal had no `dark:` pair and measured
                      ~3.2:1 on the card — on an outstanding-balance figure. The token was minted for this. */}
                  <span className={reste > 0 ? "font-semibold text-warning-ink" : "font-medium text-foreground"}>
                    {formatDT(reste)}
                  </span>
                </p>
              )}
            </div>
            )}
          </div>

          {/*
            The cheque's identity, BELOW the figures: choosing « Chèque » in « Mode » then adds it under them
            instead of pushing « Mode » out of the capped box. Only for a cheque — `ChequeFields` does not
            self-hide, so the decision is visible here. `fold`: one summary row until tapped — open, the three
            fields took half a phone screen (gap2 F-mixed-390).
          */}
          {paymentMethod === CHEQUE_METHOD && !isInvoiced && (
            <ChequeFields
              idPrefix="fiche"
              value={cheque}
              onChange={setCheque}
              disabled={loading}
              fold
            />
          )}
          </div>

          {/*
            `flex-col-reverse` below `sm:`, mirroring the primitive's own idiom: the DOM keeps the desktop
            reading order (cancel → confirm) while a phone stacks them primary-first, each full width, because
            « Enregistrer la séance — 180,000 DT » is ~240px of French and `buttonVariants` is
            `whitespace-nowrap`.

            ⚠️ The « Ajouter un autre acte » / « Enregistrer la modification » pair that stood here is gone. It
            existed to commit the single draft into the séance, and there is no draft any more — the button that
            adds an act now sits under the acts themselves, where it adds one instead of clearing one.
          */}
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
              <Button
                variant="outline"
                onClick={() => guard.onOpenChange(false)}
                disabled={loading}
                className="w-full sm:w-auto"
              >
                Annuler
              </Button>
              {/*
                While the séance runs the fiche is written as the dentist works: « Enregistrer » saves and keeps it
                open, « Terminer la séance » saves and closes the visit (`seance-au-fauteuil`). Withheld while the
                fiche contradicts its note — the one press then is « Corriger la note ».
              */}
              {seanceRunning && !contradictsNote && (
                <Button
                  variant="outline"
                  onClick={() => void handleSave(undefined, "stay")}
                  disabled={saveBlocked}
                  className="w-full sm:w-auto"
                >
                  Enregistrer
                </Button>
              )}
              {/*
                ONE save label for create and edit, from a visit or not (« Confirmer la séance » · « Créer la
                fiche » · « Enregistrer » were three names for one press). The amount rides ON the action, so the
                button states what pressing it will book. `formatDT`, never a hand-rolled `toFixed`.
              */}
              {/* ⚠️ On a BILLED fiche these two no longer disable the button — they change what it does.
                  Disabling was how the correction became unreachable: the dentist lowered a price, the button
                  went grey with a sentence beside it, and the refusal that opens « Corriger la note » could
                  never fire because the save never ran. A rule with no way to act on it is a wall, not a guard.
                  On an unbilled fiche `overpaid` still blocks: there it is a plain typo, with no note to
                  correct against. */}
              <Button
                // Wrapped, never `onClick={handleSave}`: the handler's first parameter is now the correction
                // reason, and React would hand it the MouseEvent — truthy, so every ordinary save would retire
                // the note. `tsc` catches it; the wrapper is what makes it unsayable.
                onClick={() => {
                  const mode: SaveMode = seanceRunning ? "finish" : "close"
                  if (contradictsNote) {
                    correctionModeRef.current = mode
                    setCorrection(correctionPreview())
                    return
                  }
                  void handleSave(undefined, mode)
                }}
                // ⚠️ `overCollectedOnPlan` DISABLES rather than becoming « Corriger » — unlike `overpaid` on a
                // billed fiche, there is no document to correct here: the server would simply refuse more than
                // the treatment is worth, and the figure to fix is on screen beside the field.
                disabled={saveBlocked}
                // `whitespace-normal` below `sm:`: « Enregistrer la séance — 1 250,000 DT » is wider than a
                // 320 px sheet and `Button` is `whitespace-nowrap`, so it wraps rather than overflowing.
                className="h-auto min-h-9 w-full whitespace-normal py-2 sm:w-auto sm:min-w-[150px] sm:whitespace-nowrap"
                data-guide="record-submit"
              >
                {loading
                  ? "Enregistrement…"
                  : contradictsNote
                    ? `Corriger la note${grandTotal > 0 ? ` — ${formatDT(grandTotal)}` : ""}`
                    : seanceRunning
                      ? `Terminer la séance${grandTotal > 0 ? ` — ${formatDT(grandTotal)}` : ""}`
                      : `Enregistrer la séance${grandTotal > 0 ? ` — ${formatDT(grandTotal)}` : ""}`}
              </Button>
            </div>
            {savedAt && (
              <p role="status" className="text-xs text-muted-foreground sm:order-first sm:me-auto">
                Enregistré à{" "}
                {savedAt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", hour12: false })}
              </p>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {correction && (
      <CorrectInvoiceDialog
        open
        onOpenChange={(next) => { if (!next) setCorrection(null) }}
        preview={correction}
        onConfirm={async () => {
          // Re-runs the SAME save with the reason attached, rather than a second endpoint: the payload the
          // dentist just tried is exactly what the correction must persist, and rebuilding it here is how the
          // two would drift.
          await handleSave(DEFAULT_CORRECTION_REASON, correctionModeRef.current)
          setCorrection(null)
        }}
      />
    )}
    <DiscardChangesDialog guard={guard} />
    {/*
      The aperçu, over the fiche. A sibling of the Dialog rather than a child so it stacks above it — and it
      carries no `onEditInFiche`, deliberately: the fiche IS what is open behind it, so a door back to it
      would be a control that closes one dialog to reveal the same one.
    */}
    <DocumentPreviewDialog target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </>
  )
}

/**
 * The fiche's treatment band: the treatment (bold, with its teeth and its devis), its séances with the one(s)
 * this fiche records marked, and « Changer ▾ ». With nothing linked it folds to « Traitement : aucun · Choisir ».
 *
 * <p>⚠️ Presentation only. Every choice goes back through the modal's own handlers, so the linked act, the
 * séance and everything derived from them are decided exactly where they were.</p>
 */
function TreatmentBand({
  options,
  linked,
  currentStepIds,
  currentLabel,
  pickableSteps,
  chosenStepId,
  onPick,
  onPickStep,
  missing,
  disabled,
}: {
  options: PlanItemOption[]
  linked: PlanItemOption | null
  currentStepIds: string[]
  currentLabel: string
  pickableSteps: TreatmentPlanItemStepDto[]
  chosenStepId: string | null
  onPick: (itemId: string) => void
  onPickStep: (stepId: string) => void
  /** The treatment's act is not among the séance's acts — see `planActNotice`. */
  missing?: { label: string; held: boolean; onRestore: () => void; onUnlink: () => void } | null
  disabled?: boolean
}) {
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2 text-xs font-medium text-primary coarse:h-11"
          disabled={disabled}
          aria-label={linked ? `Changer de traitement ou de séance — ${linked.label}` : "Choisir le traitement"}
        >
          {linked ? "Changer" : "Choisir"}
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(22rem,calc(100vw-2rem))]">
        {/* The séance, only where the old « Séance » Select was offered: a walk-in fiche with no booked step. */}
        {pickableSteps.length > 1 && (
          <>
            <DropdownMenuLabel className="text-2xs text-muted-foreground">Séance</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={chosenStepId ?? pickableSteps[0].id} onValueChange={onPickStep}>
              {pickableSteps.map((st) => (
                <DropdownMenuRadioItem key={st.id} value={st.id}>
                  Séance {st.sequenceNumber + 1} · {st.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel className="text-2xs text-muted-foreground">Traitement</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={linked?.itemId ?? NO_PLAN_ITEM} onValueChange={onPick}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.itemId} value={o.itemId}>
              <span className="min-w-0">
                <span className="block">{o.label}</span>
                <span className="block text-2xs text-muted-foreground">{planDevisLabel({ number: o.planNumber })}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value={NO_PLAN_ITEM}>Sans traitement</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  if (!linked) {
    return (
      <div className="flex flex-wrap items-center gap-x-1.5 text-xs">
        <span className="text-muted-foreground">Traitement :</span>
        <span className="font-medium">aucun</span>
        {menu}
      </div>
    )
  }

  return (
    <section aria-label="Traitement" className="space-y-2 rounded-lg border border-primary/30 bg-primary/[0.04] p-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 text-sm font-semibold">{linked.label}</span>
        <span className="shrink-0 rounded-full border bg-background px-1.5 py-px text-2xs text-muted-foreground">
          {planDevisLabel({ number: linked.planNumber })}
        </span>
        <span className="ms-auto">{menu}</span>
      </div>
      {/* Nothing for a one-sitting act — the strip renders nothing without séances. */}
      <SeanceStrip
        steps={linked.steps}
        currentStepIds={currentStepIds}
        currentLabel={currentLabel}
        label="Séances du traitement"
      />
      {missing && (
        <div role="status" className="space-y-1.5 rounded-md bg-warning-wash px-2 py-1.5">
          <p className="text-xs font-semibold text-warning-ink [overflow-wrap:anywhere]">
            {quoteFr(missing.label)} {missing.held ? "n'est plus" : "n'est pas"} dans cette séance
          </p>
          <PlanActRemedies
            label={missing.label}
            held={missing.held}
            onRestore={missing.onRestore}
            onUnlink={missing.onUnlink}
            disabled={disabled}
          />
        </div>
      )}
    </section>
  )
}

/**
 * The two ways out when the treatment's act is not in the séance: put it back, or record the séance with no
 * treatment (« Changer › Sans traitement »). On the band and in the save refusal, so the remedy is never only in
 * a toast. Grown boxes, never an overlay: the two sit 8 px apart.
 */
function PlanActRemedies({
  label,
  held,
  onRestore,
  onUnlink,
  disabled,
}: {
  label: string
  held: boolean
  onRestore: () => void
  onUnlink: () => void
  disabled?: boolean
}) {
  const box = "h-auto min-h-8 max-w-full whitespace-normal py-1 text-start text-xs coarse:min-h-11"
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" className={cn(box, "bg-card")} onClick={onRestore} disabled={disabled}>
        {held ? "Remettre" : "Ajouter"} {quoteFr(label)}
      </Button>
      <Button type="button" variant="ghost" size="sm" className={box} onClick={onUnlink} disabled={disabled}>
        Séance sans traitement
      </Button>
    </div>
  )
}

/** « DT » inside an amount field's end edge — the unit, never part of the value (the field keeps a `pe-*`). */
function DtSuffix() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 end-2 flex items-center text-2xs font-medium text-muted-foreground"
    >
      DT
    </span>
  )
}

/**
 * « Mode » — how the money came in. <b>One definition, two placements.</b>
 *
 * <p>The field belongs beside the amount it describes, and which amount that is depends on the séance: an
 * ordinary fiche settles its own acts through « Payé », while a séance every act of which is carried by a
 * treatment settles nothing and takes its money through « Encaissé sur le traitement ». Both send the same
 * `paymentMethod` on the same payload, so this is one control that moves — not two that could drift into
 * offering different lists, or into one of them being left behind when `FICHE_PAYMENT_METHODS` grows.</p>
 */
function PaymentMethodField({
  value,
  onChange,
  disabled,
  className,
}: {
  value: string
  onChange: (next: string) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Label htmlFor="paid-method" className="shrink-0 text-xs text-muted-foreground">
        Mode
      </Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id="paid-method" className="h-8 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FICHE_PAYMENT_METHODS.map((m) => (
            <SelectItem key={m.value} value={m.value}>
              {m.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
