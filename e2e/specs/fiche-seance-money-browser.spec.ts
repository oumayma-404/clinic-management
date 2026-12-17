import { expect, mutatingOnly, test } from "../lib/fixtures"
import { gotoApp } from "../lib/goto"
import { mil } from "../lib/api"

/**
 * HP-22 · « Remplir la fiche » — séances and money (`features/fiche-from-text/blueprint-option1.md`). Which treatment
 * line a séance belongs to, which of its séances it is, and where « total » and « payé » land are decided in
 * `apply-fiche-reading.ts`, so every row here drives a page.
 *
 * ⚠️ **The server's reading is the oracle.** Each sentence is read first; a reader miss fails there, named, and is
 * never reported as a fill defect.
 */
test.describe("HP-22 · « Remplir la fiche » — séances et argent @mutating @t0", () => {
  mutatingOnly()

  const FIRST = "Première séance d'implant sur la 36"
  const SECOND = "Deuxième séance d'implant sur la 36"

  const fiche = (page: any) => page.locator('[role="dialog"]').filter({ hasText: /Actes de la séance/ }).last()
  const box = (d: any) => d.getByLabel("Écrire ou dicter la séance")
  const undoButton = (d: any) => d.getByRole("button", { name: "Annuler le remplissage" })
  const card = (d: any, name: string) => d.getByRole("button", { name: `Supprimer ${name}`, exact: true })
  const cards = (d: any) => d.locator('button[title="Supprimer cet acte"]')
  const saveButton = (d: any) => d.getByRole("button", { name: /^(Enregistrer la séance|Terminer la séance)/ })
  const result = (d: any) => d.getByRole("status").filter({ hasText: /Fiche remplie/ })
  const heldLines = (d: any) => d.locator('[role="status"] li')
  const linkedBand = (d: any) => d.getByRole("button", { name: /^Changer de traitement ou de séance — / })
  const unlinkedBand = (d: any) => d.getByRole("button", { name: "Choisir le traitement" })
  const textValues = (d: any): Promise<string[]> =>
    d.locator("textarea").evaluateAll((els: HTMLTextAreaElement[]) => els.map((e) => e.value))
  const amount = (s: string) => Number(s.replace(/[\s  ]/g, "").replace(",", "."))

  async function fill(d: any, text: string) {
    await box(d).fill(text)
    await d.getByRole("button", { name: "Remplir la fiche" }).click()
    await expect(undoButton(d).or(d.getByText(/Rien de nouveau/)), "the fill reports in the box").toBeVisible()
  }

  async function read(api: any, patientId: string, text: string) {
    return api.readFicheText(patientId, text)
  }

  /** The implant as the reader names it in this clinic, checked against « Première séance d'implant sur la 36 ». */
  async function implantAct(api: any, patientId: string) {
    const r = await read(api, patientId, FIRST)
    expect(r.acts, `« ${FIRST} » reads as one act: ${JSON.stringify(r.acts)}`).toHaveLength(1)
    const act = r.acts[0]
    expect(act.stepRank, `the reader says séance 1: ${JSON.stringify(act)}`).toBe(1)
    expect(act.teeth).toEqual([36])
    const catalogue = await api.procedureTypes(false)
    const proc = catalogue.find((p: any) => p.id === act.procedureTypeId)
    expect((proc?.defaultSteps ?? []).length, `${proc?.name} has a protocol`).toBeGreaterThan(1)
    return { act, proc, evidence: act.evidence as string }
  }

  /** A numbered devis on the implant for `teeth`, its line and its séances in protocol order. */
  async function implantDevis(api: any, patientId: string, proc: any, teeth: number[]) {
    const started = await api.startTreatment({
      patientId,
      procedureTypeId: proc.id,
      agreedTotal: Number(proc.defaultCost) || 1500,
      toothNumbers: teeth,
      steps: null,
    })
    expect(started.status, `startTreatment: ${started.raw?.slice(0, 300)}`).toBe(200)
    const planId = (started.body?.value ?? started.body).id
    const accepted = await api.acceptPlan(planId, {})
    expect(accepted.status, `accept: ${accepted.raw?.slice(0, 300)}`).toBe(200)
    const plan = await api.plan(planId)
    const item = plan.items[0]
    const steps = [...(item.steps ?? [])].sort((a: any, b: any) => a.sequenceNumber - b.sequenceNumber)
    expect(steps.length).toBeGreaterThan(1)
    return { planId, item, steps }
  }

  async function savedRecords(api: any, patientId: string): Promise<any[]> {
    const records = await api.records(patientId)
    return (records.items ?? records) as any[]
  }

  test("FICHE-62 · « première séance d'implant » links the treatment and records its FIRST séance, by name", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("SeanceUne")
    const { proc } = await implantAct(api, p.id)
    const devis = await implantDevis(api, p.id, proc, [36])

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, FIRST)

    await expect(result(d), "the result names the séance").toContainText(`séance « ${devis.steps[0].label} »`)
    await expect(heldLines(d), "nothing held").toHaveCount(0)
    await expect(linkedBand(d), "the fiche follows the treatment").toBeVisible()
    await expect(card(d, proc.name), "one card for the implant").toHaveCount(1)
    await expect(cards(d)).toHaveCount(1)
    await expect(d.getByText(/Inclus dans le traitement/), "the treatment prices it").toHaveCount(1)
    await saveButton(d).click()

    await expect.poll(async () => (await savedRecords(api, p.id)).length, { timeout: 15_000 }).toBe(1)
    const saved = (await savedRecords(api, p.id))[0]
    expect(saved.treatmentPlanItemId, "the fiche carries the implant line").toBe(devis.item.id)
    const steps = [...(await api.plan(devis.planId)).items[0].steps].sort(
      (a: any, b: any) => a.sequenceNumber - b.sequenceNumber,
    )
    expect(steps[0].linkedDentalRecordId, `séance 1 « ${steps[0].label} » is this fiche's`).toBe(saved.id)
    expect(steps[1].doneDate, "séance 2 is untouched").toBeFalsy()
  })

  test("FICHE-63 · « deuxième séance … total 300, payé 200 » on a treatment: séance 2, payé on the treatment, total kept as a note", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("SeanceDeux")
    const { proc } = await implantAct(api, p.id)
    const devis = await implantDevis(api, p.id, proc, [36])
    const text = `${SECOND}, total 300, payé 200`
    const r = await read(api, p.id, text)
    expect(r.acts[0]?.stepRank, JSON.stringify(r.acts)).toBe(2)
    expect(r.money?.total?.amount, JSON.stringify(r.money)).toBe(300)
    expect(r.money?.paid?.amount, JSON.stringify(r.money)).toBe(200)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, text)

    await expect(result(d)).toContainText(`séance « ${devis.steps[1].label} »`)
    await expect(result(d)).toContainText("encaissé sur le traitement 200,000 DT")
    await expect(d.locator("#collected-on-plan"), "payé goes to the treatment").toHaveValue("200,000")
    const paid = d.locator("#paid")
    if ((await paid.count()) > 0) await expect(paid, "« Payé » stays empty").toHaveValue("")
    await expect(heldLines(d)).toHaveCount(1)
    await expect(heldLines(d).first()).toContainText(r.money.total.evidence)
    await expect(heldLines(d).first()).toContainText("les actes sont payés sur le traitement, gardé en note")
    expect((await textValues(d)).some((v) => v.includes(r.money.total.evidence)), "« total » kept in the notes").toBe(true)
    expect(await savedRecords(api, p.id), "nothing saved").toHaveLength(0)
  })

  test("FICHE-64 · « Détartrage, total 120, payé 50 » with no treatment: Total 120, Payé 50, and both reach the save", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("TotalPaye")
    const text = "Détartrage, total 120, payé 50"
    const r = await read(api, p.id, text)
    expect(r.acts, JSON.stringify(r.acts)).toHaveLength(1)
    expect([r.money?.total?.amount, r.money?.paid?.amount], JSON.stringify(r.money)).toEqual([120, 50])
    const name = (await api.procedureTypes(false)).find((c: any) => c.id === r.acts[0].procedureTypeId).name

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, text)

    await expect(card(d, name)).toHaveCount(1)
    await expect(d.locator("#session-total"), "the séance total").toHaveValue("120,000")
    await expect(d.locator("#paid"), "payé").toHaveValue("50,000")
    await expect(result(d)).toContainText("total 120,000 DT")
    await expect(result(d)).toContainText("payé 50,000 DT")
    await expect(heldLines(d)).toHaveCount(0)
    await saveButton(d).click()

    await expect.poll(async () => (await savedRecords(api, p.id)).length, { timeout: 15_000 }).toBe(1)
    const saved = (await savedRecords(api, p.id))[0]
    expect(mil(Number(saved.acts[0].cost)), "the act carries the total").toBe(mil(120))
    expect(mil(Number(saved.amountPaid)), "the fiche carries the payé").toBe(mil(50))
  })

  test("FICHE-65 · a séance of a multi-séance act with no treatment adds NO act: it is held, the words kept in the notes", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("SansTraitement")
    const { proc, evidence } = await implantAct(api, p.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, FIRST)

    await expect(card(d, proc.name), "the fiche cannot start a treatment").toHaveCount(0)
    await expect(cards(d)).toHaveCount(1)
    await expect(heldLines(d)).toHaveCount(1)
    await expect(heldLines(d).first()).toContainText("aucun traitement en cours pour cet acte, gardé en note")
    expect((await textValues(d)).some((v) => v.includes(evidence)), `« ${evidence} » is in the notes`).toBe(true)
  })

  test("FICHE-66 · « payé » above the séance total is held, never put in « Payé »", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("PayeTrop")
    const text = "Détartrage, payé 500"
    const r = await read(api, p.id, text)
    expect(r.money?.paid?.amount, JSON.stringify(r.money)).toBe(500)
    const proc = (await api.procedureTypes(false)).find((c: any) => c.id === r.acts[0]?.procedureTypeId)
    expect(Number(proc?.defaultCost), "the tarif is below 500, or this proves nothing").toBeLessThan(500)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, text)

    await expect(card(d, proc.name)).toHaveCount(1)
    await expect(d.locator("#paid")).toHaveValue("")
    await expect(heldLines(d)).toHaveCount(1)
    await expect(heldLines(d).first()).toContainText("plus que le total de la séance")
    expect((await textValues(d)).some((v) => v.includes(r.money.paid.evidence))).toBe(true)
  })

  test("FICHE-67 · two implant treatments: no tooth is held, « sur la 46 » picks the 46 line", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("DeuxImplants")
    const { proc } = await implantAct(api, p.id)
    await implantDevis(api, p.id, proc, [36])
    const on46 = await implantDevis(api, p.id, proc, [46])

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    if ((await linkedBand(d).count()) > 0) {
      test.info().annotations.push({ type: "skip-part", description: "the fiche opened linked: no ambiguity to test" })
    } else {
      await fill(d, "Deuxième séance d'implant")
      await expect(heldLines(d).first()).toContainText("plusieurs traitements en cours, choisissez-le sur la fiche")
      await expect(unlinkedBand(d), "the band is left alone").toBeVisible()
      await undoButton(d).click()
    }

    await fill(d, "Deuxième séance d'implant sur la 46")
    await expect(result(d)).toContainText(`séance « ${on46.steps[1].label} »`)
    await expect(linkedBand(d)).toHaveAccessibleName(/46/)
    await saveButton(d).click()

    await expect.poll(async () => (await savedRecords(api, p.id)).length, { timeout: 15_000 }).toBe(1)
    expect((await savedRecords(api, p.id))[0].treatmentPlanItemId, "the 46 line").toBe(on46.item.id)
  })

  test("FICHE-68 · a visit booked on séance 1: « deuxième séance » is held, « première séance » is taken", async ({
    api,
    arrange,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("SeanceFixee")
    const { proc } = await implantAct(api, p.id)
    const devis = await implantDevis(api, p.id, proc, [36])
    const link = { treatmentPlanId: devis.planId, treatmentPlanItemId: devis.item.id, treatmentPlanItemStepId: devis.steps[0].id }
    const visit = await api.createAppointment({
      patientId: p.id,
      appointmentDateTime: arrange.slot(0, 10).toISOString(),
      durationMinutes: 45,
      ...link,
      procedures: [{ procedureTypeId: proc.id, agreedCost: null, ...link }],
    })

    await gotoApp(page, `/patients/${p.id}?addRecord=1&appointmentId=${visit.id}`, sharedContext)
    const d = fiche(page)
    await expect(card(d, proc.name)).toHaveCount(1)
    await fill(d, SECOND)
    await expect(heldLines(d).first()).toContainText(`cette séance est prévue pour « ${devis.steps[0].label} »`)
    await expect(card(d, proc.name), "still the booked card alone").toHaveCount(1)
    await expect(cards(d)).toHaveCount(1)

    await undoButton(d).click()
    await fill(d, FIRST)
    await expect(heldLines(d)).toHaveCount(0)
    await expect(result(d)).toContainText(`séance « ${devis.steps[0].label} »`)
    await expect(cards(d)).toHaveCount(1)
  })

  test("FICHE-69 · « Annuler » puts the band, « Encaissé sur le traitement » and the acts back", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("AnnulerSeance")
    const { proc } = await implantAct(api, p.id)
    await implantDevis(api, p.id, proc, [36])
    const text = `${SECOND}, payé 200`

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await expect(box(d)).toBeVisible()
    const wasLinked = (await linkedBand(d).count()) > 0
    const collected = d.locator("#collected-on-plan")
    const collectedBefore = (await collected.count()) > 0 ? await collected.inputValue() : null

    await fill(d, text)
    await expect(collected).toHaveValue("200,000")
    await undoButton(d).click()

    await expect(wasLinked ? linkedBand(d) : unlinkedBand(d), "the band as it opened").toBeVisible()
    if (collectedBefore === null) await expect(collected).toHaveCount(0)
    else await expect(collected).toHaveValue(collectedBefore)
    await expect(card(d, proc.name)).toHaveCount(wasLinked ? 1 : 0)
    await expect(cards(d)).toHaveCount(1)
    await expect(box(d)).toHaveValue(text)
  })

  test("FICHE-70 · at 320 px the held line wraps inside the fiche", async ({ api, page, patient, sharedContext }) => {
    const p = await patient("Etroit")
    await implantAct(api, p.id)
    await page.setViewportSize({ width: 320, height: 700 })
    try {
      await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
      const d = fiche(page)
      await fill(d, FIRST)
      const line = heldLines(d).first()
      await expect(line).toBeVisible()
      const lineBox = await line.boundingBox()
      const dialogBox = await d.boundingBox()
      expect(lineBox!.x + lineBox!.width, "the line ends inside the fiche").toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1)
      const overflow = await d
        .locator('[data-slot="dialog-body"]')
        .first()
        .evaluate((el: HTMLElement) => el.scrollWidth - el.clientWidth)
      expect(overflow, "no sideways scroll in the fiche").toBeLessThanOrEqual(1)
      await line.scrollIntoViewIfNeeded()
      await page.screenshot({ path: "../features/fiche-from-text/qa/shots/FICHE-70-320.png" })
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 })
    }
  })

  test("FICHE-71 · the band by hand still works: link, « Remettre », « Sans traitement »", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("BandeMain")
    const { proc } = await implantAct(api, p.id)
    await implantDevis(api, p.id, proc, [36])

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await expect(box(d)).toBeVisible()
    if ((await linkedBand(d).count()) === 0) {
      await unlinkedBand(d).click()
      await page.getByRole("menuitemradio", { name: new RegExp(proc.name.replace(/[()/]/g, ".")) }).first().click()
    }
    await expect(card(d, proc.name), "linking puts the treatment's act").toHaveCount(1)
    await expect(d.getByText(/Inclus dans le traitement/)).toHaveCount(1)

    await card(d, proc.name).click()
    await expect(card(d, proc.name)).toHaveCount(0)
    await d.getByRole("button", { name: /^(Remettre|Ajouter) « / }).click()
    await expect(card(d, proc.name), "« Remettre » brings it back").toHaveCount(1)
    await expect(d.getByText(/Inclus dans le traitement/), "carried again").toHaveCount(1)

    await linkedBand(d).click()
    await page.getByRole("menuitemradio", { name: "Sans traitement" }).click()
    await expect(unlinkedBand(d)).toBeVisible()
    await expect(d.getByText(/Inclus dans le traitement/), "no act carried any more").toHaveCount(0)
  })

  test("FICHE-72 · « Aussi prévu » puts a deleted booked act back at its agreed price", async ({
    api,
    arrange,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("AussiPrevu")
    const act = await api.singleSeanceAct()
    const tarif = Number(act.defaultCost)
    const agreed = Math.max(5, Math.round(tarif * 0.75))
    expect(agreed).not.toBe(tarif)
    const visit = await api.createAppointment({
      patientId: p.id,
      appointmentDateTime: arrange.slot(0, 11).toISOString(),
      durationMinutes: 30,
      procedures: [{ procedureTypeId: act.id, agreedCost: agreed }],
    })

    await gotoApp(page, `/patients/${p.id}?addRecord=1&appointmentId=${visit.id}`, sharedContext)
    const d = fiche(page)
    await expect(card(d, act.name)).toHaveCount(1)
    await card(d, act.name).click()
    await expect(card(d, act.name)).toHaveCount(0)
    const chips = d.locator("p", { hasText: "Aussi prévu à ce rendez-vous" }).locator("xpath=..")
    await chips.getByRole("button", { name: new RegExp(act.name.replace(/[()/]/g, ".")) }).click()
    await expect(card(d, act.name)).toHaveCount(1)

    const price = d.getByLabel(/Prix pour tout \(DT\)|Prix par dent \(DT\)/)
    if ((await price.count()) === 0) await d.getByRole("button", { name: `Modifier ${act.name}` }).click()
    await expect(price).toBeVisible()
    expect(mil(amount(await price.inputValue())), "the agreed price, not the tarif").toBe(mil(agreed))
  })
})
