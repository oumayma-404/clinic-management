import type {
  DentalRecordActDto,
  DentalRecordDto,
  EndoCanalDto,
  EndoNumberField,
  EndoRecordDto,
  EndoSessionDto,
  EndoToothDto,
  ProcedureTypeDto,
} from "@/lib/api/types"
import { quoteFr, toLocalIso } from "@/lib/format"
import { defaultCanalsFor, defaultReferenceFor } from "@/lib/endo/default-canals"
import { formatMm } from "@/lib/endo/mm"
import {
  ENDO_INCIDENTS,
  INTRACANAL_MEDICATIONS,
  OBTURATION_TECHNIQUES,
  type ApicalDiagnosis,
  type EndoCanalState,
  type PulpDiagnosis,
} from "@/lib/endo/endo-vocabulary"

/** The one fold over an act's endo record — history, seeding, saving (held by `check:responsive` N68). */

/** The fields of an act these rules read — a fiche card and a stored act both have them. */
export interface EndoActShape {
  procedureTypeId?: string | null
  resultingCondition?: string | null
  toothNumbers: number[]
  isUnfinished?: boolean
  endo?: EndoRecordDto | null
}

const ENDO_CATEGORY = "endodontie"
const CANAL_TREATMENT = "TraitementDeCanal"
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]/g, "")

/** The act holds endo data that would be saved: a block on one of its teeth, or a séance line. */
export function carriesEndo(act: EndoActShape): boolean {
  const endo = act.endo
  if (!endo) return false
  return endo.session != null || endo.teeth.some((b) => act.toothNumbers.includes(b.tooth))
}

/** Whether the fiche shows the endo section: an « Endodontie » act, a canal-treatment état, or data already there. */
export function isEndoAct(act: EndoActShape, catalogue: readonly ProcedureTypeDto[]): boolean {
  const procedure = act.procedureTypeId ? catalogue.find((p) => p.id === act.procedureTypeId) : undefined
  const category = procedure?.category?.trim()
  return (
    (category != null && fold(category) === ENDO_CATEGORY)
    || act.resultingCondition === CANAL_TREATMENT
    || carriesEndo(act)
  )
}

/** Closed = filled or out of reach — the server's `EndoCharting.IsClosed`. */
const isClosed = (c: EndoCanalDto) => c.state === "Bouche" || c.state === "NonAccessible"

/** All canals closed and at least one filled — the server's `EndoCharting.ChartsCanalTreatment` for listed canals. */
export function canalsAreClosed(canals: readonly EndoCanalDto[]): boolean {
  return canals.length > 0 && canals.every(isClosed) && canals.some((c) => c.state === "Bouche")
}

/** « MV 20,5 · ML 20,0 · D 21,5 mm », or null when no canal has a length. */
export function canalLengthsLine(canals: readonly EndoCanalDto[]): string | null {
  const parts = canals
    .filter((c) => c.workingLengthMm != null)
    .map((c) => `${c.name} ${formatMm(c.workingLengthMm as number)}`)
  return parts.length > 0 ? `${parts.join(" · ")} mm` : null
}

/** The LT line of one stored act on one tooth — the « Actes réalisés » popover's line. */
export function actCanalLengthsLine(act: DentalRecordActDto, tooth: number): string | null {
  return canalLengthsLine(act.endo?.teeth.find((b) => b.tooth === tooth)?.canals ?? [])
}

// ── a tooth's history ─────────────────────────────────────────────────────────────────────────────────────

export interface EndoSeance {
  recordId: string
  date: string
  procedureName: string
  summary: string
}

export interface ToothEndoHistory {
  status: "en-cours" | "bouche" | null
  /** Date of the fiche whose canals were all closed. */
  closedOn: string | null
  /** The paste left in the canals while the treatment is open, and since when. */
  medication: { label: string; since: string } | null
  diagnosis: { pulp: PulpDiagnosis | null; apical: ApicalDiagnosis | null } | null
  /** The canals as the last séance that listed them left them. */
  canals: EndoCanalDto[]
  seances: EndoSeance[]
}

interface ToothSeanceRow {
  record: DentalRecordDto
  act: DentalRecordActDto
  block: EndoToothDto | null
  session: EndoSessionDto | null
}

const chronological = (records: readonly DentalRecordDto[]) =>
  [...records].sort(
    (a, b) =>
      new Date(a.interventionDate).getTime() - new Date(b.interventionDate).getTime()
      || a.createdAt.localeCompare(b.createdAt),
  )

/** Every act that recorded endo on this tooth, oldest first. */
function toothSeances(records: readonly DentalRecordDto[], tooth: number): ToothSeanceRow[] {
  const rows: ToothSeanceRow[] = []
  for (const record of chronological(records)) {
    for (const act of record.acts) {
      const endo = act.endo
      if (!endo || !act.toothNumbers.includes(tooth)) continue
      const block = endo.teeth.find((b) => b.tooth === tooth) ?? null
      if (!block && !endo.session) continue
      rows.push({ record, act, block, session: endo.session ?? null })
    }
  }
  return rows
}

function seanceSummary(row: ToothSeanceRow): string {
  const parts: string[] = []
  const lengths = canalLengthsLine(row.block?.canals ?? [])
  if (lengths) parts.push(lengths)
  const medication = row.session?.medication
  if (medication && medication !== "Aucune") parts.push(INTRACANAL_MEDICATIONS[medication])
  if (row.session?.obturation) parts.push(`obturation ${OBTURATION_TECHNIQUES[row.session.obturation].toLowerCase()}`)
  for (const incident of row.session?.incidents ?? []) parts.push(ENDO_INCIDENTS[incident].toLowerCase())
  if (row.act.isUnfinished) parts.push("à continuer")
  return parts.length > 0 ? parts.join(" · ") : row.act.procedureName
}

/** Conditions that take the tooth out of the mouth: whatever was open in its canals is over. */
const TOOTH_GONE = new Set(["ExtraitAbsent", "Implant"])

/** A fiche after `after` charted the tooth out (extraction, implant). */
function toothRemovedAfter(records: readonly DentalRecordDto[], tooth: number, after: DentalRecordDto): boolean {
  const ordered = chronological(records)
  return ordered.slice(ordered.findIndex((r) => r.id === after.id) + 1).some((r) =>
    r.acts.some((a) => a.toothNumbers.includes(tooth) && TOOTH_GONE.has(a.resultingCondition ?? "")))
}

/** What the fiches say about one tooth's canal treatment, or null when none recorded endo on it. */
export function toothEndoHistory(records: readonly DentalRecordDto[], tooth: number): ToothEndoHistory | null {
  const rows = toothSeances(records, tooth)
  if (rows.length === 0) return null

  const withCanals = [...rows].reverse().find((r) => (r.block?.canals.length ?? 0) > 0) ?? null
  const latest = rows[rows.length - 1]
  // The latest act decides, as `EndoCharting.ChartsCanalTreatment` does on the server — no reach-back.
  const latestCanals = latest.block?.canals ?? []
  let status: ToothEndoHistory["status"]
  if (latestCanals.length > 0) {
    status = canalsAreClosed(latestCanals) ? "bouche" : latestCanals.every(isClosed) ? null : "en-cours"
  } else if (latest.act.isUnfinished) {
    status = "en-cours"
  } else {
    status = latest.act.resultingCondition === CANAL_TREATMENT ? "bouche" : null
  }
  if (toothRemovedAfter(records, tooth, latest.record)) status = null
  const closedOn = status === "bouche" ? latest.record.interventionDate : null

  let pulp: PulpDiagnosis | null = null
  let apical: ApicalDiagnosis | null = null
  for (const row of rows) {
    pulp = row.block?.pulp ?? pulp
    apical = row.block?.apical ?? apical
  }

  const lastPaste = [...rows].reverse().find((r) => r.session?.medication != null) ?? null
  const paste = lastPaste?.session?.medication
  const medication = status === "en-cours" && paste && paste !== "Aucune"
    ? { label: INTRACANAL_MEDICATIONS[paste], since: lastPaste!.record.interventionDate }
    : null

  return {
    status,
    closedOn,
    medication,
    diagnosis: pulp || apical ? { pulp, apical } : null,
    canals: withCanals?.block?.canals ?? [],
    seances: rows.map((r) => ({
      recordId: r.record.id,
      date: r.record.interventionDate,
      procedureName: r.act.procedureName,
      summary: seanceSummary(r),
    })),
  }
}

/** Every tooth some fiche recorded endo on, with its history — one read for the whole chart. */
export function endoHistoryByTooth(records: readonly DentalRecordDto[]): Map<number, ToothEndoHistory> {
  const teeth = new Set<number>()
  for (const act of records.flatMap((r) => r.acts)) {
    for (const block of act.endo?.teeth ?? []) teeth.add(block.tooth)
    if (act.endo?.session) act.toothNumbers.forEach((t) => teeth.add(t))
  }
  const byTooth = new Map<number, ToothEndoHistory>()
  for (const tooth of teeth) {
    const history = toothEndoHistory(records, tooth)
    if (history) byTooth.set(tooth, history)
  }
  return byTooth
}

// ── seeding a new séance ──────────────────────────────────────────────────────────────────────────────────

/** Which earlier fiches a card may be seeded from: this fiche's patient, up to its date, never itself. */
export interface EndoSeedContext {
  records: readonly DentalRecordDto[] | null
  excludeRecordId?: string | null
  /** The fiche's date, `YYYY-MM-DD`. */
  before: string
  /** The devis act this fiche carries has séances left after this one — its new canals open « En cours ». */
  carriedActContinues?: boolean
}

/**
 * What a new séance on this tooth carries from the fiches before it: the diagnosis, plus the canals of a treatment
 * still open. A finished treatment carries nothing — a retreatment measures again.
 */
export function latestEndoSeed(
  tooth: number,
  ctx: EndoSeedContext,
): { block: EndoToothDto; fromDate: string } | null {
  const earlier = (ctx.records ?? []).filter(
    (r) => r.id !== ctx.excludeRecordId && toLocalIso(new Date(r.interventionDate)) <= ctx.before,
  )
  const history = toothEndoHistory(earlier, tooth)
  if (!history || history.status === "bouche") return null
  const canals = history.status === "en-cours" ? history.canals : []
  if (canals.length === 0 && !history.diagnosis) return null
  return {
    block: { tooth, pulp: history.diagnosis?.pulp ?? null, apical: history.diagnosis?.apical ?? null, tests: null, canals },
    fromDate: history.seances[history.seances.length - 1].date,
  }
}

/** The séance a tooth's block was taken from, or null when nothing was seeded or this fiche already holds that tooth. */
export function endoSeedSourceDate(tooth: number, act: EndoCardShape, ctx: EndoSeedContext): string | null {
  if (!act.endoSeeds) return null
  const own = ctx.excludeRecordId ? (ctx.records ?? []).find((r) => r.id === ctx.excludeRecordId) : undefined
  if (own?.acts.some((a) => a.endo?.teeth.some((b) => b.tooth === tooth))) return null
  return latestEndoSeed(tooth, ctx)?.fromDate ?? null
}

/** A seeded canal's state: « Non accessible » is carried, otherwise the act's own « à continuer » decides. */
const seededState = (from: EndoCanalState | null, unfinished: boolean): EndoCanalState =>
  from === "NonAccessible" ? from : unfinished ? "EnCours" : "Bouche"

/** The block a tooth starts with: the open treatment's canals and the diagnosis, else the tooth type's canals. */
export function seededBlock(tooth: number, unfinished: boolean, ctx: EndoSeedContext): EndoToothDto {
  const seed = latestEndoSeed(tooth, ctx)
  const canals = seed && seed.block.canals.length > 0
    ? seed.block.canals.map((c) => ({ ...c, state: seededState(c.state, unfinished) }))
    : defaultCanalsFor(tooth).map((name) => newCanal(tooth, name, unfinished))
  return { tooth, pulp: seed?.block.pulp ?? null, apical: seed?.block.apical ?? null, tests: null, canals }
}

/** The tooth type's reference for a named canal; an unnamed row has none, so it stays wholly blank until typed in. */
const referenceFor = (tooth: number, name: string) => (name.trim() ? defaultReferenceFor(tooth, name) || null : null)

/** A fresh canal line for this tooth. */
export function newCanal(tooth: number, name: string, unfinished: boolean): EndoCanalDto {
  return {
    name,
    workingLengthMm: null,
    referencePoint: referenceFor(tooth, name),
    masterFileIso: null,
    taperPercent: null,
    masterConeIso: null,
    state: seededState(null, unfinished),
  }
}

/** A canal renamed: its reference follows the name while it is still the default one. */
export function renameCanal(tooth: number, canal: EndoCanalDto, name: string): EndoCanalDto {
  const automatic = !canal.referencePoint || canal.referencePoint === referenceFor(tooth, canal.name)
  return automatic ? { ...canal, name, referencePoint: referenceFor(tooth, name) } : { ...canal, name }
}

let canalKeySeq = 0

/** A canal added by hand, keyed so its row keeps its own draft. */
export const addedCanal = (tooth: number, name: string, unfinished: boolean): EndoCanalDto => ({
  ...newCanal(tooth, name, unfinished),
  clientKey: `n${++canalKeySeq}`,
})

/** A canal's row key: its own, else its position. */
export const canalRowKey = (canal: EndoCanalDto, index: number) => canal.clientKey ?? `i${index}`

/** The canals without one row; the others keep the key they were drawn with, so no draft moves. */
export function withoutCanal(canals: readonly EndoCanalDto[], index: number): EndoCanalDto[] {
  return canals
    .map((c, i) => (c.clientKey ? c : { ...c, clientKey: canalRowKey(c, i) }))
    .filter((_, i) => i !== index)
}

/** The rows whose name an earlier canal of the tooth already uses — the server keeps the first and drops these. */
export function duplicateCanalIndexes(canals: readonly EndoCanalDto[]): Set<number> {
  const seen = new Set<string>()
  const duplicates = new Set<number>()
  canals.forEach((c, i) => {
    const name = c.name.trim().toUpperCase()
    if (!name) return
    if (seen.has(name)) duplicates.add(i)
    seen.add(name)
  })
  return duplicates
}

/** Whether a card's new canals open « En cours »: ticked « à continuer », or a devis séance that is not the last. */
export function opensUnfinished(act: { isUnfinished: boolean; billedOnPlan?: boolean }, ctx: EndoSeedContext): boolean {
  return act.isUnfinished || (act.billedOnPlan === true && ctx.carriedActContinues === true)
}

/** The fields of a card the save and the editor read. */
export interface EndoCardShape extends EndoActShape {
  isUnfinished: boolean
  billedOnPlan?: boolean
  /** A new card seeds teeth with no block; a reopened one does not (its séance is already written). */
  endoSeeds: boolean
}

/** One block per tooth of the act — stored, else seeded when the card seeds. */
export function effectiveEndoBlocks(act: EndoCardShape, ctx: EndoSeedContext, isEndo: boolean): EndoToothDto[] {
  const blocks: EndoToothDto[] = []
  for (const tooth of act.toothNumbers) {
    const stored = act.endo?.teeth.find((b) => b.tooth === tooth)
    if (stored) blocks.push(stored)
    // Nothing is seeded until the earlier fiches are read: defaults saved meanwhile would hide the last séance's LTs.
    else if (isEndo && act.endoSeeds && ctx.records != null) blocks.push(seededBlock(tooth, opensUnfinished(act, ctx), ctx))
  }
  return blocks
}

/** The séance line of the card, or null. */
export const endoSessionOf = (act: EndoActShape): EndoSessionDto | null => act.endo?.session ?? null

/** A blank séance line, the start of the first chip tapped. */
export const EMPTY_ENDO_SESSION: EndoSessionDto = {
  rubberDam: null,
  irrigants: [],
  medication: null,
  temporaryFilling: null,
  obturation: null,
  sealer: null,
  incidents: [],
}

/** The séance line, or null once every chip is off and the ciment is blank. */
export function tidySession(s: EndoSessionDto | null): EndoSessionDto | null {
  if (!s) return null
  const empty =
    s.rubberDam == null && s.irrigants.length === 0 && s.medication == null && s.temporaryFilling == null
    && s.obturation == null && !s.sealer?.trim() && s.incidents.length === 0
  return empty ? null : s
}

/** A block as the server reads it — the client-only row fields left behind. */
function forWire(block: EndoToothDto): EndoToothDto {
  return {
    ...block,
    canals: block.canals.map((c) => {
      const wire = { ...c }
      delete wire.clientKey
      delete wire.unreadable
      return wire
    }),
  }
}

/** What the save sends as `endo`: the effective blocks of the act's teeth plus the séance, or null. */
export function endoToSave(act: EndoCardShape, ctx: EndoSeedContext, isEndo: boolean): EndoRecordDto | null {
  const teeth = effectiveEndoBlocks(act, ctx, isEndo).map(forWire)
  const session = endoSessionOf(act)
  return teeth.length > 0 || session ? { teeth, session } : null
}

const NUMBER_LABELS: Record<EndoNumberField, string> = {
  workingLengthMm: "Longueur de travail",
  masterFileIso: "Lime finale",
  taperPercent: "Conicité",
  masterConeIso: "Cône",
}

/** Why the save must not send this card's endo yet: an unreadable number, or a canal name used twice on a tooth. */
export function endoSaveRefusal(act: EndoCardShape, ctx: EndoSeedContext, isEndo: boolean): string | null {
  for (const block of effectiveEndoBlocks(act, ctx, isEndo)) {
    for (const canal of block.canals) {
      const field = (Object.keys(canal.unreadable ?? {}) as EndoNumberField[])[0]
      if (field) return `${NUMBER_LABELS[field]} illisible — canal ${canal.name.trim() || "sans nom"}, dent ${block.tooth}`
    }
    const [duplicate] = duplicateCanalIndexes(block.canals)
    if (duplicate != null) return `Canal ${quoteFr(block.canals[duplicate].name.trim())} en double — dent ${block.tooth}`
  }
  return null
}

/** The card's next stored endo after an edit: the edited blocks, plus the blocks of removed teeth kept aside. */
export function nextStoredEndo(
  act: EndoActShape,
  blocks: readonly EndoToothDto[],
  session: EndoSessionDto | null,
): EndoRecordDto {
  const aside = (act.endo?.teeth ?? []).filter((b) => !act.toothNumbers.includes(b.tooth))
  return { teeth: [...blocks, ...aside], session }
}

/** « À continuer » ticked or unticked: the open/filled canals follow, unless an obturation is chosen or they differ. */
export function followUnfinished(endo: EndoRecordDto | null | undefined, unfinished: boolean): EndoRecordDto | null {
  if (!endo || endo.session?.obturation) return endo ?? null
  const open = endo.teeth.flatMap((b) => b.canals).filter((c) => c.state !== "NonAccessible")
  // Canals set one by one are the dentist's call: only a uniform set follows the tick.
  if (open.some((c) => c.state !== open[0].state)) return endo
  const to: EndoCanalState = unfinished ? "EnCours" : "Bouche"
  return {
    ...endo,
    teeth: endo.teeth.map((b) => ({
      ...b,
      canals: b.canals.map((c) => (c.state === "NonAccessible" ? c : { ...c, state: to })),
    })),
  }
}

/** Choosing an obturation fills every open canal — one tap, still editable. */
export function fillOpenCanals(blocks: readonly EndoToothDto[]): EndoToothDto[] {
  return blocks.map((b) => ({
    ...b,
    canals: b.canals.map((c) => (c.state === "EnCours" ? { ...c, state: "Bouche" as const } : c)),
  }))
}

/** A fixed-order copy of what the save would send from stored data, for `fiche-merge`'s comparison. */
export function canonicalEndo(act: EndoActShape): unknown {
  const endo = act.endo
  if (!endo) return null
  const teeth = endo.teeth
    .filter((b) => act.toothNumbers.includes(b.tooth))
    .sort((a, b) => a.tooth - b.tooth)
    .map((b) => ({
      tooth: b.tooth,
      pulp: b.pulp ?? null,
      apical: b.apical ?? null,
      tests: b.tests
        ? { cold: b.tests.cold ?? null, percussion: b.tests.percussion ?? null, palpation: b.tests.palpation ?? null }
        : null,
      canals: b.canals.map((c) => ({
        name: c.name.trim(),
        workingLengthMm: c.workingLengthMm ?? null,
        referencePoint: c.referencePoint?.trim() || null,
        masterFileIso: c.masterFileIso ?? null,
        taperPercent: c.taperPercent ?? null,
        masterConeIso: c.masterConeIso ?? null,
        state: c.state,
      })),
    }))
  const s = endo.session
  const session = s
    ? {
        rubberDam: s.rubberDam ?? null,
        irrigants: [...s.irrigants].sort(),
        medication: s.medication ?? null,
        temporaryFilling: s.temporaryFilling ?? null,
        obturation: s.obturation ?? null,
        sealer: s.sealer?.trim() || null,
        incidents: [...s.incidents].sort(),
      }
    : null
  return teeth.length > 0 || session ? { teeth, session } : null
}
