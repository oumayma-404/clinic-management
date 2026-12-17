"use client"

import { useEffect, useMemo, useState } from "react"
import { Check } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { initialsOf } from "@/components/ui/initials-avatar"
import { ApiError } from "@/lib/api/client"
import { AgendaColorCode, doctorsApi } from "@/lib/api/doctors"
import { procedureTypesApi } from "@/lib/api/procedure-types"
import { NO_DENTIST_HEX, safeHex, useAppointmentHue } from "@/lib/agenda/appointment-hue"
import { showErrorToast } from "@/lib/errors"
import { useDoctors } from "@/lib/hooks/use-doctors"
import { useSession } from "@/lib/auth/session"
import { runsTheClinic } from "@/lib/auth/can"
import { cn } from "@/lib/utils"

/** The fixed ink on a swatch — the fill is the same hex in both themes (see `doctor-chip.tsx`). */
const SWATCH_INK = "oklch(0.2 0.01 260)"

/** The agenda colours and their French names, read once per page load — both served, never mirrored here. */
let choicesRead: Promise<{ hex: string; name: string }[]> | null = null
function readChoices(): Promise<{ hex: string; name: string }[]> {
  // The names only label the swatches for a screen reader: unreadable, they fall back to « Couleur N ».
  choicesRead ??= Promise.all([doctorsApi.agendaColors(), procedureTypesApi.getColorPalette().catch(() => null)])
    .then(([hexes, families]) => {
      const names = new Map<string, string>()
      for (const family of families ?? []) for (const tone of family.colors) names.set(tone.hex.toUpperCase(), tone.label)
      return hexes.map((hex, i) => ({ hex: hex.toUpperCase(), name: names.get(hex.toUpperCase()) ?? `Couleur ${i + 1}` }))
    })
    .catch((err) => {
      choicesRead = null
      throw err
    })
  return choicesRead
}

interface AgendaColorFieldProps {
  doctorId: string
  /** HTML id prefix for the label. */
  fieldId: string
}

/**
 * « Couleur d'agenda » for one practitioner — only in a cabinet de groupe (2+ active dentists), where the agenda
 * paints each RDV in its dentist's colour. Saves at once through its own endpoint, never the roster's Edit/Save.
 */
export function AgendaColorField({ doctorId, fieldId }: AgendaColorFieldProps) {
  const { allDoctors, doctors, currentUserDoctor, refresh } = useDoctors()
  const { user } = useSession()
  // The server's rule (`SetDoctorAgendaColorCommand`): one's own record, or an account that runs the clinic.
  const canEdit = runsTheClinic(user?.role) || currentUserDoctor?.id === doctorId
  const hue = useAppointmentHue()
  const [open, setOpen] = useState(false)
  const [choices, setChoices] = useState<{ hex: string; name: string }[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)

  const doctor = allDoctors.find((d) => d.id === doctorId)
  const current = safeHex(doctor?.agendaColorHex) ?? NO_DENTIST_HEX
  const isAutomatic = doctor?.agendaColorIsAutomatic !== false

  // A colour an active colleague wears now — theirs by choice or by arrival — cannot be picked (the server's rule).
  const heldBy = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of doctors) {
      const hex = safeHex(d.agendaColorHex)
      if (d.id && d.id !== doctorId && hex) map.set(hex.toUpperCase(), d.name)
    }
    return map
  }, [doctors, doctorId])

  useEffect(() => {
    if (!open || choices) return
    let cancelled = false
    setFailed(false)
    readChoices()
      .then((list) => !cancelled && setChoices(list))
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [open, choices, attempt])

  if (!hue.byDentist || !doctor) return null

  const save = async (hex: string | null) => {
    if (saving) return
    setSaving(true)
    try {
      await doctorsApi.setAgendaColor(doctorId, hex)
      refresh()
      setOpen(false)
      toast.success(hex ? "Couleur d'agenda enregistrée." : "Couleur d'agenda remise en automatique.")
    } catch (err) {
      if (err instanceof ApiError && err.code === AgendaColorCode.Taken) {
        refresh()
        toast.error("Cette couleur vient d'être prise par un confrère. Choisissez-en une autre.")
      } else if (err instanceof ApiError && err.code === AgendaColorCode.OffPalette) {
        toast.error("Cette couleur n'est pas proposée pour l'agenda.")
      } else if (err instanceof ApiError && err.status === 0) {
        showErrorToast(err)
      } else {
        toast.error("La couleur d'agenda n'a pas pu être enregistrée.")
      }
    } finally {
      setSaving(false)
    }
  }

  const swatch = (
    <span
      aria-hidden="true"
      className="size-4 shrink-0 rounded-full ring-1 ring-foreground/15"
      style={{ backgroundColor: current }}
    />
  )

  return (
    <div className="space-y-1">
      <Label id={`${fieldId}-color-label`} className="text-xs">
        Couleur d&apos;agenda
      </Label>
      {canEdit ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-2 bg-card px-2 text-xs coarse:h-11"
              aria-labelledby={`${fieldId}-color-label`}
              aria-describedby={`${fieldId}-color-value`}
            >
              {swatch}
              <span id={`${fieldId}-color-value`}>{isAutomatic ? "Automatique" : "Choisie"}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[min(17rem,calc(100vw-2rem))] p-3">
            {failed ? (
              <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Les couleurs n&apos;ont pas pu être chargées.</span>
                <Button size="sm" variant="outline" onClick={() => setAttempt((a) => a + 1)}>
                  Réessayer
                </Button>
              </div>
            ) : !choices ? (
              <p role="status" className="text-sm text-muted-foreground">
                Chargement…
              </p>
            ) : (
              <div className="space-y-3">
                <div role="group" aria-label={`Couleur d'agenda de ${doctor.name}`} className="flex flex-wrap gap-2">
                  {choices.map((choice) => {
                    const holder = heldBy.get(choice.hex)
                    const selected = !isAutomatic && current.toUpperCase() === choice.hex
                    return (
                      <button
                        key={choice.hex}
                        type="button"
                        disabled={saving || Boolean(holder)}
                        aria-pressed={selected}
                        aria-label={holder ? `${choice.name}, prise par ${holder}` : choice.name}
                        onClick={() => void save(choice.hex)}
                        className={cn(
                          "grid size-9 place-items-center rounded-full text-2xs font-bold coarse:size-11",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
                          selected && "ring-2 ring-foreground ring-offset-2 ring-offset-popover",
                          holder && "cursor-not-allowed",
                        )}
                        style={{ backgroundColor: choice.hex, color: SWATCH_INK }}
                      >
                        {holder ? initialsOf(holder) : selected ? <Check className="size-4" aria-hidden="true" /> : null}
                      </button>
                    )
                  })}
                </div>
                <Button
                  type="button"
                  variant={isAutomatic ? "secondary" : "outline"}
                  size="sm"
                  className="w-full coarse:h-11"
                  disabled={saving || isAutomatic}
                  aria-pressed={isAutomatic}
                  onClick={() => void save(null)}
                >
                  Automatique
                </Button>
              </div>
            )}
          </PopoverContent>
        </Popover>
      ) : (
        <div className="flex h-7 items-center gap-2 text-sm" aria-labelledby={`${fieldId}-color-label`} role="group">
          {swatch}
          <span className="text-muted-foreground">{isAutomatic ? "Automatique" : "Choisie"}</span>
        </div>
      )}
    </div>
  )
}
