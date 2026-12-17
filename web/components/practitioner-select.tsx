"use client"

import { forwardRef } from "react"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { DoctorDto } from "@/lib/api/clinics"
import { doctorsForPicker } from "@/lib/hooks/use-doctors"
import { cn } from "@/lib/utils"

/**
 * « Cabinet de groupe » = 2+ ACTIVE practitioners. Every control that names a dentist on a record appears only then;
 * a one-dentist cabinet sees what it always saw.
 */
export function isGroupPractice(activeDoctors: readonly DoctorDto[]): boolean {
  return activeDoctors.filter((d) => d.id).length > 1
}

/** The server's refusal for a document saved at 2+ dentists with nobody named — and the editor's, word for word. */
export const PRACTITIONER_CHOICE_REQUIRED = "Choisissez le praticien"

interface PractitionerSelectProps {
  id: string
  label: string
  /** The chosen practitioner's id, "" for none (the placeholder shows). */
  value: string
  onChange: (doctorId: string) => void
  allDoctors: DoctorDto[]
  /** A practitioner already on the record stays offered once retired (I3). */
  keepId?: string | null
  disabled?: boolean
  placeholder?: string
  /** A named refusal, shown under the control rather than as a silently disabled save. */
  error?: string | null
  className?: string
  /** Visually hidden label, for a control placed beside a heading that already names it. */
  hideLabel?: boolean
  labelClassName?: string
  /** To match a form whose fields are taller than the trigger's default (`data-[size=default]:h-11`). */
  triggerClassName?: string
  /** Printed after each name (« — 1234 »), for a form that needs the practitioner's code to choose. */
  optionDetail?: (doctor: DoctorDto) => string
}

/** One « Praticien » picker for the records a cabinet de groupe credits to a dentist (cabinet de groupe A1, A2, A6). */
export const PractitionerSelect = forwardRef<HTMLButtonElement, PractitionerSelectProps>(function PractitionerSelect(
  {
    id, label, value, onChange, allDoctors, keepId, disabled, placeholder, error, className, hideLabel,
    labelClassName, triggerClassName, optionDetail,
  },
  ref,
) {
  const options = doctorsForPicker(allDoctors, keepId ?? value).filter((d) => d.id)
  const errorId = `${id}-error`
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id} className={cn(hideLabel && "sr-only", labelClassName)}>
        {label}
      </Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          ref={ref}
          id={id}
          className={cn("w-full min-w-0", triggerClassName)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        >
          <SelectValue placeholder={placeholder ?? "Choisir le praticien"} />
        </SelectTrigger>
        <SelectContent>
          {options.map((d) => (
            <SelectItem key={d.id} value={d.id as string}>
              {d.isActive === false ? `${d.name} (retiré)` : d.name}
              {optionDetail ? ` — ${optionDetail(d)}` : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
})
