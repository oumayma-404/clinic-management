"use client"

import { useEffect, useMemo, useState } from "react"
import { ClipboardList } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import type { DentalRecordDto } from "@/lib/api/types"
import { recordTitle } from "@/lib/dental-records/libre"
import { formatDT, formatDateFr } from "@/lib/format"
import { cn } from "@/lib/utils"
import { ZONES, zoneChipClass } from "@/lib/zones"

import { type BulletinAct, seanceOnBulletin, sortRecordsOldestFirst } from "./bulletin-acts"

/**
 * « Pré-remplir depuis les soins » of the BS1 bulletin: the patient's séances, oldest first, ticked one by one.
 * Each séance carries its own date, so there is no « Du … Au … » to ask first (owner, 2026-12-09).
 * ⚠️ It reads nothing itself: the editor already holds the patient's fiches and their failure state.
 */
export interface BulletinSeancesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  records: DentalRecordDto[]
  failed: boolean
  onRetry: () => void
  /** The bulletin's lines now: a séance already on it is shown ticked and cannot be added twice. */
  existingActs: BulletinAct[]
  /** The ticked séances, oldest first. */
  onConfirm: (records: DentalRecordDto[]) => void
}

export function BulletinSeancesDialog({ open, onOpenChange, records, failed, onRetry, existingActs, onConfirm }: BulletinSeancesDialogProps) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const seances = useMemo(() => sortRecordsOldestFirst(records), [records])

  useEffect(() => {
    if (open) setPicked(new Set())
  }, [open])

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const onBulletin = (record: DentalRecordDto) => seanceOnBulletin(record, existingActs)
  const chosen = seances.filter((r) => picked.has(r.id) && !onBulletin(r))
  const actCount = chosen.reduce((n, r) => n + Math.max(1, r.acts?.length ?? 0), 0)

  const confirm = () => {
    onConfirm(chosen)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent mobile="sheet" className="md:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Choisir les séances</DialogTitle>
          <DialogDescription>Chaque acte d&apos;une séance cochée devient une ligne du bulletin, à sa date.</DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3">
          {failed ? (
            <LoadFailureNotice
              message="Les soins enregistrés de ce patient n'ont pas pu être lus."
              detail="Aucune séance n'est proposée tant que la lecture échoue — ce patient en a peut-être."
              onRetry={onRetry}
            />
          ) : seances.length === 0 ? (
            <EmptyState
              size="compact"
              icon={ClipboardList}
              chipClassName={zoneChipClass(ZONES.clinical)}
              title="Aucune séance enregistrée"
              description="Ce patient n'a encore aucune fiche de soins. Ajoutez les lignes à la main."
            />
          ) : (
            <ul className="divide-y rounded-md border bg-card">
              {seances.map((record) => {
                const inputId = `bulletin-seance-${record.id}`
                const acts = record.acts ?? []
                const names = acts.length > 0 ? acts.map((a) => a.procedureName).join(" · ") : recordTitle(record)
                const teeth = (record.toothNumbers ?? []).join(", ")
                const added = onBulletin(record)
                return (
                  <li key={record.id}>
                    {/* The whole row is the control; centred so the checkbox's 44 px overlay stays in its own row. */}
                    <label
                      htmlFor={inputId}
                      className={cn(
                        "flex min-h-11 items-center gap-3 px-3 py-2.5",
                        added ? "text-muted-foreground" : "cursor-pointer hover:bg-accent/40",
                      )}
                    >
                      <Checkbox
                        id={inputId}
                        className="shrink-0"
                        checked={added || picked.has(record.id)}
                        disabled={added}
                        onCheckedChange={(state) => toggle(record.id, state === true)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">
                          {record.interventionDate ? formatDateFr(record.interventionDate) : "Sans date"}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {names || "Acte sans nom"}
                          {teeth ? ` · dents ${teeth}` : ""}
                        </span>
                        {added && <span className="block text-xs font-medium">Déjà sur le bulletin</span>}
                      </span>
                      <span className="shrink-0 text-sm tabular-nums">{formatDT(record.cost ?? 0)}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </DialogBody>

        <DialogFooter className="sm:justify-between">
          <p className="me-auto text-sm text-muted-foreground" role="status">
            {chosen.length === 0
              ? "Aucune séance cochée."
              : `${chosen.length} séance${chosen.length > 1 ? "s" : ""} · ${actCount} ligne${actCount > 1 ? "s" : ""}`}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="coarse:h-11">
              Annuler
            </Button>
            <Button type="button" onClick={confirm} disabled={chosen.length === 0} className="coarse:h-11">
              Ajouter{chosen.length > 0 ? ` (${chosen.length})` : ""}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
