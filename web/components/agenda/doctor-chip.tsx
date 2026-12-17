"use client"

import { initialsOf } from "@/components/ui/initials-avatar"
import { NO_DENTIST_HEX, safeHex } from "@/lib/agenda/appointment-hue"
import { cn } from "@/lib/utils"

/**
 * Which dentist an agenda block is for, as two initials on the dentist's own colour (cabinet-de-groupe D7).
 *
 * Drawn only at 2+ dentists, where the block itself is painted in that colour too (round 2 reversed « a chip, never
 * the block colour » on the cabinet's request) — the chip stays because colour is never the only carrier.
 * ⚠️ The ink is a fixed near-black, not `text-foreground`: the fill is the same hex in both themes, so the ink must
 * not flip with the theme. Every agenda colour reads ≥ 4.5:1 under it (indigo, the darkest, ≈ 4.7).
 */
const CHIP_INK = "oklch(0.2 0.01 260)"

interface DoctorChipProps {
  name: string
  /** The dentist's agenda colour; validated again here before it reaches a style. */
  hex: string | null | undefined
  className?: string
}

/** The chip itself. Decorative: the block's accessible name already carries « avec Dr … ». */
export function DoctorChip({ name, hex, className }: DoctorChipProps) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center rounded-sm px-1 text-2xs font-semibold leading-4", className)}
      style={{ backgroundColor: safeHex(hex) ?? NO_DENTIST_HEX, color: CHIP_INK }}
    >
      {initialsOf(name)}
    </span>
  )
}
