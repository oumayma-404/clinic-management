/**
 * « Remplir la fiche » — THE ONE OWNER of how a reading of the doctor's text enters the open fiche.
 *
 * Every act goes through the fiche's own reducer (`focusAct`, `addFromProcedure`, `addReadDetails`) and every booked
 * act through the « Aussi prévu » chip's own path, so the pricing, devis and bridge rules apply exactly as they do to
 * a hand-picked act. Nothing here saves: the doctor reads the fiche and presses « Enregistrer » as always.
 */
import type { AppointmentProcedureDto, ProcedureTypeDto } from "@/lib/api/types"
import type {
  FicheReadActDto,
  FicheReadPrescriptionLineDto,
  FicheReadingDto,
  FicheSuggestionDto,
} from "@/lib/api/fiche-reading"
import {
  DURATION_UNITS,
  PRESCRIPTION_KINDS,
  emptyPrescriptionLine,
  isExamenLine,
  prescriptionLineParts,
  type PrescriptionLine,
} from "@/lib/documents"
import { parseSurfaces } from "@/components/odontogram-conditions"
import { canBeMarkedUnfinished, type SessionAct, type SessionAction } from "./use-session-acts"

/** A booked act of the séance that is on no card — the entry the « Aussi prévu » chip puts back. */
export interface BookedActEntry {
  row: AppointmentProcedureDto
  procedure: ProcedureTypeDto
}

/** The open fiche as the reading finds it (the latest render), and the ways to change it. */
export interface FicheFillTarget {
  acts: readonly SessionAct[]
  focusKey: string | null
  procedureTypes: readonly ProcedureTypeDto[]
  bookedActs: readonly BookedActEntry[]
  dispatch: (action: SessionAction) => void
  /** The chip's own path: the agreed price, or the devis act as the open prefill builds it. */
  putBookedActBack: (entry: BookedActEntry) => void
  notes: string[]
  importantNotes: string[]
  prescriptionLines: PrescriptionLine[]
  notesOpen: boolean
  prescriptionOpen: boolean
  armedPrescriptionIndex: number | null
  setNotes: (notes: string[]) => void
  setImportantNotes: (notes: string[]) => void
  setPrescriptionLines: (lines: PrescriptionLine[]) => void
  setNotesOpen: (open: boolean) => void
  setPrescriptionOpen: (open: boolean) => void
  setArmedPrescriptionIndex: (index: number | null) => void
}

export interface FicheFillOptions {
  /** Notes the reading carries in full (an accepted suggestion's source): taken out of the fiche's notes. */
  consumeNotes?: readonly string[]
}

export interface FicheFillOutcome {
  /** Acts added, or completed with teeth, faces or « non terminé ». */
  acts: number
  medications: number
  examens: number
  /** Notes and important notes added. */
  notes: number
  /** Notes taken out because the reading now carries them as acts or médicaments. */
  notesReplaced: number
  /** Puts the fiche back as it was before the fill; null when nothing moved. */
  undo: (() => void) | null
}

interface ActGroup {
  procedureTypeId: string
  teeth: number[]
  ponticTeeth: number[]
  surfaces: string
  isUnfinished: boolean
  evidence: string[]
}

const union = (a: readonly number[], b: readonly number[]) => Array.from(new Set([...a, ...b])).sort((x, y) => x - y)
const overlaps = (a: readonly number[], b: readonly number[]) => a.some((t) => b.includes(t))

/** Two mentions of one act are the same act when they share a tooth, or when either names none. */
const sameAct = (a: readonly number[], b: readonly number[]) => a.length === 0 || b.length === 0 || overlaps(a, b)

/**
 * The read acts, one group per act of the séance. Merged until stable, so two groups of one procedure always name
 * different teeth — which is what lets a group never need a card created earlier in the same fill.
 */
function groupActs(read: readonly FicheReadActDto[]): ActGroup[] {
  const groups: ActGroup[] = read.map((a) => ({
    procedureTypeId: a.procedureTypeId,
    teeth: union(a.teeth, []),
    ponticTeeth: union(a.ponticTeeth, []),
    surfaces: a.surfaces ?? "",
    isUnfinished: a.isUnfinished,
    evidence: [a.evidence],
  }))
  let merged = true
  while (merged) {
    merged = false
    for (let i = 0; i < groups.length && !merged; i++) {
      for (let j = i + 1; j < groups.length && !merged; j++) {
        const a = groups[i]
        const b = groups[j]
        if (a.procedureTypeId !== b.procedureTypeId || !sameAct(a.teeth, b.teeth)) continue
        groups[i] = {
          procedureTypeId: a.procedureTypeId,
          teeth: union(a.teeth, b.teeth),
          ponticTeeth: union(a.ponticTeeth, b.ponticTeeth),
          surfaces: a.surfaces + b.surfaces,
          isUnfinished: a.isUnfinished || b.isUnfinished,
          evidence: [...a.evidence, ...b.evidence],
        }
        groups.splice(j, 1)
        merged = true
      }
    }
  }
  return groups
}

/** The non-empty entries kept, then each new one not already there. The dictation's `setNotes` shape. */
function appendNotes(current: readonly string[], added: readonly string[]): { next: string[]; count: number } {
  const next = current.filter((n) => n.trim() !== "")
  const seen = new Set(next.map((n) => n.trim()))
  let count = 0
  for (const raw of added) {
    const note = raw.trim()
    if (note === "" || seen.has(note)) continue
    seen.add(note)
    next.push(note)
    count++
  }
  return { next, count }
}

/** A read médicament as the fiche's own catalogue pick builds it: name = marque + forme, dosage = dosage. */
function medicationLine(m: FicheReadPrescriptionLineDto): PrescriptionLine {
  return {
    ...emptyPrescriptionLine(PRESCRIPTION_KINDS.medicament),
    name: m.name,
    dosage: m.dosage,
    dose: m.dose ?? "",
    timesPerDay: m.timesPerDay,
    ...(m.route ? { route: m.route } : {}),
    duration: m.duration,
    durationUnit: m.durationUnit ?? DURATION_UNITS.jours,
    ...(m.medicationId ? { medicationId: m.medicationId, dci: m.dci ?? [] } : {}),
  }
}

const nameKey = (name: string) => `name:${name.trim().toLowerCase()}`
const medicationKey = (line: { medicationId?: string | null; name: string }) => line.medicationId || nameKey(line.name)

/**
 * Applies a reading to the open fiche, adding to what is there. Nothing typed is removed, except a note named in
 * `consumeNotes` whose exact words are still there.
 */
export function applyFicheReading(
  reading: FicheReadingDto,
  target: FicheFillTarget,
  options: FicheFillOptions = {},
): FicheFillOutcome {
  const before = {
    acts: [...target.acts],
    focusKey: target.focusKey,
    notes: target.notes,
    importantNotes: target.importantNotes,
    prescriptionLines: target.prescriptionLines,
    notesOpen: target.notesOpen,
    prescriptionOpen: target.prescriptionOpen,
    armedPrescriptionIndex: target.armedPrescriptionIndex,
  }

  // ── Acts ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const cards = target.acts
    .filter((a): a is SessionAct & { procedureTypeId: string } => a.procedureTypeId != null)
    .map((a) => ({
      key: a.key,
      procedureTypeId: a.procedureTypeId,
      teeth: [...a.toothNumbers],
      surfaces: new Set(a.surfaces),
      isUnfinished: a.isUnfinished,
      // The reducer's own rule, so « 1 acte » is never counted for a tick the card would not take.
      canBeUnfinished: canBeMarkedUnfinished(a),
    }))
  const usedBooked = new Set<number>()
  const unmatchedEvidence: string[] = []
  let actCount = 0

  for (const group of groupActs(reading.acts)) {
    const procedure = target.procedureTypes.find((p) => p.id === group.procedureTypeId)
    // An act the catalogue no longer offers: its words go to the notes, so nothing the doctor said is lost.
    if (!procedure) {
      unmatchedEvidence.push(...group.evidence)
      continue
    }
    const details: SessionAction = {
      type: "addReadDetails",
      teeth: group.teeth,
      ponticTeeth: group.ponticTeeth,
      surfaces: group.surfaces || null,
      isUnfinished: group.isUnfinished,
    }

    // The act already on the fiche (typically booked on the RDV) gets the teeth: never a second card, which bills twice.
    const same = cards.filter((c) => c.procedureTypeId === group.procedureTypeId)
    const card =
      same.find((c) => overlaps(c.teeth, group.teeth)) ??
      same.find((c) => c.teeth.length === 0) ??
      (group.teeth.length === 0 ? same[0] : undefined)

    if (card) {
      const readSurfaces = parseSurfaces(group.surfaces)
      const unfinished = group.isUnfinished && card.canBeUnfinished
      const gains =
        group.teeth.some((t) => !card.teeth.includes(t)) ||
        [...readSurfaces].some((s) => !card.surfaces.has(s)) ||
        (unfinished && !card.isUnfinished)
      target.dispatch({ type: "focusAct", key: card.key })
      target.dispatch(details)
      card.teeth = union(card.teeth, group.teeth)
      readSurfaces.forEach((s) => card.surfaces.add(s))
      card.isUnfinished = card.isUnfinished || unfinished
      if (gains) actCount++
      continue
    }

    // A booked act the doctor removed, named again: back through the chip's path, at its agreed price.
    const bookedIndex = target.bookedActs.findIndex(
      (e, i) => !usedBooked.has(i) && e.procedure.id === group.procedureTypeId,
    )
    if (bookedIndex >= 0) {
      usedBooked.add(bookedIndex)
      target.putBookedActBack(target.bookedActs[bookedIndex])
    } else {
      // Never negotiated, so the tarif — `null` says so (N14).
      target.dispatch({ type: "addFromProcedure", procedure, agreedCost: null })
    }
    // Both paths arm the card they fill, so the details land on it.
    target.dispatch(details)
    actCount++
  }

  // ── Ordonnance ────────────────────────────────────────────────────────────────────────────────────────────────
  const keptLines = target.prescriptionLines.filter((l) => l.name.trim() !== "")
  const medicationKeys = new Set(keptLines.filter((l) => !isExamenLine(l.kind)).map(medicationKey))
  const examenKeys = new Set(keptLines.filter((l) => isExamenLine(l.kind)).map((l) => nameKey(l.name)))
  const newLines: PrescriptionLine[] = []
  let medicationCount = 0
  let examenCount = 0
  for (const m of reading.medications) {
    const key = medicationKey(m)
    if (m.name.trim() === "" || medicationKeys.has(key)) continue
    medicationKeys.add(key)
    newLines.push(medicationLine(m))
    medicationCount++
  }
  for (const examen of reading.examens) {
    const key = nameKey(examen)
    if (examen.trim() === "" || examenKeys.has(key)) continue
    examenKeys.add(key)
    newLines.push({ ...emptyPrescriptionLine(PRESCRIPTION_KINDS.examen), name: examen.trim() })
    examenCount++
  }
  if (newLines.length > 0) {
    target.setPrescriptionLines([...keptLines, ...newLines])
    target.setArmedPrescriptionIndex(null)
    target.setPrescriptionOpen(true)
  }

  // ── Notes ─────────────────────────────────────────────────────────────────────────────────────────────────────
  // A consumed note goes only once its content is on the fiche: words that went back to the notes stay.
  const stays = new Set(unmatchedEvidence.map((e) => e.trim()))
  const consumed = new Set(
    (options.consumeNotes ?? []).map((n) => n.trim()).filter((n) => n !== "" && !stays.has(n)),
  )
  const remaining = target.notes.filter((n) => !consumed.has(n.trim()))
  const notesReplaced = target.notes.length - remaining.length
  const notes = appendNotes(remaining, [...reading.notes, ...unmatchedEvidence])
  const important = appendNotes(target.importantNotes, reading.importantNotes)
  if (notes.count > 0 || notesReplaced > 0) target.setNotes(notes.next)
  if (important.count > 0) target.setImportantNotes(important.next)
  if (notes.count + important.count > 0) target.setNotesOpen(true)

  const moved = actCount + newLines.length + notes.count + important.count + notesReplaced > 0
  const undo = () => {
    target.dispatch({ type: "restoreActs", acts: before.acts })
    if (before.focusKey) target.dispatch({ type: "focusAct", key: before.focusKey })
    target.setNotes(before.notes)
    target.setImportantNotes(before.importantNotes)
    target.setPrescriptionLines(before.prescriptionLines)
    target.setArmedPrescriptionIndex(before.armedPrescriptionIndex)
    target.setNotesOpen(before.notesOpen)
    target.setPrescriptionOpen(before.prescriptionOpen)
  }

  return {
    acts: actCount,
    medications: medicationCount,
    examens: examenCount,
    notes: notes.count + important.count,
    notesReplaced,
    undo: moved ? undo : null,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** « 2 actes · 1 médicament · 3 notes » — what the fill added, for the box's result line. */
export function fillSummary(outcome: FicheFillOutcome): string {
  return [
    outcome.acts > 0 ? plural(outcome.acts, "acte", "actes") : null,
    outcome.medications > 0 ? plural(outcome.medications, "médicament", "médicaments") : null,
    outcome.examens > 0 ? plural(outcome.examens, "examen", "examens") : null,
    outcome.notes > 0 ? plural(outcome.notes, "note", "notes") : null,
    outcome.notesReplaced > 0 ? plural(outcome.notesReplaced, "note remplacée", "notes remplacées") : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** « Extraction simple · dent 46 » — an act as the suggestion names it. */
function describeAct(act: FicheReadActDto): string {
  const faces = act.surfaces?.trim() ?? ""
  return [
    act.procedureName,
    act.teeth.length === 1 ? `dent ${act.teeth[0]}` : act.teeth.length > 1 ? `dents ${act.teeth.join(", ")}` : null,
    faces ? `${faces.length > 1 ? "faces" : "face"} ${faces}` : null,
    act.ponticTeeth.length === 1
      ? `pontique ${act.ponticTeeth[0]}`
      : act.ponticTeeth.length > 1
        ? `pontiques ${act.ponticTeeth.join(", ")}`
        : null,
    act.isUnfinished ? "non terminé" : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** The ordonnance row's own at-rest sentence, so a suggestion reads as the line it becomes. */
function describeMedication(m: FicheReadPrescriptionLineDto): string {
  const printed = prescriptionLineParts(medicationLine(m))
  return [printed.heading, printed.posology, printed.details].filter(Boolean).join(" · ")
}

/** What one suggestion would add — one line per act, then per médicament. */
export function suggestionLines(suggestion: FicheSuggestionDto): string[] {
  return [...suggestion.acts.map(describeAct), ...suggestion.medications.map(describeMedication)]
}

/** Accepted suggestions as one reading, applied like a fill; the notes they carry in full come out. */
export function readingFromSuggestions(suggestions: readonly FicheSuggestionDto[]): {
  reading: FicheReadingDto
  consumeNotes: string[]
} {
  return {
    reading: {
      acts: suggestions.flatMap((s) => s.acts),
      medications: suggestions.flatMap((s) => s.medications),
      examens: [],
      notes: [],
      importantNotes: [],
      unread: [],
      aiAvailable: false,
    },
    consumeNotes: suggestions.filter((s) => s.replacesSource).map((s) => s.source),
  }
}
