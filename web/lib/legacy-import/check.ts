import { backupApi } from "@/lib/api/backup"
import { patientsApi } from "@/lib/api/patients"
import { classifyDossiers, needsBirth, type CabinetSnapshot, type CheckResult } from "./classify"
import { isoDate, parseRecord } from "./parse-record"
import { pdfRows } from "./pdf-rows"
import { dossierUnits } from "./plan"
import { withRetries } from "./retry"

export * from "./classify"

/**
 * « Vérifier ce qui manque » — which dossiers of the old software's folder are not (fully) in the cabinet, in
 * seconds: file NAMES are read from the folder, the cabinet is read in TWO calls (every patient, archived included;
 * every hosted file), and `classify.ts` does the rest. Nothing is written.
 *
 * ⚠️ A result is built only from COMPLETE reads: a missing page of files would turn imported dossiers into
 * « PDF manquant » and the import would then send their PDFs twice.
 */

/** The two reads, complete or not at all. */
export async function readCabinet(signal?: AbortSignal, onPause?: (seconds: number) => void): Promise<CabinetSnapshot> {
  const [patients, manifest] = await Promise.all([
    withRetries(() => patientsApi.list({ includeArchived: true }), signal, onPause),
    withRetries(() => backupApi.fileManifest(), signal, onPause),
  ])
  if (manifest.items.length !== manifest.totalCount) {
    throw new Error("La liste des fichiers du cabinet est arrivée incomplète. Relancez la vérification.")
  }
  return { patients, files: manifest.items }
}

/** The birth date a dossier's PDF prints, or null (scanned, unreadable, none printed). */
export async function birthFromPdf(file: File): Promise<string | null> {
  try {
    const { rows, textChars } = await pdfRows(file)
    if (!textChars) return null
    return isoDate(parseRecord(rows).birth) || null
  } catch {
    return null
  }
}

export interface CheckProgress {
  stage: "reading" | "births"
  /** A lost answer is being waited out, for this many seconds. */
  pausedFor?: number
}

/**
 * The whole check: the folder's dossiers, the two reads, then the birth dates of the few dossiers that need them.
 * Throws when a read cannot be completed — never a partial result.
 */
export async function runCheck(
  recordFiles: File[],
  signal?: AbortSignal,
  onProgress?: (p: CheckProgress) => void,
): Promise<CheckResult> {
  const units = dossierUnits(recordFiles)
  onProgress?.({ stage: "reading" })
  const cabinet = await readCabinet(signal, (s) => onProgress?.({ stage: "reading", pausedFor: s }))
  const first = classifyDossiers(units, cabinet)
  const toRead = needsBirth(first).filter((d) => d.unit.record)
  if (!toRead.length) return first
  onProgress?.({ stage: "births" })
  const births = new Map<string, string | null>()
  for (const d of toRead) births.set(d.unit.key, await birthFromPdf(d.unit.record!))
  return classifyDossiers(units, cabinet, births)
}

