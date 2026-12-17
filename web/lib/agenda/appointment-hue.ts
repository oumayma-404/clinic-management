"use client"

import { useMemo } from "react"
import { isBusySlot } from "@/components/appointment-labels"
import type { DoctorDto } from "@/lib/api/clinics"
import type { AppointmentDto } from "@/lib/api/types"
import { useDoctors } from "@/lib/hooks/use-doctors"

/**
 * The one answer to « what colour is this RDV? » (cabinet-de-groupe round 2, B2).
 *
 * At 2+ active dentists a block's colour says WHOSE visit it is — the cabinet asked for it, over the act colours —
 * and at one dentist it stays the lead act's, exactly as before. Every surface that paints an appointment asks
 * here; `check:responsive`'s `appointment-hue-has-one-owner` fails a file reading `procedureColorHex` itself.
 * Status treatments (struck-through, dashed, ringed, the right-edge strip) compose on top of this hue, unchanged.
 */

/** « Ardoise » — the RDV that names no dentist, at 2+ dentists. Never offered to a dentist (`DoctorAgendaColor`). */
export const NO_DENTIST_HEX = "#6C757D"

/**
 * A colour from data, validated. Returns `#rrggbb` or `null`.
 *
 * ⚠️ The validation is what makes it safe to interpolate into a CSS expression (`color-mix(… ${hex} …)`): the
 * value is clinic-editable data arriving over the wire, and a strict shape test stops a string from becoming a
 * declaration of its own. Anything else falls back to the surface's themed default.
 */
export function safeHex(value: string | null | undefined): string | null {
  if (!value) return null
  const hex = value.trim().replace(/^#/, "")
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
  }
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex}` : null
}

type ActColoured = Pick<AppointmentDto, "procedureColorHex" | "procedures">

/** The lead act's colour — the snapshot the server derives from the first act, else the first child carrying one. */
export function leadActHex(appointment: ActColoured): string | null {
  const lead = safeHex(appointment.procedureColorHex)
  if (lead) return lead
  for (const act of appointment.procedures ?? []) {
    const hex = safeHex(act.colorHex)
    if (hex) return hex
  }
  return null
}

/** How a cabinet paints its RDV: by dentist (2+ active) or by act. */
export interface HueScheme {
  byDentist: boolean
  /** Every practitioner's colour, retired ones included — so their past RDV keep the colour they had. */
  colourByDoctorId: ReadonlyMap<string, string>
}

export function buildHueScheme(activeDoctors: readonly DoctorDto[], allDoctors: readonly DoctorDto[]): HueScheme {
  const colourByDoctorId = new Map<string, string>()
  for (const doctor of allDoctors) {
    const hex = safeHex(doctor.agendaColorHex)
    if (doctor.id && hex) colourByDoctorId.set(doctor.id, hex)
  }
  return { byDentist: activeDoctors.length >= 2, colourByDoctorId }
}

type Paintable = ActColoured & Pick<AppointmentDto, "doctorId" | "patientId" | "patientName">

/**
 * The RDV's hue, or `null` for « the surface's own neutral ».
 *
 * A « créneau occupé » answers `null` at 2+ dentists: each surface keeps its own paint for it (amber on the agenda).
 */
export function appointmentHue(appointment: Paintable, scheme: HueScheme): string | null {
  if (!scheme.byDentist) return leadActHex(appointment)
  if (isBusySlot(appointment)) return null
  if (!appointment.doctorId) return NO_DENTIST_HEX
  return scheme.colourByDoctorId.get(appointment.doctorId) ?? NO_DENTIST_HEX
}

/** One row of the « Praticiens » key. `doctorId` null is « Sans praticien ». */
export interface DentistKeyEntry {
  doctorId: string | null
  name: string
  hex: string
}

/**
 * The « Praticiens » key: every active dentist, a retired one only when their RDV are on screen, and « Sans
 * praticien » only when an RDV naming nobody is.
 */
export function dentistKey(
  appointments: readonly Paintable[],
  scheme: HueScheme,
  allDoctors: readonly DoctorDto[],
): DentistKeyEntry[] {
  const onScreen = new Set<string>()
  let unassigned = false
  for (const appointment of appointments) {
    if (isBusySlot(appointment)) continue
    if (appointment.doctorId) onScreen.add(appointment.doctorId)
    else unassigned = true
  }
  const entries: DentistKeyEntry[] = allDoctors
    .filter((d): d is DoctorDto & { id: string } => Boolean(d.id))
    .filter((d) => d.isActive !== false || onScreen.has(d.id))
    .map((d) => ({
      doctorId: d.id,
      name: d.isActive === false ? `${d.name} (retiré)` : d.name,
      hex: scheme.colourByDoctorId.get(d.id) ?? NO_DENTIST_HEX,
    }))
  if (unassigned) entries.push({ doctorId: null, name: "Sans praticien", hex: NO_DENTIST_HEX })
  return entries
}

export interface AppointmentHue extends HueScheme {
  hueOf: (appointment: Paintable) => string | null
  /** A dentist's own colour, for a surface that names the dentist rather than an RDV. */
  dentistHex: (doctorId: string | null | undefined) => string | null
  keyFor: (appointments: readonly Paintable[]) => DentistKeyEntry[]
}

/** The painter over the shared roster — no request of its own. */
export function useAppointmentHue(): AppointmentHue {
  const { doctors, allDoctors } = useDoctors()
  return useMemo(() => {
    const scheme = buildHueScheme(doctors, allDoctors)
    return {
      ...scheme,
      hueOf: (appointment) => appointmentHue(appointment, scheme),
      dentistHex: (doctorId) => (doctorId ? scheme.colourByDoctorId.get(doctorId) ?? null : null),
      keyFor: (appointments) => dentistKey(appointments, scheme, allDoctors),
    }
  }, [doctors, allDoctors])
}
