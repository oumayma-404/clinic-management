"use client"

import { useState, type CSSProperties, type ReactNode } from "react"

import { AGENDA_NO_DRAG_ATTR } from "@/components/agenda-grid-drag"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { AppointmentDto } from "@/lib/api/types"
import { cn } from "@/lib/utils"

/**
 * « +N » — the visits a crowded start could not paint (`features/agenda-overlap-readability` D4). The month view's
 * « +N » one surface over: nothing is hidden without a way in.
 *
 * ⚠️ A visit behind the chip cannot be DRAGGED from the grid. Its row opens the RDV window, whose date and time are
 * the route — the same argument as the « ⋯ » height gate on a short block.
 *
 * ⚠️ A real `<button>`, a sibling of the blocks, so it goes `pointer-events-none` during a drag like them: the drop
 * target is resolved with `elementFromPoint`, and a live chip would be a hole in the grid a drop cannot land on.
 */
export function AgendaOverflowChip({
  appointments,
  startLabel,
  style,
  dragActive,
  renderRow,
}: {
  /** The hidden visits, earliest first. */
  appointments: AppointmentDto[]
  /** « 09:00 » — the earliest hidden start, for the accessible name. */
  startLabel: string
  /** Position on the grid, as the blocks get theirs. */
  style: CSSProperties
  dragActive: boolean
  /** One visit as a row — the calendar's month chip, so a hidden visit reads exactly as it does in Mois. */
  renderRow: (appointment: AppointmentDto) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const count = appointments.length
  const label = `${count} ${count > 1 ? "autres rendez-vous" : "autre rendez-vous"} à ${startLabel}`

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          {...{ [AGENDA_NO_DRAG_ATTR]: "" }}
          aria-label={label}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "pointer-events-auto absolute z-20 flex items-center justify-center overflow-hidden rounded-full border border-border bg-card px-1 text-2xs font-semibold tabular-nums text-foreground shadow-sm",
            "transition-[box-shadow,transform] duration-[160ms] ease-snap hover:shadow-md active:scale-[0.97]",
            dragActive && "pointer-events-none",
          )}
          style={style}
        >
          +{count}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(16rem,calc(100vw-2rem))] p-2">
        <p className="px-1 pb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
        <ul className="flex flex-col gap-1">
          {appointments.map((appointment) => (
            // Capture, not bubble: the popover closes BEFORE the row opens the RDV window, or the window's focus
            // trap and the popover's outside-press would race for the same click.
            <li key={appointment.id} onClickCapture={() => setOpen(false)}>
              {renderRow(appointment)}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
