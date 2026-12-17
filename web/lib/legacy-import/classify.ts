import type { ClinicFileManifestEntryDto } from "@/lib/api/backup"
import type { PatientDto } from "@/lib/api/types"
import { dossierMarkerOf, fileNameKey, type DossierMarker } from "./keys"
import { matchFolder, nameScore, CLOSE_NAME_SCORE, type MatchTarget } from "./match"
import { leadingNumber, withoutNumber } from "./parse-record"
import type { DossierUnit } from "./plan"

/**
 * The classification behind « Vérifier ce qui manque », pure — no read, no page: the same folder and the same
 * cabinet always give the same answer, which is what lets `e2e/specs/legacy-missing-check.spec.ts` hold every case
 * with no stack. The reads live in `check.ts`.
 *
 * Two facts per dossier, both the import's own:
 * - **its PDF is on a patient** — the import kept every dossier PDF under its own name (`fileNameKey`);
 * - **a patient's notes name it** — « Importé de l'ancien logiciel (dossier n° 8/2022). » (`importNoteHead`).
 */

export interface PatientRef {
  id: string
  /** « Prénom Nom · né(e) le 03/02/1980 · archivé ». */
  label: string
  name: string
  archived: boolean
}

export type DossierStatus =
  /** Its PDF is on one patient, that patient's own. `how` says what else is worth knowing — nothing to do. */
  | { kind: "imported"; patient: PatientRef; how: "pdf" | "renamed" | "newer-pdf" | "attached" }
  /** No PDF and no patient names it, nobody close by name: to create. */
  | { kind: "missing" }
  /** A patient's notes name it but its PDF is not on that patient: the PDF and the history to send. */
  | { kind: "pdf-missing"; patient: PatientRef }
  /** Nothing names it, but patients carry a close name (perhaps re-created by hand): somebody decides. */
  | {
      kind: "namesake"
      candidates: PatientRef[]
      /**
       * The birth date the dossier's PDF prints (`yyyy-MM-dd`), null when it prints none, absent when it was not read —
       * shown beside the candidates' own, since « C'est X » is the one choice that can file a dossier on another person.
       */
      dossierBirth?: string | null
    }
  /** Its PDF sits on a patient that is another dossier's (two people merged on import), or on several dossiers' at once. */
  | { kind: "shared"; patient: PatientRef; ownerDossier: string | null }
  /** Its PDF sits on a patient made by hand whose birth date does not confirm it is the same person. */
  | { kind: "attached"; patient: PatientRef }
  /** Several patients' notes name this one dossier: it was created more than once. Listed, never acted on. */
  | { kind: "created-twice"; patients: PatientRef[] }
  /** Its PDF is on several patients. Listed, never acted on. */
  | { kind: "pdf-on-two"; patients: PatientRef[] }

export interface CheckedDossier {
  unit: DossierUnit
  status: DossierStatus
  /** The stored copy of its PDF (on the patient named by the status), when there is one. */
  pdfFileId: string | null
}

export interface CheckResult {
  dossiers: CheckedDossier[]
  /** Patients of the cabinet created by the import (their notes name a dossier). */
  importedInCabinet: number
  /** …of which no dossier of this folder names: a partial or different folder shows here. */
  absentFromFolder: number
}

export interface CabinetSnapshot {
  patients: PatientDto[]
  files: ClinicFileManifestEntryDto[]
}

const isPdf = (name: string) => /\.pdf$/i.test(name)

/**
 * How close a patient's name must be for the check to ask « is this the same person? ». A typo stays above it
 * (« Mohamed » / « Mohammed », « Trabelsi » / « Trablesi »); two different people sharing letters do not (measured
 * up to 0.61 over 1 000 names). Exported for the pure spec, which pins both sides.
 */
export const NAMESAKE_SCORE = 0.8

function refOf(p: PatientDto): PatientRef {
  const d = p.dateOfBirth
  const name = `${p.firstName} ${p.lastName}`.trim()
  const born = d ? ` · né(e) le ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : ""
  return { id: p.id, name, label: `${name}${born}${p.isArchived ? " · archivé" : ""}`, archived: p.isArchived }
}

/** The person a dossier's file name names: « 8-Prénom Nom » → « Prénom Nom ». */
const dossierName = (unit: DossierUnit) => withoutNumber(unit.key)

/** Does this patient's import note name this dossier? The file name exactly, or its number with a close name. */
function markerNames(marker: DossierMarker, unit: DossierUnit, patientName: string): boolean {
  if (marker.key) return marker.key.normalize("NFC") === unit.key.normalize("NFC")
  const number = leadingNumber(unit.key)
  return !!marker.number && marker.number === number && nameScore(dossierName(unit), patientName) >= CLOSE_NAME_SCORE
}

/**
 * The classification, pure: the same folder and the same cabinet always give the same answer. `births` holds the
 * birth date read from a dossier's PDF (`yyyy-MM-dd`, or null when it has none) — only for the few dossiers whose
 * PDF sits on a patient made by hand, where it decides between « the same person » and « à vérifier ».
 */
export function classifyDossiers(
  units: DossierUnit[],
  cabinet: CabinetSnapshot,
  births: ReadonlyMap<string, string | null> = new Map(),
): CheckResult {
  const byId = new Map(cabinet.patients.map((p) => [p.id, p]))
  const markers = new Map<string, DossierMarker>()
  for (const p of cabinet.patients) {
    const m = dossierMarkerOf(p.notes)
    if (m) markers.set(p.id, m)
  }
  const byNumber = new Map<string, PatientDto[]>()
  const byKey = new Map<string, PatientDto[]>()
  for (const [id, m] of markers) {
    const p = byId.get(id)!
    if (m.key) byKey.set(m.key.normalize("NFC"), [...(byKey.get(m.key.normalize("NFC")) ?? []), p])
    if (m.number) byNumber.set(m.number, [...(byNumber.get(m.number) ?? []), p])
  }
  /** The patients whose notes name this dossier. */
  const namedBy = (unit: DossierUnit): PatientDto[] => {
    const candidates = [...(byKey.get(unit.key.normalize("NFC")) ?? []), ...(byNumber.get(leadingNumber(unit.key) ?? "") ?? [])]
    return [...new Set(candidates)].filter((p) => markerNames(markers.get(p.id)!, unit, `${p.firstName} ${p.lastName}`))
  }

  // The dossier PDFs on file, by name; and which dossiers of THIS folder each patient holds.
  const pdfsByName = new Map<string, ClinicFileManifestEntryDto[]>()
  for (const f of cabinet.files) {
    if (!isPdf(f.fileName)) continue
    const k = fileNameKey(f.fileName)
    pdfsByName.set(k, [...(pdfsByName.get(k) ?? []), f])
  }
  const pdfRowsOf = (unit: DossierUnit) => (unit.record ? pdfsByName.get(fileNameKey(unit.record.name)) ?? [] : [])
  const dossiersOnPatient = new Map<string, DossierUnit[]>()
  for (const unit of units) {
    for (const patientId of new Set(pdfRowsOf(unit).map((f) => f.patientId))) {
      dossiersOnPatient.set(patientId, [...(dossiersOnPatient.get(patientId) ?? []), unit])
    }
  }

  const claimed = new Set<string>()
  const targets: MatchTarget[] = cabinet.patients.map((p) => ({
    key: p.id,
    names: [`${p.firstName} ${p.lastName}`],
    number: markers.get(p.id)?.number ?? null,
  }))

  const dossiers = units.map((unit): CheckedDossier => {
    const named = namedBy(unit)
    named.forEach((p) => claimed.add(p.id))
    const rows = pdfRowsOf(unit)
    const holders = [...new Set(rows.map((f) => f.patientId))].map((id) => byId.get(id)).filter((p): p is PatientDto => !!p)

    if (named.length > 1) return { unit, status: { kind: "created-twice", patients: named.map(refOf) }, pdfFileId: null }
    if (holders.length > 1) return { unit, status: { kind: "pdf-on-two", patients: holders.map(refOf) }, pdfFileId: null }

    if (holders.length === 1) {
      const holder = holders[0]
      const pdf = rows.find((f) => f.patientId === holder.id)!
      const marker = markers.get(holder.id)
      const others = (dossiersOnPatient.get(holder.id) ?? []).filter((u) => u !== unit)
      // The PDF on file already ties them: the note's file name or number is enough, a renamed patient included.
      const ownsIt = !!marker && (marker.key
        ? marker.key.normalize("NFC") === unit.key.normalize("NFC")
        : !!marker.number && marker.number === leadingNumber(unit.key))
      if (ownsIt) {
        claimed.add(holder.id)
        const how = unit.record && pdf.fileSize !== unit.record.size ? "newer-pdf" : "pdf"
        return { unit, status: { kind: "imported", patient: refOf(holder), how }, pdfFileId: pdf.fileId }
      }
      // The patient belongs to another dossier (its notes say so), or holds several dossiers and names none of them.
      if (marker || others.length > 0) {
        const owner = marker ? (marker.numero ? `n° ${marker.numero}` : marker.key) : null
        return { unit, status: { kind: "shared", patient: refOf(holder), ownerDossier: owner }, pdfFileId: pdf.fileId }
      }
      // A patient made by hand that the import attached this dossier to (same name): the birth date confirms it or not.
      const pdfBirth = births.get(unit.key)
      const born = holder.dateOfBirth?.slice(0, 10) ?? null
      claimed.add(holder.id)
      if (pdfBirth && born && pdfBirth === born) {
        return { unit, status: { kind: "imported", patient: refOf(holder), how: "attached" }, pdfFileId: pdf.fileId }
      }
      return { unit, status: { kind: "attached", patient: refOf(holder) }, pdfFileId: pdf.fileId }
    }

    if (named.length === 1) {
      const patient = named[0]
      if (!unit.record) return { unit, status: { kind: "imported", patient: refOf(patient), how: "pdf" }, pdfFileId: null }
      // Renamed in the app since: a PDF of exactly this size on that patient is this one.
      const sameSize = cabinet.files.find(
        (f) => f.patientId === patient.id && isPdf(f.fileName) && f.fileSize === unit.record!.size,
      )
      return sameSize
        ? { unit, status: { kind: "imported", patient: refOf(patient), how: "renamed" }, pdfFileId: sameSize.fileId }
        : { unit, status: { kind: "pdf-missing", patient: refOf(patient) }, pdfFileId: null }
    }

    // ⚠️ Not the matcher's own « close » floor: that one is tuned for hand-named radio folders (« BENSALAH Med
    // 2023 ») and, over a cabinet of 1 000 names, made « Asma Bougatef » a namesake of « Salma Boughanmi » (0.58) —
    // a row offering « C'est Salma Boughanmi », one press from filing a dossier on another person (QA run 1, F-1).
    // Here a namesake is the same name, or a typo of it.
    const verdict = matchFolder(unit.key, targets)
    const scored = verdict.kind === "sure" ? [{ key: verdict.key, score: verdict.score }] : verdict.kind === "ask" ? verdict.candidates : []
    const candidates = scored
      .filter((c) => c.score >= NAMESAKE_SCORE)
      .map((c) => byId.get(c.key))
      .filter((p): p is PatientDto => !!p)
      .map(refOf)
    if (!candidates.length) return { unit, status: { kind: "missing" }, pdfFileId: null }
    const dossierBirth = births.has(unit.key) ? births.get(unit.key)! : undefined
    return { unit, status: { kind: "namesake", candidates, ...(dossierBirth !== undefined ? { dossierBirth } : {}) }, pdfFileId: null }
  })

  const importedInCabinet = markers.size
  const absentFromFolder = [...markers.keys()].filter((id) => !claimed.has(id)).length
  return { dossiers, importedInCabinet, absentFromFolder }
}

/**
 * The dossiers whose PDF's birth date is read: a « rattaché » row's answer depends on it, and a « nom proche » row
 * shows it beside its candidates. Both are few; the rest of the folder is never opened.
 */
export const needsBirth = (result: CheckResult) =>
  result.dossiers.filter((d) => d.status.kind === "attached" || d.status.kind === "namesake")

/** « Same answer as before »: what the import is about to act on must not have changed since it was shown. */
export function sameStatus(a: DossierStatus, b: DossierStatus): boolean {
  if (a.kind !== b.kind) return false
  const ids = (s: DossierStatus) =>
    "patient" in s ? [s.patient.id] : "patients" in s ? s.patients.map((p) => p.id) : "candidates" in s ? s.candidates.map((p) => p.id) : []
  return ids(a).join(",") === ids(b).join(",")
}
