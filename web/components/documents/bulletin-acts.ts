import type { DentalActDto, DentalRecordDto } from "@/lib/api/types"
import { isProtheseSection } from "@/lib/cnam-sections"
import { toLocalIso } from "@/lib/format"

/** One line of the BS1's acts, as the editor edits it and `ContentJson.acts` stores it. */
export interface BulletinAct {
  date: string
  teeth: string
  codeActe: string
  cotation: string
  honoraires: string
  /** Saved `true` when the line prints in the BS1's « Prothèses dentaires » table (STMDLP section VI). */
  prothese?: boolean
  /** What the last catalogue pick wrote in « Honoraires » — editor memory only, never saved. */
  pickedHonoraires?: string
}

/** A séance's clinic-local day (`YYYY-MM-DD`), or "" when it has none. */
export function seanceDay(record: DentalRecordDto): string {
  return record.interventionDate ? toLocalIso(new Date(record.interventionDate)) : ""
}

/** An amount as « Honoraires » is seeded: a wire amount, never French-formatted, and 0 is left blank. */
export function honorairesOf(cost: number | null | undefined): string {
  return cost != null && cost > 0 ? cost.toFixed(3) : ""
}

/** One bulletin line per act of each séance (code and cotation left for the dentist), oldest séance first. */
export function bulletinRowsFromRecords(records: DentalRecordDto[]): BulletinAct[] {
  return sortRecordsOldestFirst(records).flatMap((record) => {
    const date = seanceDay(record)
    const acts = record.acts ?? []
    if (acts.length === 0) {
      return [{ date, teeth: (record.toothNumbers || []).join(", "), codeActe: "", cotation: "", honoraires: honorairesOf(record.cost) }]
    }
    return acts.map((act) => ({
      date,
      teeth: (act.toothNumbers || []).join(", "),
      codeActe: "",
      cotation: "",
      honoraires: honorairesOf(act.cost),
    }))
  })
}

/** A dated séance whose every line (date + dents) is already on the bulletin; an undated one is never matched. */
export function seanceOnBulletin(record: DentalRecordDto, acts: BulletinAct[]): boolean {
  const rows = bulletinRowsFromRecords([record])
  return rows.every((row) => row.date !== "" && acts.some((act) => act.date === row.date && act.teeth === row.teeth))
}

/** Oldest séance first, an undated one last. */
export function sortRecordsOldestFirst(records: DentalRecordDto[]): DentalRecordDto[] {
  const at = (r: DentalRecordDto) => (r.interventionDate ? new Date(r.interventionDate).getTime() : Number.POSITIVE_INFINITY)
  return [...records].sort((a, b) => at(a) - at(b))
}

/** Oldest first, a line with no date last; stable, so lines of one day keep their order. */
export function sortBulletinActsOldestFirst(acts: BulletinAct[]): BulletinAct[] {
  return acts
    .map((act, index) => ({ act, index }))
    .sort((a, b) => {
      const da = a.act.date || "\uffff"
      const db = b.act.date || "\uffff"
      return da === db ? a.index - b.index : da < db ? -1 : 1
    })
    .map(({ act }) => act)
}

/** A picked act's fee fills a blank « Honoraires », or one still holding the last pick's; an amount typed or taken from the séance stays. */
export function withPickedFee(act: BulletinAct, fee: number | null | undefined): BulletinAct {
  const current = act.honoraires.trim()
  if (current !== "" && current !== act.pickedHonoraires) return act
  const honoraires = honorairesOf(fee)
  return { ...act, honoraires, pickedHonoraires: honoraires }
}

/** The cotation a catalogue pick writes: `"<lettre clé> <coefficient>"`, or the lettre clé alone when it has none. */
export function cotationOf(entry: DentalActDto): string {
  return entry.coefficient != null ? `${entry.lettreCle} ${entry.coefficient}` : entry.lettreCle
}

/** A code typed by hand: a catalogue code fills like a pick; any other drops the previous act's cotation and untouched fee. */
export function withTypedCode(act: BulletinAct, code: string, catalog: DentalActDto[]): BulletinAct {
  const key = (c: string) => c.trim().toUpperCase()
  const typed = catalog.find((entry) => key(entry.codeActe) === key(code))
  if (typed) return withPickedFee({ ...act, codeActe: code, cotation: cotationOf(typed), prothese: undefined }, typed.defaultFee)
  const previous = catalog.find((entry) => key(entry.codeActe) === key(act.codeActe))
  const cotation = previous && act.cotation.trim() === cotationOf(previous) ? "" : act.cotation
  const feeWasPicked = act.pickedHonoraires !== undefined && act.honoraires.trim() === act.pickedHonoraires
  return {
    ...act,
    codeActe: code,
    cotation,
    prothese: undefined,
    ...(feeWasPicked ? { honoraires: "", pickedHonoraires: undefined } : {}),
  }
}

/** The catalogue's section decides; a code it does not hold keeps what was saved (a changed code saved nothing). */
export function printsInProtheses(act: BulletinAct, catalogAct: DentalActDto | undefined): boolean {
  return catalogAct ? isProtheseSection(catalogAct.category) : act.prothese === true
}

/** The five fields a bulletin line stores, plus `prothese: true` on a line for the « Prothèses dentaires » table. */
export function bulletinActsForSave(acts: BulletinAct[], prothese: (act: BulletinAct) => boolean): BulletinAct[] {
  return acts.map((act) => {
    const { date, teeth, codeActe, cotation, honoraires } = act
    return prothese(act)
      ? { date, teeth, codeActe, cotation, honoraires, prothese: true }
      : { date, teeth, codeActe, cotation, honoraires }
  })
}
