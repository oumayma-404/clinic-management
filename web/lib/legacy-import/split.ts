import { patientFilesApi } from "@/lib/api/patient-files"
import { patientLegacyHistoryApi, type PatientLegacyHistoryEntryDto } from "@/lib/api/patient-legacy-history"
import type { PatientFileDto } from "@/lib/api/types"
import type { UploadPolicy } from "@/lib/api/upload-policy"
import type { CheckedDossier, PatientRef } from "./check"
import { historyOf } from "./history"
import { fileKey, fileNameKey, historyKey } from "./keys"
import type { LegacyHistoryEntry } from "./parse-record"
import { parseRecord } from "./parse-record"
import { pdfRows } from "./pdf-rows"
import { applyDecisions, buildPlan, type DossierUnit } from "./plan"
import { withRetries } from "./retry"
import { FOLDER_NAME, runImport, type RowResult } from "./run"

/**
 * « Séparer » — the import put two people with the same name on one patient (the first one's file now carries the
 * second one's PDF, history and radios). This creates the second person and moves what is theirs.
 *
 * ⚠️ Every step reads where things are before it writes, so pressing « Séparer » again after a cut connection
 * finishes the job and does nothing twice: the new patient is found by its import note (`findExisting.mine`), a file
 * already moved is no longer on the first patient, and history is moved or added by COUNTING copies — never by
 * guessing which identical line is whose:
 * - the first patient keeps as many copies of a line as its own PDF(s) print;
 * - the second gets as many as its PDF prints, moved from the first while the first holds extra copies, and added
 *   for the rest (the import skipped a line the first already had, so one copy can belong to both).
 */

export interface RadioFolder {
  name: string
  files: File[]
}

export interface SplitInput {
  /** The dossier to give its own patient (a « shared » or « attached » row of the check). */
  dossier: CheckedDossier
  /** The patient holding its PDF now. */
  from: PatientRef
  /** Every dossier of the picked folder: another PDF on `from` is read from disk when it is here. */
  folderUnits: DossierUnit[]
  /** Radio folders the person said are the new patient's / stay with `from` (the latter only count copies). */
  radiosToNew: RadioFolder[]
  radiosToFrom: RadioFolder[]
  policy: UploadPolicy | null
  signal: AbortSignal
  onStep?: (sentence: string) => void
}

export interface SplitResult {
  patientId: string
  pdfMoved: boolean
  historyMoved: number
  historyAdded: number
  radiosMoved: number
  /** Radios of the new patient found on neither patient: « Radios et photos » imports them as usual. */
  radiosNotFound: number
}

interface HeldFile {
  file: PatientFileDto
}

/** Every file of a patient's root and top-level folders, with its version. */
async function filesOf(patientId: string, signal: AbortSignal): Promise<HeldFile[]> {
  const folders = await withRetries(() => patientFilesApi.getFolders(patientId), signal)
  const lists = await Promise.all([
    withRetries(() => patientFilesApi.getFiles(patientId), signal),
    ...folders.filter((f) => !f.parentFolderId).map((f) => withRetries(() => patientFilesApi.getFiles(patientId, f.id), signal)),
  ])
  return lists.flat().map((file) => ({ file }))
}

/** The patient's « Ancien logiciel » folder, created when it has none (the import's own folder name). */
async function ensureFolder(patientId: string, signal: AbortSignal): Promise<string> {
  const find = async () =>
    (await withRetries(() => patientFilesApi.getFolders(patientId), signal)).find(
      (f) => !f.parentFolderId && f.name.trim().toLowerCase() === FOLDER_NAME.toLowerCase(),
    )?.id
  const held = await find()
  if (held) return held
  try {
    return (await withRetries(() => patientFilesApi.createFolder(patientId, FOLDER_NAME), signal)).id
  } catch (error) {
    // A lost answer may have created it: look again before giving up.
    const after = await find()
    if (after) return after
    throw error
  }
}

/** History lines a PDF prints (none when it is scanned or unreadable). */
async function historyOfPdf(file: File): Promise<LegacyHistoryEntry[]> {
  try {
    const { rows, textChars } = await pdfRows(file)
    return textChars ? historyOf(rows, parseRecord(rows)) : []
  } catch {
    return []
  }
}

const countBy = <T,>(items: T[], key: (item: T) => string) => {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1)
  return counts
}

/** Moves one file to the target patient, into its « Ancien logiciel ». Already there: nothing to do. */
async function moveFile(from: string, held: PatientFileDto, to: string, toFolder: string, signal: AbortSignal) {
  const moved = await withRetries(() => patientFilesApi.moveToPatient(from, held.id, to, held.version), signal)
  if (moved.folderId !== toFolder) {
    await withRetries(() => patientFilesApi.updateFile(to, moved.id, { folderId: toFolder, version: moved.version }), signal)
  }
}

export async function splitDossier(input: SplitInput): Promise<SplitResult> {
  const { dossier, from, signal } = input
  const step = (s: string) => input.onStep?.(s)
  const record = dossier.unit.record
  if (!record) throw new Error("Ce dossier n'a pas de PDF : rien à séparer.")

  // 1. The new patient — created by the import's own run, as « une autre personne » than `from`.
  step("Création du patient…")
  const built = await buildPlan([record], [], input.policy, () => {})
  const planned = applyDecisions(
    built,
    new Map([[dossier.unit.key, { kind: "create" as const, namesake: { id: from.id, label: from.label } }]]),
  )
  const row = planned.patients[0]
  if (!row) throw new Error("Le PDF de ce dossier n'a pas pu être lu.")
  const newHistory = row.history
  let created: RowResult | undefined
  const stop = await runImport(
    { ...planned, patients: [{ ...row, recordFiles: [], history: [] }], folders: [] },
    { policy: input.policy, signal, known: {}, done: new Set(), onRow: (_, r) => (created = r) },
  )
  if (stop) throw new Error(stop)
  if (!created?.patientId || created.state === "failed") {
    throw new Error(created?.duplicate ?? (created?.errors.join(" · ") || "Le nouveau patient n'a pas pu être créé."))
  }
  const to = created.patientId
  const toFolder = await ensureFolder(to, signal)

  // What `from` holds. ⚠️ The dossier's PDF stays there until the LAST step: while it does, the check still lists the
  // dossier « À vérifier », so an interrupted « Séparer » is simply pressed again and resumes — even after a reload.
  // Moved first, the dossier would read « déjà importé » with its history half-moved and nothing left to press.
  const allFromFiles = await filesOf(from.id, signal)
  const ownPdf = allFromFiles.find((h) => h.file.id === dossier.pdfFileId)?.file
  const fromFiles = allFromFiles.filter((h) => h.file.id !== dossier.pdfFileId)

  // 2. Its history, by counting copies.
  step("Déplacement de l'historique…")
  const keptPdfs = fromFiles.filter((h) => /\.pdf$/i.test(h.file.fileName) && h.file.contentType.includes("pdf"))
  const fromOwnLines: LegacyHistoryEntry[] = []
  for (const { file } of keptPdfs) {
    const onDisk = input.folderUnits.find((u) => u.record && fileNameKey(u.record.name) === fileNameKey(file.fileName))?.record
    const pdf =
      onDisk ??
      new File([await withRetries(() => patientFilesApi.downloadFile(from.id, file.id), signal)], file.fileName, {
        type: "application/pdf",
      })
    fromOwnLines.push(...(await historyOfPdf(pdf)))
  }
  const keepOnFrom = countBy(fromOwnLines, historyKey)
  const wanted = countBy(newHistory, historyKey)
  const [fromLines, toLines] = await Promise.all([
    withRetries(() => patientLegacyHistoryApi.list(from.id), signal),
    withRetries(() => patientLegacyHistoryApi.list(to), signal),
  ])
  const onTo = countBy(toLines, historyKey)
  const byKey = new Map<string, PatientLegacyHistoryEntryDto[]>()
  for (const line of fromLines) byKey.set(historyKey(line), [...(byKey.get(historyKey(line)) ?? []), line])

  const toMove: string[] = []
  const toAdd: LegacyHistoryEntry[] = []
  for (const [k, count] of wanted) {
    const need = count - (onTo.get(k) ?? 0)
    if (need <= 0) continue
    const held = byKey.get(k) ?? []
    const spare = Math.max(0, held.length - (keepOnFrom.get(k) ?? 0))
    const move = Math.min(need, spare)
    toMove.push(...held.slice(held.length - move).map((l) => l.id))
    // In the PDF's own order, so a day's lines read as the old software printed them.
    toAdd.push(...newHistory.filter((e) => historyKey(e) === k).slice(0, need - move))
  }
  for (let i = 0; i < toMove.length; i += 500) {
    const batch = toMove.slice(i, i + 500)
    await withRetries(() => patientLegacyHistoryApi.move(from.id, to, batch), signal)
  }
  const adds = newHistory.filter((e) => toAdd.includes(e))
  for (let i = 0; i < adds.length; i += 500) {
    const batch = adds.slice(i, i + 500)
    await withRetries(() => patientLegacyHistoryApi.add(to, batch), signal)
  }

  // 3. Its radios, by counting copies too.
  let radiosMoved = 0
  let radiosNotFound = 0
  if (input.radiosToNew.length) {
    step("Déplacement des radios…")
    const newFiles = input.radiosToNew.flatMap((f) => f.files)
    const keepCount = countBy(input.radiosToFrom.flatMap((f) => f.files), (f) => fileKey(f.name, f.size))
    const wantedRadios = countBy(newFiles, (f) => fileKey(f.name, f.size))
    const toHeld = countBy(await filesOf(to, signal), (h) => fileKey(h.file.fileName, h.file.fileSize))
    const fromByKey = new Map<string, PatientFileDto[]>()
    for (const { file } of fromFiles) {
      const k = fileKey(file.fileName, file.fileSize)
      fromByKey.set(k, [...(fromByKey.get(k) ?? []), file])
    }
    for (const [k, count] of wantedRadios) {
      const need = count - (toHeld.get(k) ?? 0)
      if (need <= 0) continue
      const held = fromByKey.get(k) ?? []
      const move = Math.min(need, Math.max(0, held.length - (keepCount.get(k) ?? 0)))
      // Same name and size on both people (two « panoramique.jpg »): the count says how many, the BYTES say which.
      let pick = held.slice(held.length - move)
      if (move > 0 && held.length > move) {
        const ours = await Promise.all(newFiles.filter((f) => fileKey(f.name, f.size) === k).map(async (f) => new Uint8Array(await f.arrayBuffer())))
        const same: PatientFileDto[] = []
        for (const file of held) {
          const blob = await withRetries(() => patientFilesApi.downloadFile(from.id, file.id), signal)
          const bytes = new Uint8Array(await blob.arrayBuffer())
          if (ours.some((o) => o.length === bytes.length && o.every((b, i) => b === bytes[i]))) same.push(file)
        }
        pick = [...same, ...held.filter((f) => !same.includes(f))].slice(0, move)
      }
      for (const file of pick) {
        await moveFile(from.id, file, to, toFolder, signal)
        radiosMoved++
      }
      radiosNotFound += need - move
    }
  }

  // 4. Its PDF, last (see above).
  step("Déplacement du PDF…")
  if (ownPdf) await moveFile(from.id, ownPdf, to, toFolder, signal)

  // 5. A move whose second half (into « Ancien logiciel ») was lost left the file at the new patient's root: file it.
  const ours = new Set(input.radiosToNew.flatMap((f) => f.files.map((x) => fileKey(x.name, x.size))))
  for (const { file } of await filesOf(to, signal)) {
    if (!file.folderId && (file.id === dossier.pdfFileId || ours.has(fileKey(file.fileName, file.fileSize)))) {
      await withRetries(() => patientFilesApi.updateFile(to, file.id, { folderId: toFolder, version: file.version }), signal)
    }
  }

  return {
    patientId: to,
    pdfMoved: !!ownPdf,
    historyMoved: toMove.length,
    historyAdded: adds.length,
    radiosMoved,
    radiosNotFound,
  }
}
