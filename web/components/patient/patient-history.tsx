"use client"

import { useMemo, useState } from "react"
import { ChevronDown, ClipboardList, History, Maximize2, NotebookPen, Pencil } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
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
import { appointmentActsSummary } from "@/components/appointment-labels"
import type { AppointmentDto, DentalRecordDto } from "@/lib/api/types"
import { libreNoteLine, recordTitle } from "@/lib/dental-records/libre"
import { seancePaid } from "@/lib/dental-records/seance-paid"
import type { BilledNoteFigures } from "@/lib/fiche-note-figures"
import { formatDT, formatDate, formatDateTime, localDayIso, todayLocalIso } from "@/lib/format"
import { cn } from "@/lib/utils"
import { isTreatmentStepVisit, undocumentedVisits } from "@/lib/visits/undocumented-visits"

interface PatientHistoryProps {
  appointments: AppointmentDto[]
  records: DentalRecordDto[]
  /** A billed record's « Payé » / « Reste », read from its note (the page's `noteFiguresByRecordId`). */
  noteFigures: Map<string, BilledNoteFigures | null>
  /** Named in the large view's title. */
  patientName?: string
  /** The page's second batch is still in flight: a skeleton, never « Aucune séance ». */
  loading?: boolean
  /** The records read failed: the column says so instead of « Aucune séance ». */
  recordsFailed?: boolean
  /** The visits read failed: « sans fiche » cannot be answered, so none is listed. */
  appointmentsFailed?: boolean
  onRetry?: () => void
  onAddFiche: () => void
  onAddLibre: () => void
  onFicheForVisit: (appointmentId: string) => void
  onLibreForVisit: (appointmentId: string) => void
  /** « Retirer de la liste… » on a visit nobody will record — the worklist's own dialog. */
  onDisregardVisit?: (visit: AppointmentDto) => void
  onOpenRecord: (record: DentalRecordDto) => void
  className?: string
}

/** Rows shown in the column — it sits beside « Alertes » and « Notes » and matches their height. */
const ROWS_SHOWN = 3
const PENDING_SHOWN = 2

const FICHE_TINT = "border-zone-clinical/25 bg-zone-clinical/10 text-zone-clinical"
const LIBRE_TINT =
  "border-teal-600/25 bg-teal-600/10 text-teal-800 dark:border-teal-400/30 dark:bg-teal-400/10 dark:text-teal-200"

function monthLabel(yearMonth: string): string {
  const label = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(
    new Date(`${yearMonth}-15T12:00:00`),
  )
  return label.charAt(0).toUpperCase() + label.slice(1)
}

const shortMonth = (dayIso: string) =>
  new Intl.DateTimeFormat("fr-FR", { month: "short" }).format(new Date(`${dayIso}T12:00:00`))

function daysAgo(dayIso: string): string {
  const days = Math.round((Date.parse(todayLocalIso()) - Date.parse(dayIso)) / 86_400_000)
  if (days <= 0) return "aujourd'hui"
  if (days === 1) return "hier"
  return `il y a ${days} jours`
}

/**
 * « Historique » — one column beside « Alertes » and « Notes »: the visits nothing has been recorded for (amber,
 * one « Compléter » menu each), then the séances newest first, one line each — violet for a fiche, teal for a
 * saisie libre — with what they brought in and a visible « Modifier ». « Agrandir » opens the whole history in a
 * window: a timeline by month.
 *
 * ⚠️ A visit is recorded when a record POINTS at it (`appointmentId`), whichever kind it is — never when its
 * status says « Terminé » (`undocumentedVisits`).
 */
export function PatientHistory({
  appointments,
  records,
  noteFigures,
  patientName,
  loading = false,
  recordsFailed = false,
  appointmentsFailed = false,
  onRetry,
  onAddFiche,
  onAddLibre,
  onFicheForVisit,
  onLibreForVisit,
  onDisregardVisit,
  onOpenRecord,
  className,
}: PatientHistoryProps) {
  const [showAll, setShowAll] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const pending = useMemo(
    () => (appointmentsFailed ? [] : undocumentedVisits(appointments, records, Date.now())),
    [appointments, records, appointmentsFailed],
  )
  const sorted = useMemo(
    () => [...records].sort((a, b) => Date.parse(b.interventionDate) - Date.parse(a.interventionDate)),
    [records],
  )
  const shownPending = showAll ? pending : pending.slice(0, PENDING_SHOWN)
  const shownRecords = showAll ? sorted : sorted.slice(0, Math.max(ROWS_SHOWN - shownPending.length, 1))
  const hidden = pending.length + sorted.length - shownPending.length - shownRecords.length
  const nothing = !recordsFailed && sorted.length === 0 && pending.length === 0

  /** From the window: close it first, then open the next window over the page. */
  const fromModal = (run: () => void) => () => {
    setExpanded(false)
    requestAnimationFrame(run)
  }

  const failures = (
    <>
      {recordsFailed && (
        <p role="alert" className="flex flex-wrap items-center gap-x-2 text-xs text-destructive">
          Les séances n&apos;ont pas pu être lues.
          {onRetry && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onRetry}>
              Réessayer
            </Button>
          )}
        </p>
      )}
      {appointmentsFailed && (
        <p role="alert" className="flex flex-wrap items-center gap-x-2 text-xs text-destructive">
          Les rendez-vous n&apos;ont pas pu être lus.
          {onRetry && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onRetry}>
              Réessayer
            </Button>
          )}
        </p>
      )}
    </>
  )

  const oldest = sorted.at(-1)
  const since = oldest ? monthLabel(localDayIso(oldest.interventionDate).slice(0, 7)).toLowerCase() : null

  return (
    <section className={cn("@container flex h-full min-w-0 flex-col rounded-lg border bg-card", className)}>
      <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 px-3 pt-2">
        <History aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Historique</h2>
        {sorted.length > 0 && (
          <Badge variant="secondary" className="hidden h-5 px-1.5 text-xs font-normal tabular-nums @[24rem]:inline-flex">
            {sorted.length}
          </Badge>
        )}
        <div className="ms-auto flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Fiche de soins"
            className={cn("h-7 gap-1 px-2 text-xs font-semibold coarse:h-11", FICHE_TINT)}
            onClick={onAddFiche}
          >
            <ClipboardList className="size-3.5" aria-hidden="true" />
            Fiche
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn("h-7 gap-1 px-2 text-xs font-semibold coarse:h-11", LIBRE_TINT)}
            onClick={onAddLibre}
          >
            <NotebookPen className="size-3.5" aria-hidden="true" />
            Saisie libre
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 text-muted-foreground coarse:size-11"
            aria-label="Agrandir l'historique"
            title="Agrandir"
            onClick={() => setExpanded(true)}
          >
            <Maximize2 className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1 px-3 pb-2 pt-1.5">
        {failures}
        {loading ? (
          <div className="flex flex-col gap-1" aria-hidden="true">
            <div className="h-8 animate-pulse rounded-md bg-muted/60" />
            <div className="h-8 animate-pulse rounded-md bg-muted/40" />
          </div>
        ) : nothing ? (
          <p className="text-xs text-muted-foreground">Aucune séance enregistrée.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {shownPending.map((visit) => (
              <PendingLine
                key={visit.id}
                visit={visit}
                onFiche={() => onFicheForVisit(visit.id)}
                onLibre={() => onLibreForVisit(visit.id)}
                onDisregard={onDisregardVisit ? () => onDisregardVisit(visit) : undefined}
              />
            ))}
            {shownRecords.map((record) => (
              <RecordLine
                key={record.id}
                record={record}
                note={noteFigures.get(record.id)}
                onOpen={() => onOpenRecord(record)}
              />
            ))}
          </ul>
        )}

        {(hidden > 0 || showAll) && (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto self-start p-0 text-xs font-semibold coarse:min-h-11"
            aria-expanded={showAll}
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll
              ? "Réduire"
              : [
                  "Tout afficher",
                  pending.length > 0 && `${pending.length} sans fiche`,
                  sorted.length > 0 && `${sorted.length} séance${sorted.length > 1 ? "s" : ""}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </Button>
        )}
      </div>

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent mobile="sheet" className="gap-0 p-0 md:max-h-[85dvh] md:max-w-3xl md:pb-0">
          <DialogHeader className="gap-3 border-b p-5 pe-14 text-start md:p-6 md:pe-14">
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
                <History className="size-5" aria-hidden="true" />
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <DialogTitle className="text-lg">Historique{patientName ? ` · ${patientName}` : ""}</DialogTitle>
                <DialogDescription>
                  {since
                    ? `${sorted.length} séance${sorted.length > 1 ? "s" : ""} depuis ${since}`
                    : "Aucune séance enregistrée"}
                </DialogDescription>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className={cn("h-9 min-w-0 flex-1 gap-1.5 font-semibold coarse:h-11 sm:flex-none", FICHE_TINT)}
                onClick={fromModal(onAddFiche)}
              >
                <ClipboardList className="size-4" aria-hidden="true" />
                Fiche de soins
              </Button>
              <Button
                type="button"
                variant="outline"
                className={cn("h-9 min-w-0 flex-1 gap-1.5 font-semibold coarse:h-11 sm:flex-none", LIBRE_TINT)}
                onClick={fromModal(onAddLibre)}
              >
                <NotebookPen className="size-4" aria-hidden="true" />
                Saisie libre
              </Button>
            </div>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-5 p-5 md:p-6">
              {failures}
              {pending.length > 0 && (
                <div className="flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning-wash/60 p-3">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-warning-ink">
                    <span className="size-2 rounded-full bg-warning ring-4 ring-warning/20" aria-hidden="true" />
                    {pending.length} séance{pending.length > 1 ? "s" : ""} sans fiche
                  </span>
                  <ul className="flex flex-col gap-2">
                    {pending.map((visit) => (
                      <PendingTile
                        key={visit.id}
                        visit={visit}
                        onFiche={fromModal(() => onFicheForVisit(visit.id))}
                        onLibre={fromModal(() => onLibreForVisit(visit.id))}
                        onDisregard={onDisregardVisit ? fromModal(() => onDisregardVisit(visit)) : undefined}
                      />
                    ))}
                  </ul>
                </div>
              )}
              {nothing && <p className="text-sm text-muted-foreground">Aucune séance enregistrée.</p>}
              <MonthTimeline
                records={sorted}
                noteFigures={noteFigures}
                onOpen={(record) => fromModal(() => onOpenRecord(record))()}
              />
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </section>
  )
}

interface PendingProps {
  visit: AppointmentDto
  onFiche: () => void
  onLibre: () => void
  onDisregard?: () => void
}

function CompleterMenu({ visit, size, onFiche, onLibre, onDisregard }: PendingProps & { size: "line" | "tile" }) {
  const when = formatDateTime(visit.appointmentDateTime)
  const onTreatment = isTreatmentStepVisit(visit)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          className={cn(
            "shrink-0 gap-0.5 font-semibold coarse:h-11",
            size === "line" ? "h-6 px-2 text-xs" : "ms-auto h-8 px-3 text-xs",
          )}
          aria-label={`Compléter la séance du ${when}`}
        >
          Compléter
          <ChevronDown className="size-3" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onSelect={onFiche} className="gap-2 text-zone-clinical coarse:py-3">
          <ClipboardList className="size-4" aria-hidden="true" />
          Remplir la fiche de soins
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={onLibre}
          disabled={onTreatment}
          className="gap-2 text-teal-800 coarse:py-3 dark:text-teal-200"
        >
          <NotebookPen className="size-4" aria-hidden="true" />
          {onTreatment ? (
            <span className="flex flex-col">
              Saisie libre
              <span className="text-xs text-muted-foreground">Séance d&apos;un traitement : fiche de soins</span>
            </span>
          ) : (
            "Saisie libre"
          )}
        </DropdownMenuItem>
        {onDisregard && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onDisregard} className="text-muted-foreground coarse:py-3">
              Retirer de la liste…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function PendingLine(props: PendingProps) {
  const when = formatDateTime(props.visit.appointmentDateTime)
  return (
    <li className="flex min-h-8 items-center gap-2 rounded-md bg-warning-wash/70 px-2 coarse:min-h-11">
      <span className="size-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate text-xs">
        <span className="me-1.5 tabular-nums text-warning-ink">{when.slice(0, 5)}</span>
        <span className="font-medium">{appointmentActsSummary(props.visit) || "Séance"}</span>
        <span className="ms-1.5 text-warning-ink">· sans fiche</span>
      </p>
      <CompleterMenu {...props} size="line" />
    </li>
  )
}

function PendingTile(props: PendingProps) {
  const day = localDayIso(props.visit.appointmentDateTime)
  const when = formatDateTime(props.visit.appointmentDateTime)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-warning/20 bg-card p-2">
      <span className="flex size-11 shrink-0 flex-col items-center justify-center rounded-lg bg-warning-wash leading-none text-warning-ink">
        <span className="text-base font-bold tabular-nums">{day.slice(8, 10)}</span>
        <span className="mt-0.5 text-2xs font-medium">{shortMonth(day)}</span>
      </span>
      <span className="flex min-w-0 flex-[1_1_10rem] flex-col">
        <span className="line-clamp-2 text-sm font-semibold">{appointmentActsSummary(props.visit) || "Séance"}</span>
        <span className="text-xs text-muted-foreground">
          {when.slice(-5)} · {daysAgo(day)}
          {props.visit.doctorName ? ` · ${props.visit.doctorName}` : ""}
        </span>
      </span>
      <CompleterMenu {...props} size="tile" />
    </li>
  )
}

function recordFacts(record: DentalRecordDto, note: BilledNoteFigures | null | undefined) {
  const libre = record.kind === "Libre"
  const { paid, reste } = seancePaid(record, note)
  return {
    libre,
    paid,
    reste: reste ?? 0,
    date: formatDate(record.interventionDate),
    title: libre ? libreNoteLine(record) || "Saisie libre" : recordTitle(record),
    Icon: libre ? NotebookPen : ClipboardList,
  }
}

interface RecordProps {
  record: DentalRecordDto
  note: BilledNoteFigures | null | undefined
  onOpen: () => void
}

function RecordLine({ record, note, onOpen }: RecordProps) {
  const { libre, paid, reste, date, title, Icon } = recordFacts(record, note)
  const shortDate = date.endsWith(String(new Date().getFullYear())) ? date.slice(0, 5) : date
  return (
    <li className="flex min-h-8 items-center gap-2 coarse:min-h-11">
      <span
        className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border", libre ? LIBRE_TINT : FICHE_TINT)}
        title={libre ? "Saisie libre" : "Fiche de soins"}
      >
        <Icon className="size-3.5" aria-hidden="true" />
      </span>
      <p className="min-w-0 flex-1 truncate text-xs" title={title}>
        <span className="me-1.5 tabular-nums text-muted-foreground">{shortDate}</span>
        <span className="font-medium">{title}</span>
      </p>
      {reste > 0 ? (
        <span className="shrink-0 rounded-full bg-warning-wash px-2 py-0.5 text-2xs font-semibold tabular-nums text-warning-ink">
          reste {formatDT(reste)}
        </span>
      ) : paid > 0 ? (
        <span className="shrink-0 rounded-full bg-success-wash px-2 py-0.5 text-2xs font-semibold tabular-nums text-success">
          payé {formatDT(paid)}
        </span>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-7 shrink-0 coarse:size-11"
        aria-label={`Modifier ${libre ? "la saisie libre" : "la fiche de soins"} du ${date}`}
        onClick={onOpen}
      >
        <Pencil className="size-3.5" aria-hidden="true" />
      </Button>
    </li>
  )
}

function MonthTimeline({
  records,
  noteFigures,
  onOpen,
}: {
  records: DentalRecordDto[]
  noteFigures: Map<string, BilledNoteFigures | null>
  onOpen: (record: DentalRecordDto) => void
}) {
  const months = useMemo(() => {
    const groups: { key: string; paid: number; records: DentalRecordDto[] }[] = []
    for (const record of records) {
      const key = localDayIso(record.interventionDate).slice(0, 7)
      let group = groups.find((g) => g.key === key)
      if (!group) {
        group = { key, paid: 0, records: [] }
        groups.push(group)
      }
      group.records.push(record)
      group.paid += seancePaid(record, noteFigures.get(record.id)).paid
    }
    return groups
  }, [records, noteFigures])

  return (
    <>
      {months.map((month) => (
        <section key={month.key} className="flex flex-col" aria-label={monthLabel(month.key)}>
          <div className="flex items-center gap-3 pb-2">
            <h3 className="text-sm font-semibold">{monthLabel(month.key)}</h3>
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
            {month.paid > 0 && (
              <span className="text-xs tabular-nums text-muted-foreground">payé {formatDT(month.paid)}</span>
            )}
          </div>
          <ul className="flex flex-col">
            {month.records.map((record) => (
              <TimelineEntry
                key={record.id}
                record={record}
                note={noteFigures.get(record.id)}
                onOpen={() => onOpen(record)}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

function TimelineEntry({ record, note, onOpen }: RecordProps) {
  const { libre, paid, reste, date, title, Icon } = recordFacts(record, note)
  const teeth = libre ? [] : (record.toothNumbers ?? [])
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[2.5rem_minmax(0,1fr)]">
      <div className="relative flex justify-center" aria-hidden="true">
        <span className="absolute inset-y-0 w-0.5 bg-border" />
        <span
          className={cn(
            "relative mt-3 flex size-8 items-center justify-center rounded-full border ring-4 ring-card",
            libre ? LIBRE_TINT : FICHE_TINT,
          )}
        >
          <Icon className="size-4" />
        </span>
      </div>
      <div className="my-1 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card p-3">
        <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "shrink-0 rounded-md border px-2 py-0.5 text-xs font-semibold",
                libre ? LIBRE_TINT : FICHE_TINT,
              )}
            >
              {libre ? "Saisie libre" : "Fiche"}
            </span>
            <span className="truncate text-sm font-semibold" title={title}>
              {title}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className="tabular-nums">{date}</span>
            {teeth.slice(0, 8).map((tooth) => (
              <span key={tooth} className="rounded-md bg-muted px-1.5 py-px font-medium tabular-nums text-foreground">
                {tooth}
              </span>
            ))}
            {teeth.length > 8 && <span>+{teeth.length - 8}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {paid > 0 ? (
            <span className="rounded-full bg-success-wash px-2.5 py-1 text-xs font-semibold tabular-nums text-success">
              payé {formatDT(paid)}
            </span>
          ) : (
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
              rien payé
            </span>
          )}
          {reste > 0 && (
            <span className="rounded-full bg-warning-wash px-2.5 py-1 text-xs font-semibold tabular-nums text-warning-ink">
              reste {formatDT(reste)}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 px-3 text-xs coarse:h-11"
            aria-label={`Modifier ${libre ? "la saisie libre" : "la fiche de soins"} du ${date}`}
            onClick={onOpen}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
            Modifier
          </Button>
        </div>
      </div>
    </li>
  )
}
