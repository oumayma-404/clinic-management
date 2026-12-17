import { expect, mutatingOnly, test } from "../lib/fixtures"
import { gotoApp } from "../lib/goto"
import { FICHE_AI_STUB } from "../lib/env"

/**
 * HP-22 · « Remplir la fiche » — the suggestions of the deployment's own model (`features/fiche-from-text`, Part 2).
 *
 * The API runs against `e2e/fiche-ai-stub.mjs`, which answers what each test tells it to. The server still re-reads
 * that answer and checks it against the doctor's words, so what reaches the page is the product's own suggestion;
 * what is decided here — nothing before « Ajouter », the note taken away, undo last-in first-out, a failure that says
 * nothing — lives in `fiche-quick-entry.tsx` alone.
 *
 * ⚠️ Skipped where no stub is configured (`CLINIC_FICHE_AI_STUB`): CI's e2e job starts one, a dev API has none.
 */
test.describe("HP-22 · « Remplir la fiche » — suggestions @mutating @t0", () => {
  mutatingOnly()
  test.skip(!FICHE_AI_STUB, "no fiche-ai stub: start e2e/fiche-ai-stub.mjs, the API with FicheAi__WorkerUrl, and set CLINIC_FICHE_AI_STUB")

  /** « Ogmentin » + a strength is left unread for the model to spell (`WrittenAsADrug`). */
  const MISSPELT = "Ogmentin 1g 2 fois par jour pendant 6 jours"
  const SPELT = "Augmentin 1g 2 fois par jour pendant 6 jours"

  const fiche = (page: any) => page.locator('[role="dialog"]').filter({ hasText: /Actes de la séance/ }).last()
  const box = (d: any) => d.getByLabel("Écrire ou dicter la séance")
  const suggestions = (d: any) => d.getByRole("region", { name: "Suggestions" })
  const addButton = (d: any) => suggestions(d).getByRole("button", { name: /^Ajouter / })
  const undoFill = (d: any) => d.getByRole("button", { name: "Annuler le remplissage" })
  const undoAdd = (d: any) => d.getByRole("button", { name: "Annuler l'ajout" })
  const textValues = (d: any): Promise<string[]> =>
    d.locator("textarea").evaluateAll((els: HTMLTextAreaElement[]) => els.map((e) => e.value))

  /** How many text nodes on the fiche match, the box and the suggestions excluded: what the fiche itself holds. */
  const onFiche = (d: any, pattern: RegExp): Promise<number> =>
    d.evaluate((root: HTMLElement, source: string) => {
      const re = new RegExp(source, "i")
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let count = 0
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement
        if (!el || el.closest('textarea, section[aria-label="Suggestions"]')) continue
        if (re.test(node.textContent ?? "")) count++
      }
      return count
    }, pattern.source)

  async function stub(answer: { match: string; text?: string; status?: number; delayMs?: number }) {
    const reset = await fetch(`${FICHE_AI_STUB}/stub/answers`, { method: "DELETE" })
    expect(reset.status, "the stub forgets the last test's answers").toBe(204)
    const set = await fetch(`${FICHE_AI_STUB}/stub/answers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(answer),
    })
    expect(set.status, "the stub takes the answer").toBe(201)
  }

  /** The reader leaves the misspelt line unread and the worker answers; the corrected line reads as Augmentin. */
  async function oracle(api: any, patientId: string) {
    const misspelt = await api.readFicheText(patientId, MISSPELT)
    expect(misspelt.aiAvailable, "the API sees its worker: start it with FicheAi__WorkerUrl=<the stub>").toBe(true)
    expect(misspelt.medications, `« ${MISSPELT} » is not read as a médicament`).toHaveLength(0)
    expect(misspelt.unread.join(" "), "the misspelt line is left for the model").toContain("Ogmentin")
    const spelt = await api.readFicheText(patientId, SPELT)
    expect(
      (spelt.medications as any[]).some((m) => /augmentin/i.test(m.name)),
      `« ${SPELT} » reads as Augmentin here: ${JSON.stringify(spelt.medications)}`,
    ).toBe(true)
    return misspelt
  }

  async function fill(d: any, text: string) {
    await box(d).fill(text)
    await d.getByRole("button", { name: "Remplir la fiche" }).click()
    await expect(undoFill(d), "the fill reports in the box").toBeVisible()
  }

  test("FICHE-52/53 · a suggestion reaches the fiche only through « Ajouter », takes its note, and undoes last-in first-out", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("SuggestionAjout")
    await stub({ match: "Ogmentin", text: SPELT })
    const read = await oracle(api, p.id)
    const answered = await api.ok("POST", `/patients/${p.id}/dental-records/suggest`, { fragments: read.unread, day: null })
    expect(answered.suggestions, `one suggestion: ${JSON.stringify(answered)}`).toHaveLength(1)
    expect(answered.suggestions[0].replacesSource, "it carries every word of the note").toBe(true)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, MISSPELT)

    // FICHE-52: offered, and nothing on the fiche yet but the doctor's own words in the notes.
    await expect(suggestions(d)).toContainText("1 suggestion", { timeout: 30_000 })
    await expect(suggestions(d)).toContainText(`d'après : « ${MISSPELT} »`)
    expect(await textValues(d), "the words are in the notes until « Ajouter »").toContain(MISSPELT)
    expect(await onFiche(d, /Augmentin/), "no médicament before « Ajouter »").toBe(0)

    await addButton(d).click()
    await expect(undoAdd(d)).toBeVisible()
    await expect(d.getByText("Suggestion ajoutée")).toBeVisible()
    await expect.poll(() => onFiche(d, /Augmentin/), { message: "« Prescription » holds the line" }).toBeGreaterThan(0)
    expect(await textValues(d), "the note the suggestion carries is taken away").not.toContain(MISSPELT)
    await expect(suggestions(d), "an added suggestion leaves the list").toHaveCount(0)
    const records = await api.records(p.id)
    expect(records.items ?? records, "still nothing saved").toHaveLength(0)

    // FICHE-53: the last step first — the suggestion goes, the fill stays and may be undone next.
    await undoAdd(d).click()
    await expect(undoFill(d), "the fill's « Annuler » is offered again").toBeVisible()
    await expect.poll(() => onFiche(d, /Augmentin/), { message: "the line is gone" }).toBe(0)
    expect(await textValues(d), "the note is back").toContain(MISSPELT)
    await expect(addButton(d), "the suggestion is offered again").toHaveCount(1)

    await undoFill(d).click()
    await expect(box(d)).toHaveValue(MISSPELT)
    expect((await textValues(d)).filter((v) => v === MISSPELT), "the words are the box's alone").toHaveLength(1)
    await expect(suggestions(d), "an undone fill withdraws its suggestions").toHaveCount(0)
  })

  test("FICHE-54 · a worker that fails says nothing: no row, no error, the fill stands", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("SuggestionPanne")
    await stub({ match: "Ogmentin", status: 500 })
    await oracle(api, p.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    const asked = page.waitForResponse((r: any) => r.url().includes("/dental-records/suggest"))
    await fill(d, MISSPELT)
    const answer = await asked
    expect(answer.status(), "a refusal with a code, never a 5xx").toBe(400)
    expect((await answer.json()).code).toBe("fiche_ai_failed")

    await expect(suggestions(d), "no row, no spinner left").toHaveCount(0)
    await expect(page.locator("[data-sonner-toast]"), "no toast").toHaveCount(0)
    await expect(undoFill(d), "the fill stands").toBeVisible()
    expect(await textValues(d), "the words stay in the notes").toContain(MISSPELT)
  })

  test("FICHE-55 · undoing a fill while its suggestions are coming drops them", async ({ api, page, patient, sharedContext }) => {
    const p = await patient("SuggestionRetrait")
    const delayMs = 4_000
    await stub({ match: "Ogmentin", text: SPELT, delayMs })
    await oracle(api, p.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await fill(d, MISSPELT)
    await expect(suggestions(d)).toContainText("Suggestions en préparation")

    const aborted = page.waitForEvent("requestfailed", (r: any) => r.url().includes("/dental-records/suggest"))
    await undoFill(d).click()
    await aborted
    await expect(box(d)).toHaveValue(MISSPELT)
    await expect(suggestions(d)).toHaveCount(0)

    // Past the moment the worker answers: an answer for words that are gone must not appear.
    await page.waitForTimeout(delayMs + 1_500)
    await expect(suggestions(d)).toHaveCount(0)
    expect(await onFiche(d, /Augmentin/)).toBe(0)
  })
})
