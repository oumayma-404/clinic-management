import { expect, test } from "@playwright/test"
import type { ClinicFileManifestEntryDto } from "../../web/lib/api/backup"
import type { PatientDto } from "../../web/lib/api/types"
import { classifyDossiers, needsBirth, sameStatus, type CheckResult, type DossierStatus } from "../../web/lib/legacy-import/classify"
import { dossierMarkerOf, fileNameKey, importNoteHead } from "../../web/lib/legacy-import/keys"
import type { DossierUnit } from "../../web/lib/legacy-import/plan"

/**
 * « Vérifier ce qui manque » (`features/legacy-import-missing-check`) — the classification, pure: no page, no API.
 * Run alone with `npx playwright test --config=playwright.pure.config.ts`.
 *
 * ⚠️ The rule every case is held to: **a dossier with neither its PDF on file nor a patient whose notes name it is
 * NEVER reported « déjà importé »** — that would be a missing patient the check hides, which is the one failure it
 * exists to prevent. `assertNeverFalselyImported` runs after every scenario.
 */

let seq = 0
const id = () => `00000000-0000-0000-0000-${String(++seq).padStart(12, "0")}`

function unit(key: string, size = 3000): DossierUnit {
  return { key, record: new File([new Uint8Array(size)], `${key}.pdf`, { type: "application/pdf" }), others: [] }
}

function patient(first: string, last: string, opts: { numero?: string; key?: string; archived?: boolean; born?: string } = {}): PatientDto {
  const notes =
    opts.numero !== undefined || opts.key !== undefined
      ? `${importNoteHead({ numero: opts.numero ?? "", key: opts.key ?? "" })}\nTéléphone (ancien logiciel) : 22 000 000`
      : null
  return {
    id: id(),
    firstName: first,
    lastName: last,
    notes,
    isArchived: !!opts.archived,
    dateOfBirth: opts.born ? `${opts.born}T00:00:00Z` : null,
  } as unknown as PatientDto
}

function file(owner: PatientDto, fileName: string, fileSize = 3000): ClinicFileManifestEntryDto {
  return {
    fileId: id(),
    patientId: owner.id,
    patientName: `${owner.firstName} ${owner.lastName}`,
    fileName,
    contentType: "application/pdf",
    fileSize,
    uploadedAt: "2026-11-27T09:00:00Z",
  }
}

function statusOf(result: CheckResult, key: string): DossierStatus {
  const d = result.dossiers.find((x) => x.unit.key === key)
  if (!d) throw new Error(`no row for ${key}`)
  return d.status
}

function assertNeverFalselyImported(units: DossierUnit[], patients: PatientDto[], files: ClinicFileManifestEntryDto[], result: CheckResult) {
  for (const d of result.dossiers) {
    if (d.status.kind !== "imported") continue
    const onFile = files.some((f) => d.unit.record && fileNameKey(f.fileName) === fileNameKey(d.unit.record.name))
    const named = patients.some((p) => {
      const m = dossierMarkerOf(p.notes)
      return !!m && (m.key === d.unit.key || (!!m.number && d.unit.key.startsWith(`${m.number}-`)))
    })
    expect(onFile || named, `${d.unit.key} reported imported with no evidence`).toBe(true)
  }
  expect(result.dossiers).toHaveLength(units.length)
}

function run(units: DossierUnit[], patients: PatientDto[], files: ClinicFileManifestEntryDto[], births?: Map<string, string | null>) {
  const result = classifyDossiers(units, { patients, files }, births)
  assertNeverFalselyImported(units, patients, files, result)
  return result
}

test.describe("legacy import — what is missing", () => {
  test("a dossier whose PDF is on the patient its note names is imported", () => {
    const amel = patient("Amel", "Trabelsi", { numero: "1/2022" })
    const result = run([unit("1-Amel Trabelsi")], [amel], [file(amel, "1-Amel Trabelsi.pdf")])
    expect(statusOf(result, "1-Amel Trabelsi")).toMatchObject({ kind: "imported", how: "pdf", patient: { id: amel.id } })
    expect(result.importedInCabinet).toBe(1)
    expect(result.absentFromFolder).toBe(0)
  })

  test("an archived patient is still imported, and says so", () => {
    const p = patient("Kais", "Mzoughi", { numero: "2/2022", archived: true })
    const result = run([unit("2-Kais Mzoughi")], [p], [file(p, "2-Kais Mzoughi.pdf")])
    expect(statusOf(result, "2-Kais Mzoughi")).toMatchObject({ kind: "imported", patient: { archived: true } })
  })

  test("a re-exported PDF of another size is imported, flagged « newer »", () => {
    const p = patient("Hela", "Souissi", { numero: "3/2022" })
    const result = run([unit("3-Hela Souissi", 5000)], [p], [file(p, "3-Hela Souissi.pdf", 3000)])
    expect(statusOf(result, "3-Hela Souissi")).toMatchObject({ kind: "imported", how: "newer-pdf" })
  })

  test("a PDF renamed in the app is found by its size on that patient — never sent twice", () => {
    const p = patient("Rami", "Ksouri", { numero: "4/2022" })
    const result = run([unit("4-Rami Ksouri", 4321)], [p], [file(p, "dossier rami.pdf", 4321)])
    expect(statusOf(result, "4-Rami Ksouri")).toMatchObject({ kind: "imported", how: "renamed" })
  })

  test("a patient created without its PDF is « PDF manquant », on that patient", () => {
    const p = patient("Sonia", "Gharbi", { numero: "5/2022" })
    const result = run([unit("5-Sonia Gharbi")], [p], [file(p, "radio.pdf", 999)])
    expect(statusOf(result, "5-Sonia Gharbi")).toMatchObject({ kind: "pdf-missing", patient: { id: p.id } })
  })

  test("nobody, no PDF, no close name: missing", () => {
    const result = run([unit("6-Zied Haddad")], [patient("Amel", "Trabelsi", { numero: "1/2022" })], [])
    expect(statusOf(result, "6-Zied Haddad")).toEqual({ kind: "missing" })
  })

  test("a namesake made by hand is a question, never « imported »", () => {
    const byHand = patient("Sami", "Ben Ali")
    const result = run([unit("7-Sami Ben Ali")], [byHand], [])
    const s = statusOf(result, "7-Sami Ben Ali")
    expect(s.kind).toBe("namesake")
    expect(s.kind === "namesake" && s.candidates.map((c) => c.id)).toEqual([byHand.id])
  })

  test("a stranger who merely shares letters is not a namesake — the dossier is missing (QA run 1, F-1)", () => {
    // The pairs measured on the 1 000-patient fixture: 0.58 and 0.61 with the radios matcher's own floor.
    const strangers = [patient("Salma", "Boughanmi"), patient("Fares", "Gargouri"), patient("Fares", "Karoui"), patient("Walid", "Ghorbel")]
    const result = run([unit("1016-Asma Bougatef"), unit("1017-Tarek Marzouki"), unit("1020-Ali Gharbi")], strangers, [])
    for (const key of ["1016-Asma Bougatef", "1017-Tarek Marzouki", "1020-Ali Gharbi"]) expect(statusOf(result, key)).toEqual({ kind: "missing" })
  })

  test("a typo of the name is still a question, never « missing »", () => {
    const amel = patient("Amel", "Trabelsi")
    const mohamed = patient("Mohamed", "Ben Salah")
    const result = run([unit("1030-Amel Trablesi"), unit("1031-Mohammed Ben Salah"), unit("1032-BENSALAH Mohamed")], [amel, mohamed], [])
    expect(statusOf(result, "1030-Amel Trablesi")).toMatchObject({ kind: "namesake", candidates: [{ id: amel.id }] })
    expect(statusOf(result, "1031-Mohammed Ben Salah")).toMatchObject({ kind: "namesake", candidates: [{ id: mohamed.id }] })
    expect(statusOf(result, "1032-BENSALAH Mohamed")).toMatchObject({ kind: "namesake", candidates: [{ id: mohamed.id }] })
  })

  test("a « nom proche » row carries the dossier's own birth date once read, and asks for it (QA run 2, F-4)", () => {
    const hela = patient("Hela", "Mansour", { numero: "5000/2020", born: "1980-02-02" })
    const units = [unit("1019-Hela Mansour")]
    const unread = run(units, [hela], [])
    expect(statusOf(unread, "1019-Hela Mansour")).toMatchObject({ kind: "namesake" })
    expect("dossierBirth" in statusOf(unread, "1019-Hela Mansour")).toBe(false)
    expect(needsBirth(unread).map((d) => d.unit.key)).toEqual(["1019-Hela Mansour"])
    const read = run(units, [hela], [], new Map([["1019-Hela Mansour", "1988-08-07"]]))
    expect(statusOf(read, "1019-Hela Mansour")).toMatchObject({ kind: "namesake", dossierBirth: "1988-08-07" })
    const none = run(units, [hela], [], new Map([["1019-Hela Mansour", null]]))
    expect(statusOf(none, "1019-Hela Mansour")).toMatchObject({ kind: "namesake", dossierBirth: null })
  })

  test("two dossiers merged on one patient: the owner is imported, the other is « shared »", () => {
    const p = patient("Mohamed", "Ben Salah", { numero: "8/2022" })
    const result = run(
      [unit("8-Mohamed Ben Salah"), unit("9-Mohamed Ben Salah", 3100)],
      [p],
      [file(p, "8-Mohamed Ben Salah.pdf"), file(p, "9-Mohamed Ben Salah.pdf", 3100)],
    )
    expect(statusOf(result, "8-Mohamed Ben Salah")).toMatchObject({ kind: "imported" })
    expect(statusOf(result, "9-Mohamed Ben Salah")).toMatchObject({ kind: "shared", patient: { id: p.id }, ownerDossier: "n° 8/2022" })
  })

  test("a PDF on a patient made by hand: the birth date in the PDF decides", () => {
    const byHand = patient("Nour", "Jlassi", { born: "1990-01-01" })
    const units = [unit("10-Nour Jlassi")]
    const files = [file(byHand, "10-Nour Jlassi.pdf")]
    expect(statusOf(run(units, [byHand], files), "10-Nour Jlassi")).toMatchObject({ kind: "attached" })
    const same = run(units, [byHand], files, new Map([["10-Nour Jlassi", "1990-01-01"]]))
    expect(statusOf(same, "10-Nour Jlassi")).toMatchObject({ kind: "imported", how: "attached" })
    const other = run(units, [byHand], files, new Map([["10-Nour Jlassi", "1975-06-30"]]))
    expect(statusOf(other, "10-Nour Jlassi")).toMatchObject({ kind: "attached" })
    const unknown = run(units, [byHand], files, new Map([["10-Nour Jlassi", null]]))
    expect(statusOf(unknown, "10-Nour Jlassi")).toMatchObject({ kind: "attached" })
  })

  test("a dossier created twice is listed, never acted on", () => {
    const a = patient("Ines", "Dridi", { numero: "11/2022" })
    const b = patient("Ines", "Dridi", { numero: "11/2022" })
    const result = run([unit("11-Ines Dridi")], [a, b], [file(a, "11-Ines Dridi.pdf")])
    expect(statusOf(result, "11-Ines Dridi")).toMatchObject({ kind: "created-twice" })
  })

  test("a PDF on two patients is listed, never acted on", () => {
    const a = patient("Yassine", "Ammar", { numero: "12/2022" })
    const b = patient("Yassine", "Ammar")
    const result = run([unit("12-Yassine Ammar")], [a, b], [file(a, "12-Yassine Ammar.pdf"), file(b, "12-Yassine Ammar.pdf")])
    expect(statusOf(result, "12-Yassine Ammar")).toMatchObject({ kind: "pdf-on-two" })
  })

  test("the same number in another year, another name: not this dossier", () => {
    const other = patient("Hela", "Mansour", { numero: "13/2023" })
    const result = run([unit("13-Ali Gharbi")], [other], [])
    expect(statusOf(result, "13-Ali Gharbi").kind).toBe("missing")
    expect(result.absentFromFolder).toBe(1)
  })

  test("a note that names the file itself (no number in the PDF) is matched exactly", () => {
    const p = patient("Leila", "Ayari", { key: "Leila Ayari (2)" })
    const result = run([unit("Leila Ayari (2)")], [p], [file(p, "Leila Ayari (2).pdf")])
    expect(statusOf(result, "Leila Ayari (2)")).toMatchObject({ kind: "imported", patient: { id: p.id } })
  })

  test("an accent stored in another byte form is the same file", () => {
    const p = patient("Hédi", "Bouaziz", { numero: "14/2022" })
    const nfd = "14-Hédi Bouaziz.pdf".normalize("NFD")
    const result = run([unit("14-Hédi Bouaziz".normalize("NFC"))], [p], [file(p, nfd)])
    expect(statusOf(result, "14-Hédi Bouaziz".normalize("NFC"))).toMatchObject({ kind: "imported", how: "pdf" })
  })

  test("a patient renamed since the import still owns the PDF its note numbers", () => {
    const p = patient("Totalement", "Autre", { numero: "15/2022" })
    const result = run([unit("15-Rim Chaabane")], [p], [file(p, "15-Rim Chaabane.pdf")])
    expect(statusOf(result, "15-Rim Chaabane")).toMatchObject({ kind: "imported", patient: { id: p.id } })
  })

  test("characters the server drops from a stored name do not hide the file", () => {
    const p = patient("Olfa", "Hamdi", { numero: "16/2022" })
    const result = run([unit("16-Olfa  Hamdi?")], [p], [file(p, "16-Olfa Hamdi.pdf")])
    expect(statusOf(result, "16-Olfa  Hamdi?")).toMatchObject({ kind: "imported" })
  })

  test("imported patients absent from the folder are counted (wrong or partial folder)", () => {
    const here = patient("Amel", "Trabelsi", { numero: "1/2022" })
    const elsewhere = patient("Karim", "Jaziri", { numero: "99/2022" })
    const result = run([unit("1-Amel Trabelsi")], [here, elsewhere], [file(here, "1-Amel Trabelsi.pdf"), file(elsewhere, "99-Karim Jaziri.pdf")])
    expect(result.importedInCabinet).toBe(2)
    expect(result.absentFromFolder).toBe(1)
  })

  test("the import note and its reader agree, both forms", () => {
    expect(dossierMarkerOf(`x\n${importNoteHead({ numero: "8/2022", key: "8-A B" })}`)).toEqual({ numero: "8/2022", number: "8", key: null })
    expect(dossierMarkerOf(importNoteHead({ numero: "", key: "Ali (2)" }))).toEqual({ numero: null, number: null, key: "Ali (2)" })
    expect(dossierMarkerOf("Patient créé à la main")).toBeNull()
  })

  test("« same answer » compares the kind and the patients", () => {
    const a: DossierStatus = { kind: "pdf-missing", patient: { id: "1", label: "", name: "", archived: false } }
    const b: DossierStatus = { kind: "pdf-missing", patient: { id: "2", label: "", name: "", archived: false } }
    expect(sameStatus(a, a)).toBe(true)
    expect(sameStatus(a, b)).toBe(false)
    expect(sameStatus(a, { kind: "missing" })).toBe(false)
  })

  test("1 045 dossiers and 2 300 files are classified in well under a second", () => {
    const patients: PatientDto[] = []
    const files: ClinicFileManifestEntryDto[] = []
    const units: DossierUnit[] = []
    for (let i = 1; i <= 1045; i++) {
      const key = `${i}-Prenom${i} Nom${i}`
      units.push(unit(key))
      if (i % 100 === 0) continue
      const p = patient(`Prenom${i}`, `Nom${i}`, { numero: `${i}/2022` })
      patients.push(p)
      files.push(file(p, `${key}.pdf`))
      if (files.length < 2300) files.push(file(p, `radio-${i}.jpg`, 9000))
    }
    const started = performance.now()
    const result = classifyDossiers(units, { patients, files })
    const ms = performance.now() - started
    console.log(`classified ${units.length} dossiers against ${files.length} files in ${Math.round(ms)} ms`)
    expect(result.dossiers.filter((d) => d.status.kind !== "imported")).toHaveLength(10)
    expect(ms).toBeLessThan(1000)
  })
})
