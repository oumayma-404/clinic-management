"use client"

import { useId } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { EMPTY_ENDO_SESSION } from "@/lib/endo/tooth-endo"
import {
  ENDO_INCIDENTS,
  INTRACANAL_MEDICATIONS,
  IRRIGANTS,
  OBTURATION_TECHNIQUES,
  membersOf,
} from "@/lib/endo/endo-vocabulary"
import type { EndoSessionDto } from "@/lib/api/types"
import { EndoChip, EndoChipGroup } from "./endo-chip"

interface EndoSessionChipsProps {
  session: EndoSessionDto | null
  procedureName: string
  /** The next séance line; `obturationChosen` is true when this edit picked an obturation. */
  onChange: (session: EndoSessionDto, obturationChosen: boolean) => void
  disabled?: boolean
}

const toggle = <T,>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item]

/** What the séance did, for the whole act: digue, irrigation, médication, pansement, obturation, incidents. */
export function EndoSessionChips({ session, procedureName, onChange, disabled }: EndoSessionChipsProps) {
  const id = useId()
  const s = session ?? EMPTY_ENDO_SESSION
  const set = (patch: Partial<EndoSessionDto>) =>
    onChange({ ...s, ...patch }, patch.obturation != null && patch.obturation !== s.obturation)

  return (
    <div role="group" aria-label={`Séance d'endodontie — ${procedureName}`} className="grid gap-1.5">
      <EndoChipGroup label="Séance">
        <EndoChip on={s.rubberDam === true} onToggle={() => set({ rubberDam: s.rubberDam ? null : true })}
          disabled={disabled}>
          Digue
        </EndoChip>
        <EndoChip on={s.temporaryFilling === true}
          onToggle={() => set({ temporaryFilling: s.temporaryFilling ? null : true })} disabled={disabled}>
          Pansement provisoire
        </EndoChip>
      </EndoChipGroup>
      <EndoChipGroup label="Irrigation">
        {membersOf(IRRIGANTS).map((i) => (
          <EndoChip key={i} on={s.irrigants.includes(i)} onToggle={() => set({ irrigants: toggle(s.irrigants, i) })}
            disabled={disabled}>
            {IRRIGANTS[i]}
          </EndoChip>
        ))}
      </EndoChipGroup>
      <EndoChipGroup label="Médication">
        {membersOf(INTRACANAL_MEDICATIONS).map((m) => (
          <EndoChip key={m} on={s.medication === m}
            onToggle={() => set({ medication: s.medication === m ? null : m })} disabled={disabled}>
            {INTRACANAL_MEDICATIONS[m]}
          </EndoChip>
        ))}
      </EndoChipGroup>
      <EndoChipGroup label="Obturation">
        {membersOf(OBTURATION_TECHNIQUES).map((o) => (
          <EndoChip key={o} on={s.obturation === o}
            onToggle={() => set(s.obturation === o ? { obturation: null, sealer: null } : { obturation: o })} disabled={disabled}>
            {OBTURATION_TECHNIQUES[o]}
          </EndoChip>
        ))}
      </EndoChipGroup>
      {s.obturation && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Label htmlFor={`${id}-sealer`} className="text-xs font-normal text-muted-foreground">
            Ciment
          </Label>
          <Input
            id={`${id}-sealer`}
            value={s.sealer ?? ""}
            onChange={(e) => set({ sealer: e.target.value || null })}
            maxLength={60}
            placeholder="AH Plus, BioRoot…"
            disabled={disabled}
            className="h-9 min-w-0 flex-1 basis-40 md:h-8 md:text-sm"
          />
        </div>
      )}
      <EndoChipGroup label="Incidents">
        {membersOf(ENDO_INCIDENTS).map((i) => (
          <EndoChip key={i} on={s.incidents.includes(i)} onToggle={() => set({ incidents: toggle(s.incidents, i) })}
            disabled={disabled}>
            {ENDO_INCIDENTS[i]}
          </EndoChip>
        ))}
      </EndoChipGroup>
    </div>
  )
}
