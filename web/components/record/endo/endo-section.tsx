"use client"

import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import {
  carriesEndo,
  effectiveEndoBlocks,
  endoSessionOf,
  fillOpenCanals,
  isEndoAct,
  endoSeedSourceDate,
  nextStoredEndo,
  opensUnfinished,
  tidySession,
  type EndoSeedContext,
} from "@/lib/endo/tooth-endo"
import type { EndoToothDto, ProcedureTypeDto } from "@/lib/api/types"
import type { SessionAct } from "../use-session-acts"
import { EndoSessionChips } from "./endo-session-chips"
import { EndoToothBlock } from "./endo-tooth-block"

/** The seed context, plus whether the patient's earlier fiches could be read, and who hears of an edit. */
export type EndoSectionContext = EndoSeedContext & { failed?: boolean; retry?: () => void; onEdit?: () => void }

interface EndoSectionProps {
  act: SessionAct
  ctx: EndoSectionContext
  catalogue: readonly ProcedureTypeDto[]
  onPatch: (patch: Partial<SessionAct>) => void
  disabled?: boolean
}

/** The endodontic record of one act: a block per tooth, then what the séance did. */
export function EndoSection({ act, ctx, catalogue, onPatch: patchAct, disabled }: EndoSectionProps) {
  // Radix Select and chips fire no form `change`, so the fiche's dirty guard is told here.
  const onPatch = (patch: Partial<SessionAct>) => {
    ctx.onEdit?.()
    patchAct(patch)
  }
  const blocks = effectiveEndoBlocks(act, ctx, true)
  const session = endoSessionOf(act)
  const commit = (next: readonly EndoToothDto[], nextSession = session) =>
    onPatch({ endo: nextStoredEndo(act, next, nextSession) })

  const reading = ctx.records == null && !ctx.failed
  // A failed read seeds from no history: the tooth type's canals, typed in by hand.
  const historyless: EndoSeedContext = { ...ctx, records: [] }
  const unseeded = act.toothNumbers.length - blocks.length
  const missingTeeth = !act.endoSeeds && unseeded > 0 && !reading
  const seedWithoutHistory = act.endoSeeds && ctx.failed === true && ctx.records == null && unseeded > 0
  const removable = carriesEndo(act) && !isEndoAct({ ...act, endo: null }, catalogue)
  const actName = act.procedureName || "cet acte"

  const fillMissing = (from: EndoSeedContext) =>
    onPatch({
      endoSeeds: true,
      endo: nextStoredEndo(act, effectiveEndoBlocks({ ...act, endoSeeds: true }, from, true), session),
    })

  const remove = () => {
    const previous = act.endo
    onPatch({ endo: null })
    toast.success(`Endodontie retirée de ${actName}`, {
      action: { label: "Annuler", onClick: () => onPatch({ endo: previous }) },
    })
  }

  return (
    <section aria-label="Endodontie" className="@container grid min-w-0 gap-2.5 rounded-md border bg-muted/30 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Endodontie</h3>
        <div className="flex flex-wrap gap-1.5">
          {missingTeeth && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              className="coarse:min-h-11"
              onClick={() => fillMissing(ctx.failed && ctx.records == null ? historyless : ctx)}
            >
              Renseigner les canaux
            </Button>
          )}
          {seedWithoutHistory && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              className="coarse:min-h-11"
              onClick={() => fillMissing(historyless)}
            >
              Renseigner sans l&apos;historique
            </Button>
          )}
          {removable && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="text-muted-foreground hover:text-destructive coarse:min-h-11"
              onClick={remove}
              aria-label={`Retirer l'endodontie de ${actName}`}
            >
              Retirer
            </Button>
          )}
        </div>
      </div>

      {ctx.failed && (
        <LoadFailureNotice
          variant="inline"
          message="Les séances précédentes n'ont pas pu être lues."
          onRetry={ctx.retry}
        />
      )}

      {reading && act.endoSeeds && unseeded > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          Lecture des séances précédentes…
        </p>
      )}

      {act.toothNumbers.length === 0 && (
        <p className="text-xs text-muted-foreground">Choisissez la dent pour noter ses canaux.</p>
      )}

      {blocks.map((block) => (
        <EndoToothBlock
          key={block.tooth}
          block={block}
          seededFrom={endoSeedSourceDate(block.tooth, act, ctx)}
          unfinished={opensUnfinished(act, ctx)}
          onChange={(b) => commit(blocks.map((x) => (x.tooth === b.tooth ? b : x)))}
          disabled={disabled}
        />
      ))}

      <div className="grid gap-1.5">
        <h4 className="text-xs font-semibold text-muted-foreground">Cette séance</h4>
        <EndoSessionChips
          session={session}
          procedureName={actName}
          onChange={(next, obturationChosen) =>
            commit(obturationChosen ? fillOpenCanals(blocks) : blocks, tidySession(next))
          }
          disabled={disabled}
        />
      </div>
    </section>
  )
}
