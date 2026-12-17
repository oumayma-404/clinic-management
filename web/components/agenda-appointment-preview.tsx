"use client"

import { format } from "date-fns"

import { Badge } from "@/components/ui/badge"
import {
  appointmentStatusBadgeClass,
  appointmentStatusLabel,
  isBusySlot,
  isPlanSeance,
  normalizeStatus,
} from "@/components/appointment-labels"
import type { AppointmentDto } from "@/lib/api/types"
import { cn, parseDurationToMinutes } from "@/lib/utils"
import { boardPresenceWord } from "@/lib/waiting-room"

/**
 * What the agenda's hover card says about one visit (`features/agenda-overlap-readability` D9) — the whole of what a
 * narrow or cascaded block has had to drop: every act, the full name, the end time.
 *
 * ⚠️ **Information only, no buttons.** A control inside a hover card fights the block's drag gesture, and the block
 * already carries « ⋯ » and the arrival bell. A tap or a click still opens the RDV window, so nothing here is the
 * only place a fact appears (§ 9.2).
 */
export function AgendaAppointmentPreview({
  appointment,
  doctorName,
}: {
  appointment: AppointmentDto
  /** The dentist's name when the agenda names dentists — the calendar's own `blockDoctorName`, never re-derived. */
  doctorName: string | null
}) {
  const start = new Date(appointment.appointmentDateTime)
  const minutes = parseDurationToMinutes(appointment.duration)
  const end = new Date(start.getTime() + minutes * 60_000)
  const plannedStart = appointment.waitingRoom?.plannedStartUtc ? new Date(appointment.waitingRoom.plannedStartUtc) : null
  const presence = boardPresenceWord(appointment.waitingRoom)
  const late = appointment.lateArrivalMinutes ?? 0
  // On a finished visit the acts are the ones BOOKED; its fiche may record others (the block's « prévu : »).
  const booked = normalizeStatus(appointment.status) === "Completed"
  const acts = [
    ...new Set(
      (appointment.procedures ?? [])
        .slice()
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
        .map((p) => p.name?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  ]
  if (acts.length === 0 && appointment.procedureTypeName?.trim()) acts.push(appointment.procedureTypeName.trim())

  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm">
      <div className="min-w-0">
        <p className="break-words font-semibold leading-snug">
          {isBusySlot(appointment) ? "Créneau occupé" : appointment.patientName}
        </p>
        <p className="text-xs tabular-nums text-muted-foreground">
          {format(start, "HH:mm")} – {format(end, "HH:mm")} · {minutes} min
          {plannedStart && ` · prévu ${format(plannedStart, "HH:mm")}`}
        </p>
      </div>

      {acts.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-xs">
          {acts.map((act) => (
            <li key={act} className="break-words">
              {booked ? `Prévu : ${act}` : act}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary" className={cn("border-0 text-2xs", appointmentStatusBadgeClass(appointment.status))}>
          {appointmentStatusLabel(appointment.status)}
        </Badge>
        {presence && (
          <Badge variant="outline" className="text-2xs">
            {presence}
          </Badge>
        )}
        {isPlanSeance(appointment) && (
          <Badge variant="outline" className="text-2xs">
            devis
          </Badge>
        )}
        {late > 0 && (
          <Badge variant="secondary" className="border-0 bg-warning-wash text-2xs text-warning-ink tabular-nums">
            +{late} min de retard
          </Badge>
        )}
      </div>

      {doctorName && <p className="text-xs text-muted-foreground">avec {doctorName}</p>}

      {appointment.notes && (
        <p className="line-clamp-3 break-words text-xs text-muted-foreground">{appointment.notes}</p>
      )}
    </div>
  )
}
