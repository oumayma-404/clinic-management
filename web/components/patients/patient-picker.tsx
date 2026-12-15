"use client"

import { useState } from "react"
import { Check, ChevronsUpDown, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { PatientDto } from "@/lib/api/types"
import { quoteFr } from "@/lib/format"
import {
  PATIENT_SEARCH_PLACEHOLDER,
  patientFullName,
  patientResultDetail,
  usePatientName,
  usePatientSearch,
} from "@/lib/patient-search"
import { cn } from "@/lib/utils"

interface PatientPickerProps {
  /** The trigger's id, for the host's `<Label htmlFor>`. */
  id?: string
  /** The chosen patient's id; "" when none. */
  value: string
  /** The chosen patient's name, when the host owns it (null while the host is still reading it); omitted = the picker reads it. */
  valueLabel?: string | null
  onChange: (patient: PatientDto) => void
  disabled?: boolean
  autoFocus?: boolean
  /** Inside a modal Dialog the list must own its pointer layer, or its rows cannot be clicked. */
  modal?: boolean
  /** The trigger's text while no patient is chosen. */
  emptyLabel?: string
  className?: string
}

const RESULT_LIMIT = 20

/** Choose one patient, searched by the server with the patients page's rule (name either order, any phone, N°). */
export function PatientPicker({
  id,
  value,
  valueLabel,
  onChange,
  disabled = false,
  autoFocus = false,
  modal = true,
  emptyLabel = "Choisir un patient…",
  className,
}: PatientPickerProps) {
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState("")
  const search = usePatientSearch(term, RESULT_LIMIT)
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null)

  const hostOwnsLabel = valueLabel !== undefined
  const readName = usePatientName(hostOwnsLabel ? "" : value, picked?.id === value ? picked.name : null)
  const label = value ? (hostOwnsLabel ? valueLabel : readName) || "Patient choisi" : null

  const pick = (patient: PatientDto) => {
    setPicked({ id: patient.id, name: patientFullName(patient) })
    onChange(patient)
    setOpen(false)
  }

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setTerm("")
  }

  const rows = search.results ?? []

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal={modal}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          autoFocus={autoFocus}
          className={cn("h-10 w-full justify-between bg-card font-normal", className)}
        >
          <span className={cn("truncate", !label && "text-muted-foreground")}>{label ?? emptyLabel}</span>
          <ChevronsUpDown className="ms-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0" align="start" style={{ width: "var(--radix-popover-trigger-width)" }}>
        <Command shouldFilter={false}>
          <CommandInput
            value={term}
            onValueChange={setTerm}
            placeholder={PATIENT_SEARCH_PLACEHOLDER}
            aria-label="Rechercher un patient par nom, téléphone ou N°"
          />
          <CommandList>
            {search.status === "failed" ? (
              <LoadFailureNotice
                variant="inline"
                message={search.error ?? "La recherche n'a pas abouti."}
                onRetry={search.retry}
                className="p-3"
              />
            ) : rows.length > 0 ? (
              <CommandGroup>
                {rows.map((patient) => {
                  const detail = patientResultDetail(patient)
                  return (
                    <CommandItem
                      key={patient.id}
                      value={patient.id}
                      onSelect={() => pick(patient)}
                      className="items-start gap-2 coarse:min-h-11"
                    >
                      <Check
                        className={cn("mt-0.5 h-4 w-4 shrink-0", value === patient.id ? "opacity-100" : "opacity-0")}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 break-words">
                        <span className="block font-medium">{patientFullName(patient)}</span>
                        {detail && <span className="block text-xs tabular-nums text-muted-foreground">{detail}</span>}
                      </span>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ) : search.status === "answered" ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground" role="status">
                Aucun patient pour {quoteFr(search.query)}.
              </p>
            ) : search.status === "pending" ? (
              <p className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                Recherche…
              </p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
