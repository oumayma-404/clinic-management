import type { DentalRecordDto } from "@/lib/api/types"

/** What a record is called on screen: « Saisie libre », or the fiche's acts as the server summarises them. */
export function recordTitle(record: Pick<DentalRecordDto, "kind" | "procedureType">): string {
  return record.kind === "Libre" ? "Saisie libre" : record.procedureType
}

/** The first non-empty line of a record's notes — what a saisie libre says it was about. */
export function libreNoteLine(record: Pick<DentalRecordDto, "notes">): string {
  return record.notes.join("\n").split("\n").map((line) => line.trim()).find(Boolean) ?? ""
}
