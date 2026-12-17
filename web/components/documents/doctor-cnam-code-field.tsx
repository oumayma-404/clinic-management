"use client"

import { useRef, useState } from "react"
import { Check } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ApiError } from "@/lib/api/client"
import { DoctorCodeError, doctorsApi } from "@/lib/api/doctors"
import { cn } from "@/lib/utils"

/** The server's own bound (`SetDoctorCodeProfessionnelSanteCommand.MaxLength`). */
const MAX_LENGTH = 50

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; code: string }
  | { kind: "failed"; message: string }

interface DoctorCnamCodeFieldProps {
  id: string
  doctorId: string
  doctorName: string
  value: string
  onChange: (code: string) => void
  /** Called once the code is on the practitioner's profile. */
  onSaved: (code: string) => void
}

/**
 * « Code professionnel de santé » on a CNAM form whose practitioner has none on file: what is typed prints on this
 * document, and on blur or Entrée it is also saved to the practitioner's settings.
 */
export function DoctorCnamCodeField({ id, doctorId, doctorName, value, onChange, onSaved }: DoctorCnamCodeFieldProps) {
  const [state, setState] = useState<SaveState>({ kind: "idle" })
  const lastSent = useRef("")

  const save = async () => {
    const code = value.trim()
    if (!code || code === lastSent.current || state.kind === "saving") return
    lastSent.current = code
    setState({ kind: "saving" })
    try {
      await doctorsApi.setCodeProfessionnelSante(doctorId, code)
      setState({ kind: "saved", code })
      onSaved(code)
    } catch (err) {
      lastSent.current = ""
      setState({ kind: "failed", message: refusalFor(err, doctorName) })
    }
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm font-semibold text-foreground">
        Code professionnel de santé
      </Label>
      <Input
        id={id}
        value={value}
        maxLength={MAX_LENGTH}
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value)
          if (state.kind === "failed") setState({ kind: "idle" })
        }}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            void save()
          }
        }}
        aria-describedby={`${id}-status`}
        className="h-11 md:text-sm"
      />
      <p
        id={`${id}-status`}
        role="status"
        className={cn(
          "min-h-4 text-xs",
          state.kind === "saved" && "flex items-center gap-1 text-success",
          state.kind === "failed" && "text-destructive",
          state.kind === "saving" && "text-muted-foreground",
        )}
      >
        {state.kind === "saving" && "Enregistrement…"}
        {state.kind === "saved" && (
          <>
            <Check className="size-3.5 shrink-0" aria-hidden="true" />
            Enregistré dans les paramètres de {doctorName}.
          </>
        )}
        {state.kind === "failed" && state.message}
      </p>
    </div>
  )
}

function refusalFor(err: unknown, doctorName: string): string {
  if (err instanceof ApiError && err.code === DoctorCodeError.Locked) {
    return `${doctorName} a déjà un code dans les paramètres : seul le praticien ou un administrateur peut le changer. Ce code s'imprime sur ce document seulement.`
  }
  if (err instanceof ApiError && err.code === DoctorCodeError.TooLong) {
    return `${MAX_LENGTH} caractères au maximum.`
  }
  if (err instanceof ApiError && err.code === DoctorCodeError.NotFound) {
    return "Praticien introuvable : le code s'imprime sur ce document seulement."
  }
  const why = err instanceof ApiError && err.status === 0 ? " — vérifiez votre connexion" : ""
  return `Non enregistré dans les paramètres${why}. Le code s'imprime sur ce document seulement.`
}
