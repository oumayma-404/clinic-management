"use client"

import { useState, type ReactNode } from "react"
import { addDays, format, parseISO, startOfDay } from "date-fns"
import { fr } from "date-fns/locale"
import { CalendarIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { FreeDayDto } from "@/lib/api/types"
import { todayLocalIso } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * A practitioner's free starts, day by day, from the server's free-slot read (the save's own rules, so a listed time
 * is accepted without an override). Moved out of « Reporter » so the booking dialog asks the same question the same
 * way (`lab-order-fitting-booking`); each host keeps its own typed-time path.
 */

/** Day chips before the calendar button. */
const DAY_CHIPS = 5

/** A free start from this time on is listed under « Après-midi ». */
const AFTERNOON_FROM = "13:00"

export const isoDay = (day: Date) => format(day, "yyyy-MM-dd")

function dayChipLabel(iso: string): string {
  if (iso === todayLocalIso()) return "Aujourd'hui"
  if (iso === isoDay(addDays(startOfDay(new Date()), 1))) return "Demain"
  const text = format(parseISO(iso), "EEE d", { locale: fr })
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export const dayLongLabel = (iso: string) => format(parseISO(iso), "EEEE d MMMM", { locale: fr })

/** What a day chip says under its date. */
function dayCount(day: FreeDayDto): string {
  if (day.state === "Open") return day.starts.length === 1 ? "1 libre" : `${day.starts.length} libres`
  if (day.state === "Leave") return "Congé"
  if (day.state === "Full") return "Complet"
  return "Fermé"
}

/** Why the chosen day offers no time — the server's own state, in words. */
function noTimeSentence(state: FreeDayDto["state"]): string {
  if (state === "Leave") return "Le praticien est en congé ce jour-là."
  if (state === "Full") return "Aucune heure libre ce jour-là."
  return "Le cabinet est fermé ce jour-là."
}

/** No hours configured anywhere: there is no list to offer, only a typed time. */
export const hasNoHours = (days: FreeDayDto[] | null) => days?.some((d) => d.state === "Unrestricted") ?? false

/** The days worth a chip — a closed day says nothing a chip could act on. */
export const offeredFreeDays = (days: FreeDayDto[] | null) =>
  (days ?? []).filter((d) => d.state !== "Closed" && d.state !== "Unrestricted")

/** The day shown before anybody picks one: the first with a free time, else the first offered, else tomorrow. */
export const firstFreeDay = (offered: FreeDayDto[]) =>
  offered.find((d) => d.state === "Open")?.date ?? offered[0]?.date ?? isoDay(addDays(startOfDay(new Date()), 1))

/** « Jour » — five day chips (« Demain · 4 libres ») and a calendar for any other date. */
export function FreeDayPicker({
  days,
  loading,
  day,
  onPick,
  onWindowFrom,
  disabled,
  label = "Jour",
  calendar = true,
}: {
  days: FreeDayDto[] | null
  loading: boolean
  day: string
  onPick: (iso: string) => void
  /** A calendar pick outside the window read so far: the host reloads a window starting there. */
  onWindowFrom: (iso: string) => void
  disabled?: boolean
  label?: string
  /** False where the host already has a date field — two calendars for one date is one too many. */
  calendar?: boolean
}) {
  const [calendarOpen, setCalendarOpen] = useState(false)
  const chipDays = offeredFreeDays(days).slice(0, DAY_CHIPS)
  const dayIsChip = chipDays.some((d) => d.date === day)

  return (
    <div className="space-y-2">
      <Label className="text-sm">{label}</Label>
      {loading && !days ? (
        <div className="h-11 animate-pulse rounded-md bg-muted" aria-hidden="true" />
      ) : (
        <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1.5">
          {!hasNoHours(days) &&
            chipDays.map((d) => {
              const active = d.date === day
              return (
                <Button
                  key={d.date}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`${dayChipLabel(d.date)}, ${dayLongLabel(d.date)} · ${dayCount(d)}`}
                  variant={active ? "default" : "outline"}
                  size="sm"
                  className={cn(
                    "h-auto min-h-11 flex-col items-start gap-0 px-2.5 py-1 leading-tight",
                    !active && "bg-card",
                    !active && d.state !== "Open" && "text-muted-foreground",
                  )}
                  disabled={disabled}
                  onClick={() => onPick(d.date)}
                >
                  <span className="text-sm font-medium">{dayChipLabel(d.date)}</span>
                  <span className="text-2xs font-normal opacity-80">{dayCount(d)}</span>
                </Button>
              )
            })}
          {calendar && (
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen} modal>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant={!dayIsChip ? "default" : "outline"}
                size="sm"
                className={cn("min-h-11 px-2.5", dayIsChip && "bg-card")}
                disabled={disabled}
                aria-label="Choisir une autre date"
              >
                <CalendarIcon className="size-4" aria-hidden="true" />
                {!dayIsChip && format(parseISO(day), "dd/MM/yyyy")}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                selected={parseISO(day)}
                disabled={(candidate) => candidate < startOfDay(new Date())}
                onSelect={(picked) => {
                  if (picked) {
                    const iso = isoDay(picked)
                    if (!days?.some((d) => d.date === iso)) onWindowFrom(iso)
                    onPick(iso)
                  }
                  setCalendarOpen(false)
                }}
                initialFocus
              />
            </PopoverContent>
          </Popover>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * « Heures libres · jeudi 18 décembre » — the chosen day's starts, morning and afternoon apart, or why it has none.
 * `children` closes the block (« Reporter »'s « Autre heure… »).
 */
export function FreeDayTimes({
  days,
  loading,
  day,
  dayWasPicked,
  value,
  onPick,
  disabled,
  children,
}: {
  days: FreeDayDto[] | null
  loading: boolean
  day: string
  /** Whether somebody chose `day` — an unchosen empty window says « aucun jour ouvert », not « fermé ». */
  dayWasPicked: boolean
  value: string | null
  onPick: (time: string) => void
  disabled?: boolean
  children?: ReactNode
}) {
  const dayEntry = days?.find((d) => d.date === day) ?? null
  if (loading && !dayEntry) return <div className="h-24 animate-pulse rounded-md bg-muted" aria-hidden="true" />

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">Heures libres · {dayLongLabel(day)}</p>
      {dayEntry?.state === "Open" ? (
        <FreeTimes starts={dayEntry.starts} value={value} onPick={onPick} disabled={disabled ?? false} />
      ) : (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          {offeredFreeDays(days).length === 0 && !dayWasPicked
            ? "Aucun jour ouvert dans les deux semaines qui viennent."
            : noTimeSentence(dayEntry?.state ?? "Closed")}
        </p>
      )}
      {children}
    </div>
  )
}

/** The chosen day's free starts, morning and afternoon apart. */
function FreeTimes({
  starts,
  value,
  onPick,
  disabled,
}: {
  starts: string[]
  value: string | null
  onPick: (time: string) => void
  disabled: boolean
}) {
  const groups = [
    { label: "Matin", times: starts.filter((t) => t < AFTERNOON_FROM) },
    { label: "Après-midi", times: starts.filter((t) => t >= AFTERNOON_FROM) },
  ].filter((g) => g.times.length > 0)

  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <div key={group.label} className="space-y-1.5">
          <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">{group.label}</p>
          <div
            role="radiogroup"
            aria-label={`Heures libres, ${group.label.toLowerCase()}`}
            className="grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-1.5"
          >
            {group.times.map((t) => {
              const active = t === value
              return (
                <Button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  variant={active ? "default" : "outline"}
                  size="sm"
                  className={cn("h-9 px-0 tabular-nums coarse:h-11", !active && "bg-card")}
                  disabled={disabled}
                  onClick={() => onPick(t)}
                >
                  {t}
                </Button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
