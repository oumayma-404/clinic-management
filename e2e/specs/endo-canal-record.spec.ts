import type { Locator, Page } from "@playwright/test"
import { expect, mutatingOnly, test } from "../lib/fixtures"
import { gotoApp } from "../lib/goto"

/**
 * L'endodontie sur la fiche de soins et sur l'odontogramme (`features/endo-canal-record`).
 *
 * ⚠️ The endo record rides the fiche's replace-whole-list save, so a value typed but not sent — or sent but not
 * read back — is lost on the next ordinary save with no error. Only a browser sees which body the fiche sends.
 */

const TOOTH = 36
const CANALS = ["MV", "ML", "D"] as const
const ENDO_DASH = 'path[stroke-dasharray="5 4"][stroke="var(--chart-mark-done)"]'

const fiche = (page: Page) => page.locator('[role="dialog"]').filter({ hasText: /Actes de la séance/ }).last()
const endoBlock = (dlg: Locator) => dlg.locator(`section[aria-label="Endodontie, dent ${TOOTH}"]`)
const ltInput = (dlg: Locator, canal: string) =>
  dlg.locator(`[aria-label="Longueur de travail canal ${canal}, dent ${TOOTH}"]`)
const canalState = (dlg: Locator, canal: string) => dlg.locator(`[aria-label="État du canal ${canal}, dent ${TOOTH}"]`)
const unfinishedBox = (dlg: Locator) => dlg.getByRole("checkbox", { name: /À continuer une autre séance/ })
const saveButton = (dlg: Locator) => dlg.getByRole("button", { name: /^Enregistrer la séance/ })
const num = (v: string) => Number(v.replace(",", "."))

/** The catalogue's canal-treatment act, whatever this database calls it. */
const endoAct = (api: any) =>
  api.procedureWhere("an act charting « Traitement de canal »", (p: any) => p.resultingCondition === "TraitementDeCanal")

async function ficheOpened(page: Page) {
  const dlg = fiche(page)
  await expect(saveButton(dlg)).toBeVisible({ timeout: 30_000 })
  return dlg
}

async function pickAct(dlg: Locator, name: string) {
  const search = dlg.locator('[aria-label="Rechercher un acte au catalogue"]:visible').first()
  await search.fill(name.slice(0, 18))
  await dlg.getByRole("option", { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")) }).first().click()
}

async function save(page: Page, dlg: Locator) {
  await saveButton(dlg).click()
  await expect(dlg, "the fiche must close once saved").toBeHidden({ timeout: 25_000 })
}

/** Every saved fiche of the patient, newest first by creation. */
async function recordsOf(api: any, patientId: string): Promise<any[]> {
  const r = await api.records(patientId)
  return (Array.isArray(r) ? r : r?.items ?? []) as any[]
}

const endoActOf = (record: any, actId: string) => record.acts.find((a: any) => a.procedureTypeId === actId)

/** An endo act row for a fiche posted over the wire. */
function endoRow(arrange: any, act: any, endo: Record<string, unknown>, isUnfinished: boolean) {
  return {
    ...arrange.act({ procedureTypeId: act.id, name: act.name, cost: 0, teeth: [TOOTH], resultingCondition: "TraitementDeCanal" }),
    endo,
    isUnfinished,
  }
}

/** The first séance: three canals shaped, still open, Ca(OH)₂ in place. */
const openCanals = () => ({
  teeth: [
    {
      tooth: TOOTH,
      pulp: "PulpiteIrreversibleSymptomatique",
      apical: "ParodontiteApicaleSymptomatique",
      tests: { cold: "Prolongee", percussion: true, palpation: false },
      canals: [
        { name: "MV", workingLengthMm: 20.5, referencePoint: "Cuspide MV", masterFileIso: 25, taperPercent: 6, masterConeIso: null, state: "EnCours" },
        { name: "ML", workingLengthMm: 20, referencePoint: "Cuspide MV", masterFileIso: 25, taperPercent: 6, masterConeIso: null, state: "EnCours" },
        { name: "D", workingLengthMm: 21.5, referencePoint: "Cuspide D", masterFileIso: 30, taperPercent: 6, masterConeIso: null, state: "EnCours" },
      ],
    },
  ],
  session: {
    rubberDam: true,
    irrigants: ["Hypochlorite", "Edta"],
    medication: "HydroxydeDeCalcium",
    temporaryFilling: true,
    obturation: null,
    sealer: null,
    incidents: ["Butee"],
  },
})

async function arrangeOpenFiche(api: any, arrange: any, patientId: string, act: any) {
  const r = await arrange.fiche(patientId, [endoRow(arrange, act, openCanals(), true)])
  expect(r.status, `arrange: fiche refused — ${r.raw?.slice(0, 300)}`).toBe(200)
  return (r.body?.value ?? r.body).id as string
}

const conditionsOn = async (api: any, patientId: string) =>
  ((await api.odontogram(patientId)) as any[]).filter((t) => t.toothNumber === TOOTH).map((t) => t.condition)

test.describe("HP-5d · l'endodontie, dans un navigateur @mutating @t0", () => {
  mutatingOnly()
  // Each test opens the fiche twice or arranges a séance first; 60 s is one cold compile away from flaking.
  test.setTimeout(150_000)

  test("FICHE-45 · typed lengths, the paste and « non terminé » reach the server and come back", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const act = await endoAct(api)
    const p = await patient("EndoType")

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    let dlg = await ficheOpened(page)
    await pickAct(dlg, act.name)
    await dlg.locator(`[aria-label="Dent ${TOOTH}"]`).first().click()
    await expect(endoBlock(dlg), "an endo act on a tooth opens its Endodontie block").toBeVisible()

    const typed = { MV: "20,5", ML: "20,0", D: "21,5" }
    for (const c of CANALS) {
      await ltInput(dlg, c).fill(typed[c])
      await ltInput(dlg, c).press("Tab")
    }
    await dlg.getByRole("button", { name: "Ca(OH)₂", exact: true }).click()
    await unfinishedBox(dlg).click()
    await save(page, dlg)

    const [record] = await recordsOf(api, p.id)
    const saved = endoActOf(record, act.id)
    expect(saved?.isUnfinished, "« non terminé » must reach the server").toBe(true)
    const block = saved?.endo?.teeth?.find((t: any) => t.tooth === TOOTH)
    expect(block?.canals?.map((c: any) => [c.name, c.workingLengthMm, c.state])).toEqual([
      ["MV", 20.5, "EnCours"],
      ["ML", 20, "EnCours"],
      ["D", 21.5, "EnCours"],
    ])
    expect(saved.endo.session?.medication).toBe("HydroxydeDeCalcium")

    await gotoApp(page, `/patients/${p.id}?editRecord=${record.id}`, sharedContext)
    dlg = await ficheOpened(page)
    const atRest = dlg.getByRole("button", { name: `Modifier ${act.name}`, exact: true })
    if (await atRest.count()) await atRest.first().click()
    await expect(endoBlock(dlg)).toBeVisible()
    for (const c of CANALS) expect(num(await ltInput(dlg, c).inputValue()), `LT ${c} reopened`).toBe(num(typed[c]))
    await expect(dlg.getByRole("button", { name: "Ca(OH)₂", exact: true })).toHaveAttribute("aria-pressed", "true")
    await expect(unfinishedBox(dlg)).toHaveAttribute("aria-checked", "true")
    await page.keyboard.press("Escape")
  })

  test("FICHE-46 · a notes-only re-save leaves the endo record unchanged", async ({
    api,
    arrange,
    page,
    patient,
    sharedContext,
  }) => {
    const act = await endoAct(api)
    const p = await patient("EndoResave")
    const recordId = await arrangeOpenFiche(api, arrange, p.id, act)
    const before = endoActOf((await recordsOf(api, p.id)).find((r) => r.id === recordId), act.id)

    await gotoApp(page, `/patients/${p.id}?editRecord=${recordId}`, sharedContext)
    const dlg = await ficheOpened(page)
    const area = dlg.locator('textarea[placeholder="Saisir une note…"]')
    if (!(await area.filter({ visible: true }).count())) {
      const add = dlg.getByRole("button", { name: /^Ajouter une note$/ })
      if (!(await add.filter({ visible: true }).count())) await dlg.getByRole("button", { name: /Notes de séance/ }).first().click()
      if (!(await area.filter({ visible: true }).count())) await add.first().click()
    }
    await area.last().fill("Contrôle de la douleur")
    await save(page, dlg)

    const after = endoActOf((await recordsOf(api, p.id)).find((r) => r.id === recordId), act.id)
    expect(after.endo, "états, cônes, séance — all must survive a save that touched none of them").toEqual(before.endo)
    expect(after.isUnfinished).toBe(true)
  })

  test("FICHE-47/48 · the next séance is seeded, and an obturation charts « Traitement de canal »", async ({
    api,
    arrange,
    page,
    patient,
    sharedContext,
  }) => {
    const act = await endoAct(api)
    const p = await patient("EndoSeed")
    await arrangeOpenFiche(api, arrange, p.id, act)
    expect(await conditionsOn(api, p.id), "open canals chart nothing yet").not.toContain("TraitementDeCanal")

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const dlg = await ficheOpened(page)
    await pickAct(dlg, act.name)
    await dlg.locator(`[aria-label="Dent ${TOOTH}"]`).first().click()
    await expect(dlg.getByText(/Repris de la séance du/), "the canals come from the last séance").toBeVisible({
      timeout: 20_000,
    })
    expect(num(await ltInput(dlg, "MV").inputValue())).toBe(20.5)

    await unfinishedBox(dlg).click()
    for (const c of CANALS) await expect(canalState(dlg, c)).toHaveText("En cours")
    await dlg.getByRole("button", { name: "Condensation latérale", exact: true }).click()
    for (const c of CANALS) await expect(canalState(dlg, c), "an obturation fills every open canal").toHaveText("Bouché")
    await unfinishedBox(dlg).click()
    for (const c of CANALS) await expect(canalState(dlg, c)).toHaveText("Bouché")
    await save(page, dlg)

    const latest = (await recordsOf(api, p.id)).find((r) =>
      endoActOf(r, act.id)?.endo?.session?.obturation === "CondensationLaterale",
    )
    const saved = endoActOf(latest, act.id)
    expect(saved.endo.teeth[0].canals.map((c: any) => c.state)).toEqual(["Bouche", "Bouche", "Bouche"])
    expect(await conditionsOn(api, p.id), "every canal bouché → 36 is « Traitement de canal »").toContain(
      "TraitementDeCanal",
    )
  })

  test("FICHE-49 · open canals: no « Traitement de canal », and the chart draws it as under way", async ({
    api,
    arrange,
    page,
    patient,
    sharedContext,
  }) => {
    const act = await endoAct(api)
    const p = await patient("EndoChart")
    await arrangeOpenFiche(api, arrange, p.id, act)
    expect(await conditionsOn(api, p.id)).not.toContain("TraitementDeCanal")

    await gotoApp(page, `/patients/${p.id}`, sharedContext)
    const view = (name: string) =>
      page.locator('[aria-label="Dessin de l\'odontogramme"]').getByRole("button", { name, exact: true })
    const cell = () => page.locator(`[aria-label^="Dent ${TOOTH} —"]:visible`).first()

    try {
      await view("Cases").click()
      await expect(cell()).toBeVisible({ timeout: 30_000 })
      const ring = await cell().evaluate((el) => {
        let n: Element | null = el
        for (let i = 0; i < 4 && n; i++, n = n.parentElement) if (n.classList.contains("outline-dashed")) return true
        return !!el.querySelector(".outline-dashed")
      })
      expect(ring, "Cases: a dashed ring while the canals are open").toBe(true)

      await view("Symboles").click()
      await expect(cell().locator(ENDO_DASH).first(), "Symboles: dashed canals while open").toBeAttached()
    } finally {
      await view("Cases").click()
    }
  })
})
