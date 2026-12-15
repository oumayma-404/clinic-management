"use client"

import { useId, useMemo, useState } from "react"
import { ChevronRight, History, NotebookPen, Plus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { appointmentActsSummary } from "@/components/appointment-labels"
import type { AppointmentDto, DentalRecordDto } from "@/lib/api/types"
import { libreNoteLine } from "@/lib/dental-records/libre"
import { seancePaid } from "@/lib/dental-records/seance-paid"
import type { BilledNoteFigures } from "@/lib/fiche-note-figures"
import { formatDT, formatDate, formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import { undocumentedVisits } from "@/lib/visits/undocumented-visits"

interface PatientHistoryProps {
  appointments: AppointmentDto[]
  records: DentalRecordDto[]
  /** A billed record's « Payé » / « Reste », read from its note (the page's `noteFiguresByRecordId`). */
  noteFigures: Map<string, BilledNoteFigures | null>
  /** The records read failed: the band says so instead of « Aucune séance ». */
  recordsFailed?: boolean
  onRetry?: () => void
  onAddFiche: () => void
  onAddLibre: () => void
  /** « Remplir la fiche » on a visit with nothing recorded. */
  onFicheForVisit: (appointmentId: string) => void
  /** « Saisie libre » on a visit with nothing recorded. */
  onLibreForVisit: (appointmentId: string) => void
  onOpenRecord: (record: DentalRecordDto) => void
}

/** Rows visible before the list scrolls, from `sm:` up. */
const VISIBLE_ROWS = 3
/** The same cap below `sm:` — this band sits above the odontogramme, and one row is the latest séance. */
const NARROW_VISIBLE_ROWS = 1
/** One row: `h-9`, grown to `h-11` on a finger (rows are a stack, so they grow rather than overlay). */
const ROW_PX = 36
const COARSE_ROW_PX = 44

/*
 * The caps are LITERAL classes (`max-h-[36px] sm:max-h-[108px] coarse:max-h-[44px] sm:coarse:max-h-[132px]`):
 * Tailwind cannot generate an interpolated one. This makes a change to a row height or a cap a build failure.
 */
if (
  NARROW_VISIBLE_ROWS * ROW_PX !== 36 ||
  VISIBLE_ROWS * ROW_PX !== 108 ||
  NARROW_VISIBLE_ROWS * COARSE_ROW_PX !== 44 ||
  VISIBLE_ROWS * COARSE_ROW_PX !== 132
) {
  throw new Error("Les hauteurs de l'historique ont changé — mettez à jour les classes max-h littérales.")
}

type HistoryRow =
  | { kind: "pending"; at: number; visit: AppointmentDto }
  | { kind: "record"; at: number; record: DentalRecordDto }

/**
 * « Historique » — every séance of this patient, newest first: the fiches, the saisies libres, and in amber the
 * past visits nothing has been recorded for yet, each with both ways to record it.
 *
 * It replaced « À compléter », which listed only the pending visits and vanished when there were none. The amber
 * rows keep that job; the count chip says how many are owed in every state, collapsed included.
 *
 * ⚠️ A visit is recorded when a record POINTS at it (`appointmentId`), whichever kind it is — never when its
 * status says « Terminé » (`undocumentedVisits`).
 */
export function PatientHistory({
  appointments,
  records,
  noteFigures,
  recordsFailed = false,
  onRetry,
  onAddFiche,
  onAddLibre,
  onFicheForVisit,
  onLibreForVisit,
  onOpenRecord,
}: PatientHistoryProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const panelId = useId()

  const pending = useMemo(() => undocumentedVisits(appointments, records, Date.now()), [appointments, records])
  const rows = useMemo<HistoryRow[]>(() => {
    const all: HistoryRow[] = [
      ...pending.map((visit) => ({ kind: "pending" as const, at: new Date(visit.appointmentDateTime).getTime(), visit })),
      ...records.map((record) => ({ kind: "record" as const, at: new Date(record.interventionDate).getTime(), record })),
    ]
    return all.sort((a, b) => b.at - a.at)
  }, [pending, records])

  const hasMoreThanFits = rows.length > VISIBLE_ROWS
  const hasMoreThanNarrowFits = rows.length > NARROW_VISIBLE_ROWS

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pe-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-controls={panelId}
          className="touch-target flex min-h-9 min-w-0 grow basis-64 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 pt-2 pb-1 text-start transition-colors duration-150 ease-out hover:bg-muted/60 motion-reduce:transition-none"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
              !collapsed && "rotate-90",
            )}
          />
          <History aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="text-2xs font-semibold uppercase tracking-wide text-foreground">Historique</h2>
          <Badge variant="secondary" className="h-5 px-1.5 text-xs font-normal tabular-nums">
            {records.length}
          </Badge>
          {pending.length > 0 && (
            <span className="shrink-0 rounded-full bg-warning-wash px-2 py-0.5 text-2xs font-medium text-warning-ink">
              {pending.length} à compléter
            </span>
          )}
        </button>
        <div className="flex shrink-0 gap-2 pb-1 ps-3 pt-2 sm:ps-0">
          <Button type="button" size="sm" variant="outline" className="h-8 gap-1 px-2 text-xs" onClick={onAddFiche}>
            <Plus className="size-3.5" aria-hidden="true" />
            Fiche de soins
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-8 gap-1 px-2 text-xs" onClick={onAddLibre}>
            <Plus className="size-3.5" aria-hidden="true" />
            Saisie libre
          </Button>
        </div>
      </div>

      <div
        id={panelId}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
          collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
        )}
      >
        <div className="overflow-hidden">
          {recordsFailed ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 px-3 pb-2 text-sm text-destructive">
              Les séances n&apos;ont pas pu être lues.
              {onRetry && (
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-sm" onClick={onRetry}>
                  Réessayer
                </Button>
              )}
            </p>
          ) : rows.length === 0 ? (
            <p className="px-3 pb-3 text-sm text-muted-foreground">Aucune séance enregistrée.</p>
          ) : (
            <>
              <div
                className={cn(
                  "px-3",
                  showAll ? "overflow-visible" : "overflow-y-auto",
                  !showAll && "max-h-[36px] sm:max-h-[108px] coarse:max-h-[44px] sm:coarse:max-h-[132px]",
                )}
              >
                <ul className="divide-y">
                  {rows.map((row) =>
                    row.kind === "pending" ? (
                      <PendingRow
                        key={`v-${row.visit.id}`}
                        visit={row.visit}
                        onFiche={() => onFicheForVisit(row.visit.id)}
                        onLibre={() => onLibreForVisit(row.visit.id)}
                      />
                    ) : (
                      <RecordRow
                        key={`r-${row.record.id}`}
                        record={row.record}
                        note={noteFigures.get(row.record.id)}
                        onOpen={() => onOpenRecord(row.record)}
                      />
                    ),
                  )}
                </ul>
              </div>
              {hasMoreThanNarrowFits ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => setShowAll((v) => !v)}
                  aria-expanded={showAll}
                  className={cn("mx-1 mb-2 mt-1 h-auto py-1 text-xs font-semibold", !hasMoreThanFits && "sm:hidden")}
                >
                  {showAll ? "Réduire la liste" : `Tout afficher (${rows.length})`}
                </Button>
              ) : (
                <div className="pb-2" />
              )}
              {hasMoreThanNarrowFits && !hasMoreThanFits && <div className="hidden pb-2 sm:block" />}
            </>
          )}
        </div>
      </div>
    </section>
  )
}

const ROW = "flex h-9 items-center gap-2 coarse:h-11"

function PendingRow({ visit, onFiche, onLibre }: { visit: AppointmentDto; onFiche: () => void; onLibre: () => void }) {
  const when = formatDateTime(visit.appointmentDateTime)
  // Below `sm:` the labels shorten so the date keeps its room; the full phrase stays the accessible name.
  return (
    <li className={cn(ROW, "-mx-3 bg-warning-wash/60 px-3")}>
      <p className="min-w-0 flex-1 truncate text-sm text-foreground">
        <span className="me-1.5 whitespace-nowrap text-xs tabular-nums text-warning-ink">{when}</span>
        {appointmentActsSummary(visit) || "Séance"}
      </p>
      <Button
        size="sm"
        variant="outline"
        className="h-7 shrink-0 bg-card px-2 text-xs"
        aria-label={`Remplir la fiche de la séance du ${when}`}
        onClick={onFiche}
      >
        <span className="sm:hidden">Fiche</span>
        <span className="hidden sm:inline">Remplir la fiche</span>
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-7 shrink-0 bg-card px-2 text-xs"
        aria-label={`Saisie libre pour la séance du ${when}`}
        onClick={onLibre}
      >
        <span className="sm:hidden">Libre</span>
        <span className="hidden sm:inline">Saisie libre</span>
      </Button>
    </li>
  )
}

function RecordRow({
  record,
  note,
  onOpen,
}: {
  record: DentalRecordDto
  note: BilledNoteFigures | null | undefined
  onOpen: () => void
}) {
  const libre = record.kind === "Libre"
  const { paid, reste } = seancePaid(record, note)
  const date = formatDate(record.interventionDate)
  const summary = libre ? libreNoteLine(record) : record.procedureType
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Ouvrir ${libre ? "la saisie libre" : "la fiche de soins"} du ${date}`}
        className={cn(ROW, "-mx-3 w-[calc(100%+1.5rem)] px-3 text-start hover:bg-muted/60")}
      >
        <p className="min-w-0 flex-1 truncate text-sm text-foreground">
          <span className="me-1.5 whitespace-nowrap text-xs tabular-nums text-muted-foreground">{date}</span>
          {libre && (
            <span className="me-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <NotebookPen className="size-3" aria-hidden="true" />
              Saisie libre
            </span>
          )}
          {summary}
        </p>
        {(paid > 0 || (reste ?? 0) > 0) && (
          <span className="flex shrink-0 flex-col items-end whitespace-nowrap text-xs leading-tight tabular-nums sm:flex-row sm:items-baseline sm:gap-1.5">
            {paid > 0 && <span className="text-foreground">{formatDT(paid)}</span>}
            {(reste ?? 0) > 0 && <span className="text-warning-ink">reste {formatDT(reste)}</span>}
          </span>
        )}
      </button>
    </li>
  )
}
