import { useEffect, useState } from "react"
import { patientsApi } from "@/lib/api/patients"
import type { PatientDto } from "@/lib/api/types"
import { getErrorMessage } from "@/lib/errors"
import { formatPatientNumber } from "@/lib/format"

const SEARCH_DELAY_MS = 250

/** `idle` = nothing to ask · `pending` = this term not answered yet · `answered` / `failed` = the answer for THIS term. */
export type PatientSearchStatus = "idle" | "pending" | "answered" | "failed"

export interface PatientSearch {
  query: string
  status: PatientSearchStatus
  /** The newest answer's patients — possibly the previous term's while `pending`; « aucun patient » only when `answered`. */
  results: PatientDto[] | null
  error: string | null
  retry: () => void
}

/** The one server patient search (name either order, any phone, N°), debounced, with its answer tied to the term it answers. */
export function usePatientSearch(term: string, limit: number): PatientSearch {
  const query = term.trim()
  const searchable = isPatientSearchable(query)
  const [answer, setAnswer] = useState<{ term: string; patients: PatientDto[] | null; error: string | null } | null>(
    null,
  )
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    if (!searchable) return
    let active = true
    const timer = window.setTimeout(async () => {
      try {
        const patients = await patientsApi.list({ searchTerm: query, limit })
        if (active) setAnswer({ term: query, patients, error: null })
      } catch (err) {
        if (active) setAnswer({ term: query, patients: null, error: getErrorMessage(err, "La recherche n'a pas abouti.") })
      }
    }, SEARCH_DELAY_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query, searchable, limit, retryKey])

  const fresh = answer !== null && answer.term === query
  const status: PatientSearchStatus = !searchable ? "idle" : !fresh ? "pending" : answer.error ? "failed" : "answered"
  return {
    query,
    status,
    results: searchable ? (answer?.patients ?? null) : null,
    error: status === "failed" ? (answer?.error ?? null) : null,
    retry: () => {
      setAnswer(null)
      setRetryKey((key) => key + 1)
    },
  }
}

/** The patients page's three search keys, named the same way in every box that finds a patient. */
export const PATIENT_SEARCH_PLACEHOLDER = "Nom, téléphone ou N°"

/** A list's search placeholder: its own keys first, then the patient's three */
export function listSearchPlaceholder(...ownKeys: string[]): string {
  return `${[...ownKeys, "nom, téléphone ou N° du patient"].join(", ")}…`
}

/** Worth asking the server: two characters, or one digit — a N° can be « 7 », a single letter is the whole cabinet. */
export function isPatientSearchable(term: string): boolean {
  const trimmed = term.trim()
  return trimmed.length >= 2 || /^\d$/.test(trimmed)
}

/** « N° 247 · 20 123 456 » — what tells two namesakes apart under a result's name; "" when neither is known. */
export function patientResultDetail(patient: Pick<PatientDto, "number" | "phoneNumber">): string {
  return [formatPatientNumber(patient.number), patient.phoneNumber].filter(Boolean).join(" · ")
}

export const patientFullName = (patient: Pick<PatientDto, "firstName" | "lastName">) =>
  `${patient.firstName} ${patient.lastName}`.trim()

/** The name of patient `id`: `known` when the caller holds it, else read once from the server (a preset, a deep link). */
export function usePatientName(id: string, known: string | null): string | null {
  const [read, setRead] = useState<{ id: string; name: string } | null>(null)
  const readName = read?.id === id ? read.name : null

  useEffect(() => {
    if (!id || known || readName) return
    let active = true
    patientsApi
      .get(id)
      .then((patient) => {
        if (active) setRead({ id: patient.id, name: patientFullName(patient) })
      })
      .catch(() => {
        // No name to show; the id is still what the form saves.
      })
    return () => {
      active = false
    }
  }, [id, known, readName])

  return id ? known || readName : null
}
