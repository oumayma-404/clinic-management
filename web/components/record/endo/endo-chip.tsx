"use client"

import { cn } from "@/lib/utils"

interface EndoChipProps {
  /** Omit for a plain action chip, which is not a toggle. */
  on?: boolean
  onToggle: () => void
  children: React.ReactNode
  label?: string
  disabled?: boolean
}

/** A toggle chip that can be turned off again — a test nobody did is a real answer, unlike a radiogroup's. */
export function EndoChip({ on, onToggle, children, label, disabled }: EndoChipProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onToggle}
      disabled={disabled}
      className={cn(
        "inline-flex min-h-8 items-center rounded-full border px-2.5 text-xs font-medium transition-colors coarse:min-h-11 coarse:px-3.5",
        "disabled:cursor-not-allowed disabled:opacity-50",
        on === true
          ? "border-primary bg-primary/10 text-primary"
          : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  )
}

/** A labelled row of chips; the label names the group for a screen reader. */
export function EndoChipGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span aria-hidden="true" className="me-0.5 text-xs text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  )
}
