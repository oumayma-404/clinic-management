import { expect, mutatingOnly, test } from "../lib/fixtures"
import { gotoApp } from "../lib/goto"
import { SPEECH_STUB } from "../lib/env"

/**
 * HP-22 · « Dicter » fills the fiche (`features/fiche-from-text`, Part 3). The dictation's draft reads through the
 * box's own fill, so the acts land on cards, « Annuler » gives the words to the box, and the save marks the
 * dictation used only while its words are on the fiche — all decided in `fiche-quick-entry.tsx`.
 *
 * ⚠️ **The recording is arranged over the API**: a driven Chrome has no microphone, and the recorder is not what
 * these rows test. The upload goes through the same door as « Dicter » (a WebM header is checked), the API's job
 * asks `e2e/speech-stub.mjs`, and the draft then appears on the fiche like any other.
 *
 * ⚠️ Skipped where no stub is configured (`CLINIC_SPEECH_STUB`): CI's e2e job starts one, a dev API has none.
 */
test.describe("HP-22 · « Remplir la fiche » — dictée @mutating @t0", () => {
  mutatingOnly()
  test.skip(!SPEECH_STUB, "no speech stub: start e2e/speech-stub.mjs, the API with Dictation__WorkerUrl, and set CLINIC_SPEECH_STUB")
  // The job runs on its own Hangfire queue, and a draft reaches an open fiche through its 10 s poll.
  test.setTimeout(120_000)

  const DICTATED = "Détartrage, compo 36 MOD. Augmentin 1g 2 fois par jour pendant 6 jours."
  const TYPED = "patient anxieux"
  /** A WebM header and nothing else: the door checks the signature, and the stub never listens. */
  const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(60).fill(0)])

  const fiche = (page: any) => page.locator('[role="dialog"]').filter({ hasText: /Actes de la séance/ }).last()
  const box = (d: any) => d.getByLabel("Écrire ou dicter la séance")
  const draft = (d: any) => d.getByText("Dictée transcrite")
  const fillFromDictation = (d: any) => d.getByRole("button", { name: "Remplir la fiche avec la dictée" })
  const fillFromBox = (d: any) => d.getByRole("button", { name: "Remplir la fiche", exact: true })
  const undoButton = (d: any) => d.getByRole("button", { name: "Annuler le remplissage" })
  const card = (d: any, name: string) => d.getByRole("button", { name: `Supprimer ${name}`, exact: true })
  const readTexts = (d: any) => d.getByRole("list", { name: "Votre texte" })
  /** « Votre texte (n) » is folded after a fill: unfold it once, inside the box, so « Annuler » stays offered. */
  async function openReadTexts(d: any) {
    const toggle = d.getByRole("button", { name: /^Votre texte \(\d+\)$/ })
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()
  }
  const saveButton = (d: any) => d.getByRole("button", { name: /^(Enregistrer la séance|Terminer la séance)/ })

  /** Every recording is answered with `answer`: `{ text }` writes it out, `{ status }` fails it. */
  async function stubAnswers(answer: { text: string } | { status: number }) {
    const reset = await fetch(`${SPEECH_STUB}/stub/transcript`, { method: "DELETE" })
    expect(reset.status, "the stub forgets the last test").toBe(204)
    const set = await fetch(`${SPEECH_STUB}/stub/transcript`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(answer),
    })
    expect(set.status, "the stub takes the answer").toBe(201)
  }
  const stubSays = (text: string) => stubAnswers({ text })

  /** Uploads a dictation and waits for its draft; returns the text the draft will send, and the reader's acts. */
  async function readyDictation(api: any, patientId: string) {
    const created = await api.uploadDictation(patientId, WEBM)
    let ready: any = null
    await expect
      .poll(
        async () => {
          ready = (await api.dictations(patientId)).find((d: any) => d.id === created.id)
          return ready?.status
        },
        { message: "the job turns the recording into a draft", timeout: 60_000, intervals: [1_000] },
      )
      .toBe("Ready")
    const text = (ready.lines as string[]).join("\n")
    const read = await api.readFicheText(patientId, text)
    const catalogue = await api.procedureTypes(false)
    const acts = (read.acts as any[]).map((a) => ({ ...a, name: catalogue.find((p: any) => p.id === a.procedureTypeId)?.name }))
    expect(acts.length, `the dictated text reads as acts here: ${JSON.stringify(read)}`).toBeGreaterThan(0)
    return { id: created.id as string, text, acts, catalogue }
  }

  const stillOffered = async (api: any, patientId: string, id: string) =>
    (await api.dictations(patientId)).some((d: any) => d.id === id)

  test("FICHE-56 · a dictated séance fills the fiche like typed text, primed with the cabinet's words, used on save", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("DicteeRemplir")
    await stubSays(DICTATED)
    const { id, text, acts, catalogue } = await readyDictation(api, p.id)

    // The worker heard the cabinet's own vocabulary, and nothing about the patient.
    const sent = (await (await fetch(`${SPEECH_STUB}/stub/requests`)).json()) as any[]
    expect(sent.length, "one transcription").toBeGreaterThan(0)
    const prompt = String(sent[sent.length - 1].prompt ?? "")
    expect(prompt.startsWith("Séance dentaire."), `the prompt leads with the register: ${prompt}`).toBe(true)
    expect(catalogue.some((a: any) => a.isActive !== false && prompt.includes(a.name)), `an act of this cabinet is in it: ${prompt}`).toBe(true)
    expect(prompt.length, "under Whisper's 224 tokens").toBeLessThanOrEqual(560)
    expect(prompt, "never the patient").not.toContain(p.lastName ?? "DicteeRemplir")

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await box(d).fill(TYPED)
    await expect(draft(d), "the draft is offered in the fiche").toBeVisible({ timeout: 30_000 })
    await fillFromDictation(d).click()

    await expect(undoButton(d), "the fill reports in the box").toBeVisible()
    for (const act of acts) await expect(card(d, act.name), `« ${act.name} » has its card`).toBeVisible()
    await expect(draft(d), "a read draft leaves").toHaveCount(0)
    await openReadTexts(d)
    await expect(readTexts(d), "its words stay on screen").toContainText(text)
    await expect(box(d), "what was typed in the box is untouched").toHaveValue(TYPED)
    expect(await stillOffered(api, p.id, id), "nothing is marked before the save").toBe(true)

    await box(d).fill("")
    await saveButton(d).click()
    await expect.poll(async () => {
      const records = await api.records(p.id)
      return (records.items ?? records).length
    }, { message: "the fiche is saved", timeout: 15_000 }).toBe(1)
    await expect.poll(() => stillOffered(api, p.id, id), { message: "the save marks the dictation used", timeout: 15_000 }).toBe(false)
  })

  test("FICHE-57 · « Annuler » gives the dictated words to the box, after what was typed; the box's fill then uses the dictation", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("DicteeAnnuler")
    await stubSays(DICTATED)
    const { id, text, acts } = await readyDictation(api, p.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await expect(draft(d)).toBeVisible({ timeout: 30_000 })
    await fillFromDictation(d).click()
    await expect(undoButton(d)).toBeVisible()

    // Typing in the box keeps « Annuler »: the box is the step's own place.
    await box(d).fill(TYPED)
    await undoButton(d).click()
    for (const act of acts) await expect(card(d, act.name), `« ${act.name} » removed`).toHaveCount(0)
    await expect(box(d), "the dictated words come back after the typed ones").toHaveValue(`${TYPED}\n${text}`)
    await expect(draft(d), "the words are the box's now, not a second draft").toHaveCount(0)

    await box(d).fill(text)
    await fillFromBox(d).click()
    await expect(undoButton(d)).toBeVisible()
    for (const act of acts) await expect(card(d, act.name)).toBeVisible()
    await saveButton(d).click()
    await expect.poll(() => stillOffered(api, p.id, id), { message: "the box's fill used the dictation", timeout: 15_000 }).toBe(false)
  })

  test("FICHE-58 · a fiche closed without saving offers the dictation again", async ({ api, page, patient, sharedContext }) => {
    const p = await patient("DicteeFermer")
    await stubSays(DICTATED)
    const { id, acts } = await readyDictation(api, p.id)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await expect(draft(d)).toBeVisible({ timeout: 30_000 })
    await fillFromDictation(d).click()
    await expect(card(d, acts[0].name)).toBeVisible()

    await page.keyboard.press("Escape")
    const confirm = page.getByRole("alertdialog", { name: /Abandonner les modifications/ })
    await expect(confirm, "the filled fiche asks before it is dropped").toBeVisible()
    await confirm.getByRole("button", { name: "Abandonner" }).click()
    await expect(d).toHaveCount(0)
    expect(await stillOffered(api, p.id, id), "a closed fiche marks nothing").toBe(true)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    await expect(draft(fiche(page)), "the draft is offered again").toBeVisible({ timeout: 30_000 })
  })

  test("FICHE-59 · a dictation the worker cannot write out can be removed from the fiche, and stays removed", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("DicteeRetirer")
    await stubAnswers({ status: 503 })
    const created = await api.uploadDictation(p.id, WEBM)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    const waiting = d.getByText(/transcription en cours/)
    await expect(waiting, "the waiting dictation is shown").toBeVisible({ timeout: 30_000 })
    await d.getByRole("button", { name: /^Retirer la dictée de/ }).click()
    await expect(waiting, "it leaves the fiche").toHaveCount(0)
    await expect.poll(() => stillOffered(api, p.id, created.id), { message: "the server no longer offers it", timeout: 15_000 }).toBe(false)

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    await expect(box(fiche(page)), "the fiche reopens").toBeVisible({ timeout: 30_000 })
    await expect(fiche(page).getByText(/transcription en cours/), "nothing comes back on reopening").toHaveCount(0)
  })

  test("FICHE-60 · « Dicter » while the worker does not answer says so and records nothing", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("DicteeHorsService")
    // Only this page is told the worker is down: the server's own probe stays up for the other tests.
    await page.route("**/dictations/availability", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ available: true, reachable: false, maxDurationSeconds: 180 }),
      }),
    )

    await gotoApp(page, `/patients/${p.id}?addRecord=1`, sharedContext)
    const d = fiche(page)
    await d.getByRole("button", { name: "Dicter" }).click()
    await expect(d.getByRole("alert").filter({ hasText: /Le service de dictée ne répond pas/ }), "the reason is stated").toBeVisible()
    await expect(d.getByText("Dictée en cours"), "nothing is recorded").toHaveCount(0)
    expect(await api.dictations(p.id), "nothing reached the server").toEqual([])
    await page.unroute("**/dictations/availability")
  })
})
