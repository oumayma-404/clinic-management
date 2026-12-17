import { expect, mutatingOnly, test } from "../lib/fixtures"
import { gotoApp } from "../lib/goto"
import { mil } from "../lib/api"

/**
 * HP-22 · « Remplir la fiche » (`features/fiche-from-text`). The server reads the text; which card takes the teeth,
 * which price stays and what « Annuler » restores are decided in the browser, so every row here drives a page.
 *
 * ⚠️ **The server's reading is the oracle, never a literal act.** The reader matches whatever this clinic's catalogue
 * holds, so a test asks it what the sentence means here and then checks the screen against that answer.
 */
test.describe("HP-22 · « Remplir la fiche » — browser @mutating @t0", () => {
  mutatingOnly()

  const SEANCE = "Détartrage, compo 36 MOD, Augmentin 1g 2 fois par jour pendant 6 jours"
  const NOTE_ONLY = "patient anxieux, revoir dans 2 semaines"

  const fiche = (page: any) => page.locator('[role="dialog"]').filter({ hasText: /Actes de la séance/ }).last()
  const box = (d: any) => d.getByLabel("Écrire ou dicter la séance")
  const undoButton = (d: any) => d.getByRole("button", { name: "Annuler le remplissage" })
  /** A named act's card, at rest or armed: its delete control is the one element both states carry. */
  const card = (d: any, name: string) => d.getByRole("button", { name: `Supprimer ${name}`, exact: true })
  /** Every card of the séance, blank ones included. */
  const cards = (d: any) => d.locator('button[title="Supprimer cet acte"]')
  const saveButton = (d: any) => d.getByRole("button", { name: /^(Enregistrer la séance|Terminer la séance)/ })
  const textValues = (d: any): Promise<string[]> =>
    d.locator("textarea").evaluateAll((els: HTMLTextAreaElement[]) => els.map((e) => e.value))
  const letters = (s: string | null | undefined) => new Set((s ?? "").toUpperCase().replace(/[^A-Z]/g, "").split(""))
  /** Text painted on the fiche, the box excluded: a controlled textarea's value is also its text content, and the
   *  words read stay under the box (« Votre texte »). */
  const shown = (d: any, text: RegExp) =>
    d.getByText(text).and(d.locator(":not(textarea)")).and(d.locator(":not([data-read-texts] *)"))
  /** The words a fill read, kept under the box. */
  const readTexts = (d: any) => d.getByRole("list", { name: "Votre texte" })
  /** « Votre texte (n) » is folded after a fill: unfold it once, inside the box, so « Annuler » stays offered. */
  async function openReadTexts(d: any) {
    const toggle = d.getByRole("button", { name: /^Votre texte \(\d+\)$/ })
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()
  }

  async function fill(d: any, text: string) {
    await box(d).fill(text)
    await d.getByRole("button", { name: "Remplir la fiche" }).click()
    await expect(undoButton(d).or(d.getByText(/Rien de nouveau/)), "the fill reports in the box").toBeVisible()
  }

  /** What the reader makes of `text` with this clinic's catalogue, each act carrying its catalogue name. */
  async function readingOf(api: any, patientId: string, text: string) {
    const read = await api.readFicheText(patientId, text)
    const catalogue = await api.procedureTypes(false)
    const acts = (read.acts as any[]).map((a) => ({ ...a, name: catalogue.find((p: any) => p.id === a.procedureTypeId)?.name }))
    expect(acts.every((a) => a.name), `every act read is in the catalogue: ${JSON.stringify(read.acts)}`).toBe(true)
    return { ...read, acts, catalogue }
  }

  async function savedRecords(api: any, patientId: string): Promise<any[]> {
    const records = await api.records(patientId)
    return (records.items ?? records) as any[]
  }

  /** The fiche's one obturation-like act on 36 in « SEANCE », and its Augmentin line, as the reader sees them. */
  async function seanceOracle(api: any, patientId: string) {
    const read = await readingOf(api, patientId, SEANCE)
    const onTooth36 = read.acts.find((a: any) => a.teeth.includes(36))
    expect(onTooth36, `no act on 36 read from « ${SEANCE} »: ${JSON.stringify(read.acts)}`).toBeTruthy()
    expect(letters(onTooth36.surfaces), "the reader keeps the faces M · O · D").toEqual(new Set(["M", "O", "D"]))
    const names = read.acts.map((a: any) => a.name)
    expect(new Set(names).size, `two read acts share a name, so « one card each » is ambiguous: ${names}`).toBe(names.length)
    expect(
      (read.medications as any[]).some((m) => /augmentin/i.test(m.name)),
      `Augmentin not read: ${JSON.stringify(read.medications)}`,
    ).toBe(true)
    return { read, onTooth36 }
  }

  test("FICHE-45 · the typed séance fills one card per act read, 36 with its faces, the ordonnance — and saves nothing", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirFiche")
    const { read, onTooth36 } = await seanceOracle(api, p.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await expect(box(d)).toBeVisible()
    await fill(d, SEANCE)

    await expect(box(d), "the box empties, so a second press cannot add the acts twice").toHaveValue("")
    for (const act of read.acts) await expect(card(d, act.name), `one card for « ${act.name} »`).toHaveCount(1)
    await expect(cards(d), "the blank card took the first act: no card left empty").toHaveCount(read.acts.length)

    // The act on 36 holds the tooth and the faces. Only the armed card shows its chips and « Détails ».
    const chip = d.getByRole("button", { name: `Retirer la dent 36 de ${onTooth36.name}` })
    if ((await chip.count()) === 0) await d.getByRole("button", { name: `Modifier ${onTooth36.name}` }).click()
    await expect(chip).toBeVisible()
    await expect(d.getByRole("button", { name: /^Détails/ }).filter({ hasText: /faces/ })).toContainText(
      `faces ${Array.from(letters(onTooth36.surfaces)).join(", ")}`,
    )

    await expect(shown(d, /Augmentin/i).first(), "« Prescription » opens on the read médicament").toBeVisible()
    expect(await savedRecords(api, p.id), "the fill saves nothing").toHaveLength(0)
  })

  test("FICHE-46 · the filled fiche saves like a hand-made one: both acts, 36 + MOD, an ordonnance naming Augmentin", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirSave")
    const { read, onTooth36 } = await seanceOracle(api, p.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, SEANCE)
    await expect(undoButton(d)).toBeVisible()
    await saveButton(d).click()

    await expect.poll(async () => (await savedRecords(api, p.id)).length, { timeout: 15_000 }).toBe(1)
    const saved = (await savedRecords(api, p.id))[0]
    for (const act of read.acts) {
      expect(saved.acts.some((a: any) => a.procedureTypeId === act.procedureTypeId), `« ${act.name} » saved`).toBe(true)
    }
    const savedOn36 = saved.acts.find((a: any) => a.procedureTypeId === onTooth36.procedureTypeId)
    expect(savedOn36.toothNumbers).toEqual([36])
    expect(letters(savedOn36.surfaces)).toEqual(new Set(["M", "O", "D"]))

    expect(saved.prescriptionDocumentId, "the séance emitted its ordonnance").toBeTruthy()
    const doc = await api.ok("GET", `/medical-documents/${saved.prescriptionDocumentId}`)
    const medications = (JSON.parse(doc.contentJson).medications ?? []) as any[]
    expect(medications.some((m) => /augmentin/i.test(m.name)), JSON.stringify(medications)).toBe(true)
  })

  test("FICHE-47 · « compo 36 » on a booked act at an agreed price fills THAT card, at THAT price", async ({
    api,
    arrange,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirRdv")
    const read = await readingOf(api, p.id, "compo 36")
    expect(read.acts, `« compo 36 » reads as one act: ${JSON.stringify(read.acts)}`).toHaveLength(1)
    const act = read.acts[0]
    const tarif = Number(read.catalogue.find((c: any) => c.id === act.procedureTypeId).defaultCost)
    const agreed = Math.max(5, Math.round(tarif * 0.75))
    expect(agreed, "the agreed price must differ from the tarif, or this proves nothing").not.toBe(tarif)

    const visit = await api.createAppointment({
      patientId: p.id,
      appointmentDateTime: arrange.slot(0, 11).toISOString(),
      durationMinutes: 30,
      procedures: [{ procedureTypeId: act.procedureTypeId, agreedCost: agreed }],
    })
    await gotoApp(page, `/patients/${p.id}?addRecord=1&appointmentId=${visit.id}`, sharedContext)
    const d = fiche(page)
    await expect(card(d, act.name), "the booked act is on the fiche").toHaveCount(1)

    await fill(d, "compo 36")
    await expect(undoButton(d)).toBeVisible()
    await expect(card(d, act.name), "the booked card took 36: a second card would bill twice").toHaveCount(1)
    await expect(cards(d)).toHaveCount(1)
    await saveButton(d).click()

    await expect.poll(async () => (await savedRecords(api, p.id)).length, { timeout: 15_000 }).toBe(1)
    const saved = (await savedRecords(api, p.id))[0].acts.filter((a: any) => a.procedureTypeId === act.procedureTypeId)
    expect(saved).toHaveLength(1)
    expect(saved[0].toothNumbers).toEqual([36])
    expect(mil(Number(saved[0].cost)), "the fill never re-prices a booked act").toBe(mil(agreed))
  })

  test("FICHE-48 · « Annuler » in the box puts the fiche back, and the text back in the box", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirAnnuler")
    const text = `${SEANCE}, ${NOTE_ONLY}`
    const read = await readingOf(api, p.id, text)
    expect(read.notes.length, `the sentence adds a note: ${JSON.stringify(read)}`).toBeGreaterThan(0)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, text)
    await expect(undoButton(d)).toBeVisible()
    await undoButton(d).click()

    await expect(d, "a press on « Annuler » never closes the fiche").toBeVisible()
    await expect(undoButton(d)).toHaveCount(0)
    for (const act of read.acts) await expect(card(d, act.name), `« ${act.name} » removed`).toHaveCount(0)
    await expect(cards(d), "back to the one blank card").toHaveCount(1)
    await expect(shown(d, /Augmentin/i), "no prescription line left").toHaveCount(0)
    expect((await textValues(d)).filter((v) => /anxieux/.test(v)), "no note left; the text is the box's alone").toEqual([text])
    await expect(box(d)).toHaveValue(text)
    expect(await savedRecords(api, p.id)).toHaveLength(0)
  })

  test("FICHE-49 · words that name no act go to « Notes de séance », verbatim", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirNotes")
    const read = await readingOf(api, p.id, NOTE_ONLY)
    expect(read.acts, `this sentence names no act: ${JSON.stringify(read.acts)}`).toHaveLength(0)
    const notes = [...read.notes, ...read.importantNotes] as string[]
    expect(notes.join(" "), "every word reaches the notes").toMatch(/anxieux.*2 semaines/)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, NOTE_ONLY)
    await expect(undoButton(d)).toBeVisible()

    const values = await textValues(d)
    for (const note of notes) expect(values, `« ${note} » is in the notes`).toContain(note)
    await expect(cards(d), "no act was made of it").toHaveCount(1)
    await expect(d.getByRole("button", { name: /^Supprimer l'acte \d+$/ }), "the one card is still blank").toHaveCount(1)
  })

  test("FICHE-50 · the act's own name on a devis séance completes THE carried card: no priced second card", async ({
    api,
    arrange,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirDevis")
    const act = await api.protocolAct(2)
    const started = await api.startTreatment({
      patientId: p.id,
      procedureTypeId: act.id,
      agreedTotal: Number(act.defaultCost) || 500,
      toothNumbers: [16],
      steps: null,
    })
    expect(started.status, `startTreatment: ${started.raw?.slice(0, 300)}`).toBe(200)
    const plan = started.body?.value ?? started.body
    const item = plan.items[0]
    // `treatmentPlanId` travels beside the item, or the booking is refused with the plan-link sentence.
    const link = { treatmentPlanId: plan.id, treatmentPlanItemId: item.id, treatmentPlanItemStepId: item.steps[0].id }
    const visit = await api.createAppointment({
      patientId: p.id,
      appointmentDateTime: arrange.slot(0, 10).toISOString(),
      durationMinutes: 60,
      ...link,
      procedures: [{ procedureTypeId: act.id, agreedCost: null, ...link }],
    })

    const text = `${act.name} 16 MO`
    const read = await readingOf(api, p.id, text)
    expect(
      read.acts.map((a: any) => a.procedureTypeId),
      `the reader finds the act by its own name: ${JSON.stringify(read.acts)}`,
    ).toContain(act.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1&appointmentId=${visit.id}`, sharedContext)
    const d = fiche(page)
    await expect(card(d, act.name)).toHaveCount(1)
    await fill(d, text)
    await expect(undoButton(d)).toBeVisible()

    await expect(card(d, act.name), "still one card for the treatment's act").toHaveCount(1)
    await expect(cards(d)).toHaveCount(1)
    await expect(d.getByText(/Inclus dans le traitement/)).toHaveCount(1)
    await expect(d.getByLabel(/Prix pour tout \(DT\)|Prix par dent \(DT\)/), "no price field appears").toHaveCount(0)
    await saveButton(d).click()

    await expect.poll(async () => (await savedRecords(api, p.id)).length, { timeout: 15_000 }).toBe(1)
    const saved = (await savedRecords(api, p.id))[0].acts.filter((a: any) => a.procedureTypeId === act.id)
    expect(saved, "one act for the treatment's séance").toHaveLength(1)
    expect(letters(saved[0].surfaces)).toEqual(new Set(["M", "O"]))
    expect(mil(Number(saved[0].cost)), "the treatment prices it: 0 on the fiche").toBe(0)
  })

  test("FICHE-51 · a hand edit after the fill withdraws « Annuler », and the edit stays", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirRetrait")
    const read = await readingOf(api, p.id, NOTE_ONLY)
    expect(read.notes.length, `the sentence adds a note: ${JSON.stringify(read)}`).toBeGreaterThan(0)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, NOTE_ONLY)
    await expect(undoButton(d)).toBeVisible()

    const note = d.getByPlaceholder("Saisir une note…").first()
    await expect(note).toHaveValue(read.notes[0])
    await note.click()
    await note.press("End")
    await note.pressSequentially(" ok")

    await expect(undoButton(d), "an undo now would revert the typed word too").toHaveCount(0)
    await expect(note).toHaveValue(`${read.notes[0]} ok`)
  })

  test("FICHE-61 · the words read stay under the box after the fill, and « Annuler » moves them back into it", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("RemplirTexte")
    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, SEANCE)
    await expect(undoButton(d)).toBeVisible()
    await expect(box(d), "the field empties").toHaveValue("")
    await openReadTexts(d)
    await expect(readTexts(d).getByRole("listitem"), "the words stay on screen").toHaveCount(1)
    await expect(readTexts(d)).toContainText(SEANCE)

    // Work elsewhere on the fiche ends « Annuler », never the words.
    await d.getByText("Actes de la séance").first().click()
    await expect(undoButton(d)).toHaveCount(0)
    await expect(readTexts(d)).toContainText(SEANCE)

    await fill(d, NOTE_ONLY)
    const items = readTexts(d).getByRole("listitem")
    await expect(items, "each fill keeps its own words, oldest first").toHaveCount(2)
    await expect(items.nth(0)).toContainText(SEANCE)
    await expect(items.nth(1)).toContainText(NOTE_ONLY)

    await undoButton(d).click()
    await expect(items, "the undone fill's words leave the list…").toHaveCount(1)
    await expect(items.nth(0)).toContainText(SEANCE)
    await expect(box(d), "…for the field").toHaveValue(NOTE_ONLY)
    expect(await savedRecords(api, p.id), "nothing is saved").toHaveLength(0)
  })
})
