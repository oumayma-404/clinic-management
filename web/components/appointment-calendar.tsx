"use client"

import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { AppointmentQuickActions } from "@/components/appointment-quick-actions"
import { ArrivalBell } from "@/components/staff-chat/arrival-action"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { ExportButton } from "@/components/ui/export-button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Calendar,
  CalendarCheck,
  CalendarOff,
  CalendarPlus,
  CalendarX,
  Check,
  Clock,
  Timer,
  Filter,
  CloudOff,
  UploadCloud,
  Plus,
  UserX,
  MoreHorizontal,
  Unlink,
} from "lucide-react"
import { format, addDays, startOfWeek, endOfWeek, addWeeks, subWeeks, subDays, startOfDay, endOfDay, isToday, startOfMonth, endOfMonth, addMonths, subMonths, isSameMonth, isSameDay } from "date-fns"
import { AgendaPhoneHeader } from "@/components/agenda-phone-header"
import { fr } from "date-fns/locale"
import { useCallback, useMemo, useRef, useEffect, useState, type CSSProperties } from "react"
import { toast } from "sonner"
import { useAppointments } from "@/lib/hooks/use-appointments"
import { useUserStatus } from "@/lib/hooks/use-user-status"
import { googleCalendarApi } from "@/lib/api/google-calendar"
import { appointmentsApi } from "@/lib/api/appointments"
import { ApiError, ApiErrorCode } from "@/lib/api/client"
import { showErrorToast } from "@/lib/errors"
import { useConnectivity } from "@/lib/connectivity/connectivity"
import { useMediaQuery, COARSE_POINTER_QUERY } from "@/lib/hooks/use-media-query"
import {
  AGENDA_CELL_ATTR,
  AGENDA_NO_DRAG_ATTR,
  AGENDA_SNAP_MINUTES,
  useAgendaGridDrag,
  type AgendaCellTarget,
} from "@/components/agenda-grid-drag"
import { useSession } from "@/lib/auth/session"
import type { AppointmentDto } from "@/lib/api/types"
import { cn, parseDurationToMinutes } from "@/lib/utils"
import { boardPresenceWord, liveBlockMinutes } from "@/lib/waiting-room"
import type { DoctorDto } from "@/lib/api/clinics"
import { doctorsApi, type DoctorLeaveDto } from "@/lib/api/doctors"
import { useClinicLeaves } from "@/lib/hooks/use-doctor-leaves"
import { useDoctors } from "@/lib/hooks/use-doctors"
import { dayFromKey, leaveCoversDay, leavePeriodLabel } from "@/lib/doctor-leaves"
import { DoctorLeaveDialog } from "@/components/doctor-leaves/doctor-leave-dialog"
import { AllDoctorLeavesDialog } from "@/components/doctor-leaves/all-leaves-dialog"
import { canEditAnyLeave, runsTheClinic } from "@/lib/auth/can"
import { WEEKDAYS, type WorkingDay } from "@/lib/working-hours"
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_STATUS_TONE,
  appointmentActsCount,
  appointmentActsSummary,
  isPlanSeance,
  appointmentStatusLabel,
  isBusySlot,
  normalizeStatus,
} from "@/components/appointment-labels"
import { statusToneClass, type StatusTone } from "@/components/ui/status-tone"
import { DoctorChip } from "@/components/agenda/doctor-chip"
import { leadActHex, useAppointmentHue } from "@/lib/agenda/appointment-hue"
import { usePatientReplies } from "@/lib/hooks/use-patient-replies"
import { REPLY_TONE_CLASS, replyBadge, type ReplyTone } from "@/lib/patient-replies"
import {
  layoutDayAppointments,
  overlapClusters,
  type LayoutInput,
  type LayoutOptions,
  type Placement,
} from "@/lib/agenda/overlap-layout"
import {
  DEFAULT_SLOT_SIZE,
  SLOT_SIZES,
  SLOT_SIZE_LABELS_FR,
  SLOT_SIZE_SCALE,
  readSlotSize,
  writeSlotSize,
  type SlotSize,
} from "@/lib/agenda/slot-size"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { ModeSegmented } from "@/components/ui/mode-segmented"
import { AgendaAppointmentPreview } from "@/components/agenda-appointment-preview"
import { AgendaOverflowChip } from "@/components/agenda-overflow-chip"

/** `13` → `"13:00"`. One place, because the hour label, the `data-time-slot` key and the scroll target must agree. */
const hourSlot = (hour: number): string => `${String(hour).padStart(2, "0")}:00`

/** `585` → `"09:45"`. The grid gestures speak in minutes past midnight; the user reads a clock. */
const clockOfMinutes = (minutes: number): string =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`

/**
 * The hours the time grid renders when the clinic has configured no working hours at all.
 *
 * Not 0–24. An unconfigured clinic used to get the full twenty-four rows, of which a dental practice uses about
 * eleven — so two thirds of the scroll length was hours nobody has ever booked, and the morning and the afternoon
 * could not be on screen together at any window height. The window still **grows over anything actually booked**
 * (see `gridWindow`), so this is a starting frame, never a filter.
 */
const DEFAULT_GRID_FROM_HOUR = 8
const DEFAULT_GRID_TO_HOUR = 19

/**
 * The open window for one calendar day, from the clinic's saved hours. Returns null when nothing is configured
 * or the day is closed — the caller shades accordingly.
 */
type OpenWindow = { fromHour: number; toHour: number; breakFromHour: number | null; breakToHour: number | null }

function openWindowFor(day: Date, hours: WorkingDay[] | null): OpenWindow | null {
  if (!hours || hours.length === 0) return null
  const name = WEEKDAYS[(day.getDay() + 6) % 7] // WEEKDAYS starts Monday; Date.getDay() starts Sunday
  const match = hours.find((h) => h.day?.trim().toLowerCase() === name.toLowerCase())
  if (!match || !match.enabled) return null
  const from = Number.parseInt(match.from?.slice(0, 2) ?? "", 10)
  const to = Number.parseInt(match.to?.slice(0, 2) ?? "", 10)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return null

  // A break is drawn only on the hour rows it covers ENTIRELY. 12:00-14:00 hatches 12 and 13; 12:30-13:30
  // hatches nothing, because half of each of those rows is genuinely open and shading them would say the
  // cabinet is shut when it is not. The booking guard is exact; the grid is an hour tall.
  const breakFrom = Number.parseInt(match.breakFrom?.slice(0, 2) ?? "", 10)
  const breakTo = Number.parseInt(match.breakTo?.slice(0, 2) ?? "", 10)
  const wholeHourBreak =
    Number.isFinite(breakFrom) &&
    Number.isFinite(breakTo) &&
    match.breakFrom?.slice(3) === "00" &&
    match.breakTo?.slice(3) === "00" &&
    breakFrom < breakTo
  return {
    fromHour: from,
    toHour: to,
    breakFromHour: wholeHourBreak ? breakFrom : null,
    breakToHour: wholeHourBreak ? breakTo : null,
  }
}

/** Is one hour row inside the open window and outside the mid-day closure? One test, used at all three sites. */
function isHourOpen(hour: number, window: OpenWindow | null): boolean {
  if (window === null) return true
  if (hour < window.fromHour || hour >= window.toHour) return false
  if (window.breakFromHour === null || window.breakToHour === null) return true
  return hour < window.breakFromHour || hour >= window.breakToHour
}

/**
 * Fixed pixel height of one hour row; appointment blocks are positioned/sized against it.
 *
 * 48, not 35. At 35 px/hour the *default* 30-minute appointment is 17.5 px tall — below `MIN_APPT_HEIGHT`,
 * so it was clamped taller than its own slot AND fell under the `isVerySmall` threshold below, which strips
 * the duration badge, the procedure name and the sync badge. The standard appointment rendered in the
 * degraded mode meant for a 5-minute one. Worse, two back-to-back 15-minute appointments sit 8.75 px apart
 * at 35 px/hour while both are clamped to 20 px, so they *visually overlapped* — and the overlap layout
 * cannot lane them apart, because they do not overlap in time. At 48 a 30-minute block is 24 px (legible,
 * unclamped) and a 15-minute block is 12 px, so the clamp only ever bites on genuinely tiny durations.
 */
const HOUR_HEIGHT = 48
/**
 * The phone's hour row, taller than the desktop's — Google Calendar's own phone day view is ~64dp/hour, and the
 * reason is not taste. A phone shows ONE day, so the vertical axis is the only axis there is to spend: at 48 a
 * 30-minute visit is 24 px, which after padding fits one clipped line and nothing else, so the patient's name is
 * all a block can ever say. At 64 it is 32 px — name plus its start time — and a 15-minute block still clears
 * `MIN_APPT_HEIGHT` on its own rather than being clamped into its neighbour.
 */
const HOUR_HEIGHT_PHONE = 64
/**
 * Minimum rendered height so a very short appointment still shows the patient name legibly (AC-4).
 *
 * **Two values, because the two devices fail differently.** On a desk machine 18 px is the floor at which a
 * 15-minute block (12 px at `HOUR_HEIGHT`) stays readable. On a phone the appointment block is the most-tapped
 * control in the whole app and 18 px is barely a third of a fingertip, so its floor is 28.
 *
 * ⚠️ A floor is **not** a licence to overlap, and raising it is what makes that visible. Two consecutive
 * quarter-hour appointments sit `15/60 × 64 = 16 px` apart on a phone (12 px on a desktop), so clamping blindly
 * would paint the 09:00 block 12 px over the 09:15 one — an overlap the layout **cannot** lane apart,
 * because the two do not overlap *in time* and so are never in the same cluster. `renderAppointmentBlock`
 * therefore clamps to `min(floor, distance to the next appointment's start)`: a short visit with room around it
 * grows to the floor, a short visit with a neighbour keeps its true height. That is also why
 * `layoutDayAppointments` reports `minutesToNextStart` — the geometry needs it, and the layout is the one place
 * that has already sorted the day.
 */
const MIN_APPT_HEIGHT = 18
const MIN_APPT_HEIGHT_PHONE = 28

/**
 * How `lib/agenda/overlap-layout.ts` is tuned per device (`features/agenda-overlap-readability` D1–D4) — that
 * module says what each number does. `nameLinePx` IS the block's height floor: the line a cascade must not cover
 * is exactly the one the floor exists to paint.
 *
 * ⚠️ `readableLanePx` is what keeps Jour on a computer looking as it always did: a ~1 000 px band holds eight
 * lanes above it, so a cascade only ever happens in a narrow band (Semaine, a tablet, a phone's Jour crowded past
 * three at once).
 */
const OVERLAP_LAYOUT_DESKTOP: Omit<LayoutOptions, "bandPx" | "hourHeightPx"> = {
  nameLinePx: MIN_APPT_HEIGHT,
  readableLanePx: 112,
  minLanePx: 48,
  indentPx: 14,
  maxDepth: 4,
}
const OVERLAP_LAYOUT_PHONE: Omit<LayoutOptions, "bandPx" | "hourHeightPx"> = {
  nameLinePx: MIN_APPT_HEIGHT_PHONE,
  readableLanePx: 96,
  minLanePx: 40,
  indentPx: 10,
  maxDepth: 2,
}
/** A phone Semaine « N RDV » block draws one bar per visit, up to this many (D8). */
const PHONE_WEEK_CLUSTER_BARS = 8

/** One painted line of a phone Semaine block's name: 11 px `text-2xs` × `leading-[1.15]` — move both together. */
const PHONE_WEEK_NAME_LINE_PX = 12.65
/** Name lines a block may paint, indexed by the lines its height pays for — literals, since Tailwind cannot scan `line-clamp-${n}`. */
const PHONE_WEEK_NAME_CLAMP = [
  "line-clamp-1",
  "line-clamp-1",
  "line-clamp-2",
  "line-clamp-3",
  "line-clamp-4",
  "line-clamp-5",
  "line-clamp-6",
] as const

/**
 * The week grid's columns — **one definition, used by the header, the hour grid and the loading skeleton**,
 * because three copies of a column template is three chances for the dates to sit over the wrong columns.
 *
 * ⚠️ The `120px` is not a taste choice, it is an **arithmetic contract with `weekBandWidthExpr`** (AC-30).
 * While the grid is wider than the viewport it scrolls, so the wrapper is `w-max`: its width is
 * `60 + 7 × 120 = 900px`, and the overlay's `(100% - 60px) / 7` therefore resolves to exactly `120px`. Change
 * one number without the other and every appointment block drifts sideways by a few pixels per column — the
 * kind of wrong that looks like a rendering glitch rather than a maths error. `check:responsive`'s
 * `agenda-scroll` reads both numbers out of this file for that reason.
 *
 * ⚠️ **The fluid override is `lg:`, not `md:`, and that one prefix is the entire 768–1023 px tablet band.**
 * At `md:` the columns became `1fr` while the rail is still 256 px wide, so at 820 px the seven day columns
 * shared ~514 px — about 65 px each, i.e. a ~61 px appointment block, of which the padding, the gap and the
 * duration badge leave roughly 11 px for the patient's name. A tablet is not a small desktop; below `lg:` it
 * gets the same honest scrolling grid a phone would, one size up.
 *
 * ⚠️ `minmax(120px,1fr)` rather than a bare `120px`, and that is the contract again rather than taste: the
 * wrapper carries `min-w-full`, so whenever the container happens to be wider than 900 px (a collapsed rail at
 * ~1000 px) a fixed track leaves dead space at the end while `100%` still means the *wrapper* — and every block
 * drifts. A flexible track absorbs exactly that surplus, so `(100% - 60px) / 7` stays true at every width.
 * Under `w-max` (indefinite available space) a `minmax(120px,1fr)` track resolves to its 120 px base, so the
 * 900 px intrinsic width is unchanged.
 */
const WEEK_COLS = "grid-cols-[60px_repeat(7,minmax(120px,1fr))] lg:grid-cols-[60px_repeat(7,minmax(0,1fr))]"
/**
 * The week grid's columns **below `md:`** — seven fluid tracks that fit the phone, never the 900 px canvas.
 *
 * ⚠️ This is the whole of « make Semaine on a phone look like the laptop's, optimised the way Google Agenda does
 * it ». The phone used to get `renderWeekStrip` instead — seven *rows*, a list of days with dot counts — which
 * answered « which day do I need? » and refused to answer « when in the day? ». It is gone. The scrolling
 * 900 px grid could not simply be reused either: read through a 390 px window it is navigation rather than
 * reading, and a horizontal scroller would also eat the sideways swipe that now changes the week.
 *
 * So the columns go fluid at the *bottom* end as well: `(390 − 16×2 gutter − 44 time column) / 7 ≈ 45 px` a day,
 * which is what Google Agenda's own phone week view gives a column. A block that narrow says a colour, a name
 * clipped to a word and nothing else — and that is the honest trade, because the alternative was a view that
 * could not show a time at all.
 *
 * ⚠️ The `44px` is an **arithmetic contract with `gutterPx`**, exactly as the 120/60 pair above is with
 * `weekBandWidthExpr`: the appointment overlay resolves `(100% - {gutter}px) / 7` against a `w-full` wrapper, so
 * the number here and the number `gutterPx` returns on a phone must be the same one.
 * `check:responsive`'s `agenda-phone-week-gutter` reads both out of this file and fails if they drift.
 */
const WEEK_COLS_PHONE = "grid-cols-[44px_repeat(7,minmax(0,1fr))]"
/** The phone's time gutter — one number for Jour and Semaine alike; see {@link WEEK_COLS_PHONE}. */
const GUTTER_PHONE = 44
// Month view: max appointment chips shown per day cell before collapsing the rest into "+N more" (AC-2).
const MONTH_CELL_MAX_CHIPS = 3

/**
 * ── What an hour cell is painted with ───────────────────────────────────────────────────────────────────────
 *
 * Both are `background-image`, and today's band is a `background-color` under them, so the three compose in a
 * defined order on one element. That is the point: `isToday(day) && "bg-primary/[0.04]"` and
 * `!dayOpen && "bg-muted/40"` were two Tailwind `background-color` utilities on the same cell, and which one won
 * was decided by **stylesheet order**, not by intent — a closed hour of today was a coin toss. Longhands cannot
 * collide.
 *
 * `HALF_HOUR_GUIDE` is new: a 30-minute visit is this product's default booking length, so half the appointments
 * in the book start on a line the ruler did not draw. One hairline at 50 % of each row is what lets the eye read
 * « 14:30 » off the grid instead of estimating it.
 *
 * `CLOSED_HATCH` replaces `bg-muted/40 opacity-70`. The `opacity` was the defect: it faded the cell's **own
 * gridlines** along with the fill, so a closed column lost its structure and read as a rendering fault rather
 * than as a decision. A diagonal hatch is the standing "unavailable" convention, keeps the borders crisp, and —
 * being an image over a colour — lets today's band show through underneath on a day that is both.
 */
const HALF_HOUR_GUIDE =
  "linear-gradient(to bottom, transparent calc(50% - 1px), var(--agenda-guide) calc(50% - 1px), var(--agenda-guide) 50%, transparent 50%)"
const CLOSED_HATCH =
  "repeating-linear-gradient(135deg, var(--agenda-closed) 0, var(--agenda-closed) 1px, transparent 1px, transparent 7px)"

/**
 * One hour cell's `background-image`, guide first so it paints above the hatch.
 *
 * ⚠️ Today's band is deliberately **not** folded in here as an inline `background-color`. An inline style beats
 * a class in every state, including `:hover` — which is how painting the band inline once deleted the hover
 * affordance from the one column most likely to be clicked. It stays a class (`bg-[var(--agenda-today)]`), and it
 * no longer collides with anything because "closed" is now an image and the hover fill has moved down onto
 * {@link HOUR_CELL_HALVES}.
 */
const hourCellBackground = (isOpenHour: boolean): string =>
  isOpenHour ? HALF_HOUR_GUIDE : `${HALF_HOUR_GUIDE}, ${CLOSED_HATCH}`

/**
 * The cell's hover fill, on two half-height children rather than on the cell itself.
 *
 * A click books the **half hour** it lands on (`AGENDA_CLICK_SNAP_MINUTES`), so a highlight covering the whole row
 * promises a slot the click will not take — reported as « the mouse was seeing the whole 60 mins » while the
 * dialog correctly opened at 11:30. Hovering now lights exactly the half that is about to be booked, along the
 * `HALF_HOUR_GUIDE` the cell already draws.
 *
 * ⚠️ Purely decorative: no data attributes and no handlers, so `elementFromPoint(…).closest('[data-agenda-cell]')`
 * still resolves to the cell and both gestures keep measuring the cell's own rect. Their parent must be
 * `flex flex-col` — a percentage height would resolve against a cell sized by `min-height` alone and collapse.
 */
const HOUR_CELL_HALVES = (
  <>
    <div className="flex-1 transition-colors hover:bg-accent/30 dark:hover:bg-muted/50" />
    <div className="flex-1 transition-colors hover:bg-accent/30 dark:hover:bg-muted/50" />
  </>
)

/**
 * Mois on a phone is **one month, on one screen** — the month's own 4–6 weeks sharing the height, no scroll.
 *
 * ⚠️ It used to scroll on into the following months, growing the span (and the fetch window) as the thumb
 * reached the bottom. That was a dead end made navigable, but it cost the thing the view is for: a cell sized by
 * content is a cell too short to name anybody, so a day said « three dots » where Google's own month view says
 * three names. One month at a time gives every cell a sixth of the screen, and ‹ › / the swipe already change
 * months in every view.
 *
 * These two numbers are how a cell decides how many names it can hold — see `phoneMonthChipSlots`, which
 * measures the rendered cell rather than assuming a phone size.
 */
const PHONE_MONTH_CHIP_ROW_PX = 17
const PHONE_MONTH_DATE_ROW_PX = 24
/** A row never shrinks past a thumb: below this the month scrolls rather than squeezing the cells to nothing. */
const PHONE_MONTH_ROW_FLOOR_PX = 44
// Dots per day cell when the cell is too short for even one named chip (a short phone, or a 6-row month).
const PHONE_MONTH_MAX_DOTS = 3
/**
 * Weekday initials for the phone month header, Monday-first like every other grid here. Hardcoded rather than
 * `format(day, "EEEEE")`, because French gives L M M J V S D — two indistinguishable « M »s — so the header needs
 * a stable key per column anyway, and the cells below carry the full weekday name in their `sr-only` label.
 */
const PHONE_WEEKDAY_INITIALS = ["L", "M", "M", "J", "V", "S", "D"] as const


/** The status tone an appointment paints with — the same table the status badges read. */
function appointmentTone(appointment: { status: string }): StatusTone | undefined {
  return APPOINTMENT_STATUS_TONE[normalizeStatus(appointment.status)]
}

/**
 * ── The two axes, and why they are on opposite edges ────────────────────────────────────────────────────────
 *
 * A block answers two questions that must never be confused: **what is it** (the act) and **where has it got
 * to** (the statut). The act owns the left rail and the surface; the statut owns a 3 px strip on the **right**
 * edge, painted from this table.
 *
 * ⚠️ **The right edge is the only place that survives a 12 px block.** A block is sized by duration, so a
 * quarter-hour visit is 12 px tall at `HOUR_HEIGHT` — there is no room there for a pip, an icon or a word, and
 * a treatment that disappears at the density the grid is busiest is not a status indicator. A vertical strip is
 * full height whatever the height is.
 *
 * ⚠️ **`pending` and `accepted` were previously painted IDENTICALLY**, because `appointmentAppearance`'s switch
 * had no case for either and both fell through to `default`. « Planifié » versus « Confirmé » — did the patient
 * say yes, or did we merely write them in the book — is the single distinction a desk reads an agenda for, and
 * `appointment-labels.ts` says so in its own docstring while nothing on screen carried it. So `pending` is a
 * **dashed** strip (provisional, and legible without colour) and `accepted` a solid primary one.
 *
 * ⚠️ Colour is never the sole carrier: the form treatments in `appointmentAppearance` — strikethrough, a dashed
 * rail, an inset ring — remain, and « Absent » keeps its `UserX` glyph. This strip is the axis that reads at a
 * glance across a whole week; those are what make it survive a colour-blind reader and a greyscale printout.
 */
const STATUS_EDGE_PAINT: Record<StatusTone, string> = {
  pending:
    "repeating-linear-gradient(to bottom, color-mix(in oklab, var(--muted-foreground) 60%, transparent) 0 4px, transparent 4px 8px)",
  accepted: "var(--primary)",
  active: "var(--warning)",
  positive: "var(--success)",
  negative: "var(--destructive)",
  neutral: "var(--muted-foreground)",
}

/**
 * The strip's paint, or `null` when the row has no statut worth showing.
 *
 * ⚠️ A **« créneau occupé » gets none**, deliberately. `AppointmentProgressJob` moves any row whose slot has
 * begun to `InProgress`, so a blocked hour acquired « En cours » — and with it the amber inset ring — which is
 * how a slot the practitioner simply reserved came to render as the loudest thing on the week. Nobody is at the
 * fauteuil; there is no statut to report. Same line as `f441d1d`, one surface over.
 */
function statusEdgePaint(appointment: AppointmentDto): string | null {
  if (isBusySlot(appointment)) return null
  const tone = appointmentTone(appointment)
  return tone ? STATUS_EDGE_PAINT[tone] : null
}

/**
 * The strip itself. A child rather than an `inset` box-shadow, and that is load-bearing: `box-shadow` is already
 * spoken for on these blocks by `hover:shadow-md` and by `ring-2 ring-inset` — and an **inline** `boxShadow`
 * beats a class at every state, so composing the strip that way would silently delete the hover elevation and
 * the « En cours » ring. The parent is absolutely positioned (or made `relative`), so this needs no extra class
 * on the ancestor.
 */
function renderStatusEdge(appointment: AppointmentDto) {
  const paint = statusEdgePaint(appointment)
  if (!paint) return null
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 end-0 w-[3px]"
      style={{ background: paint }}
    />
  )
}

/**
 * How one appointment paints: **the procedure's hue is its identity, the status is a treatment on top of it.**
 * Composed, never one *instead of* the other — which is exactly the defect this replaces.
 *
 * ⚠️ The old function `return`ed from inside `if (appointment.procedureColorHex)`, so the status branch below it
 * was unreachable for any appointment carrying an act colour. Every seeded `ProcedureType` has one, so that was
 * not an edge case, it was the normal case: a **cancelled** visit rendered pixel-identical to a live one, and
 * the same value feeds `renderMonthChip`, the phone-month dots and the week strip — four surfaces, one blind
 * spot. The status branch was *also* missing `noshow` and `inprogress` entirely; both fell through to a default
 * identical to `scheduled`, so « Absent » — the status the desk most needs to spot — could not be shown at all.
 *
 * ⚠️ Two further things the old branch got wrong, both theme-blind. It painted `color: <the raw act hex>` on a
 * 15 %-alpha wash of that same hue over white: a light act colour lands near 2:1, and there was no `dark:`
 * counterpart at all, so on a dark ground the wash sat on nothing. Here the hue is spent where a hue reads best
 * and contrast does not apply — the 4 px left border — the surface is `color-mix(… var(--card))` so it tracks
 * the theme's own card, and the text comes from the theme (`text-card-foreground`). One expression, correct in
 * both themes.
 *
 * The status → treatment mapping is keyed on `APPOINTMENT_STATUS_TONE`, the table `appointmentStatusBadgeClass`
 * already reads, so the agenda and a status badge cannot describe the same appointment differently.
 *
 * `hex` is `lib/agenda/appointment-hue.ts`' answer — the dentist's colour at 2+ dentists, the lead act's otherwise
 * (cabinet-de-groupe round 2). Every treatment below composes on whichever it is.
 */
function appointmentAppearance(
  appointment: AppointmentDto,
  hex: string | null,
  { contour = false }: { contour?: boolean } = {},
): { className: string; style: CSSProperties } {
  const tone = appointmentTone(appointment)

  /*
   * `contour` — the grid blocks only (owner, 2026-12-16: tight visits of one hue read as one surface). A 1 px edge in
   * the block's own hue at `--act-tint-edge`, the dashboard's act-card hairline token. A `border`, not an inset
   * ring: `box-shadow` carries hover elevation and the « En cours » ring. Longhand colours, so `borderLeftColor`
   * (the rail) composes with them. Month chips stay without: their « +N » row height is counted.
   */
  const classes = contour ? ["border", "border-l-4"] : ["border-l-4"]
  const style: CSSProperties = {}
  const setContour = (paint: string) => {
    if (!contour) return
    const edge = `color-mix(in oklab, ${paint} var(--act-tint-edge), var(--card))`
    style.borderTopColor = edge
    style.borderRightColor = edge
    style.borderBottomColor = edge
  }

  if (isBusySlot(appointment)) {
    /*
     * A blocked slot is not a visit — amber, through the shared warning tokens rather than the `amber-100`
     * literals this carried, which no theme could follow.
     *
     * ⚠️ It **returns early**, and that is the fix for the loudest thing on the screen this redesign started
     * from. `AppointmentProgressJob` moves any row whose slot has begun to `InProgress`, so a reserved hour
     * reached the `active` case below and painted a 2 px amber ring on an amber wash — a « créneau occupé » on a
     * closed Sunday rendering as the most urgent thing in the week. Nobody is at the fauteuil, so there is no
     * statut to report: no ring here, and no edge strip from `statusEdgePaint`. Same line as `f441d1d`, one
     * surface over.
     */
    classes.push("bg-warning-wash font-semibold text-warning-ink")
    /*
     * ⚠️ `--warning-ink`, not `--warning`, because this 4 px edge is drawn **on the wash it belongs to** — the
     * one situation `ui/status-tone.ts` keeps a separate ink step for. Since the amber was warmed and
     * brightened, `--warning` reads 2.8:1 against its own wash (under the 3:1 non-text floor) while the ink
     * reads 4.6:1; and the edge now matches the `text-warning-ink` words inside the block instead of being a
     * second, paler amber beside them.
     */
    style.borderLeftColor = "var(--warning-ink)"
    setContour("var(--warning-ink)")
    return { className: cn(...classes), style }
  }

  if (hex) {
    /*
     * ⚠️ **`--act-tint`, not a percentage typed here.** This was a hardcoded 12 % (6 % when terminé) mixed
     * toward the card — *half* the strength the rest of the product paints an act colour at. `globals.css`
     * declares `--act-tint: 22%` light / `36%` dark and `lib/dashboard/act-colour.ts` is the dashboard's
     * consumer. At 12 % of a mid-chroma hue into pure white a block is a rectangle that is very slightly not
     * white, which is why two different acts were indistinguishable at arm's length — the exact opposite of what
     * a per-act colour exists for.
     *
     * The token also gets dark mode right for free: a pale wash on a `0.305` card disappears, which is why the
     * dark value is *stronger* rather than inverted. A literal could never track that.
     *
     * `actTintStyle` itself is deliberately not reused: it pairs the fill with an all-round inset hairline, and
     * the `box-shadow` slot on these blocks already carries hover elevation and the « En cours » ring. What is
     * shared is the decision — the tokens — not the helper.
     *
     * « Terminé » keeps the act's hue at 45 % of it, so a finished column recedes behind the live one instead of
     * shouting at the same volume. It is still that act, so it is still that hue.
     */
    const tint = tone === "positive" ? "calc(var(--act-tint) * 0.45)" : "var(--act-tint)"
    classes.push("text-card-foreground shadow-sm")
    style.backgroundColor = `color-mix(in oklab, ${hex} ${tint}, var(--card))`
    style.borderLeftColor = hex
    setContour(hex)
  } else {
    classes.push("bg-accent text-accent-foreground")
    style.borderLeftColor = "var(--primary)"
    setContour("var(--primary)")
  }

  /*
   * ⚠️ **`negative` and `positive` no longer overwrite the rail, and that is the point of splitting the axes.**
   * They used to repaint `borderLeftColor` with `--destructive` / `--success`, so the two statuses a desk most
   * needs to spot were also the two that **erased the act** — « who didn't turn up, and for what? » lost its
   * second half, and a whole finished morning went uniformly green. The statut has its own edge now, so every
   * treatment left here is one that *composes* with the hue rather than replacing it.
   */
  switch (tone) {
    case "neutral":
      // Annulé. Struck through and faded, but still legible: « Annulés affichés » exists precisely so the desk
      // can read what was cancelled. The rail does drop to a neutral — a cancelled visit is the one case where
      // the act genuinely stops identifying anything, because it is not going to happen.
      classes.push("opacity-60 line-through")
      style.borderLeftColor = "var(--muted-foreground)"
      setContour("var(--muted-foreground)")
      break
    case "negative":
      // Absent. `border-dashed` reads as "did not happen" and — with the `UserX` glyph the block renders and the
      // red edge strip — states the status through **form as well as colour**, so it survives a colour-blind
      // reader and a greyscale printout.
      classes.push("border-dashed")
      break
    case "positive":
      classes.push("shadow-none")
      break
    case "active":
      // En cours. A ring rather than a border, so it composes with the act's hue instead of overwriting it.
      // `--warning` and not `--accent`: `active` is the amber step of the shared tone scale (the tone that asks
      // for attention), and this theme's `--accent` is a near-white tint of the accent hue — invisible as a ring.
      classes.push("ring-2 ring-inset ring-warning")
      break
    default:
      // `pending` and `accepted` need no *surface* treatment: nothing has happened to the visit yet, so the
      // act's colour is the whole of the block's identity. What tells the two apart is the **edge strip** —
      // dashed grey for Planifié, solid primary for Confirmé. Until that existed this branch was the entire
      // answer for both, and « le patient a confirmé » was unrepresentable on the agenda.
      break
  }

  return { className: cn(...classes), style }
}

/**
 * The **statut** half of the legend, as data — because it is rendered twice (the phone disclosure and the
 * desktop popover) and the two copies had already drifted into hardcoding three of the six statuses between
 * them.
 *
 * ⚠️ **It used to be actively wrong, not merely incomplete.** Its swatches were flat fills — « Planifié » was a
 * solid `bg-primary` square — while a Planifié block is painted in its **act's** colour and has never once been
 * blue. A legend that names a colour the grid does not use is worse than no legend: it teaches a mapping, and
 * then every block contradicts it. The swatches are now the *actual* right-edge paint (`STATUS_EDGE_PAINT`), so
 * the key and the grid are one expression, and « Confirmé » — which was missing entirely — is in the list
 * because it is finally distinguishable on screen.
 *
 * The **act** half is not a list at all: it is derived from the appointments in the visible window (see
 * `actLegend`), because a hand-written table of act colours would be a second answer to a question
 * `ProcedureType.ColorHex` already owns. `appointmentAppearance`'s own note called that legend the deferred
 * half; this is it.
 */
const LEGEND_ITEMS: { label: string; tone: StatusTone }[] = (() => {
  /*
   * ⚠️ **Derived from the status table, never listed here** — one row per *paint*, not per status.
   *
   * The old hardcoded list is what let this legend go stale twice over: it named five of six statuses, omitted
   * « Confirmé » entirely, and gave « Planifié » a solid blue swatch the grid has never once drawn. Listing them
   * again — even correctly — would only reset that clock.
   *
   * There are six tones and the status set is open, so two statuses can legitimately share a strip; when they do
   * the row names **both** (« Planifié / Séance passée ») rather than teaching one of them as the meaning of a
   * colour the other also wears. A `Map` keyed on tone preserves insertion order, so the rows come out in
   * `APPOINTMENT_STATUSES`' own lifecycle order for free.
   */
  const byTone = new Map<StatusTone, string[]>()
  for (const status of APPOINTMENT_STATUSES) {
    const tone = APPOINTMENT_STATUS_TONE[status]
    if (!tone) continue
    const label = appointmentStatusLabel(status)
    const bucket = byTone.get(tone)
    if (bucket) bucket.push(label)
    else byTone.set(tone, [label])
  }
  return Array.from(byTone, ([tone, labels]) => ({ tone, label: labels.join(" / ") }))
})()

/** How many acts the legend names before collapsing the tail into « +N autres ». */
const LEGEND_MAX_ACTS = 10

/**
 * Today's date pill, in one place because it is painted by **four** surfaces — the week header, the day header,
 * the week strip and the phone month.
 *
 * ⚠️ `text-primary-foreground`, never `text-white`, which is what three of the four carried. In light mode the
 * two happen to agree; in dark `--primary` is a **bright** azure (L 0.72) and `--primary-foreground` is
 * near-black, so white-on-primary measured ≈2.2:1 — today's date, the single mark every reader of a calendar
 * looks for first, illegible on every dark-mode agenda. `globals.css` spells out why the token flipped when the
 * dark card was lifted off near-black; these three call sites had hardcoded past it.
 */
const TODAY_PILL = "bg-primary text-primary-foreground shadow-md"

/**
 * The three views as the **desktop/tablet** bar renders them, with the initial it falls back to below `lg:`.
 *
 * ⚠️ There are deliberately two lists of views in this feature, not one: `AgendaPhoneHeader` owns the phone's own
 * (full words, three 44 px targets in a row of their own — it has the width because it has nothing else on that
 * row). Sharing one list would mean sharing `short`, which is meaningless there. What must not drift is the
 * *labels*, and both read « Jour / Semaine / Mois » verbatim.
 */
const AGENDA_VIEW_OPTIONS: { value: "day" | "week" | "month"; label: string; short: string }[] = [
  { value: "day", label: "Jour", short: "J" },
  { value: "week", label: "Semaine", short: "S" },
  { value: "month", label: "Mois", short: "M" },
]

interface AppointmentCalendarProps {
  view: "day" | "week" | "month"
  selectedDate: Date
  onDateChange: (date: Date) => void
  /**
   * Open the create dialog on a slot.
   *
   * ⚠️ `durationMinutes` arrives **only from a drag across hours** — a plain click still calls this with two
   * arguments and the dialog keeps its own default length. One prop rather than a second « onTimeSpanSelect »,
   * because the two are the same request with one extra fact, and a caller that wired only one of them would have
   * a grid where clicking books and dragging does nothing.
   */
  onTimeSlotClick?: (date: Date, time: string, durationMinutes?: number) => void
  onAppointmentClick?: (appointment: AppointmentDto) => void
  /** Month view only: clicking a day cell's empty area / "+N more" focuses that date in Day view (AC-4). */
  onSelectDay?: (date: Date) => void
  /**
   * Lets the phone header switch view (< md:). Optional: when omitted the phone header is not rendered at all,
   * so an embedding that has no view switcher keeps its current behaviour. Pass the page's `selectView`, never a
   * bare `setView` — the page marks the view DECIDED so its narrow-screen Jour default stops re-asserting and
   * discarding the view the user just chose.
   */
  onViewChange?: (view: "day" | "week" | "month") => void
  /** Called after a per-card "Push to Google" succeeds so the parent can refetch (clears the badge). */
  onChanged?: () => void
  /** Optional per-practitioner filter (AC-3.2) — only appointments assigned to this doctor. */
  doctorId?: string
  /**
   * Opens the create dialog from the agenda bar. Optional: when omitted the bar simply has no primary action —
   * an embedding that provides its own must not get two.
   */
  onNewAppointment?: () => void
  /**
   * The praticien filter's data and setter. `doctorId` above is the *applied* value the fetch uses; this is what
   * the control needs to render. Passed as one object rather than three props so that a caller cannot supply the
   * list without the setter (a Select that cannot be changed) or the setter without the list (an empty Select) —
   * the two failure modes of the three-prop version.
   */
  doctorFilter?: {
    doctors: DoctorDto[]
    value: string
    onChange: (value: string) => void
  }
  /**
   * The clinic's Google Agenda connection, as the « ⋯ » menu needs it. **Only pass it for an admin** — the
   * connect/disconnect endpoints are `AdminOnly`, and rendering the actions for anyone else buys a 403 and a
   * generic « Échec » toast (finding #9). Omitted entirely, the menu holds Exporter alone.
   *
   * ⚠️ There is no import action: « Importer depuis Google » was retired, so this pushes only. The sync is
   * one-way by design now — see `features/calendar-import-revert/notes.md`.
   */
  googleControls?: {
    authorized: boolean
    onConnect: () => void
    onDisconnect: () => void
  }
  /**
   * Bump to refetch the current window **in place**. Replaces the old `key={refreshKey}` remount, which threw
   * away scroll position and flashed the grid empty every time anyone in the clinic touched an appointment.
   */
  reloadToken?: unknown
}

export function AppointmentCalendar({ view, selectedDate, onDateChange, onTimeSlotClick, onAppointmentClick, onSelectDay, onChanged, doctorId, reloadToken, onViewChange, onNewAppointment, doctorFilter, googleControls }: AppointmentCalendarProps) {
  const { internetReachable } = useConnectivity()
  // `md:` — the same boundary the rest of this feature splits devices at. Declared here rather than beside the
  // scroll refs because the fetch window below reads it: Mois on a phone spans several months, not one grid.
  const isNarrow = useMediaQuery("(max-width: 767px)")
  /**
   * A finger, not a mouse — which decides whether the two grid gestures arm on a long press or on movement.
   *
   * ⚠️ The **pointer**, never `isNarrow`: a chairside tablet is 1180 px and finger-operated, so a width test would
   * start a drag on contact there and take the scroll away on the one device this product is used on most. The
   * hook reads `false` until `matchMedia` answers, which errs toward the mouse behaviour for one frame — harmless,
   * because nothing is armed until a pointer actually goes down.
   */
  const coarsePointer = useMediaQuery(COARSE_POINTER_QUERY)

  /**
   * Has `matchMedia` answered yet?
   *
   * ⚠️ `useMediaQuery` returns `false` during SSR **and on the first client render** — its own docstring says so,
   * and says callers must read that `false` as "not yet known", never as "definitely a mouse". Four things here
   * key off `isNarrow`, and all four are *geometry*: `hourHeight`, `gutterPx`, `dayGridCols`, and the
   * `view === "week" && isNarrow` branch that swaps the whole time grid for the week strip. So the first frame a
   * phone painted was 48 px hour rows, a 60 px gutter and a 732 px-wide week grid inside a 358 px viewport — the
   * desktop agenda, for one frame, on the smallest screen.
   *
   * A CSS-variable fix (declaring the two heights as custom properties with a `@media` override) would cover the
   * first three and **cannot** cover the fourth: week-strip-versus-time-grid is a different component tree, not a
   * different value, and this component may not touch `globals.css`. So the gate is a mount flag and a neutral
   * skeleton — nothing is painted at a geometry that might be wrong, and the skeleton is one the app already
   * shows on every first load anyway.
   */
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])

  /** The rendered height of one phone Mois cell, which is what decides how many names it can hold. */
  const [phoneMonthCellPx, setPhoneMonthCellPx] = useState(0)

  /**
   * The clinic's saved working hours, used to shade closed periods (AC-P1.33).
   *
   * The shading was `hour >= 8 && hour < 18` — hardcoded, and blind to the day of week, so Sunday shaded
   * identically to Monday and a clinic open 07:00–20:00 saw its real hours greyed out. Now read from the
   * clinic's own configuration; null/absent means nothing is configured, which per AC-P1.30 is *unrestricted*,
   * so nothing is shaded rather than everything.
   *
   * NOTE: the grid still renders 0..23 rows. Trimming it to the open hours only would require re-basing the
   * appointment overlay, which positions blocks from midnight against the fixed `HOUR_HEIGHT` (see the
   * load-bearing comment below) — deliberately left for a follow-up rather than risked here.
   */
  // The tab's shared status read, so a change of hours elsewhere reaches the grid live. Best-effort: a failed
  // read means no shading, never a broken calendar.
  const { data: userStatus } = useUserStatus()
  const clinicHours: WorkingDay[] | null = userStatus?.clinic?.workingHours ?? null
  /**
   * The practitioner's own hours when the agenda is filtered on one, else the clinic's (AC-P1.30's order).
   *
   * ⚠️ The grid read `clinicHours` alone, so a per-practitioner override was **enforced but never drawn**: give a
   * dentist Tuesday-only hours and her Monday column still looked open, with the refusal arriving at save time
   * after the slot had been chosen and the patient told. Enforcement the screen does not show is a trap, not a
   * rule.
   */
  const [doctorHours, setDoctorHours] = useState<WorkingDay[] | null>(null)
  useEffect(() => {
    const filtered = doctorId
    if (!filtered) {
      setDoctorHours(null)
      return
    }
    let cancelled = false
    doctorsApi
      .getWorkingHours(filtered)
      // An empty list means « pas d'horaires spécifiques » — the clinic's hours apply, so null, not [].
      .then((days) => {
        if (!cancelled) setDoctorHours(days.length > 0 ? days : null)
      })
      // Best-effort, exactly like the clinic read: a failure falls back to the clinic hours, never to a blank grid.
      .catch(() => {
        if (!cancelled) setDoctorHours(null)
      })
    return () => {
      cancelled = true
    }
  }, [doctorId])
  const effectiveHours = doctorHours ?? clinicHours
  const isDayOpenByHours = useCallback(
    (day: Date) => effectiveHours === null || openWindowFor(day, effectiveHours) !== null,
    [effectiveHours],
  )

  // The "Push to Google" endpoint is AdminOnly — only admins get the action (finding #9); everyone still
  // sees the "non synchronisé" status badge.
  const { user } = useSession()
  const isAdmin = runsTheClinic(user?.role)
  const [pushingId, setPushingId] = useState<string | null>(null)

  const handlePushToGoogle = async (appointment: AppointmentDto) => {
    if (!internetReachable || pushingId) return
    setPushingId(appointment.id)
    try {
      await googleCalendarApi.syncAppointment(appointment.id)
      toast.success("Rendez-vous synchronisé avec Google Agenda")
      onChanged?.()
    } catch (error) {
      // Mid-request connectivity loss ⇒ ApiError(status === 0) (google client now routes via client.ts).
      if (error instanceof ApiError && error.status === 0) {
        toast.error("Connexion perdue", {
          description: "La connexion a été interrompue. Réessayez une fois la connexion rétablie.",
        })
      } else {
        toast.error("Échec de la synchronisation", {
          description: error instanceof Error ? error.message : undefined,
        })
      }
    } finally {
      setPushingId(null)
    }
  }

  // "non synchronisé" badge + manual "Push to Google" for real appointments not yet in Google Calendar
  // (AC-6.6, FR-D4). Skips busy slots (no patient — never synced) and already-synced appointments.
  const renderSyncControls = (appointment: AppointmentDto) => {
    if (appointment.isSyncedToGoogle) return null
    if (isBusySlot(appointment)) return null
    // ⚠️ A cancelled/completed séance is skipped here because the server will not create an event for it after
    // the fact, so offering the push would be a dead control. NOT because « the sync service deletes it » — this
    // comment used to say that and it is the opposite of the rule: nothing in this product deletes a Google
    // event, and `GoogleCalendarNeverDeletesTests` enforces it. The rows this skips are the historical ones whose
    // id the retired delete had already nulled; their events are still in the practice's calendar.
    const status = appointment.status.toLowerCase()
    if (status === "cancelled" || status === "completed") return null

    return (
      <div
        className="mt-0.5 flex items-center gap-1 flex-shrink-0"
        onClick={(e) => e.stopPropagation()}
        {...{ [AGENDA_NO_DRAG_ATTR]: "" }}
      >
        <Badge
          variant="secondary"
          className="border-0 bg-warning-wash text-warning-ink h-4 gap-0.5 px-1 text-2xs leading-none"
        >
          <CloudOff className="h-2.5 w-2.5" />
          non synchronisé
        </Badge>
        {isAdmin && (
          <button
            type="button"
            onClick={() => handlePushToGoogle(appointment)}
            disabled={!internetReachable || pushingId === appointment.id}
            title={internetReachable ? "Envoyer vers Google Agenda" : "Connexion internet requise"}
            aria-label={
              internetReachable
                ? `Envoyer le rendez-vous de ${appointment.patientName} vers Google Agenda`
                : "Connexion internet requise pour envoyer vers Google Agenda"
            }
            className="inline-flex h-4 items-center gap-0.5 rounded bg-white/60 px-1 text-2xs leading-none hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 dark:bg-background/60"
          >
            <UploadCloud className="h-2.5 w-2.5" />
            {/* AC-P3.49 — « Push » was the audit's own example. « Envoyer » at this size, with the full
                sentence in the title/aria-label. */}
            {pushingId === appointment.id ? "…" : "Envoyer"}
          </button>
        )}
      </div>
    )
  }
  // Memoized date range for API calls. Month view fetches the full visible grid (first visible day →
  // last visible day = start of the first week through the end of the fixed 6-row grid) so leading/
  // trailing days from adjacent months are populated too (AC-3).
  const startDate = useMemo(() => {
    if (view === "day") return startOfDay(selectedDate)
    if (view === "month") return startOfDay(startOfWeek(startOfMonth(selectedDate), { weekStartsOn: 1 }))
    return startOfDay(startOfWeek(selectedDate, { weekStartsOn: 1 }))
  }, [view, selectedDate])

  const endDate = useMemo(() => {
    if (view === "day") return endOfDay(selectedDate)
    // One rule for both Mois grids: the desktop's fixed 6 rows, which is a superset of the phone's 4–6 weeks
    // (both start on the same Monday), so neither can draw a day the fetch did not cover.
    if (view === "month") return endOfDay(addDays(startOfWeek(startOfMonth(selectedDate), { weekStartsOn: 1 }), 41))
    return endOfDay(addDays(startOfWeek(selectedDate, { weekStartsOn: 1 }), 6)) // 7 days (0-6)
  }, [view, selectedDate])

  // The congés touching the visible window — only the filtered practitioner's when the agenda shows one.
  const {
    leaves: windowLeaves,
    failed: leavesFailed,
    loading: leavesLoading,
    refetch: refetchLeaves,
  } = useClinicLeaves(
    // Jour reads the whole week: the phone header's day strip marks every congé day of it.
    format(view === "day" ? startOfWeek(selectedDate, { weekStartsOn: 1 }) : startDate, "yyyy-MM-dd"),
    format(view === "day" ? endOfWeek(selectedDate, { weekStartsOn: 1 }) : endDate, "yyyy-MM-dd"),
  )
  const { doctors: activeDoctors, allDoctors } = useDoctors()
  /** What colour each RDV is — the dentist's at 2+ dentists, the lead act's otherwise (`appointment-hue.ts`). */
  const hue = useAppointmentHue()
  /** Each block names its dentist once the cabinet has two (cabinet-de-groupe D7); in a one-chair cabinet it would not. */
  const showDoctorChips = hue.byDentist
  const doctorNameById = useMemo(
    () => new Map(allDoctors.filter((d) => d.id).map((d) => [d.id as string, d.name])),
    [allDoctors],
  )
  /** The dentist's name when blocks name it — the live roster name first, the RDV's own as the fallback. */
  const blockDoctorName = (appointment: AppointmentDto): string | null =>
    showDoctorChips && appointment.doctorId
      ? doctorNameById.get(appointment.doctorId) ?? appointment.doctorName ?? null
      : null
  const renderDoctorChip = (appointment: AppointmentDto, className?: string) => {
    const name = blockDoctorName(appointment)
    return name ? <DoctorChip name={name} hex={hue.dentistHex(appointment.doctorId)} className={className} /> : null
  }
  const visibleLeaves = useMemo(
    () => (doctorId ? windowLeaves.filter((leave) => leave.doctorId === doctorId) : windowLeaves),
    [windowLeaves, doctorId],
  )
  const leavesOn = useCallback(
    (day: Date) => {
      const key = format(day, "yyyy-MM-dd")
      return visibleLeaves.filter((leave) => leaveCoversDay(leave, key))
    },
    [visibleLeaves],
  )
  // A congé closes the day only when the agenda shows one practitioner; with several, colleagues still work.
  // With one active practitioner, only their own congé closes it — a retired colleague's recorded one does not.
  const closingDoctorId = doctorId ?? (activeDoctors.length === 1 ? activeDoctors[0].id : undefined)
  const isOnLeave = useCallback(
    (day: Date) => Boolean(closingDoctorId) && leavesOn(day).some((leave) => leave.doctorId === closingDoctorId),
    [closingDoctorId, leavesOn],
  )
  const isDayOpenOnAgenda = useCallback(
    (day: Date) => isDayOpenByHours(day) && !isOnLeave(day),
    [isDayOpenByHours, isOnLeave],
  )
  const [leaveDialog, setLeaveDialog] = useState<{ open: boolean; leave: DoctorLeaveDto | null; day?: string }>({
    open: false,
    leave: null,
  })
  const openNewLeave = () => setLeaveDialog({ open: true, leave: null, day: format(selectedDate, "yyyy-MM-dd") })
  // Reception's way to every congé (Paramètres is hidden from a secretary); a doctor manages theirs in Mon profil.
  const [allLeavesOpen, setAllLeavesOpen] = useState(false)
  const [moreActionsOpen, setMoreActionsOpen] = useState(false)
  const canListAllLeaves = canEditAnyLeave(user?.role)
  const openLeave = (leave: DoctorLeaveDto) => setLeaveDialog({ open: true, leave })
  const showLeaveDay = (dayKey: string, leaveDoctorId: string) => {
    onDateChange(dayFromKey(dayKey))
    onViewChange?.("day")
    doctorFilter?.onChange(leaveDoctorId)
  }

  /** One congé as a filled amber band naming who is away; it opens the congé. */
  const renderLeaveChip = (leave: DoctorLeaveDto, compact: boolean) => (
    <button
      key={leave.id}
      type="button"
      onClick={() => openLeave(leave)}
      aria-label={`Congé de ${leave.doctorName} ${leavePeriodLabel(leave)}`}
      className={cn(
        "relative flex w-full min-w-0 items-center justify-center gap-1 rounded py-0.5 text-2xs font-semibold coarse:min-h-11",
        compact ? "px-0" : "px-1",
        statusToneClass("active"),
      )}
    >
      {/* Compact (a ~40 px phone Semaine column): the word alone, like the Mois marker — with the icon it read « C… ». */}
      {!compact && <CalendarOff className="size-3 shrink-0" aria-hidden="true" />}
      <span className="truncate">{compact ? "congé" : `Congé — ${leave.doctorName}`}</span>
    </button>
  )

  /*
   * `error` used to be dropped on the floor here. A failed fetch therefore rendered a perfectly normal, empty
   * calendar — indistinguishable from a genuinely free day. In a clinic that is the one wrong answer that
   * matters: « rien cet après-midi » when in fact the server never answered. It is surfaced as a banner over
   * the grid (which keeps whatever rows were already loaded) with a Réessayer, following the same pattern
   * `dashboard-section.tsx` uses and the same lesson the procedure-type list in the create dialog documents.
   */
  /**
   * ⚠️ **Every appointment in the window, with no status filter of any kind — and the two that used to be here
   * are gone rather than defaulted on.**
   *
   * They were « Terminés » and « Annulés », and by the end they both defaulted to *shown*: an agenda is the
   * record of the practice's day, « Terminé » is what every honoured visit becomes, and a cancelled slot is why
   * that hour is free. So the controls cost a popover row on the desktop and — on the phone, where the desk
   * actually stands — a disclosure plus two permanent « affichés » chips over two lines of a 390 px screen, all
   * to state that nothing was being filtered. A toggle whose only reachable useful position is the default is
   * chrome. What survives is the paint: a cancelled visit is struck through and a completed one is ringed, which
   * is how a reader tells them apart without a control that empties the morning as it is worked.
   */
  const { appointments, loading, refetching, error, refetch } = useAppointments(
    startDate,
    endDate,
    undefined,
    undefined,
    doctorId,
    reloadToken,
  )
  // What patients answered from the reminder's link (`patient-replies`), over the same window as the visits.
  const { replies: patientReplies } = usePatientReplies(startDate, endDate)

  /**
   * The visible appointments indexed by their day, earliest first within a day.
   *
   * ⚠️ Not a convenience. The phone's Mois renders up to twelve months of day cells, and `getAppointmentsForDay`
   * is a full scan of the window per cell — 84 cells over a quarter's appointments is a scan per row of a table
   * nobody paged. One pass builds the index the cells then read in O(1).
   */
  const appointmentsByDay = useMemo(() => {
    const byDay = new Map<string, AppointmentDto[]>()
    for (const appt of appointments) {
      const key = format(new Date(appt.appointmentDateTime), "yyyy-MM-dd")
      const bucket = byDay.get(key)
      if (bucket) bucket.push(appt)
      else byDay.set(key, [appt])
    }
    for (const bucket of byDay.values()) {
      bucket.sort(
        (a, b) => new Date(a.appointmentDateTime).getTime() - new Date(b.appointmentDateTime).getTime(),
      )
    }
    return byDay
  }, [appointments])

  /**
   * The days the phone's Mois renders: the selected month's own weeks, 4 to 6 rows — the month's real shape, not
   * the desktop's fixed 6, because an unused row would take a sixth of the height every cell needs for names.
   */
  const phoneMonthDays = useMemo(() => {
    const first = startOfWeek(startOfMonth(selectedDate), { weekStartsOn: 1 })
    const last = endOfWeek(endOfMonth(selectedDate), { weekStartsOn: 1 })
    const days: Date[] = []
    for (let cursor = first; cursor <= last; cursor = addDays(cursor, 1)) days.push(cursor)
    return days
  }, [selectedDate])
  const phoneMonthRows = phoneMonthDays.length / 7

  /**
   * How many named chips one cell may paint — measured, never assumed: the same month is 5 rows in one month and
   * 6 in the next, and a 320 × 568 phone gives a cell half the height a 430 × 932 one does. Zero is a real
   * answer (the dots below stand in), and it is why the cell can never clip a half-drawn chip.
   */
  const phoneMonthChipSlots = Math.max(
    0,
    Math.floor((phoneMonthCellPx - PHONE_MONTH_DATE_ROW_PX) / PHONE_MONTH_CHIP_ROW_PX),
  )

  // The 42 day cells (fixed 6 rows × 7 columns, weeks start Monday) covering the selected month plus
  // the leading/trailing days that fill the first/last weeks. Fixed length keeps the grid height stable
  // across months (Edge Cases: variable week count).
  const monthGridDays = useMemo(() => {
    const gridStart = startOfWeek(startOfMonth(selectedDate), { weekStartsOn: 1 })
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  }, [selectedDate])

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const phoneMonthGridRef = useRef<HTMLDivElement>(null)
  const [currentTime, setCurrentTime] = useState(new Date())
  const [currentTimePosition, setCurrentTimePosition] = useState<number | null>(null)

  // Where the hour grid starts inside the positioned wrapper — i.e. the sticky day header's height. Blocks are
  // placed by arithmetic from that wrapper, so without it every one paints a header too high (15:00 at ~13:30).
  const hourGridRef = useRef<HTMLDivElement>(null)
  const [hourGridOffsetTop, setHourGridOffsetTop] = useState(0)

  /**
   * Everything the day grid's geometry is measured against, in one place, because the phone and the desktop no
   * longer agree on any of it — and three of these numbers used to be literals scattered across the JSX.
   *
   * ⚠️ `gutterPx` is an arithmetic contract with `dayBandLeftExpr`/`dayBandWidthExpr` AND with the current-time
   * overlay's `left`, which are computed in three different places. Changing one alone drifts the blocks or the
   * red line sideways — the same failure the `WEEK_COLS` note describes for the week grid.
   */
  // The floor, not the rendered height: on a wide screen `hourHeight` below stretches it to fill the scrollport.
  const baseHourHeight = isNarrow ? HOUR_HEIGHT_PHONE : HOUR_HEIGHT
  /**
   * « Taille des créneaux » (D3/D6) — a computer's hour height, per account on this device. Seeded AFTER mount, the
   * rule `mounted` already follows, since the server render cannot read the browser's storage.
   */
  const [slotSize, setSlotSize] = useState<SlotSize>(DEFAULT_SLOT_SIZE)
  useEffect(() => {
    if (mounted) setSlotSize(readSlotSize(user?.email))
  }, [mounted, user?.email])
  const gutterPx = isNarrow ? GUTTER_PHONE : 60
  const dayGridCols = isNarrow ? "grid-cols-[44px_1fr]" : "grid-cols-[60px_1fr]"
  /** The time grid's column template for the view on screen — one expression, read by the header, the hour grid
   *  and the loading skeleton, because three copies is three chances for the dates to sit over the wrong day. */
  const timeGridCols = view === "week" ? (isNarrow ? WEEK_COLS_PHONE : WEEK_COLS) : dayGridCols

  /**
   * The days the time grid is currently showing — one in Jour, seven in Semaine. Shared by the window below and
   * by `initialScrollHour`, which used to build this array itself.
   */
  const gridDays = useMemo(
    () =>
      view === "week"
        ? Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(selectedDate, { weekStartsOn: 1 }), i))
        : [selectedDate],
    [view, selectedDate],
  )

  /** Has the user asked for the whole twenty-four hours? A per-session escape hatch, never persisted. */
  const [showFullDay, setShowFullDay] = useState(false)
  /** Whether `AgendaPhoneHeader`'s disclosure panel is open — the floating « + » stands down while it is. */
  const [phonePanelOpen, setPhonePanelOpen] = useState(false)

  /**
   * The wall clock, reduced to the two facts the grid window needs — see the `⚠️ nowHour` note in `gridWindow`.
   * Primitives on purpose: `currentTime` is a new `Date` every minute and would rebuild the window (and re-run the
   * scroll effect) with it.
   */
  const nowHour = currentTime.getHours()
  const todayIsInGrid = gridDays.some((day) => isSameDay(day, currentTime))

  /**
   * **The hours the grid actually renders**, and the fix for the audit's second finding.
   *
   * The grid used to render `0..23` unconditionally and merely *shade* the closed hours — so a clinic open
   * 08:00–18:00 still paid for thirteen rows it never books, the scroll bar was two-thirds dead travel, and
   * because the initial scroll centres on "now", the morning was permanently above the fold. The comment that
   * used to sit on `clinicHours` said trimming was "deliberately left for a follow-up rather than risked here",
   * naming the risk exactly: the overlay positions blocks by arithmetic from midnight. That is what
   * `gridWindow.fromHour` now subtracts, in the two places that do the arithmetic
   * (`renderAppointmentBlock`'s `top`, and the scroll effect's fallback) — the current-time line needs no change
   * because it asks the DOM where its hour row is.
   *
   * ⚠️ **The window is a union, not a filter, and that is § 0 of the device contract**: it covers the clinic's
   * configured hours *and every appointment actually booked in the visible days*, so a 06:30 emergency or a visit
   * running past closing **extends** the grid rather than being hidden by it. No layout decision may remove a
   * capability — and an appointment the agenda declines to draw is the worst version of that, because the screen
   * answers « rien » about a patient who is coming.
   *
   * ⚠️ Whole hours, both ends. A visit ending at 18:20 pushes `toHour` to 19, because a row is an hour: stopping
   * at 18 would clip the last twenty minutes of a block that is drawn against the row height.
   */
  const gridWindow = useMemo(() => {
    if (showFullDay) return { fromHour: 0, toHour: 24 }

    let from = 24
    let to = 0
    for (const day of gridDays) {
      const open = openWindowFor(day, effectiveHours)
      if (!open) continue
      from = Math.min(from, open.fromHour)
      to = Math.max(to, open.toHour)
    }
    // Nothing configured (or every visible day closed): an unrestricted clinic gets the default frame, which the
    // booked appointments below then widen if they need to.
    if (from >= to) {
      from = DEFAULT_GRID_FROM_HOUR
      to = DEFAULT_GRID_TO_HOUR
    }

    for (const day of gridDays) {
      for (const appointment of appointmentsByDay.get(format(day, "yyyy-MM-dd")) ?? []) {
        const start = new Date(appointment.appointmentDateTime)
        const startMinutes = start.getHours() * 60 + start.getMinutes()
        const endMinutes = startMinutes + Math.max(parseDurationToMinutes(appointment.duration), 1)
        from = Math.min(from, start.getHours())
        to = Math.max(to, Math.ceil(endMinutes / 60))
      }
    }

    /*
     * ⚠️ **The current hour is part of the union too, and leaving it out silently deleted the « maintenant » line.**
     *
     * The line is positioned by asking the DOM for the row of the current hour (`[data-time-slot="18:00"]`), which
     * is what lets it re-base itself for free when the window moves. Trimming the grid made that row *conditional*:
     * this clinic opens 09:00–17:00, so from 17:00 (or before 09:00) the query found nothing, and the honest
     * `setCurrentTimePosition(null)` that a trimmed grid requires then removed the line altogether — every evening,
     * on the one mark that says where "now" is.
     *
     * So « maintenant » widens the window exactly the way a booked appointment does. `nowHour + 1` because a row is
     * an hour and the line sits *inside* it: at 18:39 the grid must render the 18:00 row for the line to have
     * somewhere to be.
     *
     * Only when today is actually on screen — extending a week in March because the wall clock says 18:39 would
     * add a row nothing can occupy.
     */
    if (todayIsInGrid) {
      from = Math.min(from, nowHour)
      to = Math.max(to, nowHour + 1)
    }

    return { fromHour: Math.max(0, from), toHour: Math.min(24, Math.max(to, from + 1)) }
    /*
     * ⚠️ `nowHour`, not `currentTime`. The clock state is a fresh `Date` every minute, so depending on it would
     * rebuild this object sixty times an hour — and two effects key off the window, one of them the initial scroll.
     * A once-a-minute `scrollTo` would drag the agenda back to the opening hour under the reader's eye. An hour
     * number changes twenty-four times a day, which is the real rate at which this answer changes.
     */
  }, [showFullDay, gridDays, effectiveHours, appointmentsByDay, todayIsInGrid, nowHour])

  /** The rendered hour rows, as their `HH:00` labels. */
  const visibleHours = useMemo(
    () =>
      Array.from({ length: gridWindow.toHour - gridWindow.fromHour }, (_, i) =>
        hourSlot(gridWindow.fromHour + i),
      ),
    [gridWindow],
  )

  /** Is the grid currently showing less than the whole day? Drives the « afficher les 24 heures » disclosure. */
  const isTrimmed = gridWindow.fromHour > 0 || gridWindow.toHour < 24

  /** The scrollport's own height, measured — the grid has no other way to know how much room it was given. */
  const [gridViewportHeight, setGridViewportHeight] = useState(0)

  /*
   * A trimmed window is usually SHORTER than the screen, and the leftover was painted as blank card: a clinic
   * open 09:00–17:00 is 8 rows = 384 px at `HOUR_HEIGHT` inside a ~640 px scrollport, so a third of the agenda
   * was white below the last hour — which reads as a rendering fault rather than as "the day is over". Growing
   * this one number is enough, because rows, blocks, the « maintenant » line and the drag hook's own cell rects
   * are all derived from it.
   *
   * ⚠️ **It only ever grows.** Shrinking to fit would clamp a 24-hour window to ~25 px/hour, at which a
   * 30-minute visit is 12 px — the degraded rendering `HOUR_HEIGHT`'s own docstring exists to prevent. Past the
   * point where the rows no longer fit, the scrollport goes back to scrolling.
   *
   * ⚠️ **Desktop only.** A phone shows one day and the vertical axis IS its scroll axis, so `HOUR_HEIGHT_PHONE`
   * is tuned for a fingertip rather than for a screenful — stretching a three-hour window over 600 px there
   * would put one appointment on a screen.
   */
  const fillHourHeight = useMemo(() => {
    if (isNarrow || gridViewportHeight <= 0 || visibleHours.length === 0) return baseHourHeight
    const room = gridViewportHeight - hourGridOffsetTop
    return Math.max(baseHourHeight, Math.floor(room / visibleHours.length))
  }, [isNarrow, gridViewportHeight, hourGridOffsetTop, visibleHours.length, baseHourHeight])
  /*
   * « Taille des créneaux » scales the FILLED height, not the 48 px floor: a clinic open 09:00–17:00 already fills
   * at ~80 px/h, so `max(48 × 1.5, 80)` would leave « Normale » looking exactly like « Compacte ». « Compacte » is the
   * agenda as it always was. The phone keeps its own hour (D7).
   */
  const hourHeight = isNarrow ? fillHourHeight : Math.round(fillHourHeight * SLOT_SIZE_SCALE[slotSize])

  /**
   * The hour at the top of the scrollport when the size changed — the scroll effect below puts it back there once
   * the rows have their new height, instead of jumping to « maintenant » or the opening hour.
   */
  const pendingScrollHourRef = useRef<number | null>(null)
  const changeSlotSize = (next: SlotSize) => {
    if (next === slotSize) return
    const scroller = scrollContainerRef.current
    // `scrollTop / hourHeight` hours below the first row: the sticky header covers the top of the scrollport by
    // exactly the offset the rows start at, so the two cancel.
    if (scroller && !isNarrow && view !== "month") {
      pendingScrollHourRef.current = gridWindow.fromHour + scroller.scrollTop / hourHeight
    }
    setSlotSize(next)
    writeSlotSize(user?.email, next)
  }

  /** The appointment overlay's own width — what one day's band is in px, for the overlap layout (D1). */
  const overlayRef = useRef<HTMLDivElement>(null)
  const [overlayWidth, setOverlayWidth] = useState(0)

  /* Re-measured on resize, not once on mount: the subscription banner and the filter-chips row both appear above
     this scrollport, and the deps are the four things that decide whether the ref points at anything at all. */
  useEffect(() => {
    const scroller = scrollContainerRef.current
    if (!scroller) return
    const overlay = overlayRef.current
    const measure = () => {
      setGridViewportHeight(scroller.clientHeight)
      setOverlayWidth(overlay?.clientWidth ?? 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    if (overlay) observer.observe(overlay)
    return () => observer.disconnect()
  }, [view, isNarrow, mounted, loading])

  /* The same measurement for the phone's Mois, which has no scrollport: the grid divides its own height between
     the month's rows, and the cell height is what decides how many names a day can name. */
  useEffect(() => {
    const grid = phoneMonthGridRef.current
    if (!grid) return
    const measure = () => setPhoneMonthCellPx(grid.firstElementChild?.getBoundingClientRect().height ?? 0)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [view, isNarrow, mounted, loading, phoneMonthRows])

  // Update current time every minute
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date())
    }, 60000) // Update every minute

    return () => clearInterval(interval)
  }, [])

  // Re-measured on everything that changes the header: the view (Jour and Semaine draw different ones), the
  // pointer class (a phone renders none), the mount gate — and any resize of the wrapper, e.g. a congé ribbon.
  useEffect(() => {
    const grid = hourGridRef.current
    const measure = () => setHourGridOffsetTop(grid?.offsetTop ?? 0)
    measure()
    if (!grid?.parentElement) return
    const observer = new ResizeObserver(measure)
    observer.observe(grid.parentElement)
    return () => observer.disconnect()
  }, [view, isNarrow, mounted, loading, hourHeight])

  // Calculate current time position based on actual DOM elements (day/week only — month has no time grid)
  useEffect(() => {
    if (!loading && view !== "month" && scrollContainerRef.current) {
      const now = currentTime
      const hours = now.getHours()
      const minutes = now.getMinutes()
      const currentHourSlot = hourSlot(hours)

      // Find the actual DOM element for the current hour slot
      const timeSlotElement = scrollContainerRef.current.querySelector(`[data-time-slot="${currentHourSlot}"]`) as HTMLElement

      if (timeSlotElement) {
        const slotTop = timeSlotElement.offsetTop
        // Must be `hourHeight`, not a second copy of the number: this used to be a hardcoded `35`, so any
        // change to the row height silently drifted the current-time line away from the appointment blocks.
        const minuteOffset = (minutes / 60) * hourHeight
        const totalPosition = slotTop + minuteOffset
        setCurrentTimePosition(totalPosition)
      } else {
        // ⚠️ The `else` is required now that the grid is trimmed. The current hour is not always a rendered row
        // — 22:30 on a grid closing at 18:00 — and leaving the last computed value in place would paint the
        // « maintenant » line at whatever hour it last measured, i.e. a red line asserting a time that is hours
        // wrong. `isCurrentTimeVisible` cannot cover this: it answers about the *day*, not the hour.
        setCurrentTimePosition(null)
      }
    }
    // `mounted`: the hour rows this measures do not exist until `matchMedia` has answered and the real grid
    // replaces the neutral skeleton, so without it the line would wait up to a minute for the next tick.
    // The window's two **bounds**, not the object: the rows this measures are the trimmed ones, so opening
    // « les 24 heures » (or a late appointment, or the hour turning) moves them and the line must re-measure
    // rather than wait a tick. `toHour` is in here for the case this effect's `else` exists for — crossing 17:00
    // in a 09:00–17:00 clinic makes the current hour's row *appear*, and the line has to notice.
  }, [currentTime, loading, view, selectedDate, mounted, hourHeight, gridWindow.fromHour, gridWindow.toHour])

  // Check if current time is in the visible date range
  const isCurrentTimeVisible = useMemo(() => {
    const now = currentTime
    if (view === "day") {
      return format(now, "yyyy-MM-dd") === format(selectedDate, "yyyy-MM-dd")
    } else {
      const weekStart = startOfWeek(selectedDate, { weekStartsOn: 1 })
      const weekEnd = addDays(weekStart, 6)
      const nowDateOnly = format(now, "yyyy-MM-dd")
      const weekStartDateOnly = format(weekStart, "yyyy-MM-dd")
      const weekEndDateOnly = format(weekEnd, "yyyy-MM-dd")
      return nowDateOnly >= weekStartDateOnly && nowDateOnly <= weekEndDateOnly
    }
  }, [view, selectedDate, currentTime])


  /**
   * The hour the grid opens on when "now" is not in view: **the earlier of the clinic's opening hour and the
   * first appointment actually booked** in the visible range.
   *
   * ⚠️ It was a hardcoded `08:00`, in a component that already has both halves of the real answer in scope
   * (`openWindowFor` and `clinicHours`, added for the closed-hours shading). A clinic opening at 07:00 therefore
   * opened its agenda with the first hour of the day already scrolled off the top, and a 06:30 emergency slot
   * was invisible until someone scrolled up looking for something they had no reason to believe was there —
   * which is the same class of defect as the empty-state overlay below: the screen answering « rien » when it
   * simply has not shown you.
   */
  const initialScrollHour = useMemo(() => {
    let hour = DEFAULT_GRID_FROM_HOUR
    const openHours = gridDays
      .map((day) => openWindowFor(day, effectiveHours)?.fromHour)
      .filter((h): h is number => h !== undefined)
    if (openHours.length > 0) hour = Math.min(...openHours)

    for (const day of gridDays) {
      for (const appointment of appointmentsByDay.get(format(day, "yyyy-MM-dd")) ?? []) {
        hour = Math.min(hour, new Date(appointment.appointmentDateTime).getHours())
      }
    }
    // Clamped into the rendered window: with the grid trimmed this is normally its very first row, but under
    // « afficher les 24 heures » the window is 0..24 while the interesting hour is still the opening one — and a
    // scroll target that is not a rendered row would fall through to the arithmetic fallback below.
    return Math.max(gridWindow.fromHour, Math.min(gridWindow.toHour - 1, hour))
  }, [gridDays, effectiveHours, appointmentsByDay, gridWindow])

  // Initial scroll position (AC-1): when today falls in the visible range, center the current-time
  // line in the viewport (Google-Calendar-like); otherwise open on `initialScrollHour`.
  useEffect(() => {
    if (loading || view === "month") return

    /*
     * ⚠️ `behavior: "smooth"` is an explicit option, and the CSS `scroll-behavior: auto !important` that
     * `globals.css` sets under `prefers-reduced-motion` does **not** override it — per spec that rule only
     * decides what `behavior: "auto"` means. So reduced motion is honoured here, in JS, or this would be the
     * one animation in the app that ignores the setting.
     */
    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    const behavior: ScrollBehavior = reducedMotion ? "auto" : "smooth"

    const positionScroll = () => {
      const container = scrollContainerRef.current
      if (!container || !container.querySelector('[data-time-slot]')) return false

      // A « Taille des créneaux » switch keeps the same hour at the top, and instantly: the reader asked for
      // bigger rows, not to be taken somewhere.
      const keepHour = pendingScrollHourRef.current
      if (keepHour !== null) {
        pendingScrollHourRef.current = null
        container.scrollTo({ top: Math.max(0, (keepHour - gridWindow.fromHour) * hourHeight), behavior: "auto" })
        return true
      }

      if (isCurrentTimeVisible) {
        const now = new Date()
        const currentHourSlot = `${String(now.getHours()).padStart(2, '0')}:00`
        const slotElement = container.querySelector(`[data-time-slot="${currentHourSlot}"]`) as HTMLElement | null
        if (slotElement) {
          const nowPosition = slotElement.offsetTop + (now.getMinutes() / 60) * hourHeight
          container.scrollTo({ top: Math.max(0, nowPosition - container.clientHeight / 2), behavior })
          return true
        }
      }

      /*
       * The opening hour at the top — read from the DOM, not computed as `hour * HOUR_HEIGHT`.
       *
       * ⚠️ That arithmetic silently assumed the hour grid began at the scroll container's top. Since AC-30
       * moved the day header INSIDE this scroller (it has to be, or it would not scroll sideways with its
       * columns), the grid now starts one header below — so the old expression landed ~8 AM *minus the
       * header* and the morning was cut off. Asking the row where it actually is cannot drift again,
       * whatever else is stacked above it. `offsetTop` is measured from the `relative` wrapper, which is the
       * scroller's content origin, so it is already in `scrollTop` coordinates.
       */
      const opening = container.querySelector(`[data-time-slot="${hourSlot(initialScrollHour)}"]`) as HTMLElement | null
      // ⚠️ The fallback is measured from the grid's FIRST RENDERED HOUR, not from midnight: since the grid is
      // trimmed to the clinic's window, `initialScrollHour * hourHeight` would scroll a whole opening-hour's worth
      // of rows too far — eight hours down an eleven-hour grid, i.e. straight to the bottom.
      container.scrollTo({
        top: opening ? opening.offsetTop : Math.max(0, initialScrollHour - gridWindow.fromHour) * hourHeight,
        behavior,
      })
      return true
    }

    if (!positionScroll()) {
      const timer = setTimeout(positionScroll, 150)
      return () => clearTimeout(timer)
    }
    // `isNarrow` is a dependency because the week time grid is not rendered at all below `md:` — crossing the
    // breakpoint mounts it for the first time, and without a re-run it would sit at midnight instead of the
    // opening hour. `mounted` is one for the same reason: nothing but a neutral skeleton exists until
    // `matchMedia` has answered, so this must run again once the real grid is in the DOM to measure.
    // `gridWindow.fromHour` keeps the *same hours* under the eye when rows are added above the ones being read
    // (switching to « les 24 heures »), which `scrollTop` alone would render as a jump into the middle of the night.
    //
    // ⚠️ **`fromHour`, never the `gridWindow` object.** The window is rebuilt every time the wall-clock hour turns
    // (« maintenant » is part of its union), so depending on the object would re-run this — a `scrollTo` on the
    // hour, every hour, dragging the agenda away from whatever the user had scrolled to. `toHour` is deliberately
    // absent for the same reason: rows appended at the bottom move nothing that is already on screen.
  }, [view, selectedDate, loading, isCurrentTimeVisible, isNarrow, mounted, hourHeight, initialScrollHour, gridWindow.fromHour])

  /**
   * All appointments starting on the given day (already status-filtered), **earliest first**. Each is rendered
   * exactly once by the overlay below (AC-4), replacing the old per-hour-slot duplication.
   *
   * ⚠️ The returned array is the index's own bucket, so callers must not `.sort()` it — that mutates the memo.
   * They no longer need to: the index sorts every bucket once, which is what the three callers each did by hand.
   */
  const getAppointmentsForDay = (date: Date): AppointmentDto[] =>
    appointmentsByDay.get(format(date, "yyyy-MM-dd")) ?? []

  // Horizontal band (as CSS calc expressions, without the wrapping `calc()`) for a day's appointment
  // column. Day view uses the full width right of the 60px time gutter; week view uses one of 7 equal
  // day columns. `placementStyle` places a visit inside this band from the overlap layout's answer.
  // Derived from `gutterPx`, never a second copy of it: a phone's gutter is 48px, and a hardcoded 64/70 there
  // left every block overhanging its own column by the difference.
  const dayBandLeftExpr = `${gutterPx + 4}px`
  const dayBandWidthExpr = `100% - ${gutterPx + 10}px`
  /*
   * ⚠️ `gutterPx`, not the literal `60` these two carried, and that is the week grid's half of the same rule the
   * day band already followed. A phone's week gutter is 44 px (`GUTTER_PHONE`/`WEEK_COLS_PHONE`), so with 60
   * hardcoded here every block on the phone's Semaine would sit 16 px right of its own column and the last day
   * would overhang the grid — the arithmetic-error-shaped rendering glitch the `WEEK_COLS` note describes.
   *
   * The inset shrinks with the column: 2 px a side on a ~45 px phone track instead of the desktop's 2/4, or a
   * quarter-hour block loses a fifth of its width to breathing room it has nowhere to take from.
   */
  const weekBandInset = isNarrow ? 1 : 2
  const weekBandLeftExpr = (dayIndex: number) =>
    `${gutterPx}px + ((100% - ${gutterPx}px) / 7) * ${dayIndex} + ${weekBandInset}px`
  const weekBandWidthExpr = `(100% - ${gutterPx}px) / 7 - ${weekBandInset * 2}px`

  /** The band's width in px, as the two expressions above resolve against the measured overlay — `0` until then. */
  const dayBandPx = overlayWidth > 0 ? overlayWidth - (gutterPx + 10) : 0
  const weekBandPx = overlayWidth > 0 ? (overlayWidth - gutterPx) / 7 - weekBandInset * 2 : 0
  const overlapLayout = isNarrow ? OVERLAP_LAYOUT_PHONE : OVERLAP_LAYOUT_DESKTOP

  /** The whole band — a lone visit, a phone Semaine cluster, and the drag previews. */
  const bandStyle = (leftExpr: string, widthExpr: string): CSSProperties => ({
    left: `calc(${leftExpr})`,
    width: `calc(${widthExpr})`,
  })

  /**
   * **The one place a placement becomes CSS.** Still `calc()` against the band, so a window resized between two
   * measurements moves nothing sideways:
   *
   *   inset = depth × indent · avail = band − inset
   *   left  = band.left + inset + avail × slot / slots · width = avail × span / slots (− 2 px before a neighbour)
   */
  const placementStyle = (leftExpr: string, widthExpr: string, placement: Placement): CSSProperties => {
    const inset = placement.depth * overlapLayout.indentPx
    const span = placement.kind === "block" ? placement.span : 1
    if (placement.slots <= 1 && inset === 0) return bandStyle(leftExpr, widthExpr)
    const avail = inset > 0 ? `(${widthExpr} - ${inset}px)` : `(${widthExpr})`
    const start = inset > 0 ? `(${leftExpr}) + ${inset}px` : `(${leftExpr})`
    const gap = placement.slot + span < placement.slots ? " - 2px" : ""
    return {
      left: `calc(${start} + ${avail} * ${placement.slot} / ${placement.slots})`,
      width: `calc(${avail} * ${span} / ${placement.slots}${gap})`,
    }
  }

  /** What the overlap layout reads of a visit: its start and its LIVE end, the one the block draws (E4). */
  const layoutInputOf = (appointment: AppointmentDto): LayoutInput => {
    const start = new Date(appointment.appointmentDateTime)
    const startMin = start.getHours() * 60 + start.getMinutes()
    const minutes = liveBlockMinutes(appointment, parseDurationToMinutes(appointment.duration), currentTime.getTime())
    return { id: appointment.id, startMin, endMin: startMin + Math.max(minutes, 1) }
  }

  /* ── The two grid gestures: drag empty hours to book a span, drag a block to move it ───────────────────── */

  /** `yyyy-MM-dd` → the `Date` of that grid column, so a gesture's day key resolves without re-parsing a string. */
  const gridDayByKey = useMemo(() => {
    const byKey = new Map<string, Date>()
    for (const day of gridDays) byKey.set(format(day, "yyyy-MM-dd"), day)
    return byKey
  }, [gridDays])

  /**
   * Where a provisional band sits — **the same arithmetic `renderAppointmentBlock` uses**, and reusing it rather
   * than re-deriving it is the point: a selection that painted a pixel off the block it is about to become would
   * read as the grid being imprecise about time.
   */
  const gridBandStyle = (dayKey: string, fromMinutes: number, spanMinutes: number): CSSProperties | null => {
    const dayIndex = gridDays.findIndex((day) => format(day, "yyyy-MM-dd") === dayKey)
    if (dayIndex < 0) return null
    const position =
      view === "week"
        ? bandStyle(weekBandLeftExpr(dayIndex), weekBandWidthExpr)
        : bandStyle(dayBandLeftExpr, dayBandWidthExpr)
    return {
      ...position,
      top: `${hourGridOffsetTop + ((fromMinutes - gridWindow.fromHour * 60) / 60) * hourHeight}px`,
      // A floor of 4 px so a zero-length selection (the drag has not left its first unit yet) is still a visible
      // hairline rather than nothing at all — the user is holding the pointer down and must see that it took.
      height: `${Math.max((spanMinutes / 60) * hourHeight, 4)}px`,
    }
  }

  /**
   * What an hour cell must carry for a drag to identify it — spread, never retyped per branch.
   *
   * `data-time-slot` rides along because the two things that read the grid from the DOM (the « maintenant » line
   * and the initial scroll) key on it, and Jour and Semaine render the cell from two different branches: writing
   * the set out twice is how one of them ends up with a cell the drag can see and the scroll cannot.
   */
  const cellDataProps = (day: Date, hour: number) => ({
    [AGENDA_CELL_ATTR]: "",
    "data-agenda-day": format(day, "yyyy-MM-dd"),
    "data-agenda-hour": hour,
    "data-time-slot": hourSlot(hour),
  })

  /** The appointment whose move is in flight — the block dims rather than pretending the new time is saved. */
  const [movingId, setMovingId] = useState<string | null>(null)
  /**
   * The refusal a drop met, if any: the server's own French sentence for the two advisory codes, ours for the
   * past-time case — which no backend refuses, so both booking dialogs already ask it client-side and this is the
   * third caller of the same question rather than a new rule.
   */
  const [movePrompt, setMovePrompt] = useState<{ kind: "overlap" | "hours" | "past"; message: string } | null>(null)
  const pendingMoveRef = useRef<{ appointment: AppointmentDto; start: Date } | null>(null)
  /**
   * ⚠️ **Merged, and a ref.** A single drop can trip all three — an emergency squeezed into an occupied slot on a
   * Saturday morning — and each confirmation re-sends, so granting one as a fresh boolean would un-grant the last
   * and loop. It is a ref because the confirmation re-submits in the same tick a state update would miss, which is
   * the trap `create-appointment-dialog.tsx` documents for the identical shape.
   */
  const moveGrantsRef = useRef({ hours: false, overlap: false, past: false })

  const submitMove = useCallback(async () => {
    const pending = pendingMoveRef.current
    if (!pending) return
    const { appointment, start } = pending

    if (!moveGrantsRef.current.past) {
      const nowFloored = new Date()
      nowFloored.setSeconds(0, 0)
      if (start.getTime() < nowFloored.getTime()) {
        setMovePrompt({
          kind: "past",
          message: "L'heure choisie est déjà passée. Voulez-vous quand même déplacer ce rendez-vous ?",
        })
        return
      }
    }

    setMovingId(appointment.id)
    try {
      /*
       * ⚠️ **Only the instant, the version and the granted overrides.** Every other key on this payload is
       * tri-state, and `durationMinutes`, `procedures` and `status` are each omitted on purpose: sending the acts
       * would replace them, sending the statut would re-assert whatever this render happens to hold (the L2a
       * defect `edit-appointment-dialog.tsx` names), and sending the duration would let a move quietly relengthen
       * a visit — AC-5 says a moved appointment keeps its own length.
       */
      /*
       * The version is re-read, not taken from the calendar's own list.
       *
       * A calendar can sit open for hours, and the version on this card is as old as the last refetch — so a
       * move would 409 over the clinic's own earlier writes (the post-commit Google Calendar push stamps
       * `GoogleCalendarEventId` after the response has gone out, which alone is enough to age every card).
       * Nothing is lost by refreshing it: the payload below carries only the new instant, so a colleague's
       * edit to any other field survives the move untouched.
       */
      const current = await appointmentsApi.get(appointment.id).catch(() => appointment)
      await appointmentsApi.update(appointment.id, {
        appointmentDateTime: start.toISOString(),
        version: current.version,
        allowOutsideWorkingHours: moveGrantsRef.current.hours || undefined,
        allowOverlap: moveGrantsRef.current.overlap || undefined,
      })
      pendingMoveRef.current = null
      toast.success("Rendez-vous déplacé", {
        description: `${appointment.patientName} · ${format(start, "EEEE d MMMM à HH:mm", { locale: fr })}`,
      })
      onChanged?.()
      void refetch()
    } catch (err) {
      if (err instanceof ApiError) {
        // Advisory as on create and on edit — and guarded on the grant, so a re-send that still refuses
        // surfaces as a real error instead of re-asking for ever.
        if (err.code === ApiErrorCode.SlotTaken && !moveGrantsRef.current.overlap) {
          setMovePrompt({ kind: "overlap", message: err.message })
          return
        }
        if (err.code === ApiErrorCode.OutsideWorkingHours && !moveGrantsRef.current.hours) {
          setMovePrompt({ kind: "hours", message: err.message })
          return
        }
        // A peer moved the same appointment first. The server's sentence says so; the refetch is what stops the
        // grid disagreeing with the database about a visit's time.
        if (err.status === 409) void refetch()
      }
      pendingMoveRef.current = null
      showErrorToast(err)
    } finally {
      setMovingId(null)
    }
  }, [onChanged, refetch])

  const handleMoveDrop = useCallback(
    (appointment: AppointmentDto, target: AgendaCellTarget) => {
      const day = gridDayByKey.get(target.dayKey)
      if (!day) return
      const start = new Date(day)
      start.setHours(0, 0, 0, 0)
      start.setMinutes(target.minutes)

      // Dropped back where it already was: no request at all (AC-7). Compared on the minute, because a
      // Google-synced appointment keeps its stored seconds and would otherwise never look equal to a snapped slot.
      const current = new Date(appointment.appointmentDateTime)
      current.setSeconds(0, 0)
      if (current.getTime() === start.getTime()) return

      pendingMoveRef.current = { appointment, start }
      moveGrantsRef.current = { hours: false, overlap: false, past: false }
      void submitMove()
    },
    [gridDayByKey, submitMove],
  )

  const handleCreateSpan = useCallback(
    (dayKey: string, startMinutes: number, durationMinutes: number) => {
      const day = gridDayByKey.get(dayKey)
      if (!day) return
      onTimeSlotClick?.(day, clockOfMinutes(startMinutes), durationMinutes)
    },
    [gridDayByKey, onTimeSlotClick],
  )

  const handleCellClick = useCallback(
    (dayKey: string, minutes: number) => {
      const day = gridDayByKey.get(dayKey)
      // The half hour the press landed on, never the row's hour: `clockOfMinutes` is the same reader the span
      // gesture uses, so a click and a one-cell drag cannot disagree about what 11:30 is called.
      if (day) onTimeSlotClick?.(day, clockOfMinutes(minutes))
    },
    [gridDayByKey, onTimeSlotClick],
  )

  const gridDrag = useAgendaGridDrag({
    // Mois has no hour cells, so there is nothing to drag across there; `loading` is in here because the cells
    // this measures do not exist yet.
    //
    // ⚠️ The phone's Semaine is **in** now — it used to be excluded because it rendered a list of days rather
    // than a grid. It has real hour cells, so a tap on one books that hour exactly as Jour's does; the sideways
    // swipe cannot be confused with it, because on a coarse pointer the gesture arms on a ~350 ms press with
    // under 10 px of travel and a swipe abandons it outright.
    enabled: mounted && !loading && view !== "month",
    coarsePointer,
    containerRef: scrollContainerRef,
    // The rendered window and the row height are what every cell's position is made of — see the hook's note on
    // why a change cancels an in-flight drag rather than remapping it.
    geometryKey: `${view}-${gridWindow.fromHour}-${gridWindow.toHour}-${hourHeight}`,
    onCreateSpan: handleCreateSpan,
    onCellClick: handleCellClick,
    onMoveDrop: handleMoveDrop,
  })

  /** The provisional span's geometry, or null when nothing is being dragged (or the day left the grid mid-drag). */
  const createSelectionStyle = gridDrag.createSelection
    ? gridBandStyle(
        gridDrag.createSelection.dayKey,
        gridDrag.createSelection.fromMinutes,
        gridDrag.createSelection.toMinutes - gridDrag.createSelection.fromMinutes,
      )
    : null

  /**
   * Where the dragged block would land. Sized by the appointment's **own** duration, which is what makes the
   * preview honest: a move never changes how long a visit is (AC-5), so a ghost the height of the pointer's travel
   * would be advertising a resize this feature deliberately does not do.
   */
  const moveGhostStyle = gridDrag.moveDrag
    ? gridBandStyle(
        gridDrag.moveDrag.target.dayKey,
        gridDrag.moveDrag.target.minutes,
        Math.max(parseDurationToMinutes(gridDrag.moveDrag.appointment.duration), AGENDA_SNAP_MINUTES),
      )
    : null

  /**
   * The one desktop block whose hover card is open (D9). Controlled, so a drag can hold every card shut and a click
   * can close the card before the RDV window opens over it.
   */
  const [hoverCardId, setHoverCardId] = useState<string | null>(null)

  // Render an appointment as a single continuous block, positioned by its start minute and sized
  // proportionally to its true duration, with a minimum height for legibility (AC-4). The block is an
  // absolute child of the scroll container (like the current-time line), so it scrolls with content.
  const renderAppointmentBlock = (
    appointment: AppointmentDto,
    positionStyle: CSSProperties,
    minutesToNextStart: number,
    // Lanes the block shares its column with — a phone's Semaine name only wraps when it has the column alone.
    colCount: number,
    // `cascaded`: painted ON TOP of a visit still running (D2), so it carries a card-coloured outline as its edge.
    { cascaded = false }: { cascaded?: boolean } = {},
  ) => {
    const aptStart = new Date(appointment.appointmentDateTime)
    const durationMinutes = parseDurationToMinutes(appointment.duration)
    // Salle d'attente, round 2. A patient still « au fauteuil » past his booking grows the block to now (E4), so the
    // desk sees the delay before the next patient asks; the block says who is here (E3); and a visit finished on the
    // board, whose RDV took the real chair time, says when it had been booked (Q1).
    const shownMinutes = liveBlockMinutes(appointment, durationMinutes, currentTime.getTime())
    const presence = boardPresenceWord(appointment.waitingRoom)
    const plannedStart = appointment.waitingRoom?.plannedStartUtc ? new Date(appointment.waitingRoom.plannedStartUtc) : null
    const startMinutesOfDay = aptStart.getHours() * 60 + aptStart.getMinutes()
    // `hourGridOffsetTop`, not bare arithmetic: the sticky day header sits above the grid inside the same
    // positioned wrapper, and the current-time line already accounts for it by reading the DOM.
    //
    // ⚠️ `- gridWindow.fromHour * 60` is the whole of the grid-trimming fix. The grid no longer starts at midnight,
    // so a block positioned from midnight lands `fromHour` rows too low — a 09:00 visit painted at 17:00 on a grid
    // opening at 08:00. It is subtracted here and in the scroll fallback above, and **nowhere else**: the
    // current-time line asks the DOM for its row's `offsetTop`, so it re-bases itself for free.
    const minutesIntoGrid = startMinutesOfDay - gridWindow.fromHour * 60
    const top = hourGridOffsetTop + (minutesIntoGrid / 60) * hourHeight

    /*
     * ── The height arithmetic, which is the whole of fixes (9) and (10) ──────────────────────────────────────
     *
     *   natural   = duration/60 × hourHeight   — the honest height, what the hour ruler says
     *   floor     = 28 px on a phone, 18 px on a desk machine (see MIN_APPT_HEIGHT_PHONE)
     *   roomBelow = distance to the next appointment's START, from `layoutDayAppointments`
     *
     *   height    = max(natural, min(floor, roomBelow))
     *
     * The `min` is the load-bearing half. A 15-minute visit is 16 px at `HOUR_HEIGHT_PHONE` (12 px on a desktop)
     * and consecutive quarter-hour visits sit exactly that far apart, so a bare `max(natural, floor)` clamps the
     * 09:00 block to 28 px and paints 12 px of it over the 09:15 one. The overlap layout cannot rescue that:
     * the two do not overlap **in time**, so they are never in one cluster and never get side-by-side lanes —
     * the defect looks like a rendering bug and is arithmetic. Clamping by the real room below means a short
     * visit grows to the floor when it is alone (the common case, and the reason for the floor) and keeps its
     * true 16 px when it has a neighbour (where growing it would lie about the schedule anyway).
     */
    const naturalHeight = (shownMinutes / 60) * hourHeight
    const heightFloor = isNarrow ? MIN_APPT_HEIGHT_PHONE : MIN_APPT_HEIGHT
    const roomBelow = Number.isFinite(minutesToNextStart)
      ? (minutesToNextStart / 60) * hourHeight
      : Number.POSITIVE_INFINITY
    const height = Math.max(naturalHeight, Math.min(heightFloor, roomBelow))

    const isVerySmall = height < 30
    const isSmall = height < 48
    /** Enough painted height for the sync badge row *under* the name and the time+act line — see its own note below. */
    const hasRoomForSync = height >= 62
    const actsSummary = appointmentActsSummary(appointment)
    const actsCount = appointmentActsCount(appointment)
    const colorStyle = appointmentAppearance(appointment, hue.hueOf(appointment), { contour: true })
    const tone = appointmentTone(appointment)
    const statusLabel = appointmentStatusLabel(appointment.status)
    // ⚠️ A séance that is one étape of a treatment must not look like a loose visit — see `isPlanSeance`.
    const planSeance = isPlanSeance(appointment)

    /*
     * ── Drag-to-move, on the block ────────────────────────────────────────────────────────────────────────
     *
     * ⚠️ AC-9: a **cancelled or completed** visit is not draggable. Moving one asserts a change to something that
     * has already happened or has already been called off, and both are corrected through the edit dialog — which
     * the block still opens on click, so this removes no capability (§ 0).
     *
     * ⚠️ `onClick` stays, guarded, rather than the gesture claiming the tap: the phone branch below is a real
     * `<button>`, so Enter and Space produce a `click` and **no pointer events at all**. What a click cannot know
     * on its own is whether a drag preceded it — browsers synthesise one after a pointer release — hence the
     * guard, without which moving an appointment would also re-open its dialog on top of the grid.
     *
     * ⚠️ Every block goes `pointer-events-none` while any drag is painting, not just the dragged one. The drop
     * target is resolved with `elementFromPoint`, and an appointment block is a sibling of the hour grid rather
     * than a child of a cell — so a block left interactive is a hole in the grid that a drop cannot land on.
     */
    const canonicalStatus = normalizeStatus(appointment.status)
    const isDraggable = canonicalStatus !== "Cancelled" && canonicalStatus !== "Completed"
    const isBeingDragged = gridDrag.moveDrag?.appointment.id === appointment.id
    const isBeingSaved = movingId === appointment.id
    const onBlockPointerDown = isDraggable
      ? (event: React.PointerEvent<HTMLElement>) =>
          gridDrag.beginAppointmentGesture(event, appointment, {
            dayKey: format(aptStart, "yyyy-MM-dd"),
            minutes: startMinutesOfDay,
          })
      : undefined
    const onBlockClick = (event: React.MouseEvent) => {
      event.stopPropagation()
      if (gridDrag.didConsumeGesture()) return
      onAppointmentClick?.(appointment)
    }
    const dragClasses = cn(
      gridDrag.dragActive && "pointer-events-none",
      isBeingDragged && "opacity-40",
      // In flight, and deliberately still at its OLD position: the grid must never show a time that was not
      // saved (AC-8), so the block dims where it is and moves only once the refetch confirms it.
      isBeingSaved && "opacity-60",
    )
    // The name a screen reader (and the hover tooltip) gets. Status is in it because status is now *paint* on
    // the block — a struck-through, dashed or ringed block states something, and until this it stated it to
    // sighted users only.
    // J3: on a finished visit the act is the one BOOKED — its fiche may record another — so it says « prévu ».
    const bookedActPrefix = canonicalStatus === "Completed" ? "prévu : " : ""
    // The booked slot never moves for a retard; this mark is the only place the agenda states one.
    const lateArrival = appointment.lateArrivalMinutes ?? 0
    const replyRow = patientReplies?.get(appointment.id)
    const reply = replyBadge(replyRow, appointment.status, lateArrival)
    const doctorName = blockDoctorName(appointment)
    const doctorChip = renderDoctorChip(appointment)
    const blockLabel = `${appointment.patientName} · ${format(aptStart, "HH:mm")}${
      plannedStart ? ` (prévu ${format(plannedStart, "HH:mm")})` : ""
    } · ${durationMinutes} min · ${statusLabel}${presence ? ` · ${presence}` : ""}${
      doctorName ? ` · avec ${doctorName}` : ""
    }${
      lateArrival > 0 ? ` · arrivé avec ${lateArrival} min de retard` : ""
    }${reply ? ` · ${reply.sentence}` : ""}${actsSummary ? ` · ${bookedActPrefix}${actsSummary}` : ""}${
      planSeance ? " · séance d'un devis" : ""
    }`
    // An open cancel request is the one answer that asks the desk to act, so it marks the whole block — an
    // OUTLINE, because the ring and the box-shadow already carry the statut and the hover.
    const cancelRequestClass = reply?.tone === "cancel" && "outline-2 outline-dashed outline-destructive -outline-offset-2"

    /*
     * The phone block is a different shape, not the desktop block scaled down.
     *
     * A 390px-wide block has room for one line, and everything the desktop puts on that line competes with the
     * patient's name for it: a duration badge (which the block's own HEIGHT already states), an acts badge, a
     * « non synchronisé » badge and an « Envoyer » button. That row is most of what made Jour feel crowded, and
     * the Google-Agenda controls in particular are an admin errand — not something a dentist reaches for while
     * looking at this afternoon. So on a phone a block says: who, and — when it is tall enough to have a second
     * line — from when, plus the acts. Both remain fully available from `md:` up, and tapping the block still
     * opens the edit dialog where the sync state is shown.
     *
     * ⚠️ A real `<button>`, unlike its desktop twin. It carries no nested control here, so it can be one — and
     * an appointment is a thing you should be able to reach with a keyboard. The desktop block hosts the
     * « Envoyer » button, so making *that* one a button would nest two buttons (invalid DOM), and `role="button"`
     * would be worse still: it makes its descendants presentational and would hide « Envoyer » from AT entirely.
     *
     * ⚠️ Deliberately **no `touch-target`**. The utility overlays a 44 px `::after`, and this element is
     * `overflow-hidden` (it has to be — that is what clips the second line), so the overlay would be clipped to
     * the block's own box and buy exactly nothing. With side-by-side lanes it would also straddle a neighbour.
     * The 28 px floor above is real painted pixels instead, which is a hit area that actually exists.
     */
    if (isNarrow) {
      // Below 40 px there are two lines to fit in ~32 px, so both tighten their leading. Left at 1.3 the pair
      // measures ~30 px inside a 32 px block and the second line is clipped — which is how a 30-minute visit
      // ended up showing only a name on a row height that was doubled to give it two.
      const tightLines = height < 40
      /*
       * ⚠️ **A phone's Semaine column is ~45 px wide, so the block is a colour and a word.**
       *
       * The second line ("09:30 · devis") is dropped there and the padding halves: at 45 px minus 3 px of statut
       * strip and 2×6 px of `px-1.5`, « 09:30 » alone measures wider than the box, so it would render as a
       * clipped time under a clipped name and say less than either does alone. Jour keeps both lines — it has
       * the whole width of the screen — which is exactly the split Google Agenda's own two phone views make.
       */
      const narrowColumn = view === "week"
      // A ~45 px column fits ~6 characters, so « Benkhalifa » on one line is « Benkh… »: wrap the name over the
      // lines the block's own height pays for, which is what Google Agenda's phone Semaine does.
      //
      // ⚠️ Only when the block has the column to itself. Two lanes leave ~22 px, where wrapping breaks the name
      // into a stack of single characters — that reads as a rendering fault, where « E… » reads as no room.
      const nameWraps = narrowColumn && colCount <= 1
      const nameLines = Math.min(
        PHONE_WEEK_NAME_CLAMP.length - 1,
        Math.max(1, Math.floor(height / PHONE_WEEK_NAME_LINE_PX)),
      )
      return (
        <button
          key={appointment.id}
          type="button"
          className={cn(
            "pointer-events-auto absolute z-20 flex cursor-pointer flex-col overflow-hidden rounded-md text-start transition-[box-shadow,transform] duration-[160ms] ease-snap active:scale-[0.99]",
            colorStyle.className,
            narrowColumn ? "px-1 py-0" : tightLines ? "px-1.5 py-0" : "px-1.5 py-0.5",
            // Clearance for the 3px statut strip. After the padding shorthand, so tailwind-merge lets it win on
            // the inline-end side only.
            narrowColumn ? "pe-1.5" : "pe-2",
            // A cascaded block's edge (D10). `outline-card` would also recolour the focus ring `globals.css` draws
            // with `outline`, so the focus state restates the ring.
            cascaded &&
              "outline outline-[1.5px] outline-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            cancelRequestClass,
            dragClasses,
          )}
          style={{ top: `${top}px`, height: `${height}px`, ...positionStyle, ...colorStyle.style }}
          onPointerDown={onBlockPointerDown}
          onClick={onBlockClick}
          title={blockLabel}
          aria-label={blockLabel}
        >
          {/* The statut, as a full-height strip on the opposite edge from the act's rail. It is the only status
              treatment that survives a 12px block, which on a phone's 64px hour is a quarter-hour visit. The
              label already carries the status in words for a screen reader (`blockLabel`), so this is
              `aria-hidden` decoration. */}
          {renderStatusEdge(appointment)}
          <span className="flex min-w-0 items-center gap-1">
            {tone === "negative" && !narrowColumn && <UserX className="h-3 w-3 shrink-0" aria-hidden="true" />}
            <span
              className={cn(
                "min-w-0 font-semibold",
                // `break-words`, not `[overflow-wrap:anywhere]`: a name only breaks mid-word when the word
                // cannot fit a line of its own, which at this width it usually cannot.
                nameWraps ? cn("break-words", PHONE_WEEK_NAME_CLAMP[nameLines]) : "truncate",
                narrowColumn || isVerySmall || tightLines ? "text-2xs leading-[1.15]" : "text-xs leading-[1.3]",
              )}
            >
              {appointment.patientName}
            </span>
            {!narrowColumn && lateArrival > 0 && (
              <span aria-hidden="true" className="shrink-0 text-2xs font-semibold tabular-nums text-warning-ink">
                +{lateArrival}
              </span>
            )}
            {!narrowColumn && reply && (
              <ReplyMark tone={reply.tone} lateMinutes={replyRow?.answer.lateMinutes ?? null} />
            )}
          </span>
          {/* 30, not 40. A 30-minute visit — the default — is exactly 32 px at `HOUR_HEIGHT_PHONE`, so a 40 px
              gate excluded the single most common appointment in the app from ever showing its start time, and
              the taller phone row bought the standard case nothing at all. */}
          {!narrowColumn && height >= 30 && (
            <span
              className={cn(
                "truncate text-2xs opacity-75",
                tightLines ? "leading-[1.15]" : "leading-[1.3]",
              )}
            >
              {doctorChip && <>{doctorChip} </>}
              {format(aptStart, "HH:mm")}
              {plannedStart && ` (prévu ${format(plannedStart, "HH:mm")})`}
              {presence && ` · ${presence}`}
              {planSeance && " · devis"}
              {actsSummary ? ` · ${bookedActPrefix}${actsSummary.split(" + ")[0]}` : ""}
            </span>
          )}
        </button>
      )
    }

    // A mouse gets the hover card (D9); a finger never does — Radix ignores touch, and a coarse pointer is a tablet
    // whose « hover » is the tap that opens the RDV window anyway.
    const hoverCardOn = !coarsePointer
    const block = (
      <div
        key={appointment.id}
        className={cn(
          // Press feedback on the block itself: it is the primary click target of the whole screen and had
          // none. Kept at 0.99 because the block is absolutely positioned against its neighbours — anything
          // stronger reads as the appointment jumping out of its slot rather than being pressed.
          "pointer-events-auto absolute z-20 flex flex-col overflow-hidden rounded transition-[box-shadow,transform] duration-[160ms] ease-snap hover:shadow-md active:scale-[0.99]",
          // A grab cursor is the only affordance a mouse gets for the move gesture, and it is honest: a block that
          // cannot be dragged (annulé, terminé) keeps the plain pointer rather than promising one.
          isDraggable ? (isBeingDragged ? "cursor-grabbing" : "cursor-grab") : "cursor-pointer",
          colorStyle.className,
          isVerySmall ? "px-1 py-0" : isSmall ? "p-1" : "p-1.5",
          // Clearance for the 3px statut strip — after the padding shorthand so tailwind-merge lets it win on
          // the inline-end side alone. The quick-status chevron sits at that end and must not straddle it.
          "pe-2",
          // D11: the block measures ITS OWN width — a cascaded or laned block is narrower than its day column.
          "@container",
          // D10: painted over a visit still running, so it needs an edge; `box-shadow` is taken (hover, « En cours »).
          cascaded && "outline outline-[1.5px] outline-card",
          cancelRequestClass,
          dragClasses,
        )}
        style={{ top: `${top}px`, height: `${height}px`, ...positionStyle, ...colorStyle.style }}
        onPointerDown={onBlockPointerDown}
        onClick={(event) => {
          setHoverCardId(null)
          onBlockClick(event)
        }}
        // One tooltip, never two: where the hover card is mounted it says all this and more.
        title={hoverCardOn ? undefined : blockLabel}
        aria-label={blockLabel}
      >
        {/* The statut strip — see `renderStatusEdge`. `aria-hidden`: `blockLabel` already states the status in
            words, so this adds a channel for the eye and nothing for a screen reader to repeat. */}
        {renderStatusEdge(appointment)}
        {/*
          ── What a block says, and why the duration badge is gone ────────────────────────────────────────────
          A one-hour visit in Semaine is 48 px tall and about 120 px wide. It used to spend that width on the
          patient's name — truncated to « oumayma be… » — plus a `60m` badge, and the badge is the one token on it
          that carries **no** information: the block's own HEIGHT states the duration, measured against the hour
          ruler two centimetres to its left. The phone branch above already says exactly that in its own comment
          and drops the badge for that reason; the desktop kept it, so the desktop paid ~34 px of its scarcest
          axis to repeat what the geometry already said, and the name lost the room.

          What replaces it is what the week grid genuinely could not tell you: **the start time and the act**.
          The start was desktop-only-missing (the phone branch shows it), and the act name was reserved for Jour —
          so in Semaine « qu'est-ce que je fais à 14 h ? » had no answer without opening the appointment.

          ⚠️ The second line is `truncate`, never wrapped: a wrapped act name grows the text past a block sized by
          duration, and the overflow is clipped mid-word rather than ellipsised — which reads as a rendering fault.
        */}
        <div className="flex min-w-0 items-center gap-1.5">
          {tone === "negative" && <UserX className="h-3 w-3 shrink-0" aria-hidden="true" />}
          <span
            className={cn(
              "min-w-0 flex-1 truncate font-semibold",
              isVerySmall ? "text-2xs leading-[1.1]" : isSmall ? "text-xs leading-[1.2]" : "text-sm leading-[1.3]",
            )}
          >
            {appointment.patientName}
          </span>
          {/* A block under 30 px has no second line — a 30-minute visit, the default, is 24 px here — so the
              dentist's initials ride on the name row instead, at a 12 px line to fit (cabinet-de-groupe QA F1). */}
          {isVerySmall && renderDoctorChip(appointment, "leading-3")}
          {/* A 30-min visit — the default — is 24 px here, so the answer rides on the name row too, at 12 px. */}
          {isVerySmall && reply && (
            <ReplyMark tone={reply.tone} lateMinutes={replyRow?.answer.lateMinutes ?? null} className="h-3" />
          )}
          {!isVerySmall && lateArrival > 0 && (
            <span
              aria-hidden="true"
              // Below 6rem of block (D11) the name needs the row; the hover card and `aria-label` still say it.
              className="inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full bg-white/60 px-1 text-2xs font-semibold leading-none tabular-nums text-warning-ink dark:bg-background/50 @max-[6rem]:hidden"
            >
              <Clock className="size-2.5" />+{lateArrival}
            </span>
          )}
          {!isVerySmall && reply && (
            <ReplyMark
              tone={reply.tone}
              lateMinutes={replyRow?.answer.lateMinutes ?? null}
              // The word only in Jour: in a Semaine column it would take the patient's name.
              word={view === "day" && !isSmall && reply.tone !== "late" ? reply.short : undefined}
            />
          )}
          {/* The multi-act signal stays a badge: it is a *count*, so it must not be mistaken for the act's name,
              and it is the one thing a grouped séance cannot say any other way at this width. */}
          {!isVerySmall && actsCount > 1 && (
            <Badge
              variant="secondary"
              className="h-4 shrink-0 border-0 bg-white/50 px-1.5 text-2xs leading-none dark:bg-background/50 @max-[6rem]:hidden"
              title={actsSummary ?? undefined}
            >
              {actsCount} actes
            </Badge>
          )}
          {/* « Patient arrivé » in one press, on today's waiting visits — 20 px fits the half-hour block the « ⋯ » cannot. */}
          {height >= 20 && (
            <span {...{ [AGENDA_NO_DRAG_ATTR]: "" }} className="contents">
              <ArrivalBell appointment={appointment} />
            </span>
          )}
          {/*
            AC-24: advance the visit's statut — or delete a séance booked by mistake — without opening the edit
            dialog.

            ⚠️ Gated on the block having the room, not on the pointer. A block is sized by DURATION — a 15-minute
            visit is 12 px at `HOUR_HEIGHT` — so below ~36 px a trigger of any size would either be clipped by the
            block's own `overflow-hidden` or crowd the patient's name off the only line it has. This removes no
            capability (§ 0): the block still opens the edit dialog on click, whose footer carries both actions as
            real buttons, and the popover's own options carry the 44 px coarse floor.
          */}
          {!isVerySmall && height >= 36 && (
            <span {...{ [AGENDA_NO_DRAG_ATTR]: "" }} className="contents">
              <AppointmentQuickActions
                appointment={appointment}
                onChanged={() => onChanged?.()}
                compact
                triggerClassName="-me-0.5"
              />
            </span>
          )}
        </div>
        {!isVerySmall && (
          <div
            className={cn(
              "flex min-w-0 items-baseline gap-1.5 leading-[1.25] opacity-80",
              isSmall ? "text-2xs" : "text-xs",
            )}
          >
            <span className="shrink-0 font-medium tabular-nums">{format(aptStart, "HH:mm")}</span>
            {doctorChip}
            {plannedStart && (
              <span className="shrink-0 tabular-nums opacity-80">prévu {format(plannedStart, "HH:mm")}</span>
            )}
            {presence && (
              <span className="shrink-0 rounded-sm bg-white/60 px-1 text-2xs font-semibold leading-none dark:bg-background/50">
                {presence}
              </span>
            )}
            {/*
              ⚠️ **The « devis » mark, which the agenda did not have at any width.** A séance that is one étape
              of a six-visit treatment rendered exactly like a loose visit, so at 8 a.m. the screen a dentist
              actually reads could not tell them apart — while the appointment *dialog* one click away shows
              both this chip and the étape's name. Five characters, before the act name so it survives the
              truncation that name is subject to.
            */}
            {planSeance && (
              <span
                className="shrink-0 rounded-sm bg-white/50 px-1 text-2xs font-medium leading-none dark:bg-background/50"
                title="Cette séance fait partie d'un devis"
              >
                devis
              </span>
            )}
            {/* Day view has the room to name every act of a séance; Semaine names the lead act, because
                « Détartrage + Obturation » in 120 px truncates to « Détarta… » — which says less than the badge
                beside the name already said. */}
            {actsSummary && (
              <span className="min-w-0 truncate" title={`${bookedActPrefix}${actsSummary}`}>
                {view === "day" ? `${bookedActPrefix}${actsSummary}` : actsSummary.split(" + ")[0]}
              </span>
            )}
          </div>
        )}
        {appointment.notes && !isVerySmall && !isSmall && (
          <div className="mt-0.5 flex-shrink-0 truncate text-xs leading-tight opacity-75">{appointment.notes}</div>
        )}
        {/*
          ⚠️ `hasRoomForSync`, not `!isVerySmall`, and this is a real trade rather than tidying. The block is
          `overflow-hidden`; the name row, the new time+act line and this badge row measure ~49 px inside a
          60-minute block's 36 px of content box, so gating this the old way would have *clipped* the
          « non synchronisé » badge on the single most common appointment length — a badge that is present in the
          DOM and invisible is worse than one that is honestly absent. 62 px ≈ a 75-minute visit, i.e. blocks with
          genuine room. Below that the state is still reachable: it is on the appointment's edit dialog, which is
          one click away, and the phone branch drops these controls at every height for the same reason (a Google
          errand is not what a dentist reads off the grid).
        */}
        {hasRoomForSync && renderSyncControls(appointment)}
      </div>
    )
    if (!hoverCardOn) return block
    return (
      <HoverCard
        key={appointment.id}
        openDelay={400}
        closeDelay={100}
        open={hoverCardId === appointment.id && !gridDrag.dragActive}
        onOpenChange={(open) =>
          setHoverCardId((current) => (open ? appointment.id : current === appointment.id ? null : current))
        }
      >
        <HoverCardTrigger asChild>{block}</HoverCardTrigger>
        <HoverCardContent side="right" align="start" className="w-64">
          <AgendaAppointmentPreview appointment={appointment} doctorName={doctorName} />
        </HoverCardContent>
      </HoverCard>
    )
  }

  /** « 09:30 » from minutes after midnight — the layout speaks minutes, the screen speaks clock times. */
  const clockOf = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`

  /**
   * ── Phone Semaine: overlapping visits as ONE « N RDV » block (D8) ──────────────────────────────────────────
   *
   * A ~46 px column cannot hold two cards: two lanes are two 22 px coloured lines, five are five hairlines. So a
   * chain of overlapping visits is drawn as one neutral block — the count, and one bar per visit in that visit's
   * colour — and a tap opens that day in Jour, where the band is the whole screen. A lone visit is unchanged.
   *
   * ⚠️ A real `<button>` with every name in its `aria-label`: the bars are paint, the label is the content.
   * ⚠️ Its height follows the block rule exactly: the chain's span, floored at 28 px but never past the next start.
   */
  const renderPhoneWeekCluster = (
    day: Date,
    dayIndex: number,
    cluster: { startMin: number; endMin: number },
    visits: AppointmentDto[],
    minutesToNextStart: number,
  ) => {
    const top = hourGridOffsetTop + ((cluster.startMin - gridWindow.fromHour * 60) / 60) * hourHeight
    const naturalHeight = ((cluster.endMin - cluster.startMin) / 60) * hourHeight
    const roomBelow = Number.isFinite(minutesToNextStart)
      ? (minutesToNextStart / 60) * hourHeight
      : Number.POSITIVE_INFINITY
    const height = Math.max(naturalHeight, Math.min(MIN_APPT_HEIGHT_PHONE, roomBelow))
    const names = visits.map((visit) => (isBusySlot(visit) ? "créneau occupé" : visit.patientName)).join(", ")
    const label = `${visits.length} rendez-vous de ${clockOf(cluster.startMin)} à ${clockOf(cluster.endMin)} : ${names}`
    return (
      <button
        key={`cluster-${visits[0].id}`}
        type="button"
        className={cn(
          "pointer-events-auto absolute z-20 flex flex-col items-center gap-0.5 overflow-hidden rounded-md border border-border bg-card px-0.5 py-0.5 text-center text-foreground shadow-sm transition-[box-shadow,transform] duration-[160ms] ease-snap active:scale-[0.99]",
          gridDrag.dragActive && "pointer-events-none",
        )}
        style={{ top: `${top}px`, height: `${height}px`, ...bandStyle(weekBandLeftExpr(dayIndex), weekBandWidthExpr) }}
        onClick={(event) => {
          event.stopPropagation()
          if (gridDrag.didConsumeGesture()) return
          if (onSelectDay) onSelectDay(day)
          else {
            onDateChange(day)
            onViewChange?.("day")
          }
        }}
        aria-label={label}
      >
        <span className="text-xs font-semibold leading-none tabular-nums">{visits.length}</span>
        {height >= 40 && <span className="text-2xs leading-none text-muted-foreground">RDV</span>}
        <span aria-hidden="true" className="mt-auto flex w-full gap-px">
          {visits.slice(0, PHONE_WEEK_CLUSTER_BARS).map((visit) => (
            <span
              key={visit.id}
              className="h-1 min-w-0 flex-1 rounded-full"
              style={{ backgroundColor: hue.hueOf(visit) ?? "var(--muted-foreground)" }}
            />
          ))}
        </span>
      </button>
    )
  }

  /**
   * One day's visits on the time grid — **every caller goes through here**, and through
   * `lib/agenda/overlap-layout.ts`, which is the one owner of where a visit sits (D1–D4).
   */
  const renderDayAppointments = (day: Date, dayIndex: number, leftExpr: string, widthExpr: string, bandPx: number) => {
    const visits = getAppointmentsForDay(day)
    if (visits.length === 0) return null
    const byId = new Map(visits.map((visit) => [visit.id, visit]))
    const inputs = visits.map(layoutInputOf)

    if (isNarrow && view === "week") {
      // Unmeasured lanes: only for `minutesToNextStart`, the height rule's other half.
      const gapOf = new Map<string, number>()
      for (const placement of layoutDayAppointments(inputs, { ...overlapLayout, bandPx: 0, hourHeightPx: hourHeight })) {
        if (placement.kind === "block") gapOf.set(placement.id, placement.minutesToNextStart)
      }
      const startOf = new Map(inputs.map((input) => [input.id, input.startMin]))
      return overlapClusters(inputs).map((cluster) => {
        const members = cluster.ids
          .map((id) => byId.get(id))
          .filter((visit): visit is AppointmentDto => Boolean(visit))
        if (members.length === 0) return null
        const lastId = cluster.ids[cluster.ids.length - 1]
        const gap = gapOf.get(lastId) ?? Number.POSITIVE_INFINITY
        if (members.length === 1) return renderAppointmentBlock(members[0], bandStyle(leftExpr, widthExpr), gap, 1)
        // The next start after the chain, measured from the chain's own start.
        const nextStart = (startOf.get(lastId) ?? cluster.startMin) + gap
        return renderPhoneWeekCluster(day, dayIndex, cluster, members, nextStart - cluster.startMin)
      })
    }

    return layoutDayAppointments(inputs, { ...overlapLayout, bandPx, hourHeightPx: hourHeight }).map((placement) => {
      const style = placementStyle(leftExpr, widthExpr, placement)
      if (placement.kind === "block") {
        const visit = byId.get(placement.id)
        if (!visit) return null
        return renderAppointmentBlock(visit, style, placement.minutesToNextStart, placement.slots / placement.span, {
          cascaded: placement.depth > 0,
        })
      }
      const hidden = placement.ids
        .map((id) => byId.get(id))
        .filter((visit): visit is AppointmentDto => Boolean(visit))
      if (hidden.length === 0) return null
      const top = hourGridOffsetTop + ((placement.startMin - gridWindow.fromHour * 60) / 60) * hourHeight
      return (
        <AgendaOverflowChip
          key={`overflow-${placement.ids[0]}`}
          appointments={hidden}
          startLabel={clockOf(placement.startMin)}
          dragActive={gridDrag.dragActive}
          // One name line tall, the block floor: the chip sits beside names, never over the next start.
          style={{ ...style, top: `${top}px`, height: `${overlapLayout.nameLinePx}px` }}
          renderRow={(visit) => renderMonthChip(visit, false, "min-h-7 text-xs coarse:min-h-11")}
        />
      )
    })
  }

  const getWeekDays = () => {
    const start = startOfWeek(selectedDate, { weekStartsOn: 1 })
    return Array.from({ length: 7 }, (_, i) => addDays(start, i)) // All 7 days (Monday to Sunday)
  }

  const handlePrevious = () => {
    if (view === "day") {
      onDateChange(subDays(selectedDate, 1))
    } else if (view === "month") {
      onDateChange(subMonths(selectedDate, 1))
    } else {
      onDateChange(subWeeks(selectedDate, 1))
    }
  }

  /**
   * Horizontal swipe to change period — **every view, on a phone**, which is what Google Agenda does and what
   * this had in one view out of three.
   *
   * ⚠️ It used to be Jour-only, and the reason was real at the time: in Semaine the same container scrolled
   * horizontally through a 900 px grid (AC-30 removed its `overflow-x-hidden` precisely so it would), and a
   * swipe handler on that axis would have fought the scroll the user was performing. That is no longer true
   * below `md:` — the phone's week grid is `w-full` and fits, so the horizontal axis is free in all three views
   * and the gesture means one thing everywhere: a day, a week or a month, whichever this view counts in.
   *
   * ⚠️ **Still `isNarrow`-gated.** From `md:` up Semaine is back to the 900 px scrolling canvas, so the axis is
   * spoken for again — and a desk machine has the ‹ › pair permanently on its bar anyway.
   *
   * The direction test requires the horizontal travel to clearly dominate the vertical, because these containers
   * also scroll vertically through 24 hours (or through months) — a diagonal thumb drag must scroll, not jump.
   */
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null)
  const SWIPE_MIN_PX = 60
  const SWIPE_AXIS_RATIO = 1.5

  const handleTouchStart = (event: React.TouchEvent) => {
    if (!isNarrow || event.touches.length !== 1) {
      swipeStartRef.current = null
      return
    }
    swipeStartRef.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }
  }

  const handleTouchEnd = (event: React.TouchEvent) => {
    const start = swipeStartRef.current
    swipeStartRef.current = null
    if (!start || !isNarrow) return
    /*
     * ⚠️ A drag has already consumed this touch. `touchend` fires *after* `pointerup`, so by the time we get here
     * the gesture is finished and invisible — without this, carrying an appointment leftwards across the grid in
     * Jour would also read as « swipe to the previous day » and the agenda would jump out from under the drop.
     */
    if (gridDrag.didConsumeGesture()) return

    const touch = event.changedTouches[0]
    if (!touch) return

    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * SWIPE_AXIS_RATIO) return

    // Swiping left reveals the NEXT period, matching every calendar app's direction convention.
    if (dx < 0) {
      handleNext()
    } else {
      handlePrevious()
    }
  }

  const handleNext = () => {
    if (view === "day") {
      onDateChange(addDays(selectedDate, 1))
    } else if (view === "month") {
      onDateChange(addMonths(selectedDate, 1))
    } else {
      onDateChange(addWeeks(selectedDate, 1))
    }
  }

  const handleToday = () => {
    onDateChange(new Date())
  }

  // A compact month-cell chip: start time + patient name, colored by the shared status/procedure rules
  // (AC-2). Clicking opens the edit dialog (AC-4); stopPropagation keeps the cell's day-navigation from
  // firing too.
  // `compact` is the phone cell: a ~52 px column where « 10:00 » alone eats half the width, so the hour leaves
  // the chip (it stays in `chipLabel`) and the name gets all of it.
  // `className` is the « +N » list's row (D4), which reuses this chip so a hidden visit reads as it does in Mois.
  const renderMonthChip = (appointment: AppointmentDto, compact = false, className?: string) => {
    const colorStyle = appointmentAppearance(appointment, hue.hueOf(appointment))
    const tone = appointmentTone(appointment)
    const start = format(new Date(appointment.appointmentDateTime), "HH:mm")
    // The status belongs in the label for the same reason it belongs on the block: the chip now *paints* it.
    const chipDoctor = blockDoctorName(appointment)
    const chipReply = replyBadge(patientReplies?.get(appointment.id), appointment.status, appointment.lateArrivalMinutes)
    const chipLabel = `${start} · ${appointment.patientName} · ${appointmentStatusLabel(appointment.status)}${
      chipDoctor ? ` · avec ${chipDoctor}` : ""
    }${chipReply ? ` · ${chipReply.sentence}` : ""}`

    return (
      <button
        key={appointment.id}
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onAppointmentClick?.(appointment)
        }}
        className={cn(
          // `relative`: the strip is an absolutely-positioned child, and unlike the grid blocks (which are
          // absolute themselves) a month chip is in normal flow, so it has to establish the containing block.
          "relative flex w-full items-center gap-1 overflow-hidden rounded text-left text-2xs leading-tight transition-[box-shadow,transform] duration-[160ms] ease-snap hover:shadow-sm active:scale-[0.97]",
          // A fixed row height on the phone, because `phoneMonthChipSlots` divides by it: a chip that grew with
          // its content would be the one thing that could clip.
          compact ? "h-4 flex-shrink-0 gap-0.5 px-1 pe-1.5" : "px-1 py-0.5 pe-2",
          colorStyle.className,
          chipReply?.tone === "cancel" && "outline-1 outline-dashed outline-destructive -outline-offset-1",
          className,
        )}
        style={colorStyle.style}
        title={chipLabel}
        aria-label={chipLabel}
      >
        {/* Mois gets the statut strip too. A month cell is where « qui a annulé ? » is asked over a whole
            period, and the chip previously carried the act's hue with no statut on it at all below the
            strikethrough. */}
        {renderStatusEdge(appointment)}
        {tone === "negative" && <UserX className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />}
        {!compact && <span className="flex-shrink-0 font-semibold">{start}</span>}
        {!compact && renderDoctorChip(appointment)}
        <span className={cn("min-w-0 truncate", compact && "font-medium")}>{appointment.patientName}</span>
        {!compact && chipReply && <ReplyMark tone={chipReply.tone} lateMinutes={null} iconOnly />}
      </button>
    )
  }

  // Month view (AC-1..AC-5): a fixed 6×7 day-cell grid (weeks start Monday). Adjacent-month days are
  // dimmed, today is highlighted, each cell lists its appointments as chips with a "+N more" overflow,
  // and clicking a cell's empty area / "+N more" navigates to Day view for that date. No time-of-day
  // layout, current-time line, or scroll-centering (day/week only).

  /**
   * Mois **below `md:`** — one month, one screen: a weekday header over the month's own 4–6 rows, each cell
   * naming the day's appointments. A real branch rather than responsive classes on the desktop grid, for the
   * same reason `renderWeekStrip` was one: the chip is compact, the hour is dropped, and the rows are the
   * month's rather than a fixed six.
   *
   * ⚠️ **It replaces a continuous scroll through the following months**, and gives up the one thing that scroll
   * was good at — « et en octobre ? » without touching a control — to fix what it cost: cells sized by content
   * are ~56 px tall, which holds a date and three dots, so the view could show *how busy* a day was and never
   * *who*. One month at a time gives each cell a fifth of the screen, and ‹ › and the horizontal swipe already
   * change the month in every view.
   *
   * ⚠️ Days from adjacent months are dimmed again (the scroll deliberately did not dim them, because in a
   * continuous scroll a boundary week is not "outside" anything). On a single month page it is: the row exists
   * to complete the week, and the dimming is what stops the 1st of October reading as a day of September.
   *
   * ⚠️ Nothing here is sized in phone pixels. `phoneMonthChipSlots` measures the rendered cell, because the same
   * month is 5 rows in September and 6 in August, and a 320 × 568 phone gives a cell half of what a 430 × 932
   * one does.
   *
   * ⚠️ « One screen » stops at `PHONE_MONTH_ROW_FLOOR_PX`: a 420 px-tall window divides into 22 px rows, which
   * is under the thumb floor and too short for even the dots — so past that the month scrolls (§ 0).
   */
  const renderPhoneMonthView = () => (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid flex-shrink-0 grid-cols-7 border-b bg-card py-1.5">
        {PHONE_WEEKDAY_INITIALS.map((initial, i) => (
          <div
            key={`${initial}-${i}`}
            className="text-center text-2xs font-medium uppercase tracking-wider text-muted-foreground"
          >
            {initial}
          </div>
        ))}
      </div>

      {loading ? (
        // A skeleton shaped like the grid it stands in for — the month's own rows, so no cell resizes when the
        // chips arrive.
        <div
          className="grid min-h-0 flex-1 grid-cols-7"
          style={{ gridTemplateRows: `repeat(${phoneMonthRows}, minmax(${PHONE_MONTH_ROW_FLOOR_PX}px, 1fr))` }}
          role="status"
          aria-label="Chargement des rendez-vous"
        >
          {phoneMonthDays.map((day, i) => (
            <div
              key={day.toISOString()}
              className="flex min-w-0 flex-col gap-1 border-b border-r px-0.5 pb-0.5 pt-1 last:border-r-0"
            >
              <div className="mx-auto h-[18px] w-[18px] animate-pulse rounded-full bg-muted" />
              {i % 3 === 0 && <div className="h-4 animate-pulse rounded bg-muted" />}
            </div>
          ))}
        </div>
      ) : (
        <div
          ref={phoneMonthGridRef}
          className={cn(
            "grid min-h-0 flex-1 grid-cols-7 overflow-y-auto transition-opacity duration-200 ease-snap",
            refetching && "opacity-60",
          )}
          style={{ gridTemplateRows: `repeat(${phoneMonthRows}, minmax(${PHONE_MONTH_ROW_FLOOR_PX}px, 1fr))` }}
        >
          {phoneMonthDays.map((day) => {
            const dayAppointments = getAppointmentsForDay(day)
            const inMonth = isSameMonth(day, selectedDate)
            const selected = isSameDay(day, selectedDate)
            // The « congé » marker takes one chip slot, so the chips below it are never cut in half either.
            const awayNames = leavesOn(day).map((leave) => leave.doctorName)
            const slots = Math.max(0, phoneMonthChipSlots - (awayNames.length > 0 ? 1 : 0))
            // The last slot goes to « +N » whenever there is a rest, so a cell shows N names or N-1 names and
            // the count of what it could not fit — never a chip cut in half.
            const chipCount =
              dayAppointments.length <= slots
                ? dayAppointments.length
                : Math.max(0, slots - 1)
            const chips = dayAppointments.slice(0, chipCount)
            const chipOverflow = dayAppointments.length - chipCount
            /* Not one name fits (a short phone, or a 6-row month): the dots stand in. They are the density
               signal this view had before it could name anybody, and one line is all they need. */
            const dots = chipCount === 0 ? dayAppointments.slice(0, PHONE_MONTH_MAX_DOTS) : []
            const dotOverflow = dayAppointments.length - dots.length

            return (
              /*
               * ⚠️ A `<div>` with a stretched `<button>` inside it, never a `<button>` cell — the chips are
               * buttons, so a button cell would nest buttons (invalid DOM) and `role="button"` on the div would
               * make its descendants presentational and hide every chip from assistive tech. `renderMonthView`
               * carries the same note; this cell could be a plain button only while it held nothing but dots.
               */
              <div
                key={day.toISOString()}
                aria-current={selected ? "date" : undefined}
                className={cn(
                  "relative flex min-w-0 flex-col gap-px overflow-hidden border-b border-r px-0.5 pb-0.5 pt-1 last:border-r-0",
                  !inMonth && "bg-muted/40 dark:bg-muted/20",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectDay?.(day)}
                  aria-label={`Voir le ${format(day, "EEEE d MMMM", { locale: fr })} en vue Jour${
                    dayAppointments.length > 0 ? ` — ${dayAppointments.length} rendez-vous` : " — aucun rendez-vous"
                  }${awayNames.length > 0 ? ` — en congé : ${awayNames.join(", ")}` : ""}`}
                  className="absolute inset-0 cursor-pointer transition-colors active:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
                <span
                  className={cn(
                    "pointer-events-none relative mx-auto grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-xs tabular-nums transition-colors",
                    isToday(day)
                      ? "bg-primary font-semibold text-primary-foreground shadow-sm"
                      : selected
                        ? "border border-primary font-semibold text-primary"
                        : inMonth
                          ? "text-foreground"
                          : "text-muted-foreground/70",
                  )}
                >
                  {format(day, "d")}
                </span>
                {awayNames.length > 0 && (
                  // Named in the cell button's label; tapping the day opens Jour, whose ribbon names who is away.
                  <span
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none relative truncate rounded px-0.5 text-center text-2xs font-semibold leading-tight",
                      statusToneClass("active"),
                    )}
                  >
                    congé
                  </span>
                )}
                {chips.map((appointment) => (
                  <span key={appointment.id} className="relative flex">
                    {renderMonthChip(appointment, true)}
                  </span>
                ))}
                {/* Only beside a name: with no chip at all the dots below carry their own « +N », and two
                    counts of the same day in one cell say different numbers. */}
                {chips.length > 0 && chipOverflow > 0 && (
                  // Not interactive: the stretched cell button behind it already opens the day, and a second
                  // control saying the same thing would only add a tab stop per cell.
                  <span className="pointer-events-none relative px-1 text-2xs font-medium leading-none text-muted-foreground">
                    +{chipOverflow}
                  </span>
                )}
                {dots.length > 0 && (
                  <span className="pointer-events-none relative flex h-3 items-center justify-center gap-[3px]" aria-hidden="true">
                    {dots.map((appointment) => (
                      <span
                        key={appointment.id}
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor:
                            hue.hueOf(appointment) ?? "var(--muted-foreground)",
                        }}
                      />
                    ))}
                    {dotOverflow > 0 && (
                      <span className="text-2xs leading-none text-muted-foreground">+{dotOverflow}</span>
                    )}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )

  /** Mois from `md:` up — the fixed 6×7 grid with named chips. The phone gets `renderPhoneMonthView`. */
  const renderMonthView = () => (
    <div className="flex h-full flex-col min-h-0">
      {/* `bg-card` for the reason the week header states: `bg-white dark:bg-background` painted the page ground
          inside a card in dark mode. */}
      <div className="grid flex-shrink-0 grid-cols-7 border-b bg-card">
        {monthGridDays.slice(0, 7).map((day) => (
          <div
            key={`dow-${day.toISOString()}`}
            className="border-r py-2 text-center text-xs font-medium uppercase tracking-wider text-muted-foreground last:border-r-0"
          >
            {format(day, "EEE", { locale: fr })}
          </div>
        ))}
      </div>

      {loading ? (
        // A skeleton shaped like the grid it stands in for, so the month does not jump when the chips arrive
        // (the same reasoning as `patients-table.tsx`). Only on the FIRST load — a month change now dims.
        <div className="grid flex-1 grid-cols-7 grid-rows-6 min-h-0" role="status" aria-label="Chargement des rendez-vous">
          {Array.from({ length: 42 }).map((_, i) => (
            <div key={i} className="min-w-0 border-b border-r p-1 last:border-r-0">
              <div className="flex justify-end">
                <div className="h-6 w-6 animate-pulse rounded-full bg-muted" />
              </div>
              {i % 3 === 0 && <div className="mt-1 h-3 animate-pulse rounded bg-muted" />}
            </div>
          ))}
        </div>
      ) : (
        <div
          className={cn(
            "grid flex-1 grid-cols-7 grid-rows-6 min-h-0 transition-opacity duration-200 ease-snap",
            refetching && "opacity-60",
          )}
        >
          {monthGridDays.map((day) => {
            const dayAppointments = getAppointmentsForDay(day)
            const inMonth = isSameMonth(day, selectedDate)
            const dayLeaves = leavesOn(day)
            // A congé chip takes a visit chip's slot, so the cell never clips a visit or its « +N » line.
            const visible = dayAppointments.slice(0, Math.max(0, MONTH_CELL_MAX_CHIPS - dayLeaves.length))
            const overflow = dayAppointments.length - visible.length

            return (
              /*
               * ⚠️ The cell is a `<div>` with a **real `<button>` stretched across it**, not a `<button>` wrapping
               * its own content — and that is a hard constraint, not a preference. The cell renders appointment
               * chips, which are buttons: a `<button>` cell would nest buttons (invalid DOM, and React says so),
               * and `role="button"` on the div would be worse, because ARIA makes a button's descendants
               * presentational and would hide every chip from assistive tech. A stretched sibling gives the cell
               * one tab stop and a keyboard route to « ouvrir ce jour » while the chips stay separately
               * focusable. It was a bare `<div onClick>` before, i.e. reachable by mouse only, while its phone
               * twin — `renderPhoneMonthView` — was already a real button.
               */
              <div
                key={day.toISOString()}
                className={cn(
                  "relative flex min-w-0 flex-col gap-0.5 overflow-hidden border-b border-r p-1 transition-colors last:border-r-0 hover:bg-accent/30 dark:hover:bg-muted/50",
                  !inMonth && "bg-muted/40 dark:bg-muted/20",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectDay?.(day)}
                  aria-label={`Voir le ${format(day, "EEEE d MMMM", { locale: fr })} en vue Jour${
                    dayAppointments.length > 0 ? ` — ${dayAppointments.length} rendez-vous` : " — aucun rendez-vous"
                  }${dayLeaves.length > 0 ? ` — en congé : ${dayLeaves.map((leave) => leave.doctorName).join(", ")}` : ""}`}
                  className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
                <div className="pointer-events-none relative flex flex-shrink-0 justify-end">
                  <span
                    className={cn(
                      "inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold",
                      isToday(day)
                        ? TODAY_PILL
                        : inMonth
                          ? "text-foreground"
                          : "text-muted-foreground/60",
                    )}
                  >
                    {format(day, "d")}
                  </span>
                </div>
                {/* A label, not a button: in Mois the day opens Jour, whose ribbon opens the congé. */}
                {dayLeaves.map((leave) => (
                  <span
                    key={leave.id}
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none relative truncate rounded px-1 text-2xs font-semibold leading-tight",
                      statusToneClass("active"),
                    )}
                  >
                    Congé — {leave.doctorName}
                  </span>
                ))}
                <div className="relative flex min-h-0 flex-col gap-0.5 overflow-hidden">
                  {visible.map((appointment) => renderMonthChip(appointment))}
                  {overflow > 0 && (
                    // Not interactive: the stretched cell button behind it already opens the day, and a second
                    // control saying the same thing would only add a tab stop per cell.
                    <span className="pointer-events-none px-1 text-2xs font-medium text-muted-foreground">
                      +{overflow} autres
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )

  const weekDays = getWeekDays()
  // Not on a phone in Jour: the phone header above already names the day. The congé ribbon still shows there.
  const showDateHeader = !isNarrow || view === "week"
  const ribbonDays = (view === "week" ? weekDays : view === "day" ? [selectedDate] : []).filter(
    (day) => leavesOn(day).length > 0,
  )

  /**
   * How many appointments the visible window holds, after the status filters — the number appended to the bar's
   * title. `appointments`, not `allAppointments`: a total that counted rows the grid is hiding would not be a
   * total *of what is on screen*, which is the only thing a heading can honestly summarise.
   */
  const visibleCount = appointments.length

  /**
   * How many non-default filters are on, for the « Filtres » badge.
   *
   * It is what makes folding the controls into a popover safe: the trigger says *how many* rather than the state
   * being silent. The page renders the removable chip too (§ 13) — this is the count, not a substitute for it.
   *
   * ⚠️ Down to one term now that the two status toggles are gone: the praticien is the only thing on this screen
   * that still narrows what the grid shows.
   */
  const activeFilterCount = doctorFilter && doctorFilter.value !== "all" ? 1 : 0

  /**
   * The acts on screen and the colour each of them paints — **derived from the window, never a list kept here.**
   *
   * `appointmentAppearance`'s own docstring flagged this as the deferred half of the legend: the grid's hue is
   * the *act*, the status is a treatment on top, and only the second half was ever explained. A hardcoded table
   * of act colours was the obvious fix and the wrong one — `ProcedureType.ColorHex` is clinic-editable data, so
   * a second copy would be stale the first time somebody recoloured « Détartrage » and would list acts this
   * practice does not perform. Reading the window instead means the key names exactly the colours that are
   * currently on screen, in every deployment, for free.
   *
   * Keyed on the **lead** act's name because the hue is the lead act's colour (`leadActHex`) — pairing a
   * grouped séance's full « A + B » summary with A's hue would state something false about B. Blocked slots are
   * skipped: they carry no act and paint amber from the warning tokens. Unused at 2+ dentists (`dentistLegend`).
   */
  const actLegend = useMemo(() => {
    const byName = new Map<string, { name: string; hex: string }>()
    for (const appointment of appointments) {
      if (isBusySlot(appointment)) continue
      const hex = leadActHex(appointment)
      const summary = appointmentActsSummary(appointment)
      if (!hex || !summary) continue
      const lead = summary.split(" + ")[0]
      if (!byName.has(lead)) byName.set(lead, { name: lead, hex })
    }
    return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name, "fr"))
  }, [appointments])

  /** At 2+ dentists the colour key is the dentists (round 1's separate « Praticien » chip key merged into it). */
  const dentistLegend = useMemo(() => (hue.byDentist ? hue.keyFor(appointments) : []), [hue, appointments])
  const hasBusySlotOnScreen = useMemo(() => appointments.some(isBusySlot), [appointments])

  /**
   * The legend, rendered once and mounted twice (the desktop « Filtres » popover and the phone disclosure).
   *
   * They were two hand-written copies before, which is how they came to disagree about which statuses existed.
   * Both axes are named — « Bord droit » for the statut strip, « Couleur du rendez-vous » for the act — because
   * a key that explains one of two colour channels is what made the grid look arbitrary.
   */
  const renderLegend = () => {
    const shownActs = actLegend.slice(0, LEGEND_MAX_ACTS)
    const hiddenActs = actLegend.length - shownActs.length

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            Statut — bord droit
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
            {LEGEND_ITEMS.map((item) => (
              <span key={item.label} className="flex items-center gap-1.5">
                {/* The swatch IS the paint — `STATUS_EDGE_PAINT`, the same value the block renders — rather than
                    a flat fill that approximates it. That is what makes the dashed « Planifié » strip legible as
                    a key rather than as a smudge. */}
                <span
                  className="h-3.5 w-[3px] shrink-0 rounded-full"
                  style={{ background: STATUS_EDGE_PAINT[item.tone] }}
                />
                <span className="text-muted-foreground">{item.label}</span>
              </span>
            ))}
          </div>
        </div>

        {hue.byDentist ? (
          <div className="flex flex-col gap-1.5 border-t pt-3">
            <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              Praticiens — couleur du rendez-vous
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              {dentistLegend.map((entry) => (
                <span key={entry.doctorId ?? "none"} className="flex min-w-0 items-center gap-1.5">
                  {entry.doctorId ? (
                    <DoctorChip name={entry.name} hex={entry.hex} />
                  ) : (
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: entry.hex }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate text-muted-foreground">{entry.name}</span>
                </span>
              ))}
              {hasBusySlotOnScreen && (
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: "var(--warning-ink)" }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-muted-foreground">Créneau occupé</span>
                </span>
              )}
            </div>
          </div>
        ) : (
        <div className="flex flex-col gap-1.5 border-t pt-3">
          <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            Acte — couleur du rendez-vous
          </p>
          {shownActs.length === 0 ? (
            // Not an « aucun acte » claim about the catalogue — a statement about this window, which is the only
            // thing this key can honestly describe.
            <p className="text-xs text-muted-foreground">Aucun acte coloré sur cette période.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              {shownActs.map((act) => (
                <span key={act.name} className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: act.hex }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-muted-foreground">{act.name}</span>
                </span>
              ))}
              {hiddenActs > 0 && <span className="text-muted-foreground">+{hiddenActs} autres</span>}
            </div>
          )}
        </div>
        )}

        {effectiveHours && effectiveHours.length > 0 && (
          <div className="flex flex-col gap-1.5 border-t pt-3">
            <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Grille</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              <span className="flex items-center gap-1.5">
                <span
                  className="h-3.5 w-3.5 shrink-0 rounded border"
                  style={{ backgroundImage: CLOSED_HATCH }}
                  aria-hidden="true"
                />
                {/* Names the pause too: the same hatch now covers the mid-day closure, and a key that lists
                    only one of the two things a mark means is what makes the other read as a fault. */}
                <span className="text-muted-foreground">Hors horaires d&apos;ouverture (pause incluse)</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="h-3.5 w-3.5 shrink-0 rounded border"
                  style={{ backgroundColor: "var(--agenda-today)" }}
                  aria-hidden="true"
                />
                <span className="text-muted-foreground">Aujourd&apos;hui</span>
              </span>
            </div>
            {doctorHours !== null && (
              <p className="text-xs text-muted-foreground">
                Horaires du praticien sélectionné, et non ceux du cabinet.
              </p>
            )}
          </div>
        )}
      </div>
    )
  }

  /**
   * The praticien Select, rendered twice — visible in the bar from `xl:`, inside « Filtres » below it — from one
   * function, because two hand-written copies of an options list is how one of them stops listing a new doctor.
   */
  const renderDoctorSelect = (className: string, id?: string) =>
    doctorFilter ? (
      <Select value={doctorFilter.value} onValueChange={doctorFilter.onChange}>
        <SelectTrigger id={id} className={cn("h-9", className)}>
          <SelectValue placeholder="Praticien" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Tous les praticiens</SelectItem>
          {doctorFilter.doctors
            .filter((doc) => doc.id)
            .map((doc) => (
              <SelectItem key={doc.id} value={doc.id!}>
                {doc.name}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    ) : null

  /**
   * Nothing at all in the time grid's visible range — Jour's day, or all seven of Semaine's.
   *
   * Deliberately the *whole range* rather than per day: seven « aucun rendez-vous » cards down one week grid is
   * noise, and in Semaine the question the user is asking is about the week.
   */
  const emptyRange =
    view === "week"
      ? weekDays.every((day) => getAppointmentsForDay(day).length === 0)
      : getAppointmentsForDay(selectedDate).length === 0

  /**
   * The first paint, before `matchMedia` has answered — see the `mounted` note at the top.
   *
   * Deliberately **geometry-free**: no hour rows, no gutter width, no seven columns. Its whole job is to occupy
   * the card honestly for the one frame in which this component does not yet know whether it is drawing a phone
   * or a desk machine, so it must not commit to either. The real per-view skeletons take over immediately after.
   */
  const renderGeometrySkeleton = () => (
    <div className="flex h-full flex-col gap-2 p-3" role="status" aria-label="Chargement de l'agenda">
      {Array.from({ length: 10 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="h-3 w-9 flex-shrink-0 animate-pulse rounded bg-muted" />
          <div className="h-8 flex-1 animate-pulse rounded bg-muted/60" />
        </div>
      ))}
    </div>
  )

  return (
    /* `relative`: the phone's floating « + » is positioned against this box, so it clears the bottom bar without
       a hand-written offset — `<main>` already shrinks around `BottomNav`, which is a flex sibling rather than a
       fixed element (§ 7). */
    <div className="relative flex h-full flex-col">
      {/*
        The phone header (< md:). Mounted here rather than in the page because it needs the appointment data this
        component owns — the density dots read it — and lifting the fetch to the page to feed a header would be a
        much larger change for no gain.
        Design + rationale: features/agenda-phone-ux/design.md.
      */}
      {onViewChange && (
        <AgendaPhoneHeader
          view={view}
          onViewChange={onViewChange}
          selectedDate={selectedDate}
          onDateChange={onDateChange}
          /* The SAME two functions the desktop bar's ‹ › call and the swipe calls, so « suivant » cannot mean
             one thing on a phone and another on a desk machine. */
          onPrevious={handlePrevious}
          onNext={handleNext}
          appointments={appointments}
          /* The same resolution the grid shades with, so the phone strip and the desktop grid cannot disagree
             about which days the cabinet is open. */
          isDayOpen={isDayOpenOnAgenda}
          isOnLeave={isOnLeave}
          /* The two things that used to cost the grid a permanent row each: the legend (a `<details>` above the
             card) and the 24-hour escape hatch (the footer strip below it). Both are reference or re-scoping,
             neither is read while the desk is looking at the day. `renderLegend` and the toggle are still the
             single copies the desktop uses — see `panelExtra`. */
          panelExtra={
            <div className="space-y-3">
              {/* Below `md:` the bar holding the praticien filter is hidden, so a phone could remove the filter's chip
                  and never pick a dentist (cabinet-de-groupe US-2). */}
              {doctorFilter && doctorFilter.doctors.length > 1 && (
                <div className="space-y-1.5">
                  <Label htmlFor="agenda-doctor-phone" className="text-xs font-medium text-muted-foreground">
                    Praticien
                  </Label>
                  {renderDoctorSelect("w-full", "agenda-doctor-phone")}
                </div>
              )}
              {canListAllLeaves && (
                <button
                  type="button"
                  onClick={() => setAllLeavesOpen(true)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground"
                >
                  <CalendarOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Tous les congés
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowFullDay((full) => !full)}
                aria-expanded={showFullDay}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground"
              >
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showFullDay && "rotate-180")} aria-hidden="true" />
                {showFullDay ? "Réduire aux horaires d'ouverture" : "Afficher les 24 heures"}
                <span className="text-2xs font-normal">
                  {showFullDay
                    ? "(00:00 – 24:00)"
                    : `(${hourSlot(gridWindow.fromHour)} – ${hourSlot(gridWindow.toHour === 24 ? 0 : gridWindow.toHour)})`}
                </span>
              </button>
              {renderLegend()}
            </div>
          }
          /* The empty sentence, moved out of the footer and into the band above the ruler — Google's own
             « Nothing planned ». Suppressed while loading or in error for the same reason the footer was: the
             banner already says the fetch failed, and « aucun rendez-vous » beside it is the false statement
             that banner exists to prevent. */
          note={
            /* ⚠️ The « touchez une heure, ou faites glisser sur plusieurs » half does **not** come along. In the
               footer it was one line beside the sentence; in this band it wrapped to a second row, i.e. it cost
               the grid the very pixels this move was made to give back. It is also the least necessary sentence
               on the screen now that the « + » sits over the grid's own corner. */
            !loading && !error && emptyRange ? (
              view === "week" ? "Aucun rendez-vous cette semaine" : "Aucun rendez-vous ce jour-là"
            ) : null
          }
          onPanelOpenChange={setPhonePanelOpen}
          onNewLeave={onNewAppointment ? openNewLeave : undefined}
        />
      )}

      {/*
        ══ The agenda bar — ONE row, desktop/tablet only (the phone header above replaces it below `md:`) ══

        It was **four** rows before this: (1) the view switch + « Nouveau rendez-vous », (2) the Google controls +
        the praticien filter, (3) these arrows + « Aujourd'hui » + the date, (4) the legend + « Afficher : » + the
        two switches + Exporter. Two of them lived in `app/appointments/page.tsx` and two here, which is how the
        *date* ended up two rows away from the *view switch* — the two halves of "where am I in time" — with an
        administrative Google row wedged between them. Together they spent ≈ 215 px of a ~910 px window, so the
        grid got less than half the screen and showed five hours of an eleven-hour day.

        Three rules hold the single row together:

        1. **The calendar owns the whole bar.** It already owned three quarters of it and all the data behind it
           (the window for Exporter, the appointment index for the count, the view-aware date arithmetic). The
           page's four controls arrive as props (`onNewAppointment`, `doctorFilter`, `googleControls`) rather than
           being rendered a row above, because two components rendering one control strip is precisely how the
           strip became four rows.
        2. **The title absorbs the slack** (`min-w-0 flex-1 truncate`), so the row can never wrap. That is what
           makes 820 px safe — an iPad portrait with the 256 px rail expanded leaves ~532 px, and a wrapping bar
           there is a third row on the device this product is used on most.
        3. **Reference and controls are separated.** The legend is reference, so it moved *inside* « Filtres »
           beside the switches it explains; one-off administration (Google, Exporter) moved into « ⋯ ». The old
           fourth row mixed five legend swatches, a « Afficher : » label, two switches and a download button on
           one line with nothing to say which of them answered a click.
      */}
      {/* The labels hinge on the BAR's width (the rail moves it, the viewport does not say): under 56rem they shrink,
          under 40rem — a tablet portrait with the rail open — the title takes its own line instead of 0 px. */}
      <div className="@container mb-3 hidden md:block">
      <div className="flex flex-nowrap items-center gap-2 @max-[64rem]:gap-1 @max-[40rem]:flex-wrap">
        <Button variant="outline" size="icon" className="h-9 w-9 shrink-0 bg-transparent" onClick={handlePrevious} aria-label="Période précédente">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" className="h-9 w-9 shrink-0 bg-transparent" onClick={handleNext} aria-label="Période suivante">
          <ChevronRight className="h-4 w-4" />
        </Button>
        {/*
          « Aujourd'hui » keeps its label from `lg:` up and drops to the icon below it — the icon is a calendar
          glyph with an `aria-label`, and at 820 px this label is the cheapest of the four to spend. It is not the
          primary action (that is « Nouveau »), so § 13's no-unlabelled-primary rule is not what is at stake here.
        */}
        <Button
          variant="outline"
          size="sm"
          onClick={handleToday}
          className="h-9 shrink-0 gap-2 bg-transparent px-2.5 @min-[56rem]:px-3"
          aria-label="Aller à aujourd'hui"
        >
          <Calendar className="h-4 w-4" />
          <span className="hidden @min-[56rem]:inline">Aujourd&apos;hui</span>
        </Button>

        {/* `min-w-0 flex-1 truncate` — rule 2 above. « mercredi 12 novembre 2026 » is wider than the space a
            tablet has, and an un-truncated title is what forced the old toolbar onto a fifth row (AC-31). */}
        <div className="ml-1 min-w-0 flex-1 truncate text-base font-semibold lg:text-lg @max-[40rem]:order-first @max-[40rem]:ml-0 @max-[40rem]:basis-full">
          {view === "week"
            ? `${format(weekDays[0], "d MMM", { locale: fr })} – ${format(weekDays[6], "d MMM yyyy", { locale: fr })}`
            : view === "month"
              ? format(selectedDate, "MMMM yyyy", { locale: fr })
              : format(selectedDate, "EEEE d MMMM yyyy", { locale: fr })}
          {/* The window's own total, appended to the title rather than given an element: it is a fact *about*
              this heading, it costs no width of its own, and it is the first thing to truncate away when the
              viewport gets tight — which is the correct priority for a summary. */}
          {visibleCount > 0 && (
            <span className="ml-2 hidden text-sm font-normal text-muted-foreground tabular-nums @min-[56rem]:inline">
              · {visibleCount} RDV
            </span>
          )}
        </div>

        <div
          role="group"
          aria-label="Vue de l'agenda"
          /*
            ⚠️ **The track needed a border and the pill needed the right white.** The active segment was
            `bg-background`, and in this palette `--background` is the tinted *page ground* (`oklch 0.977`) while
            `--card` — the surface this bar actually sits on — is pure white. So the "selected" pill was painted
            **darker than the surface behind it** and sat 1.3 % away from its own `bg-muted` track (`0.964`):
            three flat words with no control around them, which is exactly how it read. The pill is `bg-card`
            now (it lifts), the track carries a real border (it reads as a control at rest), and the primary ring
            plus primary ink is what survives at a glance on a busy bar.
          */
          className="inline-flex h-9 shrink-0 items-center rounded-lg border border-border bg-muted p-[3px] text-muted-foreground"
        >
          {AGENDA_VIEW_OPTIONS.map(({ value, label, short }) => {
            const selected = view === value
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                aria-label={label}
                onClick={() => onViewChange?.(value)}
                className={cn(
                  "inline-flex h-[calc(100%-1px)] items-center justify-center rounded-md border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap transition-[color,background-color,box-shadow] duration-150 ease-snap @min-[56rem]:px-2.5",
                  "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-1",
                  // `bg-card`, not `bg-background` — see the track's note. `dark:bg-input/70` because in dark the
                  // card is *darker* than the muted track, so "raised" has to come from the lighter input token
                  // there; the ring and the primary ink carry the state in both themes either way.
                  selected
                    ? "bg-card font-semibold text-primary shadow-sm ring-1 ring-primary/30 dark:bg-input/70"
                    : "hover:text-foreground",
                )}
              >
                {/* Full words where there is room, initials on a tablet — the control is three toggles whose
                    meaning is carried by `aria-label` either way. */}
                <span className="hidden @min-[56rem]:inline">{label}</span>
                <span className="@min-[56rem]:hidden">{short}</span>
              </button>
            )
          })}
        </div>

        {/* The praticien filter stays a visible Select from `xl:` up, and below that it lives inside « Filtres »
            (it is one). Both instances read the same props and the same `renderDoctorSelect`, so they cannot
            drift; neither holds state of its own. */}
        {doctorFilter && <div className="hidden shrink-0 xl:block">{renderDoctorSelect("w-[170px]")}</div>}

        {/*
          « Filtres » — the two status toggles, the praticien below `xl:`, and the legend that explains the paint.

          A popover rather than a permanent row because all of it is occasional: the grid's default (hide
          cancelled, hide completed, all praticiens) is what the desk wants ~all day. The active-filter chips that
          make a non-default state visible are rendered by the page, at every width, which is what keeps § 13's
          "an active filter is visible as a removable chip" true while the controls themselves are folded away.
        */}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={cn(
                "h-9 shrink-0 gap-2 bg-transparent px-2.5 @min-[56rem]:px-3",
                activeFilterCount > 0 && "border-primary text-primary",
              )}
              aria-label="Filtres de l'agenda"
            >
              <Filter className="h-4 w-4" />
              <span className="hidden @min-[56rem]:inline">Filtres</span>
              {activeFilterCount > 0 && (
                <span className="grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-2xs font-semibold text-primary-foreground tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          {/* `w-[min(20rem,calc(100vw-2rem))]` — § 10: a bare `w-80` is the whole viewport at 320 px with no
              gutter. This one only ever opens at `md:` and up, but the rule is cheap to keep and the popover is
              one copy-paste away from a narrower home. */}
          <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] p-4">
            {/* ⚠️ « Afficher » — the two status switches — is **gone**, not defaulted on. Both showed everything
                by default, so the section was a control panel whose only useful position was the one it already
                had; what is left in here is the praticien (a real narrowing) and the legend that explains the
                paint. */}
            <div className="flex flex-col gap-4">
              {doctorFilter && (
                <div className="flex flex-col gap-2 xl:hidden">
                  <Label htmlFor="agenda-doctor-filter" className="text-sm font-semibold">
                    Praticien
                  </Label>
                  {renderDoctorSelect("w-full", "agenda-doctor-filter")}
                </div>
              )}

              {/*
                The legend — reference rather than a control, and it names **both** colour axes.

                The note that used to sit here said the act colours were a deferred second pass and that writing
                a half-true legend into a nicer home would be the same defect in a nicer place. It was right, and
                `renderLegend` is that second pass: the statut swatches are the real edge paint and the act
                swatches are derived from the window (`actLegend`), so neither can describe the grid wrongly.

                ⚠️ The separator is conditional on there being something above it to separate. With the two
                status switches gone, the praticien is the popover's only other section and it is `xl:hidden` —
                so an unconditional `border-t` would draw a rule across the top of the popover at `xl:`.
              */}
              {/*
                « Taille des créneaux » (D3/D6) — how tall an hour is on this computer, remembered for this account.
                Only Jour and Semaine have hours; in Mois it would be a control with nothing to act on. The phone
                never shows this popover (its hour is fixed, D7).
              */}
              {view !== "month" && (
                <div
                  className={cn("flex flex-col gap-2", doctorFilter && "border-t pt-3 xl:border-t-0 xl:pt-0")}
                >
                  <p className="text-sm font-semibold">
                    Taille des créneaux
                  </p>
                  <ModeSegmented<SlotSize>
                    value={slotSize}
                    onChange={changeSlotSize}
                    options={SLOT_SIZES.map((size) => ({ value: size, label: SLOT_SIZE_LABELS_FR[size] }))}
                    ariaLabel="Taille des créneaux"
                    size="sm"
                    className="w-full"
                  />
                </div>
              )}

              <div
                className={cn(
                  "flex flex-col gap-2",
                  view !== "month"
                    ? "border-t pt-3"
                    : doctorFilter && "border-t pt-3 xl:border-t-0 xl:pt-0",
                )}
              >
                <p className="text-sm font-semibold">Légende</p>
                {renderLegend()}
              </div>
            </div>
          </PopoverContent>
        </Popover>

        {/*
          ══ Google Agenda — a visible control whose LABEL IS ITS STATE ══════════════════════════════════════

          It lived inside « ⋯ » with the export, which put the whole feature two clicks deep behind an unlabelled
          glyph and left the connection state stated **nowhere on the screen** — so « est-ce que mon agenda est
          synchronisé ? » had no answer short of opening the menu, and a practice that had never connected had no
          way to discover the feature existed at all.

          One slot, two states, and the state decides both the label and what the click does:

            • not connected → a primary-tinted outline « Connecter Google » that connects **directly**. A
              popover in front of a one-action state is a click that buys nothing.
            • connected     → « Google Agenda » with a `CalendarCheck` in `--success`, opening the two
              secondary actions. Importer and Déconnecter stay behind that press on purpose: the note that used
              to sit here is still right — a destructive-looking « Déconnecter » at navigation weight, on a
              screen a dentist opens forty times a day, for a connection made once in the life of the practice.

          The label shows once the BAR is 84rem wide and the button is icon-only below it, `aria-label`led at
          every width. That is the same budget « Aujourd'hui » spends: the bar is `flex-nowrap` and the title
          absorbs the slack, so a label shown on a viewport hinge (`xl:`, as it was) pushed the week's title to
          0 px and the bar past the card from 1280 to 1366 px — measured. The bar's own width is the question.

          Admins only — the prop is `undefined` for everyone else, because all three endpoints are `AdminOnly`
          and offering the action to a secretary buys a 403 and a generic « Échec ».
        */}
        {googleControls &&
          (!googleControls.authorized ? (
            <Button
              variant="outline"
              size="sm"
              onClick={googleControls.onConnect}
              disabled={!internetReachable}
              title={internetReachable ? "Connecter Google Agenda" : "Connexion internet requise"}
              aria-label={
                internetReachable
                  ? "Connecter Google Agenda"
                  : "Connecter Google Agenda — connexion internet requise"
              }
              className="h-9 shrink-0 gap-2 border-primary/45 bg-primary/5 px-2.5 text-primary hover:bg-primary/10 hover:text-primary @min-[84rem]:px-3"
            >
              <CalendarPlus className="h-4 w-4" />
              <span className="hidden @min-[84rem]:inline">Connecter Google</span>
            </Button>
          ) : (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0 gap-2 bg-transparent px-2.5 @min-[84rem]:px-3"
                  aria-label="Google Agenda — connecté. Déconnecter."
                >
                  <CalendarCheck className="h-4 w-4 text-success" />
                  <span className="hidden @min-[84rem]:inline">Google Agenda</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(17rem,calc(100vw-2rem))] p-2">
                <div className="flex flex-col gap-1">
                  <p className="px-2 pb-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Google Agenda · connecté
                  </p>
                  {/* Nothing pulls: the events this clinic books here are pushed to Google as they are saved,
                      and « Importer depuis Google » was retired. So the only action left is disconnecting. */}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start gap-2 text-destructive hover:text-destructive"
                    onClick={googleControls.onDisconnect}
                  >
                    <Unlink className="h-4 w-4" />
                    Déconnecter Google
                  </Button>
                  {!internetReachable && (
                    <p className="px-2 pt-1 text-2xs text-warning-ink">Connexion internet requise</p>
                  )}
                </div>
              </PopoverContent>
            </Popover>
          ))}

        {/*
          « ⋯ » — the one-off errands: Exporter, and « Tous les congés » for reception. Google has a slot of its own:
          two homes for one feature is how a control ends up stated differently in each of them.
        */}
        <Popover open={moreActionsOpen} onOpenChange={setMoreActionsOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="icon" className="h-9 w-9 shrink-0 bg-transparent" aria-label="Autres actions de l'agenda">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[min(17rem,calc(100vw-2rem))] p-2">
            <div className="flex flex-col gap-1">
              {/*
                L5 — « Exporter » lives on the calendar, not on `app/appointments/page.tsx`, because the **window**
                does: `startDate`/`endDate` above are derived from `view` + `selectedDate` + (on a phone's Mois)
                `monthsAhead`, all of which are internal to this component. A copy of that derivation at page level
                would be a second authority on « which days are on screen » and would disagree the moment the phone
                lazily loaded another month. The two bounds go through the same `startOfDay`/`endOfDay`/`toISOString`
                transform `useAppointments` applies, so the file covers exactly the days the grid drew.

                ⚠️ It carries the window and the praticien, and **not** « Terminés » / « Annulés ». Those two toggles
                *reveal* rather than narrow — the grid hides completed and cancelled visits by default — so honouring
                them would mean the ordinary export of a past week omitted almost every appointment in it. `Statut` is
                a column in the CSV, so nothing is hidden: the file is the whole window and the spreadsheet can filter
                it. Stated here because it is the one place in L5 where the file is deliberately a superset.
              */}
              <ExportButton
                path="/appointments/export"
                label="rendez-vous"
                className="w-full justify-start"
                params={{
                  startDate: startOfDay(startDate).toISOString(),
                  endDate: endOfDay(endDate).toISOString(),
                  doctorId,
                }}
              />
              {canListAllLeaves && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start gap-2"
                  onClick={() => {
                    setMoreActionsOpen(false)
                    setAllLeavesOpen(true)
                  }}
                >
                  <CalendarOff className="h-4 w-4" aria-hidden="true" />
                  Tous les congés
                </Button>
              )}
            </div>
          </PopoverContent>
        </Popover>

        {/* « Congé » beside « Nouveau », never in « ⋯ »: the agenda is where a congé is thought of. Labelled from a
            76rem BAR (before Google's 84rem, being cheaper), icon-only below, so the title keeps its room. */}
        {onNewAppointment && (
          <Button
            variant="outline"
            size="sm"
            onClick={openNewLeave}
            aria-label="Ajouter un congé"
            title="Ajouter un congé"
            className="h-9 shrink-0 gap-2 bg-transparent"
          >
            <CalendarOff className="h-4 w-4" />
            <span className="hidden @min-[76rem]:inline">Congé</span>
          </Button>
        )}

        {onNewAppointment && (
          <Button onClick={onNewAppointment} size="sm" className="h-9 shrink-0 gap-2" data-guide="agenda-new">
            <Plus className="h-4 w-4" />
            {/* Labelled at every width this row renders at — an icon-only primary action on the busiest screen
                in the app is the unlabelled-ghost-icon problem P3 spent a part removing. */}
            Nouveau
          </Button>
        )}
      </div>
      </div>

      {/*
        The fetch failed. This is deliberately a banner ABOVE the grid rather than a replacement for it: the
        rows already loaded are still the best information available, and an agenda that goes blank on a
        transient error is worse than a stale one that says so. Before this existed, `error` was destructured
        away and a failed request rendered as an empty day — « rien cet après-midi » when the server simply
        never answered.
      */}
      {error && (
        <div
          role="status"
          className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-wash px-3 py-2 text-sm text-warning-ink"
        >
          <span>
            Les rendez-vous n&apos;ont pas pu être chargés
            {appointments.length > 0 ? " — l'agenda ci-dessous peut être incomplet." : "."} {error}
          </span>
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={refetching}>
            {refetching ? "Chargement…" : "Réessayer"}
          </Button>
        </div>
      )}
      {/* A failed congé read must not read as « nobody is away ». */}
      {leavesFailed && (
        <div
          role="status"
          className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-wash px-3 py-2 text-sm text-warning-ink"
        >
          <span>Les congés des praticiens n&apos;ont pas pu être chargés — un praticien absent peut paraître disponible.</span>
          <Button variant="outline" size="sm" onClick={refetchLeaves} disabled={leavesLoading}>
            {leavesLoading ? "Chargement…" : "Réessayer"}
          </Button>
        </div>
      )}

      {/*
        The legend on a phone, and it is a **sibling of the toolbar rather than a child of it** — which is the
        entire fix.

        ⚠️ This `<details className="md:hidden">` used to live inside the toolbar `<div className="… hidden … md:flex">`
        above. The ancestor is `display:none` below `md:` and the child hides itself from `md:` up, so the two
        conditions never overlapped and the phone legend **rendered at no width, in no view, ever**. It is the
        exact defect a `md:hidden` inside a `hidden md:flex` always is, and it is invisible in review because both
        halves read as correct on their own.

        The legend is REFERENCE, not a control, and five items of it is two rows on a phone — so below `md:` it
        folds into a disclosure rather than being deleted. Hiding it outright would have been simpler and wrong:
        the grey « hors horaires » shading has no other explanation anywhere.
      */}
      {/*
        ⚠️ **The phone's `<details>` is gone, and the legend moved into `AgendaPhoneHeader`'s panel.** It was a
        28 px row above the grid — a collapsed disclosure, i.e. 28 px spent saying that a legend exists — on the
        one screen measured at 278 px of chrome over a 464 px grid. It is still reachable, still the same
        `renderLegend()` the desktop popover calls, and now one tap deeper in the panel the view switch is in.
        Deleting it outright would have been simpler and wrong: the hatched « hors horaires » shading has no
        other explanation anywhere.
      */}

      {/*
        ⚠️ **`py-0` at every width, not `md:py-6`.** That padding was 24 px of dead white *inside* the card, above
        the sticky day header and below the footer strip — two bands of nothing framing a grid that already draws
        its own header, its own gridlines and its own footer border. A calendar's chrome is its ruler, and a ruler
        has to start at the edge of the instrument.
      */}
      {/*
        ⚠️ **`border-border`, and the colour is the whole point — `border` alone draws nothing.** The `Card`
        primitive sets `border-transparent` (it carries elevation with `shadow-md` instead, deliberately), and a
        Tailwind `border` sets only the *width*, so this card had a 1 px transparent rule: a white surface on a
        near-white ground with no edge at all. It is also the one card in the app that downgrades the shadow
        (`shadow-sm`), because a full-height working surface is not a floating object — so it had opted out of
        both of the two things the system uses to express a surface. The stroke is the right half to restore
        rather than the shadow: the grid's own hairlines run to the card's edge and need an edge to terminate
        against, or the ruler bleeds off the page.

        ⚠️ **The edge is drawn at EVERY width now, and the phone was the case that needed it most.** It used to
        be `md:`-only, under the heading « edge-to-edge on a phone » — but the card is **not** edge-to-edge at any
        width: `AppShell` gutters `<main>` with `p-4`, so below `md:` this was a square, border-less, shadow-less
        white slab inset 16 px into a near-white page. Both of the two things that say « this is a surface » were
        off, on the one screen where the grid's hairlines run all the way to the edge — so the ruler simply
        stopped in the middle of the page. Going *actually* edge-to-edge (bleeding the card back through the
        gutter with `-mx-4`) is the other coherent answer and would buy 32 px of width; drawing the edge is the
        smaller one, and it is what « lacks definition » asks for.
      */}
      {/*
        ⚠️ The swipe listens **here**, on the card, not on the time grid's scroller — and that is what makes it
        work in Mois. Each view mounts a different scroller (Jour and Semaine share one, the phone's Mois has its
        own continuous month scroll), so a handler on any of them covers a subset of the views; the card is the
        one element all three render inside. Touch events bubble, so a gesture started anywhere on the grid,
        including on an appointment block, still reaches it.
      */}
      <Card
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className={cn(
          "min-h-0 flex-1 overflow-hidden py-0",
          /*
            ⚠️ **Below `md:` the card is not a card: it bleeds through `<main>`'s gutter and drops its frame.**
            The note below argues for drawing the edge « at every width », and that was the smaller of the two
            coherent answers it names — the other being to go actually edge-to-edge. This is that other one, and
            it is the one the owner asked for twice: on an iPhone 13 the agenda stopped 16 px short of the screen
            on both sides and under the bottom gutter, while Google Agenda's grid runs to all three edges. A
            ruler that terminates against a rounded corner in the middle of the page is chrome; a ruler that runs
            off the screen is an instrument.

            `-mb-4` is the third edge and the one that was actually reported. `<main>`'s `p-4` put 16 px of page
            ground under the last hour row, so the grid ended above the bottom bar rather than at it.

            The border survives as a single `border-t` — the seam against the phone header — because without it
            the sticky day header and the header above it are one undifferentiated white band.
          */
          "-mx-4 -mb-4 rounded-none border-x-0 border-b-0 border-t border-border shadow-none",
          "md:mx-0 md:mb-0 md:rounded-xl md:border md:border-border md:shadow-sm",
        )}
      >
        {!mounted ? (
          renderGeometrySkeleton()
        ) : view === "month" ? (
          isNarrow ? renderPhoneMonthView() : renderMonthView()
        ) : (
        <div className="relative flex h-full flex-col min-h-0">
          {/*
            AC-30 — **one element scrolls both axes**, and everything else follows from that.

            The week grid is the only wide content in the app that used to be clipped rather than scrollable
            (`overflow-x-hidden`), which is what AC-P3.14 forbids. Making it scroll is not a class change,
            for two reasons:

            1. **The day header must be INSIDE this scroller.** It used to be a sibling above it, so scrolling
               sideways would have left the dates sitting over the wrong columns. It is `sticky top-0` here
               instead, which is the same result vertically and stays honest horizontally.
            2. **A `sticky left-0` gutter only sticks to a scrollport that scrolls horizontally.** So the
               obvious alternative — a horizontal scroller outside, a vertical one inside — cannot give a
               sticky time column at all. Hence `overflow-auto` on this single element.

            ⚠️ The inner wrapper below is load-bearing, not tidiness: the appointment overlay is positioned
            with percentages (`(100% - 60px) / 7`), and a percentage resolves against the containing block's
            **padding box** — the visible width, not the scrollable content width. With the overlay as a direct
            child of this scroller, the moment the grid got wider than the viewport every block would land in
            the wrong column, silently. The wrapper is `w-max`, so `100%` means *the grid*, and the `calc()`
            strings — and with them the `HOUR_HEIGHT` invariant — need no change at all.
          */}
          <div
            ref={scrollContainerRef}
            className={cn(
              "relative min-h-0 flex-1 overflow-auto transition-opacity duration-200 ease-snap",
              refetching && "opacity-60",
              /*
               * ⚠️ **Unconditional, and it has to be.** A mouse drag across the grid otherwise anchors a native
               * text selection and paints a blue smear over the hour labels, the blocks and — the selection runs
               * on past the scroller — the footer beneath them, which is what a drag across two hours actually
               * looked like before this.
               *
               * Gating it on the drag being armed does **not** work: the browser establishes the selection anchor
               * on `mousedown`, i.e. before any movement has told us this is a drag rather than a click, so by the
               * time the class lands the smear already exists. That was measured, not assumed.
               *
               * The grid is a control surface rather than prose — every value on it is reachable as real text in
               * the edit dialog and on the patient's page — so nothing is lost by never selecting inside it.
               */
              "select-none",
            )}
          >
          {/* `lg:w-full`, matching `WEEK_COLS` — the two are one contract and moving only one of them is what
              puts every block in the wrong column. It carries no padding of its own: anything added here has to
              leave both the padding box's width (the `100%` the bands resolve against) and the `top: 0` origin
              the absolutely-positioned blocks measure from untouched. */}
          <div
            // Measured for the overlap layout's band width (`overlayWidth`) — the box the bands' `100%` resolves in.
            ref={overlayRef}
            className={cn(
              "relative",
              /* ⚠️ Below `md:` Semaine is **`w-full`**, not the scrolling canvas: seven fluid tracks
                 (`WEEK_COLS_PHONE`) fit the phone, which is what makes the sideways swipe available — a
                 horizontal scroller would eat the gesture that changes the week. From `md:` up the wrapper is
                 unchanged, and the literal below is read verbatim by `check:responsive`'s `agenda-scroll`. */
              view === "week" ? (isNarrow ? "w-full" : "w-max min-w-full lg:w-full") : "w-full",
            )}
          >
          {/*
            Not rendered on a phone **in Jour**: the phone header directly above already names the day — « mer.
            12 novembre » in its title and the same date circled in its week strip — and a third statement of it
            costs ~46 px of the only screen the grid has to itself. Google Agenda's phone day view has no in-grid
            date header for exactly this reason.

            ⚠️ **Semaine is the exception, and it is the whole point of the phone week grid.** Seven columns with
            no dates over them is unreadable, so this header IS the phone's week navigation — which is also why
            `AgendaPhoneHeader` drops its own 7-day strip in that view rather than saying it twice.
          */}
          {(showDateHeader || ribbonDays.length > 0) && (
          // z-50: above the sticky gutter (z-30) and the current-time overlay (z-40), both of which scroll under it.
          // ⚠️ `bg-card`, not `bg-white dark:bg-background`: inside the agenda `Card`, the page ground reads as a seam.
          <div className="sticky top-0 z-50 border-b bg-card">
          {showDateHeader && (
          <div className={cn("grid", timeGridCols)}>
            {/* The corner cell is sticky on BOTH axes, so it stays over the time gutter as it scrolls. It
                follows the gutter's own paint: a bare column of times on a phone, a shaded panel above it. */}
            <div className={cn("sticky left-0 z-10", isNarrow ? "bg-card" : "border-r bg-muted/60")} />
            {view === "week" ? (
              /*
               * A **button**, so Semaine's day header opens that day the way a Mois cell does.
               *
               * ⚠️ The circle below already carried `hover:bg-gray-100` while the cell was a plain `<div>` — an
               * affordance with nothing behind it, which is worse than no affordance: it invites the click Mois
               * has trained the user to expect and then swallows it. Only the header navigates; the hour cells
               * below still open the create dialog, which is why this is not a click handler on the column.
               */
              weekDays.map((day) => {
                /*
                 * The day's load, in the header.
                 *
                 * « Quel jour est chargé ? » was previously answered by counting blocks with the eye — and the
                 * short ones are 12–18 px filets, so the count was genuinely hard to take. The number comes from
                 * the `appointmentsByDay` index the grid already builds, so it costs one map lookup per column and
                 * no request.
                 *
                 * ⚠️ A closed day says « fermé » rather than « 0 RDV »: zero on an open Thursday is an invitation
                 * to book, zero on a Sunday the clinic never opens is a different fact, and the grid shades the
                 * two identically at a glance.
                 */
                const dayCount = getAppointmentsForDay(day).length
                const dayIsOpen = isDayOpenOnAgenda(day)
                const dayOnLeave = isOnLeave(day)
                const closedLabel = dayOnLeave ? "congé" : "fermé"
                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    onClick={() => onSelectDay?.(day)}
                    aria-label={`Voir le ${format(day, "EEEE d MMMM", { locale: fr })} en vue Jour — ${
                      dayIsOpen ? `${dayCount} rendez-vous` : dayOnLeave ? "praticien en congé" : "cabinet fermé"
                    }`}
                    className={cn(
                      "min-w-0 border-r text-center transition-colors last:border-r-0 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-muted/50",
                      // 44 px tall on a phone (§ 2's floor: this header is the phone's only week navigation, so
                      // its seven cells are real targets), against the desktop's content-sized `py-2`.
                      isNarrow ? "py-1.5" : "py-2",
                      // The header half of the today band the columns below carry, through the SAME token
                      // (`--agenda-today`) rather than a second pair of hand-tuned opacities — so the marked
                      // column reads as one continuous band from its date down through its last hour, and the
                      // two halves cannot drift apart the next time either is nudged.
                      isToday(day) && "bg-[var(--agenda-today)]",
                    )}
                  >
                    {/* One letter on a ~45 px phone column: « MER. » does not fit and truncating a three-letter
                        weekday leaves « ME… », which is not a shorter word, it is a broken one. The full
                        weekday is in the button's `aria-label` either way. */}
                    <div className="mb-0.5 text-2xs font-medium uppercase tracking-wider text-muted-foreground md:mb-1 md:text-xs">
                      {format(day, isNarrow ? "EEEEE" : "EEE", { locale: fr })}
                    </div>
                    <div
                      className={cn(
                        "mx-auto inline-flex items-center justify-center rounded-full font-semibold transition-colors",
                        isNarrow ? "h-6 w-6 text-2xs" : "h-8 w-8 text-xs",
                        isToday(day) ? TODAY_PILL : "text-foreground",
                      )}
                    >
                      {format(day, "d")}
                    </div>
                    {/* ⚠️ The count is **desktop-only**. A ~45 px column cannot hold « 12 RDV » and the phone's
                        week grid states the load far better than a number does — by drawing it. « fermé » goes
                        with it, since the closed-hour hatch runs the whole column. */}
                    {!isNarrow && (
                      <div
                        className={cn(
                          "mt-0.5 text-2xs tabular-nums",
                          isToday(day) ? "font-semibold text-primary" : "text-muted-foreground",
                        )}
                      >
                        {!dayIsOpen ? closedLabel : dayCount === 0 ? "—" : `${dayCount} RDV`}
                      </div>
                    )}
                  </button>
                )
              })
            ) : (
              <div className="py-2 text-center">
                <div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {format(selectedDate, "EEEE", { locale: fr })}
                </div>
                <div
                  className={cn(
                    "mx-auto inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold",
                    isToday(selectedDate) ? TODAY_PILL : "text-foreground",
                  )}
                >
                  {format(selectedDate, "d")}
                </div>
              </div>
            )}
          </div>
          )}
          {/* The congé ribbon: who is away, on the day itself, at every width (phone Jour included). */}
          {ribbonDays.length > 0 && (
            <div className={cn("grid", timeGridCols, showDateHeader && "border-t")}>
              <div className={cn("sticky left-0 z-10", isNarrow ? "bg-card" : "border-r bg-muted/60")} />
              {(view === "week" ? weekDays : [selectedDate]).map((day) => (
                <div key={`leave-${day.toISOString()}`} className="flex min-w-0 flex-col gap-0.5 border-r p-0.5 last:border-r-0">
                  {leavesOn(day).map((leave) => renderLeaveChip(leave, isNarrow && view === "week"))}
                </div>
              ))}
            </div>
          )}
          </div>
          )}

          {loading ? (
            // Skeleton rows at the real hour height AND the real row count, so the grid does not resize when the
            // appointments land — 12 fixed rows overflowed a stretched scrollport and then snapped back.
            <div role="status" aria-label="Chargement des rendez-vous">
              {Array.from({ length: visibleHours.length }).map((_, i) => (
                <div
                  key={i}
                  className={cn("grid border-b", timeGridCols)}
                  style={{ height: hourHeight }}
                >
                  <div
                    className={cn(
                      "flex items-center justify-end px-2",
                      !isNarrow && "border-r bg-muted/60",
                    )}
                  >
                    <div className="h-3 w-8 animate-pulse rounded bg-muted-foreground/20" />
                  </div>
                  {Array.from({ length: view === "week" ? 7 : 1 }).map((__, c) => (
                    <div key={c} className="border-r p-1 last:border-r-0">
                      {(i + c) % 4 === 0 && <div className="h-full animate-pulse rounded bg-muted" />}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* Current time indicator line - overlay */}
              {isCurrentTimeVisible && currentTimePosition !== null && (
                <>
                  <div
                    className="absolute z-40 pointer-events-none"
                    style={{
                      /*
                       * Full width, from the gutter to the right edge of the grid — the original geometry, restored
                       * on request after the density pass had scoped it to today's column.
                       *
                       * The scoped version is a defensible read (15:47 is a fact about today, not about Sunday, and
                       * Google Agenda draws it that way) but it is not what this product's users had, and the line
                       * is the one mark on the screen that must not change under them. If it is ever revisited, the
                       * band is `calc(60px + ((100% - 60px) / 7) * todayColumnIndex)` wide `calc((100% - 60px) / 7)`
                       * — the same arithmetic contract as `weekBandLeftExpr`, since the week time grid only renders
                       * from `md:` up where `gutterPx` is that 60.
                       */
                      left: `${gutterPx}px`,
                      right: '0',
                      top: `${currentTimePosition}px`,
                      height: '2px',
                      marginTop: '-1px',
                    }}
                  >
                    {/* Saturated on a phone: it is the one mark that says « maintenant » on a screen showing a
                        single day, and the desktop's pale 300 disappears under a coloured block behind it. */}
                    <div className={cn("h-full shadow-sm", isNarrow ? "bg-destructive" : "bg-destructive/60")} />
                  </div>
                  {/* Current time dot on time column */}
                  <div
                    className="absolute z-40 pointer-events-none"
                    style={{
                      left: `${gutterPx - 14}px`,
                      top: `${currentTimePosition - 4}px`,
                    }}
                  >
                    <div className="w-2 h-2 rounded-full bg-destructive shadow-sm" />
                  </div>
                  {/*
                    The clock reading, in the gutter. Below `md:` only: on a phone the hour labels scroll far
                    enough out of view that the line alone says "now" without saying *when* now is. On desktop the
                    surrounding hour labels are always visible, so the same label would only add clutter.
                    Opaque background because it sits on top of the gutter's own hour text.
                  */}
                  <div
                    className="absolute z-40 pointer-events-none md:hidden"
                    style={{ left: '2px', top: `${currentTimePosition - 7}px` }}
                  >
                    <span className="rounded bg-card px-0.5 text-2xs font-bold tabular-nums text-destructive">
                      {format(currentTime, "HH:mm")}
                    </span>
                  </div>
                </>
              )}
              {/* Hour grid: time labels + empty clickable cells (gridlines + click-to-create). */}
              <div ref={hourGridRef} className={cn("grid", timeGridCols)}>
                {visibleHours.map((time) => {
                  const hour = Number.parseInt(time.split(":")[0])
                  // The label column has no single day in week view, so it reflects the focused date; each day
                  // cell below shades against its OWN window (Sunday no longer shades like Monday).
                  const labelWindow = openWindowFor(selectedDate, effectiveHours)
                  // A closed day (or a congé) hatches whole: a null window alone means « nothing configured ».
                  const isWorkingHours =
                    (view !== "day" || isDayOpenOnAgenda(selectedDate)) && isHourOpen(hour, labelWindow)

                  return (
                    <div key={time} className="contents">
                      {/* Time label. `leading-none` is load-bearing: without it this div inherits the global
                          line-height (1.5) and can outgrow the row. The appointment overlay positions blocks
                          against the fixed `hourHeight`, so any row taller than it makes appointments drift
                          upward (e.g. a 17:00 block landing near 14:00). Keep rows exactly `hourHeight` tall —
                          which is why the day cells below set `minHeight` from the value itself rather than
                          repeating the number in a Tailwind class, as they used to.

                          ⚠️ On a phone the gutter is a **bare column of times**, not a shaded panel: no fill, no
                          right border, no closed-hours tint. A filled 48px band down the edge of a 390px screen
                          reads as a second column of content competing with the appointments — it is the same
                          chrome-instead-of-data trade as the card frame. The hour lines and the day cells still
                          carry the grid; the shading of closed hours stays on the cells, where it means
                          something. */}
                      <div
                        className={cn(
                          // `sticky left-0` keeps the hour visible while the week scrolls sideways (AC-30) —
                          // a scrolled column with no time beside it is unreadable. z-30 puts it above the
                          // appointment blocks (z-20) and below the current-time dot (z-40), which is drawn
                          // just inside this very column.
                          "sticky left-0 z-30 px-2 py-2 text-right leading-none",
                          isNarrow
                            ? "bg-card"
                            : cn(
                                "border-b border-r bg-muted/60",
                                !isWorkingHours && "bg-muted/50",
                              ),
                        )}
                      >
                        <span
                          className={cn(
                            "font-medium",
                            isNarrow
                              ? "text-2xs text-muted-foreground"
                              : cn(
                                  "text-xs",
                                  isWorkingHours
                                    ? "text-foreground"
                                    : "text-muted-foreground",
                                ),
                          )}
                        >
                          {time}
                        </span>
                      </div>

                      {/* Day columns (empty — appointments render in the overlay below).
                          ⚠️ These stay plain `<div onClick>`, deliberately, and it is the one place in this file
                          where "make it a button" is the wrong answer: there are 24 of them in Jour and **168**
                          in Semaine, so giving each a `tabIndex` would put 168 tab stops between the toolbar and
                          the appointments — a keyboard user would have to traverse the empty grid to reach the
                          only things on it. The keyboard route to creating an appointment is « Nouveau
                          rendez-vous » (the toolbar button, and the phone header's own), which opens the
                          same dialog with the same date; the cell click is a pointer shortcut on top of it. */}
                      {view === "week"
                        ? weekDays.map((day) => {
                            // Each day shades against its OWN window — Sunday no longer shades like Monday.
                            const dayWindow = openWindowFor(day, effectiveHours)
                            const dayOpen = isDayOpenOnAgenda(day) && isHourOpen(hour, dayWindow)
                            return (
                              <div
                                key={`${day.toISOString()}-${time}`}
                                className={cn(
                                  "flex min-w-0 cursor-pointer flex-col border-b border-r last:border-r-0",
                                  /*
                                   * Today's COLUMN, not just its date pill.
                                   *
                                   * Seven identical columns give the eye nothing to land on, and the one thing
                                   * every user of a week grid is looking for first is today. The pill in the
                                   * header was the only mark, 8 px tall at the top of a grid that scrolls away
                                   * from it — so on a scrolled agenda there was no indication at all.
                                   *
                                   * ⚠️ The band and the closed-hours shading used to be **two `background-color`
                                   * utilities on the same element**, so which of them won on a closed hour of
                                   * today was settled by stylesheet order rather than by intent — and
                                   * `opacity-70` faded the cell's own gridlines with the fill, which is what made
                                   * a closed column read as a rendering fault. « Closed » is a hatch *image* now
                                   * (`hourCellBackground`), so the two compose: the colour says which column, the
                                   * hatch says which hours, and neither can delete the other.
                                   */
                                  isToday(day) && "bg-[var(--agenda-today)]",
                                )}
                                style={{ minHeight: hourHeight, backgroundImage: hourCellBackground(dayOpen) }}
                                /* The click is no longer here: the gesture hook decides press-versus-drag on
                                   release and calls back with the hour for a plain click, so the two cannot both
                                   fire on one gesture. */
                                onPointerDown={(event) =>
                                  gridDrag.beginCellGesture(event, format(day, "yyyy-MM-dd"), hour)
                                }
                                {...cellDataProps(day, hour)}
                              >
                                {HOUR_CELL_HALVES}
                              </div>
                            )
                          })
                        : (
                            <div
                              className={cn(
                                "flex cursor-pointer flex-col border-b",
                                !isNarrow && "border-r",
                                // Jour paints the band too: the column IS the day, so when that day is today the
                                // grid should say so without the reader checking the header.
                                isToday(selectedDate) && "bg-[var(--agenda-today)]",
                              )}
                              style={{ minHeight: hourHeight, backgroundImage: hourCellBackground(isWorkingHours) }}
                              onPointerDown={(event) =>
                                gridDrag.beginCellGesture(event, format(selectedDate, "yyyy-MM-dd"), hour)
                              }
                              {...cellDataProps(selectedDate, hour)}
                            >
                              {HOUR_CELL_HALVES}
                            </div>
                          )}
                    </div>
                  )
                })}
              </div>

              {/* Appointment overlay (AC-4): each appointment rendered exactly once, positioned by its
                  start minute and sized proportionally to its duration. Absolute children of the `w-max`
                  wrapper — NOT of the scroll container — so their percentage widths mean the grid rather
                  than the viewport (see the AC-30 note above); the empty cells keep gridlines + clicks. */}
              {view === "week"
                ? weekDays.map((day, dayIndex) =>
                    renderDayAppointments(day, dayIndex, weekBandLeftExpr(dayIndex), weekBandWidthExpr, weekBandPx),
                  )
                : renderDayAppointments(selectedDate, 0, dayBandLeftExpr, dayBandWidthExpr, dayBandPx)}

              {/*
                The span being painted, and the block being carried.

                ⚠️ **`aria-hidden`, and that is not an oversight.** Both are transient states of a pointer gesture
                nobody can perform with a keyboard or a screen reader, and they change on every pointer move — a
                live region here would announce a new time several times a second. The accessible route to both
                capabilities is unchanged and is where it has always been: « Nouveau rendez-vous » for a booking,
                the edit dialog for a move (AC-11).

                ⚠️ `pointer-events-none` on both, for the same reason every block goes transparent while a drag is
                on: the drop target is resolved with `elementFromPoint`, and a preview under the cursor would hide
                the very cell it is previewing.
              */}
              {gridDrag.createSelection && createSelectionStyle && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-30 overflow-hidden rounded-md border-2 border-dashed border-primary bg-primary/10 px-1.5 py-0.5"
                  style={createSelectionStyle}
                >
                  <span className="truncate text-2xs font-semibold tabular-nums text-primary">
                    {clockOfMinutes(gridDrag.createSelection.fromMinutes)}
                    {gridDrag.createSelection.toMinutes > gridDrag.createSelection.fromMinutes &&
                      ` – ${clockOfMinutes(gridDrag.createSelection.toMinutes)} · ${
                        gridDrag.createSelection.toMinutes - gridDrag.createSelection.fromMinutes
                      } min`}
                  </span>
                </div>
              )}

              {gridDrag.moveDrag && moveGhostStyle && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-30 flex flex-col overflow-hidden rounded border-2 border-primary bg-primary/15 px-1.5 py-0.5 shadow-lg"
                  style={moveGhostStyle}
                >
                  <span className="truncate text-2xs font-semibold text-primary">
                    {gridDrag.moveDrag.appointment.patientName}
                  </span>
                  <span className="truncate text-2xs tabular-nums text-primary/80">
                    {clockOfMinutes(gridDrag.moveDrag.target.minutes)}
                  </span>
                </div>
              )}
            </>
          )}
          </div>
          </div>

          {/*
            The grid's footer: the escape hatch out of the trimmed window, and the sentence that explains why the
            grid starts where it starts.

            ⚠️ **The disclosure is what makes the trimming honest.** Hiding hours the clinic does not open is only
            acceptable if the user can still reach them — § 0 of the device contract — and `gridWindow` already
            guarantees nothing *booked* is hidden. What remains is booking INTO a closed hour: an emergency at
            06:30 on a day with no appointment yet. That is what this button is for, and it says which hours it is
            currently showing so the state is never silent.

            Rendered at every width (a phone needs the 06:30 slot more than a desk machine, not less), and it is a
            real `min-h-11` control on a coarse pointer rather than a 24 px link.

            ⚠️ **It is also where « aucun rendez-vous » now lives**, which is why the strip renders whenever the
            range is empty and not only when the window is trimmed. That sentence used to be an `inset-0` overlay
            card: it read as a modal, it sat on top of the very hours the user was trying to click, and — with the
            grid now also answering to a drag across those hours — it covered the whole gesture. A quiet line under
            the grid states the same fact and takes nothing away, and « Nouveau rendez-vous » keeps its two
            existing homes (the bar's own button, and the phone header's), so the overlay's duplicate went
            with the overlay.

            ⚠️ Suppressed while `loading` **or** `error` is set. The banner above already says the fetch failed;
            « aucun rendez-vous » printed beside it is exactly the false statement that banner exists to prevent,
            and it would be the more emphatic of the two.
          */}
          {(() => {
            const showWindowDisclosure = isTrimmed || showFullDay
            const showEmptySentence = !loading && !error && emptyRange
            if (!showWindowDisclosure && !showEmptySentence) return null

            return (
              /* ⚠️ **`hidden md:flex` — this strip is the desktop's now.** Both of its halves have a phone home
                 that costs the grid nothing: the 24-hour toggle is in `AgendaPhoneHeader`'s panel and the empty
                 sentence is its `note`, in the band above the ruler where Google puts « Nothing planned ». It
                 stays here unchanged from `md:` up, where 40 px of a 900 px-tall window is affordable and the
                 grid has no header band to put a sentence in. */
              <div className="hidden flex-shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-1.5 md:flex">
                {showWindowDisclosure && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowFullDay((full) => !full)}
                      aria-expanded={showFullDay}
                      className="touch-target inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showFullDay && "rotate-180")} aria-hidden="true" />
                      {showFullDay ? "Réduire aux horaires d'ouverture" : "Afficher les 24 heures"}
                    </button>
                    <span className="text-2xs text-muted-foreground">
                      {showFullDay
                        ? "00:00 – 24:00"
                        : `Affichage ${hourSlot(gridWindow.fromHour)} – ${hourSlot(gridWindow.toHour === 24 ? 0 : gridWindow.toHour)}`}
                    </span>
                  </>
                )}
                {showEmptySentence && (
                  <p className="text-2xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {view === "week" ? "Aucun rendez-vous cette semaine" : "Aucun rendez-vous ce jour-là"}
                    </span>{" "}
                    {/* Two spellings of the same hint rather than one that is wrong on half the devices: this app
                        is used on a phone in a corridor and on a desk machine at reception. */}
                    <span className="md:hidden">— touchez une heure, ou faites glisser sur plusieurs</span>
                    <span className="hidden md:inline">— cliquez sur une heure, ou faites glisser sur plusieurs</span>
                  </p>
                )}
              </div>
            )
          })()}
        </div>
        )}
      </Card>

      {/*
        The three refusals a drop can meet, in one dialog.

        ⚠️ **The two advisory codes quote the server verbatim.** `slot_taken` and `outside_working_hours` are
        refusals the backend words itself — « Dr X : le cabinet est fermé le samedi. » — and confirming re-sends the
        same request carrying the acknowledgement, which is what records the exception on the appointment rather
        than silently allowing it. Rewording them here would be a second copy of a rule the server owns, and
        branching on the French would break the day somebody fixed a typo.

        ⚠️ **Past-time is ours, because no backend refuses it.** Both booking dialogs already ask this question
        client-side; this is a third caller of the same question, not a new rule — which is also why it is checked
        *before* the request rather than being read out of a response that will never carry it.

        Cancelling leaves the appointment exactly where it was: nothing was ever optimistically moved, so the block
        is already at its saved time and there is no snap-back to perform (AC-6).
      */}
      <AlertDialog
        open={movePrompt !== null}
        onOpenChange={(open) => {
          if (open) return
          setMovePrompt(null)
          pendingMoveRef.current = null
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {movePrompt?.kind === "overlap"
                ? "Créneau déjà occupé"
                : movePrompt?.kind === "hours"
                  ? "En dehors des disponibilités"
                  : "Heure dans le passé"}
            </AlertDialogTitle>
            <AlertDialogDescription>{movePrompt?.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            {/*
              ⚠️ **A plain `Button`, never `AlertDialogAction`** — and that is the whole of the two-refusal fix.

              Radix's `AlertDialogAction` is a `Close`, so confirming *also* fires `onOpenChange(false)`, i.e. the
              **cancel** path above, which clears `pendingMoveRef`. One refusal survived that by accident:
              `submitMove` reads the ref synchronously, before Radix's own handler runs. A drop that trips **two**
              did not. Dropping onto a Sunday that has already passed asks « Heure dans le passé » first;
              confirming it re-sends, meets « le cabinet est fermé le dimanche » and re-opens this dialog — with
              the ref already null. The second « Déplacer quand même » then read nothing, returned, and closed:
              no request, no toast, no error, and the appointment still where it started. Verified end to end on
              2026-09-06 — one PUT (400 `outside_working_hours`) and no second attempt.

              Nothing is lost by not going through `Close`: `open` is controlled by `movePrompt`, so
              `setMovePrompt(null)` closes the dialog on its own — while leaving the cancel path (Annuler,
              Escape, a click on the overlay) as the only thing that discards the pending move, which is what it
              is for. Same reasoning as `ui/confirm-by-typing-dialog.tsx`, which is a plain `Button` for the
              sibling reason that a failure must leave the dialog standing.
            */}
            <Button
              onClick={() => {
                const kind = movePrompt?.kind
                setMovePrompt(null)
                if (!kind) return
                // Merged into the grants already given, never replacing them: a drop can trip all three, and each
                // confirmation re-sends the whole request.
                if (kind === "overlap") moveGrantsRef.current.overlap = true
                else if (kind === "hours") moveGrantsRef.current.hours = true
                else moveGrantsRef.current.past = true
                void submitMove()
              }}
            >
              Déplacer quand même
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/*
        ══ « + » — the create action's phone home, on the owner's request and on Google Agenda's placement ══

        ⚠️ It was a labelled « Nouveau » on the phone header's title row, which is where it went after an earlier
        pass removed a floating pill for costing every scroller 56 px of clearance padding. **This is not that
        pill.** The old one was `fixed` and forced a `pb-14` runway on the grid *and* still covered the last hour;
        this is `absolute` inside the calendar's own box, so it takes no layout space at all — `<main>` already
        shrinks around `BottomNav`, which is a flex sibling rather than a fixed element (§ 7). What it does cost
        is ~56 px of the grid's bottom-end corner, and that is the trade the placement buys: the title row it
        vacated is what now carries ‹ ›, i.e. the navigation the phone had no button for in two views out of
        three.

        ⚠️ **Icon-only, and § 13's no-unlabelled-primary rule is met by `aria-label` rather than by visible
        text.** A round « + » in the bottom-end corner is the single most established control in mobile UI —
        this is the one place where the glyph *is* the label — and the desktop bar keeps the worded « Nouveau ».

        56 px painted, so no `.touch-target` overlay and nothing to steal a tap from: the nearest control is the
        grid's own footer strip, which sits below it.
      */}
      {onNewAppointment && (
        <Button
          onClick={onNewAppointment}
          size="icon"
          aria-label="Nouveau rendez-vous"
          data-guide="agenda-new"
          /* ⚠️ The offset is `env(safe-area-inset-bottom)` past 16 px, not a flat 16 px. The card now bleeds
             through `<main>`'s bottom gutter (`-mb-4`), so this button's containing block ends at the bottom bar
             rather than 16 px above it — and on a notched phone the bar itself sits on top of the home
             indicator. Without the inset the « + » landed under it, which is the « position bizarre » reported
             from an iPhone 13. `0px` fallback because `env()` resolves to *nothing* where it is unknown. */
          style={{ bottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
          className={cn(
            "absolute end-4 z-30 size-14 rounded-full shadow-lg md:hidden",
            /* Hidden, not moved, while the header's panel is open: it is positioned against this whole box, so
               an open panel puts it over the legend's last row — and the panel is a menu, where the only thing
               a thumb should be able to hit is the menu. */
            phonePanelOpen && "hidden",
          )}
        >
          <Plus className="size-6" />
        </Button>
      )}

      <DoctorLeaveDialog
        open={leaveDialog.open}
        onOpenChange={(open) => setLeaveDialog((current) => ({ ...current, open }))}
        leave={leaveDialog.leave}
        defaultDoctorId={doctorId ?? null}
        defaultStartDay={leaveDialog.day}
        onShowDay={showLeaveDay}
        onChanged={refetchLeaves}
      />
      <AllDoctorLeavesDialog open={allLeavesOpen} onOpenChange={setAllLeavesOpen} />
    </div>
  )
}

const REPLY_MARK_ICON: Record<ReplyTone, typeof Check> = {
  confirmed: Check,
  late: Timer,
  cancel: CalendarX,
  kept: Check,
}

/**
 * The patient's answer to the reminder, on an agenda block (`patient-replies`). `aria-hidden`: the block's own label
 * states it in words. ⚠️ `Timer`, not the recorded retard's `Clock`: one is announced, the other measured.
 */
function ReplyMark({
  tone,
  lateMinutes,
  word,
  iconOnly,
  className,
}: {
  tone: ReplyTone
  lateMinutes: number | null
  word?: string
  iconOnly?: boolean
  className?: string
}) {
  const Icon = REPLY_MARK_ICON[tone]
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full px-1 text-2xs font-semibold leading-none tabular-nums",
        REPLY_TONE_CLASS[tone],
        className,
      )}
    >
      <Icon className="size-2.5" />
      {!iconOnly && tone === "late" && lateMinutes !== null && `+${lateMinutes}`}
      {!iconOnly && word && <span className="truncate">{word}</span>}
    </span>
  )
}
