import type { PlatformUsage, PlatformUsageCabinet } from "@/lib/api/platform";
import { formatCount } from "@/lib/format";

/** Actions per hour per cabinet; every figure is written above its bar, so nothing is read off a height. */
export function UsageHourStrip({ cabinets }: { cabinets: PlatformUsageCabinet[] }) {
  const worked = cabinets.filter((c) => c.actionCount > 0);
  if (worked.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucune action enregistrée ce jour-là.</p>;
  }

  // Only the hours that have activity: on a phone the first column is already a bar, not an empty morning.
  const recorded = worked.flatMap((c) => c.actionHours.map((h) => h.actionHour));
  const first = Math.min(...recorded);
  const last = Math.max(...recorded);
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const max = Math.max(1, ...worked.flatMap((c) => c.actionHours.map((h) => h.actionCount)));
  const columns = { gridTemplateColumns: `var(--usage-label) repeat(${hours.length}, minmax(1.75rem, 1fr))` };

  return (
    // Scrolls inside its own box with the name pinned; `relative` keeps the sr-only labels from widening the page.
    <div className="relative overflow-x-auto [--usage-label:6.5rem] sm:[--usage-label:10rem]">
      <div className="space-y-1.5" style={{ minWidth: `calc(var(--usage-label) + ${hours.length} * 2rem)` }}>
        {worked.map((cabinet) => {
          const byHour = new Map(cabinet.actionHours.map((h) => [h.actionHour, h.actionCount]));
          return (
            <div key={cabinet.clinicId} className="grid items-end gap-1 border-b border-border/60 pb-1.5" style={columns}>
              <div className="sticky left-0 z-10 min-w-0 self-stretch bg-card pb-0.5 pr-1">
                <p className="truncate text-sm font-medium">{cabinet.name}</p>
                {cabinet.city ? <p className="truncate text-xs text-muted-foreground">{cabinet.city}</p> : null}
              </div>
              {hours.map((hour) => {
                const value = byHour.get(hour) ?? 0;
                return (
                  <div key={hour} className="flex h-16 flex-col justify-end gap-0.5">
                    <span className="text-center text-xs font-semibold tabular-nums">
                      {value ? <span className="sr-only">{hour} h : </span> : null}
                      {value || ""}
                    </span>
                    <div
                      aria-hidden="true"
                      className="rounded-t-sm bg-primary/70"
                      style={{ height: value ? `${Math.max(4, Math.round((value / max) * 40))}px` : 0 }}
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
        <div className="grid gap-1" style={columns} aria-hidden="true">
          <span className="sticky left-0 z-10 bg-card" />
          {hours.map((hour) => (
            <span key={hour} className="text-center text-xs text-muted-foreground">
              {hour}h
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The 8 days ending on the chosen day, all cabinets together. */
export function UsageLastDays({ days }: { days: PlatformUsage["lastDayCounts"] }) {
  const max = Math.max(1, ...days.map((d) => d.actionCount));

  return (
    // A 5-digit day needs ~2.75rem; at 320 px the eight scroll (`relative` keeps the sr-only labels inside).
    <div className="relative overflow-x-auto">
      <div className="min-w-[23rem]">
        <div className="grid h-36 grid-cols-8 items-end gap-1 border-b border-border sm:gap-2">
          {days.map((day) => (
            <div key={day.usageDay} className="flex h-full min-w-0 flex-col justify-end gap-1">
              <span className="text-center text-xs font-semibold tabular-nums">
                <span className="sr-only">{day.dayLabel} : </span>
                {formatCount(day.actionCount)}
              </span>
              <div
                aria-hidden="true"
                className="rounded-t-sm bg-primary/70"
                style={{ height: day.actionCount ? `${Math.max(3, Math.round((day.actionCount / max) * 100))}px` : 0 }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-8 gap-1 sm:gap-2" aria-hidden="true">
          {days.map((day) => (
            <span key={day.usageDay} className="text-center text-xs text-muted-foreground">
              {day.dayLabel}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
