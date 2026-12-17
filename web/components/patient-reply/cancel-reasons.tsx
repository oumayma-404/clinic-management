"use client"

import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import type { PatientCancelReason } from "@/lib/public/patient-reply"

/** « J'annule »: the reasons the server offers, and a note for the one that asks for it. */
export function CancelReasons({
  reasons,
  value,
  onChange,
  note,
  onNoteChange,
  noteMaxLength,
  disabled,
}: {
  reasons: PatientCancelReason[]
  value: string | null
  onChange: (key: string) => void
  note: string
  onNoteChange: (note: string) => void
  noteMaxLength: number
  disabled?: boolean
}) {
  const takesNote = reasons.find((r) => r.key === value)?.takesNote ?? false

  return (
    <div className="flex flex-col gap-3">
      <RadioGroup
        value={value ?? ""}
        onValueChange={onChange}
        disabled={disabled}
        aria-label="Raison de l'annulation"
        className="gap-1"
      >
        {reasons.map((reason) => (
          <Label
            key={reason.key}
            htmlFor={`cancel-reason-${reason.key}`}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-base font-normal hover:bg-muted"
          >
            <RadioGroupItem id={`cancel-reason-${reason.key}`} value={reason.key} />
            {reason.label}
          </Label>
        ))}
      </RadioGroup>

      {takesNote && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cancel-note">Précisez (facultatif)</Label>
          <Textarea
            id="cancel-note"
            value={note}
            onChange={(e) => onNoteChange(e.target.value)}
            maxLength={noteMaxLength}
            rows={3}
            disabled={disabled}
          />
          <p className="text-end text-xs text-muted-foreground" aria-live="polite">
            {note.length} / {noteMaxLength}
          </p>
        </div>
      )}
    </div>
  )
}
