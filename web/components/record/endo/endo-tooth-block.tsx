"use client"

import { useId } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { formatDate, quoteFr } from "@/lib/format"
import { suggestedExtraCanals } from "@/lib/endo/default-canals"
import { addedCanal, canalRowKey, duplicateCanalIndexes, renameCanal, withoutCanal } from "@/lib/endo/tooth-endo"
import {
  APICAL_DIAGNOSES,
  COLD_RESPONSES,
  PULP_DIAGNOSES,
  membersOf,
  type ApicalDiagnosis,
  type PulpDiagnosis,
} from "@/lib/endo/endo-vocabulary"
import type { EndoCanalDto, EndoTestsDto, EndoToothDto } from "@/lib/api/types"
import { EndoCanalHeader, EndoCanalRow } from "./endo-canal-row"
import { EndoChip, EndoChipGroup } from "./endo-chip"

// Radix Select forbids an empty-string item value.
const NONE = "__none__"
// A long diagnosis wraps inside its trigger instead of truncating.
const WRAPPING_TRIGGER =
  "w-full min-h-9 py-1.5 text-start whitespace-normal data-[size=default]:h-auto md:min-h-8 *:data-[slot=select-value]:whitespace-normal"
// Mirrors EndoRules.MaxCanalsPerTooth.
const MAX_CANALS = 6

interface EndoToothBlockProps {
  block: EndoToothDto
  /** The date of the séance this block was carried from, when it was. */
  seededFrom: string | null
  unfinished: boolean
  onChange: (block: EndoToothDto) => void
  disabled?: boolean
}

/** One tooth's endodontic record: diagnosis, tests, canals. */
export function EndoToothBlock({ block, seededFrom, unfinished, onChange, disabled }: EndoToothBlockProps) {
  const id = useId()
  const { tooth } = block
  const set = (patch: Partial<EndoToothDto>) => onChange({ ...block, ...patch })

  const tests: EndoTestsDto = block.tests ?? { cold: null, percussion: null, palpation: null }
  const setTests = (patch: Partial<EndoTestsDto>) => {
    const next = { ...tests, ...patch }
    set({ tests: next.cold == null && next.percussion == null && next.palpation == null ? null : next })
  }

  const setCanal = (index: number, canal: EndoCanalDto) =>
    set({ canals: block.canals.map((c, i) => (i === index ? canal : c)) })
  const removeCanal = (index: number) => set({ canals: withoutCanal(block.canals, index) })
  const addCanal = (name: string) => set({ canals: [...block.canals, addedCanal(tooth, name, unfinished)] })
  const duplicates = duplicateCanalIndexes(block.canals)
  const duplicateNames = [...new Set([...duplicates].map((i) => block.canals[i].name.trim()))]

  const taken = new Set(block.canals.map((c) => c.name.trim().toUpperCase()))
  const extras = suggestedExtraCanals(tooth).filter((n) => !taken.has(n))
  const full = block.canals.length >= MAX_CANALS

  const yesNo = (value: boolean | null | undefined, onPick: (v: boolean | null) => void, what: string) => (
    <>
      <EndoChip on={value === true} onToggle={() => onPick(value === true ? null : true)} disabled={disabled}
        label={`${what} positive, dent ${tooth}`}>
        Positive
      </EndoChip>
      <EndoChip on={value === false} onToggle={() => onPick(value === false ? null : false)} disabled={disabled}
        label={`${what} négative, dent ${tooth}`}>
        Négative
      </EndoChip>
    </>
  )

  return (
    <section aria-label={`Endodontie, dent ${tooth}`} className="grid gap-3 rounded-md border bg-card/60 p-2.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h4 className="text-sm font-semibold">Dent {tooth}</h4>
        {seededFrom && (
          <span className="text-xs text-muted-foreground">Repris de la séance du {formatDate(seededFrom)}</span>
        )}
      </div>

      <div className="grid gap-2 @lg:grid-cols-2">
        <div className="grid min-w-0 gap-1">
          <Label htmlFor={`${id}-pulp`} className="text-xs text-muted-foreground">
            Nerf (pulpe)<span className="sr-only">, dent {tooth}</span>
          </Label>
          <Select
            value={block.pulp ?? NONE}
            onValueChange={(v) => set({ pulp: v === NONE ? null : (v as PulpDiagnosis) })}
            disabled={disabled}
          >
            <SelectTrigger id={`${id}-pulp`} className={WRAPPING_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Non renseigné</SelectItem>
              {membersOf(PULP_DIAGNOSES).map((d) => (
                <SelectItem key={d} value={d}>
                  {PULP_DIAGNOSES[d]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid min-w-0 gap-1">
          <Label htmlFor={`${id}-apical`} className="text-xs text-muted-foreground">
            Bout de la racine<span className="sr-only">, dent {tooth}</span>
          </Label>
          <Select
            value={block.apical ?? NONE}
            onValueChange={(v) => set({ apical: v === NONE ? null : (v as ApicalDiagnosis) })}
            disabled={disabled}
          >
            <SelectTrigger id={`${id}-apical`} className={WRAPPING_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Non renseigné</SelectItem>
              {membersOf(APICAL_DIAGNOSES).map((d) => (
                <SelectItem key={d} value={d}>
                  {APICAL_DIAGNOSES[d]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-1.5">
        <EndoChipGroup label="Test au froid">
          {membersOf(COLD_RESPONSES).map((r) => (
            <EndoChip
              key={r}
              on={tests.cold === r}
              onToggle={() => setTests({ cold: tests.cold === r ? null : r })}
              disabled={disabled}
              label={`Test au froid : ${COLD_RESPONSES[r]}, dent ${tooth}`}
            >
              {COLD_RESPONSES[r]}
            </EndoChip>
          ))}
        </EndoChipGroup>
        <EndoChipGroup label="Percussion">
          {yesNo(tests.percussion, (percussion) => setTests({ percussion }), "Percussion")}
        </EndoChipGroup>
        <EndoChipGroup label="Palpation">
          {yesNo(tests.palpation, (palpation) => setTests({ palpation }), "Palpation")}
        </EndoChipGroup>
      </div>

      <div className="grid gap-1.5">
        <EndoCanalHeader />
        {block.canals.map((canal, index) => (
          <EndoCanalRow
            key={canalRowKey(canal, index)}
            tooth={tooth}
            canal={canal}
            onChange={(c) => setCanal(index, c)}
            onRename={(name) => setCanal(index, renameCanal(tooth, canal, name))}
            onRemove={() => removeCanal(index)}
            duplicateMessageId={duplicates.has(index) ? `${id}-duplicate` : undefined}
            disabled={disabled}
          />
        ))}
        {duplicateNames.length > 0 && (
          <p id={`${id}-duplicate`} className="text-xs text-destructive">
            {duplicateNames.map((n) => `Canal ${quoteFr(n)} en double`).join(" · ")} — nom déjà utilisé pour cette dent
          </p>
        )}
        {block.canals.length === 0 && (
          <p className="text-xs text-muted-foreground">Aucun canal pour cette dent.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => addCanal("")}
          disabled={disabled || full}
          className="coarse:min-h-11"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Ajouter un canal
        </Button>
        {!full &&
          extras.map((name) => (
            <EndoChip key={name} onToggle={() => addCanal(name)} disabled={disabled}
              label={`Ajouter le canal ${name}, dent ${tooth}`}>
              + {name}
            </EndoChip>
          ))}
        {full && <span className="text-xs text-muted-foreground">{MAX_CANALS} canaux au plus.</span>}
      </div>
    </section>
  )
}
