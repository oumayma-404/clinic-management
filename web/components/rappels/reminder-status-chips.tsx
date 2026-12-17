"use client"

import { STATUS_TONE_INK } from "@/components/ui/status-tone"
import type { ReminderDeliveryStatus, ReminderLogStatusCounts } from "@/lib/api/reminder-settings"
import { cn } from "@/lib/utils"
import { DELIVERY_TONE, type StatusFilter } from "./delivery-tone"

/**
 * The status filter, as chips that each say how many rows they will list (« 41 envoyés »).
 *
 * <p>It replaced four counter tiles whose figures were clinic-wide (« aujourd'hui », « 7 derniers jours ») while the
 * filter they also were spanned the period on screen — so a tile read 0 and opened 22 rows, and needed a second
 * line to excuse itself. The counts now come from `statusCounts`: the same period and channel as the list, the
 * status filter left out, so a chip and the list it opens always agree.</p>
 *
 * <p>⚠️ Only « bloqué » and « échec » go quiet at zero — they are the alarms, and a red « 0 » raises one about
 * nothing. A green or azure « 0 » alarms nobody, so those two keep their tone.</p>
 *
 * <p>⚠️ Below `lg:` the row scrolls sideways rather than wrapping — wrapped at 820 px it left « échecs » alone on a
 * second line. The active chip is always one of them, so the filter in force stays visible.</p>
 */
export function ReminderStatusChips({
  counts,
  status,
  onPick,
}: {
  /** `null` until the log answers (or from an older server): the chips keep their words and drop the figures. */
  counts: ReminderLogStatusCounts | null
  status: StatusFilter
  onPick: (next: StatusFilter) => void
}) {
  const total = counts ? counts.sent + counts.pending + counts.blocked + counts.failed : null

  return (
    <div
      role="group"
      aria-label="Filtrer par statut"
      className="flex min-w-0 gap-2 overflow-x-auto py-0.5 lg:flex-wrap lg:overflow-visible"
    >
      <Chip active={status === "all"} onClick={() => onPick("all")}>
        Tous
        {total !== null && <span className="tabular-nums text-muted-foreground">· {total.toLocaleString("fr-TN")}</span>}
      </Chip>
      {CHIPS.map((chip) => {
        const value = counts ? counts[chip.status] : null
        const quiet = chip.quietAtZero && value === 0
        const active = status === chip.status
        return (
          <Chip key={chip.status} active={active} onClick={() => onPick(active ? "all" : chip.status)}>
            {value === null ? (
              chip.plural
            ) : (
              <>
                <span
                  className={cn(
                    "font-semibold tabular-nums",
                    quiet ? "text-muted-foreground" : STATUS_TONE_INK[DELIVERY_TONE[chip.status]],
                  )}
                >
                  {value.toLocaleString("fr-TN")}
                </span>
                {/* French: zero and one take the singular. */}
                <span className={cn(quiet && "text-muted-foreground")}>{value <= 1 ? chip.one : chip.many}</span>
              </>
            )}
          </Chip>
        )
      })}
    </div>
  )
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        // Grown, not overlaid: the chips sit 8 px apart and a `.touch-target` overlay would steal a neighbour's tap.
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm whitespace-nowrap transition-colors coarse:h-11",
        active ? "border-primary bg-primary/10 font-semibold" : "bg-card hover:bg-accent",
      )}
    >
      {children}
    </button>
  )
}

const CHIPS: {
  status: ReminderDeliveryStatus
  plural: string
  one: string
  many: string
  quietAtZero: boolean
}[] = [
  { status: "sent", plural: "Envoyés", one: "envoyé", many: "envoyés", quietAtZero: false },
  { status: "pending", plural: "En attente", one: "en attente", many: "en attente", quietAtZero: false },
  { status: "blocked", plural: "Bloqués", one: "bloqué", many: "bloqués", quietAtZero: true },
  { status: "failed", plural: "Échecs", one: "échec", many: "échecs", quietAtZero: true },
]
