import type { PlatformUsage, PlatformUsageCabinet } from "@/lib/api/platform";
import { formatCount } from "@/lib/format";

/** Actions per hour per cabinet; every figure is written above its bar, so nothing is read off a height. */
export function UsageHourStrip({ cabinets }: { cabinets: PlatformUsageCabinet[] }) {
  const worked = cabinets.filter((c) => c.actions > 0);
  if (worked.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucune action enregistrée ce jour-là.</p>;
  }

  // Only the hours that have activity: on a phone the first column is already a bar, not an empty morning.
  const recorded = worked.flatMap((c) => c.hours.map((h) => h.hour));
  const first = Math.min(...recorded);
  const last = Math.max(...recorded);
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const max = Math.max(1, ...worked.flatMap((c) => c.hours.map((h) => h.actions)));
  const columns = { gridTemplateColumns: `10rem repeat(${hours.length}, minmax(1.75rem, 1fr))` };

  return (
    // Scrolls inside its own box: at 320 px the afternoon is one swipe away, never cut off.
    <div className="overflow-x-auto">
      <div className="space-y-1.5" style={{ minWidth: `calc(10rem + ${hours.length} * 2rem)` }}>
        {worked.map((cabinet) => {
          const byHour = new Map(cabinet.hours.map((h) => [h.hour, h.actions]));
          return (
            <div key={cabinet.clinicId} className="grid items-end gap-1 border-b border-border/60 pb-1.5" style={columns}>
              <div className="min-w-0 pb-0.5">
                <p className="truncate text-sm font-medium">{cabinet.name}</p>
                {cabinet.city ? <p className="truncate text-xs text-muted-foreground">{cabinet.city}</p> : null}
              </div>
              {hours.map((hour) => {
                const value = byHour.get(hour) ?? 0;
                return (
                  <div key={hour} className="flex h-16 flex-col justify-end gap-0.5">
                    <span className="text-center text-xs font-semibold tabular-nums">{value || ""}</span>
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
          <span />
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
export function UsageLastDays({ days }: { days: PlatformUsage["lastDays"] }) {
  const max = Math.max(1, ...days.map((d) => d.actions));

  return (
    <div>
      <div className="grid h-36 grid-cols-8 items-end gap-2 border-b border-border">
        {days.map((day) => (
          <div key={day.day} className="flex h-full flex-col justify-end gap-1">
            <span className="text-center text-xs font-semibold tabular-nums">{formatCount(day.actions)}</span>
            <div
              aria-hidden="true"
              className="rounded-t-sm bg-primary/70"
              style={{ height: day.actions ? `${Math.max(3, Math.round((day.actions / max) * 100))}px` : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-8 gap-2">
        {days.map((day) => (
          <span key={day.day} className="text-center text-xs text-muted-foreground">
            {day.dayLabel}
          </span>
        ))}
      </div>
    </div>
  );
}
