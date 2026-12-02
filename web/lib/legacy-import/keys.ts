/**
 * The keys the old-software import recognises its own work by — one owner, because the import WRITES them and the
 * « Vérifier ce qui manque » check READS them, and a second copy of any of these is a check that silently stops
 * recognising what the import did.
 */

/**
 * A file name as letters and digits only, accents kept, in one byte form (NFC): the server drops a few characters
 * from a stored name (`FileNameSanitizer`), and one accent can arrive in two byte forms (é, or e + accent).
 */
export const fileNameKey = (name: string) => name.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")

/** « Same file » for the import: same name (as above) and same size. */
export const fileKey = (name: string, size: number) => `${fileNameKey(name)}|${size}`

/** « Same history line » for the import: same day, section, title and text. */
export const historyKey = (e: { date: string | null; category: string; title: string; details: string | null }) =>
  `${e.date ?? ""}|${e.category}|${e.title}|${e.details ?? ""}`

const NOTE_HEAD = "Importé de l'ancien logiciel"

/**
 * The first line of an imported patient's notes — « Importé de l'ancien logiciel (dossier n° 8/2022). », or the
 * dossier's file name when its PDF gave no number. It names ONE dossier, which is what makes it the import's key:
 * a patient carrying it was created from that dossier, and only from it.
 */
export function importNoteHead(p: { numero: string; key: string }): string {
  return `${NOTE_HEAD} (dossier ${p.numero ? `n° ${p.numero}` : p.key}).`
}

export interface DossierMarker {
  /** « 8/2022 » as the PDF gave it, or « 8 » when only the file name had a number. */
  numero: string | null
  /** « 8 » — the number a file name starts with. */
  number: string | null
  /** The dossier's file name, when the note names it instead of a number. */
  key: string | null
}

const MARKER = /^Importé de l'ancien logiciel \(dossier (n° )?(.+)\)\.\s*$/m

/** What a patient's notes say about the dossier it was imported from; null when they say nothing (made by hand). */
export function dossierMarkerOf(notes: string | null | undefined): DossierMarker | null {
  const m = notes?.match(MARKER)
  if (!m) return null
  if (m[1]) {
    const numero = m[2].trim()
    return { numero, number: numero.match(/^\d+/)?.[0] ?? null, key: null }
  }
  return { numero: null, number: null, key: m[2].trim() }
}
