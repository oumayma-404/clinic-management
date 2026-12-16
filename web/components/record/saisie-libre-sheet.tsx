"use client"

import type React from "react"
import { useEffect, useMemo, useRef, useState } from "react"
import { CalendarDays, Check, ClipboardList, MoreHorizontal, NotebookPen, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DiscardChangesDialog } from "@/components/ui/discard-changes-dialog"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { appointmentActsSummary } from "@/components/appointment-labels"
import {
  CHEQUE_METHOD,
  ChequeFields,
  EMPTY_CHEQUE_FIELDS,
  chequePaymentFields,
  type ChequeFieldsValue,
} from "@/components/factures/cheque-fields"
import {
  CorrectInvoiceDialog,
  DEFAULT_CORRECTION_REASON,
  type CorrectionPreview,
} from "@/components/factures/correct-invoice-dialog"
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "@/components/factures/invoice-labels"
import { treatmentCollectRoom } from "@/components/treatment-plans/plan-next-action"
import { planDevisLabel, treatmentName } from "@/components/treatment-plans/treatment-plan-labels"
import type { BilledNoteFigures } from "@/lib/fiche-note-figures"
import { ApiError } from "@/lib/api/client"
import { dentalRecordsApi, type CreateDentalRecordRequest } from "@/lib/api/dental-records"
import type { AppointmentDto, DentalRecordDto, TreatmentPlanDto } from "@/lib/api/types"
import { CORRECTABLE_FICHE_CODES, announceSeanceSave } from "@/lib/dental-records/save-outcome"
import { mergeSections, takenOverSentence } from "@/lib/forms/form-merge"
import {
  formatAmount,
  formatDT,
  formatDate,
  formatDateTime,
  localDayIso,
  parseAmountInput,
  roundMillimes,
  todayLocalIso,
} from "@/lib/format"
import { useConflict } from "@/lib/hooks/use-conflict"
import { afterDialogGuardReleased, useDirtyGuard } from "@/lib/hooks/use-dirty-guard"
import { cn } from "@/lib/utils"
import { libreVisitChoices } from "@/lib/visits/undocumented-visits"

const NO_VISIT = "none"
const FOR_SEANCE = "seance"

interface LibreForm {
  date: string
  /** `NO_VISIT` or an appointment id. A saved record keeps its visit; one saved with « Aucun » may pick one. */
  visit: string
  note: string
  amount: string
  method: string
  cheque: ChequeFieldsValue
  /** `FOR_SEANCE` or a treatment plan id. */
  target: string
}

const SECTIONS = ["date", "note", "payment"] as const
type Section = (typeof SECTIONS)[number]
const SECTION_LABELS: Record<Section, string> = { date: "Date", note: "Note", payment: "Encaissé" }

const moneyOf = (typed: string) => roundMillimes(parseAmountInput(typed) || 0)

function sectionsOf(form: LibreForm): Record<Section, string> {
  return {
    date: form.date,
    note: form.note.trim(),
    payment: JSON.stringify({
      amount: moneyOf(form.amount),
      method: form.method,
      ...chequePaymentFields(form.method, form.cheque),
    }),
  }
}

function formFromRecord(record: DentalRecordDto): LibreForm {
  const onPlan = record.collectedOnTreatment ?? 0
  const amount = onPlan > 0 ? onPlan : (record.collectedOnNote ?? record.amountPaid)
  return {
    date: localDayIso(record.interventionDate),
    visit: record.appointmentId ?? NO_VISIT,
    note: record.notes.join("\n"),
    amount: amount > 0 ? formatAmount(amount) : "",
    method: record.paymentMethod ?? "Cash",
    cheque: {
      number: record.chequeNumber ?? "",
      bankName: record.chequeBankName ?? "",
      dueDate: record.chequeDueDate ? record.chequeDueDate.slice(0, 10) : "",
    },
    target: onPlan > 0 && record.treatmentPlanId ? record.treatmentPlanId : FOR_SEANCE,
  }
}

/** A new saisie. The visit is the id the caller fixed — its object may not be loaded yet, so the day may follow later. */
function blankForm(visitId: string | null, visit: AppointmentDto | null): LibreForm {
  return {
    date: visit ? localDayIso(visit.appointmentDateTime) : todayLocalIso(),
    visit: visitId ?? NO_VISIT,
    note: "",
    amount: "",
    method: "Cash",
    cheque: EMPTY_CHEQUE_FIELDS,
    target: FOR_SEANCE,
  }
}

const visitLabel = (a: AppointmentDto) =>
  `${formatDateTime(a.appointmentDateTime)} · ${appointmentActsSummary(a) || "Séance"}`

export interface SaisieLibreSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  patientId: string
  patientName: string
  /** The saisie libre being edited; null creates one. */
  record: DentalRecordDto | null
  /** A new entry opened FOR a visit (« À clôturer », the history's pending row): the visit is fixed. */
  appointmentId?: string | null
  /** The patient's visits and records, already loaded by the page. */
  appointments: AppointmentDto[]
  records: DentalRecordDto[]
  treatmentPlans: TreatmentPlanDto[]
  /** The note this entry is on, when there is one — what « Corriger la note » compares with. */
  billedNote?: BilledNoteFigures | null
  onSuccess: () => void
  /** « Compléter en fiche »: the fiche modal on this record. */
  onCompleteAsFiche?: (record: DentalRecordDto) => void
  /** « Supprimer »: the page's own delete confirmation. */
  onDelete?: (record: DentalRecordDto) => void
}

/**
 * « Saisie libre » — a séance recorded as a date, a note and what was paid, with no act.
 *
 * It is a `DentalRecord` of kind « Libre », so it closes « À clôturer » when tied to a visit, raises its note
 * d'honoraires when something is paid, and is deleted with its money like any fiche.
 */
export function SaisieLibreSheet({
  open,
  onOpenChange,
  patientId,
  patientName,
  record,
  appointmentId,
  appointments,
  records,
  treatmentPlans,
  billedNote,
  onSuccess,
  onCompleteAsFiche,
  onDelete,
}: SaisieLibreSheetProps) {
  const editing = record !== null
  const [form, setForm] = useState<LibreForm>(() => blankForm(null, null))
  const [version, setVersion] = useState(0)
  const [errors, setErrors] = useState<Partial<Record<"date" | "amount" | "content", string>>>({})
  const [takenOver, setTakenOver] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [correction, setCorrection] = useState<CorrectionPreview | null>(null)
  /** « Corriger le montant » pressed: a billed entry's amount is read-only until then. */
  const [amountUnlocked, setAmountUnlocked] = useState(false)
  const conflict = useConflict()
  const openedRef = useRef<LibreForm>(form)
  const afterClose = useRef<(() => void) | null>(null)

  const closeRaw = (next: boolean) => {
    onOpenChange(next)
    if (!next && afterClose.current) {
      const run = afterClose.current
      afterClose.current = null
      afterDialogGuardReleased(run)
    }
  }
  const baseGuard = useDirtyGuard(open, closeRaw)
  const guard = {
    ...baseGuard,
    cancelDiscard: () => {
      afterClose.current = null
      baseGuard.cancelDiscard()
    },
  }

  const fixedVisit = useMemo(
    () => (appointmentId ? (appointments.find((a) => a.id === appointmentId) ?? null) : null),
    [appointmentId, appointments],
  )

  // Seeded on open only — the page re-renders with fresh arrays, and re-seeding then would drop the typing.
  useEffect(() => {
    if (!open) return
    const seeded = record ? formFromRecord(record) : blankForm(appointmentId ?? null, fixedVisit)
    if (!record && !appointmentId) {
      const today = todayLocalIso()
      const todays = visitChoices.filter((a) => localDayIso(a.appointmentDateTime) === today)
      if (todays.length === 1) {
        seeded.visit = todays[0].id
        seeded.date = today
      }
    }
    setForm(seeded)
    openedRef.current = seeded
    setVersion(record?.version ?? 0)
    setErrors({})
    setTakenOver(null)
    setCorrection(null)
    setAmountUnlocked(false)
    conflict.reset()
    afterClose.current = null
  }, [open, record?.id, appointmentId])

  // A deep link can open the sheet before the page has read its visits: take the visit's day once it arrives,
  // unless the date was already changed here.
  useEffect(() => {
    if (!open || record || !fixedVisit || form.date !== openedRef.current.date) return
    const day = localDayIso(fixedVisit.appointmentDateTime)
    setForm((f) => ({ ...f, date: day }))
    openedRef.current = { ...openedRef.current, date: day }
  }, [open, record?.id, fixedVisit?.id])

  const visitChoices = useMemo(
    () => libreVisitChoices(appointments, records, todayLocalIso()),
    [appointments, records],
  )
  const savedVisit = editing && record.appointmentId
    ? (appointments.find((a) => a.id === record.appointmentId) ?? null)
    : null
  const shownVisit = editing ? savedVisit : fixedVisit
  const visitIsFixed = editing ? Boolean(record.appointmentId) : Boolean(appointmentId)
  const billed = editing && billedNote != null
  const amountLocked = billed && !amountUnlocked

  const alreadyOnPlan = editing ? (record.collectedOnTreatment ?? 0) : 0
  const collectablePlans = useMemo(
    () => treatmentPlans.filter((p) => treatmentCollectRoom(p) > 0),
    [treatmentPlans],
  )
  const targetPlan = form.target === FOR_SEANCE ? null : (treatmentPlans.find((p) => p.id === form.target) ?? null)
  // Once money landed, its destination is fixed: moving it between a note and a devis is a correction, not an edit.
  const targetIsFixed = editing && (alreadyOnPlan > 0 || billed)

  const amount = moneyOf(form.amount)
  const amountInvalid = form.amount.trim() !== "" && (Number.isNaN(parseAmountInput(form.amount)) || amount < 0)
  const planRoom = targetPlan ? treatmentCollectRoom(targetPlan) : 0
  const planDelta = targetPlan ? roundMillimes(amount - alreadyOnPlan) : 0
  const overPlan = targetPlan !== null && planDelta > planRoom
  const loweredOnPlan = targetPlan !== null && planDelta < 0
  const mintsNumber = targetPlan !== null && targetPlan.number == null && !editing

  const set = <K extends keyof LibreForm>(key: K, value: LibreForm[K]) => setForm((f) => ({ ...f, [key]: value }))

  const pickVisit = (value: string) => {
    const visit = appointments.find((a) => a.id === value)
    setForm((f) => ({ ...f, visit: value, date: visit ? localDayIso(visit.appointmentDateTime) : f.date }))
  }

  const buildRequest = (): CreateDentalRecordRequest => {
    const note = form.note.trim()
    const onPlan = targetPlan !== null
    return {
      kind: editing ? undefined : "Libre",
      interventionDate: form.date,
      amountPaid: onPlan ? 0 : amount,
      paymentMethod: amount > 0 ? form.method : undefined,
      ...(amount > 0 ? chequePaymentFields(form.method, form.cheque) : chequePaymentFields("", form.cheque)),
      isAdultTeeth: record?.isAdultTeeth ?? true,
      notes: note ? [note] : [],
      importantNotes: record?.importantNotes ?? [],
      acts: [],
      ...(onPlan ? { treatmentPlanId: targetPlan.id, amountCollectedOnPlan: amount } : {}),
      ...(editing
        ? !record.appointmentId && form.visit !== NO_VISIT
          ? { appointmentId: form.visit }
          : {}
        : form.visit === NO_VISIT
          ? { noVisit: true }
          : { appointmentId: form.visit }),
    }
  }

  const validate = (): boolean => {
    const next: typeof errors = {}
    if (!form.date) next.date = "La date est requise."
    if (amountInvalid) next.amount = "Montant invalide."
    if (!form.note.trim() && amount === 0 && !editing) next.content = "Écrivez une note ou un montant."
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const save = async (correctionReason?: string) => {
    const request = buildRequest()
    const saved = editing
      ? await dentalRecordsApi.update(patientId, record.id, {
          ...request,
          version,
          ...(correctionReason ? { correctionReason } : {}),
        })
      : await dentalRecordsApi.create(patientId, request)
    baseGuard.markClean()
    closeRaw(false)
    announceSeanceSave(saved, editing ? "Saisie libre mise à jour" : "Saisie libre enregistrée")
    onSuccess()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !validate() || overPlan || loweredOnPlan) return
    setSaving(true)
    conflict.clearMessage()
    try {
      await save()
    } catch (err) {
      if (editing && err instanceof ApiError && CORRECTABLE_FICHE_CODES.has(err.code ?? "")) {
        setCorrection({
          previousTotal: record.cost,
          nextTotal: amount,
          previousCollected: billedNote?.collected ?? record.collectedOnNote ?? record.amountPaid,
          nextCollected: amount,
        })
      } else {
        conflict.capture(err, "L'enregistrement de la saisie libre a échoué.")
      }
    } finally {
      setSaving(false)
    }
  }

  /** « Recharger »: the colleague's version, section by section — what only this screen changed is kept. */
  const reload = async () => {
    if (!record) return
    setSaving(true)
    try {
      const server = (await dentalRecordsApi.list(patientId)).find((r) => r.id === record.id)
      if (!server) {
        conflict.setError("Cette saisie a été supprimée entre-temps.")
        return
      }
      const serverForm = formFromRecord(server)
      const { take, takenOver: lost } = mergeSections(
        SECTIONS,
        sectionsOf(openedRef.current),
        sectionsOf(form),
        sectionsOf(serverForm),
      )
      setForm((f) => {
        const next = { ...f }
        if (take.includes("date")) next.date = serverForm.date
        if (take.includes("note")) next.note = serverForm.note
        if (take.includes("payment")) {
          next.amount = serverForm.amount
          next.method = serverForm.method
          next.cheque = serverForm.cheque
        }
        return next
      })
      openedRef.current = serverForm
      setVersion(server.version)
      setTakenOver(takenOverSentence(lost.map((s) => SECTION_LABELS[s])))
      conflict.reset()
    } catch (err) {
      conflict.capture(err, "Impossible de relire la saisie libre.")
    } finally {
      setSaving(false)
    }
  }

  const handOff = (run: () => void) => {
    afterClose.current = run
    guard.onOpenChange(false)
  }

  const amountChanged = !editing || moneyOf(openedRef.current.amount) !== amount
  const submitLabel = saving
    ? "Enregistrement…"
    : amount > 0 && !amountInvalid && amountChanged
      ? `Enregistrer — ${formatDT(amount)}`
      : "Enregistrer"

  return (
    <>
      <Dialog open={open} onOpenChange={guard.onOpenChange}>
        <DialogContent mobile="sheet" className="gap-0 p-0 md:max-h-[85dvh] md:max-w-xl md:pb-0">
          <DialogHeader className="gap-3 border-b border-teal-600/15 bg-teal-600/[0.05] p-5 pe-14 text-start md:p-6 md:pe-14 md:text-start dark:bg-teal-400/[0.06]">
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white dark:bg-teal-600">
                <NotebookPen className="size-5" aria-hidden="true" />
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <DialogTitle className="text-lg">
                  {editing ? `Saisie libre du ${formatDate(record.interventionDate)}` : "Saisie libre"}
                </DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{patientName}</span>
                  {billed && billedNote && (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold",
                        billedNote.outstanding > 0 ? "bg-warning-wash text-warning-ink" : "bg-success-wash text-success",
                      )}
                    >
                      {billedNote.outstanding > 0 ? (
                        `Note · reste ${formatDT(billedNote.outstanding)}`
                      ) : (
                        <>
                          <Check className="size-3" aria-hidden="true" />
                          Note payée
                        </>
                      )}
                    </span>
                  )}
                </DialogDescription>
              </div>
            </div>
            {visitIsFixed && (
              <div className="flex items-center gap-3 rounded-xl border bg-card p-2">
                <span className="flex size-10 shrink-0 flex-col items-center justify-center rounded-lg bg-accent leading-none text-primary">
                  {shownVisit ? (
                    <>
                      <span className="text-base font-bold tabular-nums">
                        {localDayIso(shownVisit.appointmentDateTime).slice(8, 10)}
                      </span>
                      <span className="mt-0.5 text-2xs font-medium">
                        {new Intl.DateTimeFormat("fr-FR", { month: "short" }).format(
                          new Date(shownVisit.appointmentDateTime),
                        )}
                      </span>
                    </>
                  ) : (
                    <CalendarDays className="size-5" aria-hidden="true" />
                  )}
                </span>
                <p id="libre-visit" className="flex min-w-0 flex-col text-sm">
                  {shownVisit ? (
                    <>
                      <span className="truncate font-semibold">{appointmentActsSummary(shownVisit) || "Séance"}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {visitLabel(shownVisit)}
                        {shownVisit.doctorName ? ` · ${shownVisit.doctorName}` : ""}
                      </span>
                    </>
                  ) : (
                    <span className="font-semibold">Rendez-vous lié</span>
                  )}
                </p>
              </div>
            )}
          </DialogHeader>

          <DialogBody>
            <form id="saisie-libre-form" noValidate onSubmit={handleSubmit} className="space-y-4 p-5 md:p-6">
              {!visitIsFixed && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="libre-date">Date</Label>
                    <Input
                      id="libre-date"
                      type="date"
                      value={form.date}
                      onChange={(e) => set("date", e.target.value)}
                      aria-invalid={!!errors.date}
                    />
                    {errors.date && <p className="text-xs text-destructive">{errors.date}</p>}
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="libre-visit">Rendez-vous</Label>
                    <Select value={form.visit} onValueChange={pickVisit}>
                      <SelectTrigger id="libre-visit" className="w-full min-w-0">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_VISIT}>Aucun</SelectItem>
                        {visitChoices.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {visitLabel(a)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="libre-note">Note</Label>
                <Textarea
                  id="libre-note"
                  rows={3}
                  value={form.note}
                  placeholder="Ce qui a été fait, ce qui a été dit…"
                  onChange={(e) => set("note", e.target.value)}
                />
              </div>

              <div className="space-y-3 rounded-xl border border-success/20 bg-success-wash/50 p-4">
                {amountLocked ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-col">
                      <span className="text-xs font-semibold text-success">Payé</span>
                      <span id="libre-amount" className="text-2xl font-bold tabular-nums">
                        {formatDT(amount)}{" "}
                        <span className="text-sm font-medium text-muted-foreground">
                          · {PAYMENT_METHOD_LABELS[form.method] ?? form.method}
                        </span>
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9 bg-card coarse:h-11"
                      onClick={() => setAmountUnlocked(true)}
                    >
                      Corriger le montant
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <Label htmlFor="libre-amount" className="font-semibold text-success">
                        Payé
                      </Label>
                      <div className="relative w-full sm:w-52">
                        <Input
                          id="libre-amount"
                          type="text"
                          inputMode="decimal"
                          placeholder="0,000"
                          value={form.amount}
                          onChange={(e) => set("amount", e.target.value)}
                          aria-invalid={!!errors.amount || overPlan || loweredOnPlan}
                          className="h-11 bg-card pe-11 text-end text-lg font-semibold tabular-nums md:text-lg"
                        />
                        <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-sm text-muted-foreground">
                          DT
                        </span>
                      </div>
                    </div>
                    {errors.amount && <p className="text-xs text-destructive">{errors.amount}</p>}
                    <div role="group" aria-label="Mode de paiement" id="libre-method" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {PAYMENT_METHODS.map((m) => {
                        const on = form.method === m
                        return (
                          <button
                            key={m}
                            type="button"
                            aria-pressed={on}
                            onClick={() => set("method", m)}
                            className={cn(
                              "h-10 rounded-lg border text-sm font-semibold transition-colors duration-150 coarse:h-11 motion-reduce:transition-none",
                              on
                                ? "border-success bg-success text-white"
                                : "border-success/20 bg-card text-foreground hover:bg-success-wash",
                            )}
                          >
                            {PAYMENT_METHOD_LABELS[m]}
                          </button>
                        )
                      })}
                    </div>
                    {amount > 0 && form.method === CHEQUE_METHOD && (
                      <ChequeFields idPrefix="libre" value={form.cheque} onChange={(v) => set("cheque", v)} disabled={saving} />
                    )}
                  </>
                )}
              </div>

              {targetIsFixed
                ? targetPlan && (
                    <p id="libre-target" className="text-sm text-muted-foreground">
                      Encaissé sur {treatmentName(targetPlan)} · {planDevisLabel(targetPlan)}
                    </p>
                  )
                : amount > 0 &&
                  (collectablePlans.length > 0 || targetPlan) && (
                    <div className="space-y-2">
                      <Label htmlFor="libre-target">Pour</Label>
                      <Select value={form.target} onValueChange={(v) => set("target", v)}>
                        <SelectTrigger id="libre-target" className="w-full min-w-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={FOR_SEANCE}>Cette séance</SelectItem>
                          {collectablePlans.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {`${treatmentName(p)} · reste ${formatDT(treatmentCollectRoom(p))}`}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {mintsNumber && (
                        <p role="status" className="text-xs text-muted-foreground">
                          Le devis sera numéroté à l&apos;enregistrement.
                        </p>
                      )}
                      {overPlan && (
                        <p role="status" className="text-xs font-medium text-destructive">
                          Il ne reste que {formatDT(planRoom)} à payer sur ce traitement.
                        </p>
                      )}
                      {loweredOnPlan && (
                        <p role="status" className="text-xs font-medium text-destructive">
                          {formatDT(alreadyOnPlan)} déjà encaissés sur ce traitement · un encaissement ne se diminue pas
                          ici : annulez-le sur le traitement.
                        </p>
                      )}
                    </div>
                  )}

              {errors.content && (
                <p role="status" className="text-xs font-medium text-destructive">
                  {errors.content}
                </p>
              )}
              {takenOver && (
                <p role="status" className="text-xs text-muted-foreground">
                  {takenOver}
                </p>
              )}
              <FormErrorBanner
                message={conflict.error}
                action={
                  conflict.isConflict && editing
                    ? { label: "Recharger", onClick: () => void reload(), disabled: saving }
                    : undefined
                }
              />
            </form>
          </DialogBody>

          <DialogFooter className="flex-row items-center gap-2 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] md:p-5 [&>*]:w-auto">
            {editing && (onCompleteAsFiche || onDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-10 shrink-0 coarse:size-11"
                    aria-label="Autres actions"
                    disabled={saving}
                  >
                    <MoreHorizontal className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top" className="w-64">
                  {onCompleteAsFiche && (
                    <DropdownMenuItem
                      onSelect={() => handOff(() => onCompleteAsFiche(record))}
                      className="gap-2 text-zone-clinical coarse:py-3"
                    >
                      <ClipboardList className="size-4" aria-hidden="true" />
                      Compléter en fiche de soins
                    </DropdownMenuItem>
                  )}
                  {onCompleteAsFiche && onDelete && <DropdownMenuSeparator />}
                  {onDelete && (
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => handOff(() => onDelete(record))}
                      className="gap-2 coarse:py-3"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      Supprimer la saisie libre
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <span className="hidden flex-1 md:block" aria-hidden="true" />
            <Button
              type="button"
              variant="outline"
              className="flex-1 md:flex-none"
              onClick={() => guard.onOpenChange(false)}
              disabled={saving}
            >
              Annuler
            </Button>
            <Button
              type="submit"
              form="saisie-libre-form"
              className="flex-[1.4] gap-1.5 md:flex-none"
              disabled={saving || overPlan || loweredOnPlan}
            >
              <Check className="size-4" aria-hidden="true" />
              {submitLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {correction && (
        <CorrectInvoiceDialog
          open
          onOpenChange={(next) => {
            if (!next) setCorrection(null)
          }}
          preview={correction}
          onConfirm={async () => {
            // The same save, with the reason: the payload just refused is exactly what the correction persists.
            await save(DEFAULT_CORRECTION_REASON)
            setCorrection(null)
          }}
        />
      )}
      <DiscardChangesDialog guard={guard} />
    </>
  )
}
