/**
 * « Remplir la fiche » — THE ONE OWNER of how a reading of the doctor's text enters the open fiche.
 *
 * Every act goes through the fiche's own reducer (`focusAct`, `addFromProcedure`, `addReadDetails`), every booked act
 * through the « Aussi prévu » chip's own action, and a treatment's act through the band's own link and « Remettre »
 * actions — so the pricing, devis and bridge rules apply exactly as they do by hand. Nothing here saves.
 *
 * ⚠️ Each action is also run through the same reducer here (`run`), so the fill knows which cards exist after its own
 * dispatches, before React renders: that is what lets « total 300 » and « payé 100 » land on the fields the fiche
 * will actually show, and never on a field it then withdraws.
 */
import type { AppointmentProcedureDto, ProcedureTypeDto, TreatmentPlanItemStepDto } from "@/lib/api/types"
import type {
  FicheReadActDto,
  FicheReadAmountDto,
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
import { formatAmount, formatDT, quoteFr, roundMillimes } from "@/lib/format"
import { parseSurfaces } from "@/components/odontogram-conditions"
import type { PlanItemOption } from "@/components/patient-record-modal"
import {
  actTotal,
  canBeMarkedUnfinished,
  isActNamed,
  sessionActsReducer,
  type SessionAct,
  type SessionAction,
  type SessionState,
} from "./use-session-acts"

/** A booked act of the séance that is on no card — the entry the « Aussi prévu » chip puts back. */
export interface BookedActEntry {
  row: AppointmentProcedureDto
  procedure: ProcedureTypeDto
}

/** How the séance takes the patient's money once it carries a given treatment line — the modal's own rule. */
export interface FillMoneyRule {
  /** « Encaissé sur le traitement » is the field that collects. */
  collectsOnTreatment: boolean
  /** Every act the séance adds goes on the devis (`markAddToPlan`). */
  addsActsToPlan: boolean
  /** The line's act is marked carried (`markBilledOnPlan`) — false when the fiche's own note bills it. */
  marksItsAct: boolean
}

/** The patient's treatments as the fiche's band offers them, and the band's own actions. */
export interface FicheTreatmentTarget {
  items: readonly PlanItemOption[]
  linkedItemId: string | null
  chosenStepId: string | null
  /** A new fiche may be linked to a treatment; a saved one keeps its link. */
  mayLink: boolean
  /** The séances the visit (or a saved fiche) already names for this line; null when any open one may be chosen. */
  fixedStepIds: (itemId: string) => readonly string[] | null
  /** The band's « Traitement » choice, as actions. */
  linkActions: (itemId: string) => SessionAction[]
  /** The band's « Remettre », as actions: the line's act back on the séance. */
  planActActions: (itemId: string) => SessionAction[]
  moneyRule: (itemId: string, carriedByActs: boolean) => FillMoneyRule
  /** Raw setters for the link and the séance chosen — the fill and its undo. */
  setLink: (itemId: string | null, stepId: string | null) => void
}

/** The open fiche as the reading finds it (the latest render), and the ways to change it. */
export interface FicheFillTarget {
  acts: readonly SessionAct[]
  focusKey: string | null
  nextKey: number
  procedureTypes: readonly ProcedureTypeDto[]
  bookedActs: readonly BookedActEntry[]
  dispatch: (action: SessionAction) => void
  /** The chip's own action, for the séance linked to `linkedItemId`: the agreed price, or the devis act as the open
   *  prefill builds it. */
  bookedActAction: (entry: BookedActEntry, linkedItemId: string | null) => SessionAction
  treatment: FicheTreatmentTarget
  amountPaid: string
  paidDirty: boolean
  collectedOnPlan: string
  /** What the fiche's note already took: a lower « Payé » would turn the save into a correction of the note. */
  paidFloor: number
  /** What this séance already put on the treatment: a lower figure is refused at the save. */
  collectedOnPlanFloor: number
  setAmountPaid: (value: string, dirty: boolean) => void
  setCollectedOnPlan: (value: string) => void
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
  /** The treatment séances this fill chose — « Bilan pré-implantaire ». */
  seances: string[]
  /** The séance total set, when it was. */
  total: number | null
  /** What was put in « Payé » or « Encaissé sur le traitement », when it was. */
  paid: { amount: number; onTreatment: boolean } | null
  /** What the text said and the fill did not do — one sentence each, the words kept in the notes. */
  held: string[]
  /** Puts the fiche back as it was before the fill; null when nothing moved. */
  undo: (() => void) | null
}

interface ActGroup {
  procedureTypeId: string
  procedureName: string
  teeth: number[]
  ponticTeeth: number[]
  surfaces: string
  isUnfinished: boolean
  stepRank: number | null
  stepLabel: string | null
  evidence: string[]
}

const union = (a: readonly number[], b: readonly number[]) => Array.from(new Set([...a, ...b])).sort((x, y) => x - y)
const overlaps = (a: readonly number[], b: readonly number[]) => a.some((t) => b.includes(t))

/** Two mentions of one act are the same act when they share a tooth, or when either names none. */
const sameAct = (a: readonly number[], b: readonly number[]) => a.length === 0 || b.length === 0 || overlaps(a, b)

/** Accent- and case-blind, for matching a step's name the doctor said against the treatment's own. */
const fold = (text: string) =>
  text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim()

/** Two mentions that name different séances of one act: never one group, or the second séance vanishes. */
const differentSteps = (a: ActGroup, b: ActGroup) =>
  (a.stepRank != null && b.stepRank != null && a.stepRank !== b.stepRank) ||
  (a.stepLabel != null && b.stepLabel != null && fold(a.stepLabel) !== fold(b.stepLabel))

/**
 * The read acts, one group per act of the séance. Merged until stable, so two groups of one procedure name different
 * teeth or different séances — the second of which the treatment path holds, since a fiche records one séance.
 */
function groupActs(read: readonly FicheReadActDto[]): ActGroup[] {
  const groups: ActGroup[] = read.map((a) => ({
    procedureTypeId: a.procedureTypeId,
    procedureName: a.procedureName,
    teeth: union(a.teeth, []),
    ponticTeeth: union(a.ponticTeeth, []),
    surfaces: a.surfaces ?? "",
    isUnfinished: a.isUnfinished,
    stepRank: a.stepRank ?? null,
    stepLabel: a.stepLabel ?? null,
    evidence: [a.evidence],
  }))
  let merged = true
  while (merged) {
    merged = false
    for (let i = 0; i < groups.length && !merged; i++) {
      for (let j = i + 1; j < groups.length && !merged; j++) {
        const a = groups[i]
        const b = groups[j]
        if (a.procedureTypeId !== b.procedureTypeId || !sameAct(a.teeth, b.teeth) || differentSteps(a, b)) continue
        groups[i] = {
          procedureTypeId: a.procedureTypeId,
          procedureName: a.procedureName,
          teeth: union(a.teeth, b.teeth),
          ponticTeeth: union(a.ponticTeeth, b.ponticTeeth),
          surfaces: a.surfaces + b.surfaces,
          isUnfinished: a.isUnfinished || b.isUnfinished,
          stepRank: a.stepRank ?? b.stepRank,
          stepLabel: a.stepLabel ?? b.stepLabel,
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

/** « Implant dentaire « Bilan pré-implantaire » » / « Implant dentaire, séance 2 » — the act as the doctor said it. */
function actSaid(group: ActGroup): string {
  if (group.stepLabel) return `${group.procedureName} ${quoteFr(group.stepLabel)}`
  if (group.stepRank != null) return `${group.procedureName}, séance ${group.stepRank}`
  return group.procedureName
}

/** The card a read act completes: one sharing a tooth, else one with no tooth, else (no tooth read) the first. */
function matchCard(cards: readonly SessionAct[], teeth: readonly number[]): SessionAct | undefined {
  return (
    cards.find((c) => overlaps(c.toothNumbers, teeth)) ??
    cards.find((c) => c.toothNumbers.length === 0) ??
    (teeth.length === 0 ? cards[0] : undefined)
  )
}

/** What a card says, for « did the fill change it? ». */
const cardSignature = (a: SessionAct | undefined) =>
  a
    ? [a.procedureTypeId, a.toothNumbers.join(","), [...a.surfaces].sort().join(""), a.isUnfinished, a.ponticTeeth.join(",")]
        .join("|")
    : ""

type StepChoice = { step: TreatmentPlanItemStepDto | null } | { held: string }

/**
 * The séance of the treatment the doctor named — by its name when one was said, else by its rank. Null when none was
 * said or the act is done in one séance; a reason when the one said cannot be this fiche's.
 *
 * ⚠️ A name said and absent from this treatment is held, never replaced by the step at its catalogue rank: an edited
 * protocol would otherwise record a séance the doctor did not name.
 * ⚠️ On a saved fiche (`saved`), its own séance is already recorded by this very fiche: nothing to choose, nothing held.
 */
function chooseStep(
  item: PlanItemOption,
  group: ActGroup,
  fixed: readonly string[] | null,
  saved: boolean,
): StepChoice {
  const steps = [...(item.steps ?? [])].sort((a, b) => a.sequenceNumber - b.sequenceNumber)
  if (steps.length <= 1 || (group.stepRank == null && group.stepLabel == null)) return { step: null }
  const step =
    group.stepLabel != null
      ? steps.find((s) => fold(s.label) === fold(group.stepLabel as string))
      : group.stepRank != null
        ? steps[group.stepRank - 1]
        : undefined
  if (!step) {
    return {
      held: group.stepLabel
        ? `ce traitement n'a pas d'étape ${quoteFr(group.stepLabel)}`
        : `ce traitement a ${steps.length} séances`,
    }
  }
  const named = `séance ${step.sequenceNumber + 1} ${quoteFr(step.label)}`
  if (saved && fixed?.includes(step.id)) return { step: null }
  if (step.doneDate) return { held: `la ${named} est déjà faite` }
  if (fixed && !fixed.includes(step.id)) {
    const planned = steps.filter((s) => fixed.includes(s.id)).map((s) => quoteFr(s.label))
    return {
      held: planned.length > 0 ? `cette séance est prévue pour ${planned.join(" et ")}` : "la séance de cette fiche est déjà fixée",
    }
  }
  return { step }
}

/** The line of the patient's treatments a read act is about — unique, or a reason it cannot be chosen. */
function lineFor(
  items: readonly PlanItemOption[],
  group: ActGroup,
  linkedItemId: string | null,
): { item: PlanItemOption | null } | { held: string } {
  let candidates = items.filter((i) => i.procedureTypeId === group.procedureTypeId)
  if (group.teeth.length > 0) {
    candidates = candidates.filter((i) => (i.toothNumbers ?? []).length === 0 || overlaps(i.toothNumbers ?? [], group.teeth))
    const onTheseTeeth = candidates.filter((i) => overlaps(i.toothNumbers ?? [], group.teeth))
    if (onTheseTeeth.length > 0) candidates = onTheseTeeth
  }
  if (candidates.length <= 1) return { item: candidates[0] ?? null }
  const linked = candidates.find((i) => i.itemId === linkedItemId)
  return linked ? { item: linked } : { held: "plusieurs traitements en cours, choisissez-le sur la fiche" }
}

/**
 * Applies a reading to the open fiche, adding to what is there. Nothing typed is removed, except a note named in
 * `consumeNotes` whose exact words are still there.
 */
export function applyFicheReading(
  reading: FicheReadingDto,
  target: FicheFillTarget,
  options: FicheFillOptions = {},
): FicheFillOutcome {
  const treatment = target.treatment
  const before = {
    acts: [...target.acts],
    focusKey: target.focusKey,
    linkedItemId: treatment.linkedItemId,
    chosenStepId: treatment.chosenStepId,
    amountPaid: target.amountPaid,
    paidDirty: target.paidDirty,
    collectedOnPlan: target.collectedOnPlan,
    notes: target.notes,
    importantNotes: target.importantNotes,
    prescriptionLines: target.prescriptionLines,
    notesOpen: target.notesOpen,
    prescriptionOpen: target.prescriptionOpen,
    armedPrescriptionIndex: target.armedPrescriptionIndex,
  }

  // The fiche's own reducer, run here as well, so every later step reads the cards as they will be.
  let sim: SessionState = { acts: [...target.acts], focusKey: target.focusKey, nextKey: target.nextKey }
  const run = (action: SessionAction) => {
    sim = sessionActsReducer(sim, action)
    target.dispatch(action)
  }
  const focused = () => sim.acts.find((a) => a.key === sim.focusKey)

  const held: string[] = []
  const heldEvidence: string[] = []
  const hold = (said: string, reason: string, evidence: readonly string[]) => {
    held.push(`${said} : ${reason}, gardé en note`)
    heldEvidence.push(...evidence)
  }

  const usedBooked = new Set<number>()
  const unmatchedEvidence: string[] = []
  const seances: string[] = []
  let actCount = 0
  let link = treatment.linkedItemId
  let chosenStepId = treatment.chosenStepId
  /** The séance this fill chose: a fiche records one, so a second one said is held. */
  let stepChosenHere: string | null = null

  /** Puts the read details on the card, armed first; counts the act when it differs from `prior`'s card. */
  const fillCard = (key: string, prior: readonly SessionAct[], details: SessionAction) => {
    run({ type: "focusAct", key })
    run(details)
    const was = prior.find((a) => a.key === key)
    if (cardSignature(was) !== cardSignature(sim.acts.find((a) => a.key === key))) actCount++
  }

  // ── Acts ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const plans = groupActs(reading.acts).map((group) => {
    const procedure = target.procedureTypes.find((p) => p.id === group.procedureTypeId)
    const line = procedure ? lineFor(treatment.items, group, treatment.linkedItemId) : { item: null }
    const saysSeance = group.stepRank != null || group.stepLabel != null
    const stepped = (procedure?.defaultSteps?.length ?? 0) > 1
    // A treatment's séance is recorded against the treatment; a one-séance act keeps its ordinary path.
    const followsLine =
      "held" in line ? saysSeance || stepped : line.item != null && (saysSeance || (line.item.steps?.length ?? 0) > 1)
    return { group, procedure, line, saysSeance, stepped, followsLine }
  })
  // The acts of a treatment first: the séance takes its link from them.
  plans.sort((a, b) => Number(b.followsLine) - Number(a.followsLine))

  for (const { group, procedure, line, saysSeance, stepped, followsLine } of plans) {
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

    if (followsLine) {
      if ("held" in line) {
        hold(actSaid(group), line.held, group.evidence)
        continue
      }
      const item = line.item as PlanItemOption
      if (link != null && link !== item.itemId) {
        hold(actSaid(group), "la fiche suit déjà un autre traitement", group.evidence)
        continue
      }
      if (link == null && !treatment.mayLink) {
        hold(actSaid(group), "une fiche déjà enregistrée garde son traitement", group.evidence)
        continue
      }
      // `mayLink` is false exactly on a saved fiche, which keeps its link.
      const choice = chooseStep(item, group, treatment.fixedStepIds(item.itemId), !treatment.mayLink)
      if ("held" in choice) {
        hold(actSaid(group), choice.held, group.evidence)
        continue
      }
      if (choice.step && stepChosenHere !== null && stepChosenHere !== choice.step.id) {
        hold(actSaid(group), "une fiche n'enregistre qu'une séance de ce traitement", group.evidence)
        continue
      }

      const prior = sim.acts
      if (link == null) {
        treatment.linkActions(item.itemId).forEach(run)
        link = item.itemId
        chosenStepId = null
      }
      const sameProcedure = sim.acts.filter((a) => a.procedureTypeId === item.procedureTypeId)
      let card = sameProcedure.find((a) => a.billedOnPlan) ?? matchCard(sameProcedure, group.teeth)
      if (!card) {
        treatment.planActActions(item.itemId).forEach(run)
        target.bookedActs.forEach((e, i) => {
          if (e.row.treatmentPlanItemId === item.itemId) usedBooked.add(i)
        })
        card = focused()
      }
      if (card) fillCard(card.key, prior, details)

      const carried = () => sim.acts.some((a) => a.billedOnPlan)
      if (treatment.moneyRule(item.itemId, carried()).marksItsAct) {
        run({ type: "markBilledOnPlan", procedureTypeId: item.procedureTypeId ?? null })
      }
      if (choice.step && stepChosenHere === null) {
        chosenStepId = choice.step.id
        stepChosenHere = choice.step.id
        seances.push(choice.step.label)
      }
      continue
    }

    // No treatment to follow: a séance said of a multi-séance act would be recorded as the whole act.
    if (saysSeance && stepped) {
      hold(actSaid(group), "aucun traitement en cours pour cet acte", group.evidence)
      continue
    }

    // The act already on the fiche (typically booked on the RDV) gets the teeth: never a second card, which bills twice.
    const card = matchCard(
      sim.acts.filter((a) => a.procedureTypeId === group.procedureTypeId),
      group.teeth,
    )
    if (card) {
      fillCard(card.key, sim.acts, details)
      continue
    }

    const prior = sim.acts
    // A booked act the doctor removed, named again: back through the chip's path, at its agreed price.
    const bookedIndex = target.bookedActs.findIndex(
      (e, i) => !usedBooked.has(i) && e.procedure.id === group.procedureTypeId,
    )
    if (bookedIndex >= 0) {
      usedBooked.add(bookedIndex)
      run(target.bookedActAction(target.bookedActs[bookedIndex], link))
    } else {
      // Never negotiated, so the tarif — `null` says so (N14).
      run({ type: "addFromProcedure", procedure, agreedCost: null })
    }
    // Both paths arm the card they fill, so the details land on it.
    const added = focused()
    if (added) fillCard(added.key, prior, details)
  }

  // The marks the fiche's effects would make on the next render, made now so the money below reads them.
  const rule = link ? treatment.moneyRule(link, sim.acts.some((a) => a.billedOnPlan)) : null
  run({ type: "markAddToPlan", enabled: rule?.addsActsToPlan ?? false })
  const linkMoved = link !== before.linkedItemId || chosenStepId !== before.chosenStepId
  if (linkMoved) treatment.setLink(link, chosenStepId)

  // ── Money ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const named = sim.acts.filter(isActNamed)
  const isOwn = (a: SessionAct) => isActNamed(a) && !a.billedOnPlan && !a.addToPlan
  const own = named.filter(isOwn)
  const carriedActs = named.length - own.length
  let total: number | null = null
  let paid: FicheFillOutcome["paid"] = null
  const money = reading.money ?? null

  const holdMoney = (said: FicheReadAmountDto, reason: string) => hold(said.evidence, reason, [said.evidence])
  if (money?.total) {
    if (own.length > 0) {
      run({ type: "setTotal", total: money.total.amount })
      total = money.total.amount
    } else {
      holdMoney(money.total, named.length === 0 ? "aucun acte sur la fiche" : "les actes sont payés sur le traitement")
    }
  }
  if (money?.paid) {
    const amount = money.paid.amount
    // Read after « total », which re-prices these very cards.
    const ownTotal = roundMillimes(sim.acts.filter(isOwn).reduce((sum, a) => sum + actTotal(a), 0))
    if (rule?.collectsOnTreatment && named.length > 0 && own.length === 0) {
      if (amount < target.collectedOnPlanFloor) {
        holdMoney(money.paid, `moins que les ${formatDT(target.collectedOnPlanFloor)} déjà encaissés sur le traitement`)
      } else {
        target.setCollectedOnPlan(formatAmount(amount))
        paid = { amount, onTreatment: true }
      }
    } else if (rule?.collectsOnTreatment && carriedActs > 0) {
      holdMoney(money.paid, "la séance a des actes sur le traitement et d'autres à part")
    } else if (own.length === 0) {
      holdMoney(money.paid, "aucun acte sur la fiche")
    } else if (amount > ownTotal) {
      holdMoney(money.paid, `plus que le total de la séance (${formatDT(ownTotal)})`)
    } else if (amount < target.paidFloor) {
      holdMoney(money.paid, `moins que les ${formatDT(target.paidFloor)} déjà payés sur la note`)
    } else {
      target.setAmountPaid(formatAmount(amount), true)
      paid = { amount, onTreatment: false }
    }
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
  const keptWords = [...unmatchedEvidence, ...heldEvidence]
  const stays = new Set(keptWords.map((e) => e.trim()))
  const consumed = new Set(
    (options.consumeNotes ?? []).map((n) => n.trim()).filter((n) => n !== "" && !stays.has(n)),
  )
  const remaining = target.notes.filter((n) => !consumed.has(n.trim()))
  const notesReplaced = target.notes.length - remaining.length
  const notes = appendNotes(remaining, [...reading.notes, ...keptWords])
  const important = appendNotes(target.importantNotes, reading.importantNotes)
  if (notes.count > 0 || notesReplaced > 0) target.setNotes(notes.next)
  if (important.count > 0) target.setImportantNotes(important.next)
  if (notes.count + important.count > 0) target.setNotesOpen(true)

  const moved =
    actCount + newLines.length + notes.count + important.count + notesReplaced > 0 ||
    linkMoved ||
    total !== null ||
    paid !== null
  const undo = () => {
    target.dispatch({ type: "restoreActs", acts: before.acts })
    if (before.focusKey) target.dispatch({ type: "focusAct", key: before.focusKey })
    if (linkMoved) treatment.setLink(before.linkedItemId, before.chosenStepId)
    target.setAmountPaid(before.amountPaid, before.paidDirty)
    target.setCollectedOnPlan(before.collectedOnPlan)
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
    seances,
    total,
    paid,
    held,
    undo: moved ? undo : null,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** « 2 actes · séance « Bilan pré-implantaire » · total 300,000 DT » — what the fill did, for the box's result line. */
export function fillSummary(outcome: FicheFillOutcome): string {
  return [
    outcome.acts > 0 ? plural(outcome.acts, "acte", "actes") : null,
    ...outcome.seances.map((label) => `séance ${quoteFr(label)}`),
    outcome.medications > 0 ? plural(outcome.medications, "médicament", "médicaments") : null,
    outcome.examens > 0 ? plural(outcome.examens, "examen", "examens") : null,
    outcome.notes > 0 ? plural(outcome.notes, "note", "notes") : null,
    outcome.notesReplaced > 0 ? plural(outcome.notesReplaced, "note remplacée", "notes remplacées") : null,
    outcome.total !== null ? `total ${formatDT(outcome.total)}` : null,
    outcome.paid
      ? `${outcome.paid.onTreatment ? "encaissé sur le traitement" : "payé"} ${formatDT(outcome.paid.amount)}`
      : null,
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
      // A suggestion never names a séance or an amount: the server reads those itself, never the model.
      acts: suggestions.flatMap((s) => s.acts.map((a) => ({ ...a, stepRank: null, stepLabel: null }))),
      medications: suggestions.flatMap((s) => s.medications),
      examens: [],
      notes: [],
      importantNotes: [],
      unread: [],
      money: null,
      aiAvailable: false,
    },
    consumeNotes: suggestions.filter((s) => s.replacesSource).map((s) => s.source),
  }
}
