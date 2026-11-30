"use client"

import { useMemo, type ComponentProps, type ReactNode } from "react"
import { format } from "date-fns"
import { fr } from "date-fns/locale"
import { cn } from "@/lib/utils"
import { formatDT } from "@/lib/format"
import { Consequences } from "@/components/treatment-plans/plan-consequences"
import { safeHex, useAppointmentHue } from "@/lib/agenda/appointment-hue"

/**
 * The advisory clash the booking dialogs compute, in the one shape this panel renders it.
 *
 * <p>`samePractitioner` is not a severity flag we invent here — it is the hook's own distinction between « ce
 * praticien est déjà pris » (destructive ink, the server will ask for a confirmation) and « quelqu'un d'autre
 * l'est » (amber, purely informative).</p>
 */
export interface AppointmentRecapWarning {
  message: string
  samePractitioner: boolean
}

/**
 * Everything this panel states, and nothing it does not.
 *
 * ⚠️ **Every field is derived from what the form already holds.** The panel performs no fetch of its own and
 * asserts nothing the user cannot see one column to the left — which is what makes it safe to collapse it to a
 * strip below `lg:` (and, on a phone, to a strip carrying less). A panel holding a fact available nowhere else
 * would be a capability removed by a layout decision.
 */
export interface AppointmentRecapModel {
  /**
   * What is being booked.
   *
   * ⚠️ **Separate from `patientName` on purpose.** Reading a null name as « créneau occupé » made the panel say
   * so on every freshly-opened form, i.e. it asserted a block while the control above it said « Patient » — two
   * opposite facts with one rendering. A visit with no patient *yet* and a slot that will never have one are
   * different states and get different words.
   */
  kind: "patient" | "busy"
  /** Who the visit is for; `null` while nobody has been chosen, and always `null` for a « créneau occupé ». */
  patientName: string | null
  /** The lead act's colour — the hue the agenda paints the block with at one dentist. */
  colorHex?: string | null
  /** The dentist the save will name — at 2+ dentists their colour is the block's (`appointment-hue.ts`). */
  doctorId?: string | null
  date?: Date
  startHour: string
  startMinute: string
  durationMinutes: number
  /** The séance's acts, in the dentist's order. Empty is a real state (a visit booked with no act). */
  actNames: string[]
  /**
   * What the séance's acts add up to at the prices typed into their price fields, or **null** when no
   * act carries a negotiated price and only the catalogue tarifs are in play.
   *
   * <p>Null rather than the tarif total, deliberately: the pane exists to be checked before committing, and a
   * money figure it states on every ordinary booking is a figure nobody reads by the second week. It appears
   * only when there is something to verify — which is exactly the case this pane was needed for, since a price
   * agreed on the telephone is the one part of the booking the caller cannot see anywhere else.</p>
   */
  negotiatedTotal?: number | null
  doctorName?: string | null
  warning?: AppointmentRecapWarning | null
}

const NEUTRAL_HEX = "#6C757D"

function pad(n: number): string {
  return String(n).padStart(2, "0")
}

/**
 * « 10:00 → 11:10 ».
 *
 * <p>Wraps past midnight rather than printing a 25th hour: a visit booked at 23:30 for an hour genuinely ends at
 * 00:30, and the agenda draws it that way.</p>
 */
export function formatTimeSpan(startHour: string, startMinute: string, durationMinutes: number): string {
  const start = Number.parseInt(startHour) * 60 + Number.parseInt(startMinute)
  const startLabel = `${pad(Math.floor(start / 60) % 24)}:${pad(start % 60)}`
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) return startLabel
  const end = start + durationMinutes
  return `${startLabel} → ${pad(Math.floor(end / 60) % 24)}:${pad(end % 60)}`
}

/** « 1 h 10 » / « 45 min » — the length said in words, beside the span that already implies it. */
export function formatDurationFr(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "—"
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h > 0 && m > 0) return `${h} h ${pad(m)}`
  if (h > 0) return `${h} h`
  return `${m} min`
}

/** « jeudi 24 septembre · 20:16 → 21:16 » — the slot as the rail states it, for a confirmation's body. */
export function bookingSlotLabel(
  slot: Pick<AppointmentRecapModel, "date" | "startHour" | "startMinute" | "durationMinutes">,
): string {
  const span = formatTimeSpan(slot.startHour, slot.startMinute, slot.durationMinutes)
  return slot.date ? `${format(slot.date, "EEEE d MMMM", { locale: fr })} · ${span}` : span
}

/** Times and dates of a sentence in bold — « de <b>09:00</b> à <b>17:00</b> ». Figures only, never words. */
function boldFigures(text: string): ReactNode {
  const parts = text.split(/(\d{1,2}\/\d{2}(?:\/\d{2,4})?(?: \d{1,2}:\d{2})?|\d{1,2}:\d{2})/)
  return parts.map((part, i) =>
    i % 2 === 1 ? <b key={i} className="text-foreground">{part}</b> : part,
  )
}

/**
 * A booking confirmation's body as short bullets: the server's refusal one sentence per bullet, its figures in
 * bold, then the dialog's own facts. Display only — nothing branches on the wording, so a reworded refusal still
 * renders whole. Forwards its props, so it can sit under a Radix `Description asChild`.
 */
export function BookingPromptFacts({
  message,
  extra = [],
  ...props
}: { message?: string | null; extra?: ReactNode[] } & ComponentProps<"ul">) {
  return <Consequences items={[...sentencesOf(message ?? "").map(boldFigures), ...extra]} {...props} />
}

/** A sentence ends on . ! ? after anything but a lone capital (an initial), before a capital. No lookbehind. */
function sentencesOf(text: string): string[] {
  const out: string[] = []
  let start = 0
  for (const m of text.matchAll(/[^\sA-Z][.!?](\s+)(?=[A-ZÀ-Ý«])/g)) {
    const at = m.index ?? 0
    out.push(text.slice(start, at + m[0].length - m[1].length).trim())
    start = at + m[0].length
  }
  out.push(text.slice(start).trim())
  return out.filter(Boolean)
}

function useRecapText(model: AppointmentRecapModel) {
  return useMemo(() => {
    const name = model.patientName?.trim() || null
    /**
     * The three states kept apart, in words rather than by an absence: a real name, a block, and a form nobody
     * has filled in yet. The last one is `null` here so the callers can render it muted.
     */
    const who = model.kind === "busy" ? "Créneau occupé" : name
    const dayLabel = model.date ? format(model.date, "EEEE d MMMM", { locale: fr }) : null
    const shortDayLabel = model.date ? format(model.date, "EEE d MMM", { locale: fr }) : null
    const span = formatTimeSpan(model.startHour, model.startMinute, model.durationMinutes)
    return { who, dayLabel, shortDayLabel, span }
  }, [model.kind, model.patientName, model.date, model.startHour, model.startMinute, model.durationMinutes])
}

/**
 * The clash, in whichever of the two tones the hook asked for. Shared by both variants so a warning cannot read
 * one way in the rail and another in the strip. The fact alone: the save's own confirmation asks the question.
 */
function RecapWarning({ warning }: { warning: AppointmentRecapWarning }) {
  return (
    <div
      className={cn(
        "rounded-md border px-3 py-2 text-xs leading-snug",
        warning.samePractitioner
          ? "border-destructive/40 bg-destructive-wash text-destructive"
          : "border-warning/40 bg-warning-wash text-warning-ink",
      )}
    >
      <p>⚠ {warning.message}</p>
    </div>
  )
}

/** The block's colour as the agenda will paint it: the dentist's at 2+ dentists, the lead act's otherwise. */
function useRecapHue(model: AppointmentRecapModel): string {
  const hue = useAppointmentHue()
  if (!hue.byDentist) return safeHex(model.colorHex) ?? NEUTRAL_HEX
  return (model.kind === "patient" && hue.dentistHex(model.doctorId)) || NEUTRAL_HEX
}

/** The agenda block as it will be painted — the panel's anchor, and the only place the block's colour appears. */
function RecapBlock({ model, dayLabel, span, who }: {
  model: AppointmentRecapModel
  dayLabel: string | null
  span: string
  who: string | null
}) {
  const paint = useRecapHue(model)
  return (
    <div
      className="rounded-md border border-l-4 bg-background p-3"
      style={{ borderLeftColor: paint }}
    >
      <p className="text-sm font-semibold leading-tight">
        {who ?? <span className="font-normal text-muted-foreground">Patient à choisir</span>}
      </p>
      <p className="mt-1 text-xs text-muted-foreground tabular-nums">
        {dayLabel ? `${dayLabel} · ${span}` : span}
      </p>
      {/* One line per act: a name already carries « · dent 26 », so a « · »-joined list could not say where one act ends. */}
      {model.actNames.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
          {model.actNames.map((name, i) => (
            <li key={`${i}-${name}`}>{name}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RecapRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-end font-medium">{value}</span>
    </div>
  )
}

interface AppointmentRecapProps {
  model: AppointmentRecapModel
  /**
   * `rail` is the sticky right-hand pane at `lg:` and above; `bar` is the strip it becomes below that, pinned
   * between the scrolling form and the footer. Two renderings of one model, never two sources of truth.
   */
  variant: "rail" | "bar"
  className?: string
  /**
   * Extra read-only content for the rail.
   *
   * ⚠️ **Read-only on purpose.** Anything actionable belongs in the form column, which is the half that survives
   * the collapse below `lg:`; an action living only here would disappear on every tablet and phone.
   */
  children?: ReactNode
}

/**
 * « Le rendez-vous tel qu'il sera » — the live recapitulation beside the booking form.
 *
 * <p>It exists for two defects at once. The dialogs had **no summary of any kind**, so on an agenda several people
 * fill there was no moment at which « Amine Trabelsi · vendredi 14 août · 10:00 → 11:10 · 2 actes » could be
 * checked before committing. And the overlap warning was rendered inside the form behind a **reserved
 * `min-h-[2.5rem]` gap** that stayed empty most of the time — a permanent ~60 px hole under the duration presets
 * that read as a rendering fault. Giving the clash a permanent home is what lets that reservation go.</p>
 *
 * <p>Shared by both booking dialogs, so « what a rendez-vous is » is described once.</p>
 */
export function AppointmentRecap({ model, variant, className, children }: AppointmentRecapProps) {
  const { who, dayLabel, shortDayLabel, span } = useRecapText(model)
  const paint = useRecapHue(model)

  if (variant === "bar") {
    return (
      <div
        className={cn(
          "flex shrink-0 flex-col gap-2 border-t bg-muted/40 px-6 py-2.5",
          className,
        )}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="h-8 w-1 shrink-0 rounded-full"
            style={{ backgroundColor: paint }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold leading-tight">
              {who ?? <span className="font-normal text-muted-foreground">Patient à choisir</span>}
            </p>
            {/* ⚠️ The agreed price belongs here too, not only in the rail. Below `lg:` this strip IS the
                récapitulatif, so stating the figure in one rendering and not the other would break this
                component's own rule — and it is the phone where a receptionist takes the call that sets it. */}
            <p className="truncate text-2xs text-muted-foreground tabular-nums">
              {shortDayLabel ? `${shortDayLabel} · ${span}` : span}
              {model.actNames.length > 0 && ` · ${model.actNames.length} acte${model.actNames.length > 1 ? "s" : ""}`}
              {model.negotiatedTotal != null && (
                <span className="font-medium text-foreground"> · {formatDT(model.negotiatedTotal)}</span>
              )}
            </p>
          </div>
        </div>
        {model.warning && <RecapWarning warning={model.warning} />}
      </div>
    )
  }

  return (
    <aside
      className={cn(
        "flex flex-col gap-3 overflow-y-auto border-s bg-muted/30 p-4",
        className,
      )}
      aria-label="Récapitulatif du rendez-vous"
    >
      <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Récapitulatif</p>
      <RecapBlock model={model} dayLabel={dayLabel} span={span} who={who} />
      {model.warning && <RecapWarning warning={model.warning} />}
      {/* No « Actes » count: the block above names every act, and the picker beside it counts them. */}
      <div className="flex flex-col gap-1.5">
        <RecapRow label="Durée" value={formatDurationFr(model.durationMinutes)} />
        {model.negotiatedTotal != null && (
          <RecapRow label="Prix" value={<span className="tabular-nums">{formatDT(model.negotiatedTotal)}</span>} />
        )}
        <RecapRow
          label="Praticien"
          value={model.doctorName || <span className="text-muted-foreground">Aucun</span>}
        />
      </div>
      {children}
    </aside>
  )
}
