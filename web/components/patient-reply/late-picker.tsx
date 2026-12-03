"use client"

import { cn } from "@/lib/utils"

/**
 * The delays a patient may announce, as one row of chips (a radio group). Chips wrap rather than sitting in a grid,
 * so 320 px takes three to a line with nothing squeezed.
 */
export function LatePicker({
  choices,
  value,
  onChange,
  disabled,
}: {
  choices: number[]
  value: number | null
  onChange: (minutes: number) => void
  disabled?: boolean
}) {
  return (
    <div role="radiogroup" aria-labelledby="late-picker-label" className="flex flex-wrap gap-2">
      <span id="late-picker-label" className="sr-only">
        Minutes de retard
      </span>
      {choices.map((minutes) => {
        const selected = value === minutes
        return (
          <button
            key={minutes}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(minutes)}
            className={cn(
              "min-h-11 min-w-20 rounded-full border px-4 text-base font-medium transition-colors",
              "disabled:opacity-60",
              selected
                ? "border-warning bg-warning-wash text-warning-ink"
                : "border-input bg-background hover:bg-muted",
            )}
          >
            {minutes} min
          </button>
        )
      })}
    </div>
  )
}
