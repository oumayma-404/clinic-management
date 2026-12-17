"use client"

import { addMonths, format, parseISO } from "date-fns"
import { fr } from "date-fns/locale"
import { CalendarPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/format"
import { formatMm } from "@/lib/endo/mm"
import { APICAL_DIAGNOSES, ENDO_CANAL_STATES, PULP_DIAGNOSES } from "@/lib/endo/endo-vocabulary"
import type { ToothEndoHistory } from "@/lib/endo/tooth-endo"
import type { EndoCanalDto } from "@/lib/api/types"

interface OdontogramEndoPanelProps {
  history: ToothEndoHistory
  patientId: string
  /** Leaves through the host sheet's own close, so a typed note is confirmed before it is lost. */
  onNavigate: (href: string) => void
}

const CONTROL_AFTER_MONTHS = 6

function controlMonth(closedOn: string): string | null {
  try {
    return format(addMonths(parseISO(closedOn), CONTROL_AFTER_MONTHS), "MMMM yyyy", { locale: fr })
  } catch {
    return null
  }
}

function canalLine(canal: EndoCanalDto): string {
  const parts: string[] = []
  if (canal.workingLengthMm != null) {
    parts.push(`LT ${formatMm(canal.workingLengthMm)} mm${canal.referencePoint ? ` (${canal.referencePoint})` : ""}`)
  }
  if (canal.masterFileIso != null) {
    parts.push(`lime ${canal.masterFileIso}${canal.taperPercent != null ? `/${canal.taperPercent} %` : ""}`)
  }
  if (canal.masterConeIso != null) parts.push(`cône ${canal.masterConeIso}`)
  parts.push(ENDO_CANAL_STATES[canal.state].toLowerCase())
  return parts.join(" · ")
}

/** The « Endodontie » block of a tooth's sheet: where the canal treatment stands, canal by canal. */
export function OdontogramEndoPanel({ history, patientId, onNavigate }: OdontogramEndoPanelProps) {
  const seanceCount = history.seances.length
  const control = history.status === "bouche" && history.closedOn ? controlMonth(history.closedOn) : null
  const diagnosis = [
    history.diagnosis?.pulp ? PULP_DIAGNOSES[history.diagnosis.pulp] : null,
    history.diagnosis?.apical ? APICAL_DIAGNOSES[history.diagnosis.apical] : null,
  ].filter(Boolean).join(" · ")

  return (
    <section aria-label="Endodontie" className="grid min-w-0 gap-2.5 rounded-md border bg-muted/30 p-3 text-sm">
      <div className="grid gap-0.5">
        <h3 className="font-medium">Endodontie</h3>
        <p className="text-muted-foreground">
          {history.status === "bouche" && history.closedOn
            ? `Bouché le ${formatDate(history.closedOn)} · ${seanceCount} séance${seanceCount > 1 ? "s" : ""}`
            : history.status === "en-cours"
              ? `En cours${history.medication ? ` · ${history.medication.label} depuis le ${formatDate(history.medication.since)}` : ""}`
              : `${seanceCount} séance${seanceCount > 1 ? "s" : ""} notée${seanceCount > 1 ? "s" : ""}`}
        </p>
        {diagnosis && <p>{diagnosis}</p>}
      </div>

      {history.canals.length > 0 && (
        <ul aria-label="Canaux" className="grid gap-1">
          {history.canals.map((canal) => (
            <li key={canal.name} className="flex min-w-0 flex-wrap gap-x-2">
              <span className="font-medium">{canal.name}</span>
              <span className="min-w-0 text-muted-foreground">{canalLine(canal)}</span>
            </li>
          ))}
        </ul>
      )}

      <ul aria-label="Séances" className="grid gap-1 border-t pt-2">
        {history.seances.map((seance, index) => (
          <li key={`${seance.recordId}-${seance.procedureName}-${index}`} className="flex min-w-0 flex-wrap gap-x-2">
            <span className="whitespace-nowrap font-medium">{formatDate(seance.date)}</span>
            <span className="min-w-0 text-muted-foreground">{seance.summary}</span>
          </li>
        ))}
      </ul>

      {control && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <p>Radio de contrôle à 6 mois : {control}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="coarse:min-h-11"
            onClick={() => onNavigate(`/appointments?patientId=${encodeURIComponent(patientId)}`)}
          >
            <CalendarPlus className="size-4" aria-hidden />
            Planifier
          </Button>
        </div>
      )}
    </section>
  )
}
