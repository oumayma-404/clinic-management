"use client"

import { useState } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { formatMm, parseMm, parseWhole } from "@/lib/endo/mm"
import { ENDO_CANAL_STATES, membersOf, type EndoCanalState } from "@/lib/endo/endo-vocabulary"
import type { EndoCanalDto, EndoNumberField } from "@/lib/api/types"

/* One grid for the row (≥ @2xl of the section) and the card (below it): same tree, so crossing the hinge keeps focus. */
const ROW_GRID =
  "grid grid-cols-6 gap-2 @2xl:grid-cols-[3.5rem_4rem_minmax(0,1fr)_3.25rem_3rem_3.25rem_8rem_2.75rem] @2xl:items-center @2xl:gap-1.5"

const FIELD = "h-9 px-2 text-base tabular-nums md:h-8 md:text-sm"

/** The column names above the rows — only where the rows are a table. */
export function EndoCanalHeader() {
  return (
    <div
      aria-hidden="true"
      className={cn(ROW_GRID, "hidden px-0.5 text-2xs font-medium text-muted-foreground @2xl:grid")}
    >
      <span>Canal</span>
      <span>LT (mm)</span>
      <span>Référence</span>
      <span>Lime</span>
      <span>Conic. %</span>
      <span>Cône</span>
      <span>État</span>
      <span />
    </div>
  )
}

/** A label shown on the card form only; the field's own `aria-label` names canal and tooth. */
function CardLabel({ children }: { children: string }) {
  return (
    <span aria-hidden="true" className="text-2xs text-muted-foreground @2xl:hidden">
      {children}
    </span>
  )
}

interface DraftNumberProps {
  value: number | null | undefined
  unreadable: string | undefined
  format: (value: number) => string
  onType: (text: string) => void
  label: string
  decimal?: boolean
  disabled?: boolean
}

/** A number typed as text: « 20, » stays while typing, and an unreadable entry stays on screen in red until fixed. */
function DraftNumber({ value, unreadable, format, onType, label, decimal, disabled }: DraftNumberProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? unreadable ?? (value == null ? "" : format(value))
  return (
    <Input
      value={shown}
      inputMode={decimal ? "decimal" : "numeric"}
      onChange={(e) => {
        setDraft(e.target.value)
        onType(e.target.value)
      }}
      onBlur={() => setDraft(null)}
      aria-label={label}
      aria-invalid={unreadable != null || undefined}
      disabled={disabled}
      className={cn(FIELD, unreadable != null && "border-destructive")}
    />
  )
}

interface EndoCanalRowProps {
  tooth: number
  canal: EndoCanalDto
  onChange: (canal: EndoCanalDto) => void
  onRename: (name: string) => void
  onRemove: () => void
  duplicateMessageId?: string
  disabled?: boolean
}

/** One canal: name, working length, reference point, master file, taper, master cone, state. */
export function EndoCanalRow({ tooth, canal, onChange, onRename, onRemove, duplicateMessageId, disabled }: EndoCanalRowProps) {
  const name = canal.name.trim() || "sans nom"
  const of = `canal ${name}, dent ${tooth}`
  const set = (patch: Partial<EndoCanalDto>) => onChange({ ...canal, ...patch })
  const nameInvalid = canal.name.trim() === "" || duplicateMessageId != null

  const typeNumber = (field: EndoNumberField, parse: (raw: string) => number | null) => (text: string) => {
    const trimmed = text.trim()
    const parsed = trimmed === "" ? null : parse(trimmed)
    const { [field]: _dropped, ...rest } = canal.unreadable ?? {}
    if (trimmed !== "" && parsed == null) {
      onChange({ ...canal, unreadable: { ...rest, [field]: text } })
      return
    }
    onChange({ ...canal, [field]: parsed, unreadable: Object.keys(rest).length > 0 ? rest : undefined })
  }

  return (
    <div
      role="group"
      aria-label={`Canal ${name}, dent ${tooth}`}
      className={cn(ROW_GRID, "rounded-md border bg-card p-2 @2xl:rounded-none @2xl:border-0 @2xl:bg-transparent @2xl:p-0")}
    >
      <div className="col-span-3 grid gap-0.5 @2xl:col-span-1">
        <CardLabel>Canal</CardLabel>
        <Input
          value={canal.name}
          onChange={(e) => onRename(e.target.value)}
          aria-label={`Nom du ${of}`}
          aria-invalid={nameInvalid || undefined}
          aria-describedby={duplicateMessageId}
          maxLength={6}
          disabled={disabled}
          className={cn(FIELD, "font-semibold", nameInvalid && "border-destructive")}
        />
      </div>
      <div className="col-span-3 grid gap-0.5 @2xl:col-span-1">
        <CardLabel>LT (mm)</CardLabel>
        <DraftNumber
          value={canal.workingLengthMm}
          unreadable={canal.unreadable?.workingLengthMm}
          format={formatMm}
          onType={typeNumber("workingLengthMm", parseMm)}
          label={`Longueur de travail ${of}`}
          decimal
          disabled={disabled}
        />
      </div>
      <div className="col-span-6 grid gap-0.5 @2xl:col-span-1">
        <CardLabel>Référence</CardLabel>
        <Input
          value={canal.referencePoint ?? ""}
          onChange={(e) => set({ referencePoint: e.target.value || null })}
          aria-label={`Point de référence ${of}`}
          maxLength={40}
          disabled={disabled}
          className={cn(FIELD, "min-w-0")}
        />
      </div>
      <div className="col-span-2 grid gap-0.5 @2xl:col-span-1">
        <CardLabel>Lime (ISO)</CardLabel>
        <DraftNumber
          value={canal.masterFileIso}
          unreadable={canal.unreadable?.masterFileIso}
          format={String}
          onType={typeNumber("masterFileIso", parseWhole)}
          label={`Lime finale (ISO) ${of}`}
          disabled={disabled}
        />
      </div>
      <div className="col-span-2 grid gap-0.5 @2xl:col-span-1">
        <CardLabel>Conic. %</CardLabel>
        <DraftNumber
          value={canal.taperPercent}
          unreadable={canal.unreadable?.taperPercent}
          format={String}
          onType={typeNumber("taperPercent", parseWhole)}
          label={`Conicité (%) ${of}`}
          disabled={disabled}
        />
      </div>
      <div className="col-span-2 grid gap-0.5 @2xl:col-span-1">
        <CardLabel>Cône (ISO)</CardLabel>
        <DraftNumber
          value={canal.masterConeIso}
          unreadable={canal.unreadable?.masterConeIso}
          format={String}
          onType={typeNumber("masterConeIso", parseWhole)}
          label={`Cône (ISO) ${of}`}
          disabled={disabled}
        />
      </div>
      <div className="col-span-4 grid gap-0.5 @2xl:col-span-1">
        <CardLabel>État</CardLabel>
        <Select
          value={canal.state}
          onValueChange={(state) => set({ state: state as EndoCanalState })}
          disabled={disabled}
        >
          <SelectTrigger className="h-9 w-full px-2 md:h-8 md:text-xs" aria-label={`État du ${of}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {membersOf(ENDO_CANAL_STATES).map((state) => (
              <SelectItem key={state} value={state}>
                {ENDO_CANAL_STATES[state]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="col-span-2 flex items-end justify-end @2xl:col-span-1 @2xl:justify-center">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Retirer le ${of}`}
          className="size-9 text-muted-foreground hover:text-destructive coarse:size-11"
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
