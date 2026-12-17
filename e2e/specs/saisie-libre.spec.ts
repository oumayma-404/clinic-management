import { expect, mutatingOnly, test } from "../lib/fixtures"
import { gotoApp } from "../lib/goto"
import { mil } from "../lib/api"

/**
 * HP-23 · La saisie libre (`features/saisie-libre`): a séance recorded as a date, a note and what was cashed — no
 * act. It is a fiche de soins with `kind: "Libre"`, so it closes a visit, raises a note when money was taken and is
 * deleted with its money exactly as a fiche is.
 *
 * The rows whose body is composed in the browser (the amount, the « Pour » destination, the default « Aucun »
 * visit, « Compléter en fiche ») drive a page; the server-owned rules (delete, a 0 DT saisie) stay on the wire.
 */
test.describe("HP-23 · saisie libre @mutating @t0", () => {
  mutatingOnly()

  const minutesAgo = (m: number) => {
    const d = new Date(Date.now() - m * 60_000)
    d.setSeconds(0, 0)
    return d.toISOString()
  }
  const todayIso = () => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  }
  const body = (r: any) => r.body?.value ?? r.body
  const recordsOf = async (api: any, patientId: string) => {
    const r = await api.records(patientId)
    return (r.items ?? r) as any[]
  }
  const invoicesOf = async (api: any, patientId: string) =>
    ((await api.invoices(`?patientId=${patientId}&pageSize=50`)).items ?? []) as any[]
  const stillToClose = async (api: any, patientId: string, appointmentId: string) => {
    const r = await api.ok("GET", `/appointments/to-close?patientId=${patientId}&page=1&pageSize=50`)
    return ((r.visits?.items ?? []) as any[]).some((v) => v.appointmentId === appointmentId)
  }
  /** A visit that started an hour ago and is over — the shape « À clôturer » lists. */
  async function pastVisit(api: any, patientId: string) {
    const act = await api.singleSeanceAct()
    return api.createAppointment({
      patientId,
      appointmentDateTime: minutesAgo(90),
      durationMinutes: 30,
      procedures: [{ procedureTypeId: act.id, agreedCost: null }],
    })
  }
  const sheet = (page: any) => page.locator('[role="dialog"]').filter({ hasText: /Saisie libre|Modifier la saisie libre/ }).last()

  test("LIBRE-01 · « + Saisie libre » 80 DT espèces: one libre, a paid note, la caisse +80, nothing owed", async ({
    api,
    page,
    patient,
    sharedContext,
  }) => {
    const p = await patient("Libre01")
    await gotoApp(page, `/patients/${p.id}`, sharedContext)

    await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
    const d = sheet(page)
    await d.locator("#libre-note").fill("Acompte pour la couronne")
    await d.locator("#libre-amount").fill("80")
    await d.getByRole("button", { name: /^Enregistrer — 80,000/ }).click()
    await expect(d).toBeHidden()

    const records = await recordsOf(api, p.id)
    expect(records, "one saisie libre").toHaveLength(1)
    expect(records[0].kind).toBe("Libre")
    expect(mil(Number(records[0].cost)), "a libre's total is what was cashed").toBe(mil(80))
    expect(records[0].acts ?? []).toHaveLength(0)
    expect(records[0].appointmentId ?? null, "« Aucun » by default").toBeNull()

    const notes = await invoicesOf(api, p.id)
    expect(notes, "the money got its note").toHaveLength(1)
    expect(mil(Number(notes[0].amountCollected ?? 0))).toBe(mil(80))
    expect(JSON.stringify(notes[0]), "the typed note never reaches the paper").not.toContain("couronne")

    const ledger = await api.caisseLedger(todayIso(), todayIso())
    const mine = (ledger.movements as any[]).filter((m) => m.patientId === p.id && !m.isVoided)
    expect(mine.map((m) => mil(Number(m.amount)))).toEqual([mil(80)])

    const summary = await api.billingSummary(p.id)
    expect(mil(Number(summary.outstanding ?? summary.balance ?? 0)), "a libre never leaves a « Reste à payer »").toBe(0)

    // The band lists it with its money, newest first.
    const band = page.locator("section").filter({ has: page.getByRole("heading", { name: "Historique" }) }).first()
    await expect(band).toContainText("payé 80,000")
    await expect(band.getByRole("button", { name: /^Modifier la saisie libre du/ })).toBeVisible()
  })

  test("LIBRE-02 · « À clôturer » → « Saisie libre » closes the séance", async ({ api, page, patient, sharedContext }) => {
    const p = await patient("Libre02")
    const visit = await pastVisit(api, p.id)
    expect(await stillToClose(api, p.id, visit.id), "arranged: the séance is open").toBe(true)

    await gotoApp(page, `/a-cloturer`, sharedContext)
    const venu = page.getByRole("button", { name: `${p.name} est venu` })
    if (await venu.isVisible().catch(() => false)) await venu.click()
    await page.getByRole("button", { name: `Saisie libre pour la séance de ${p.name}` }).click()

    await expect(page, "the sheet opens on the list, which keeps its place").toHaveURL(/\/a-cloturer/)
    const d = sheet(page)
    await expect(d.locator("#libre-visit"), "the visit is fixed, not offered").not.toHaveText(/Aucun/)
    await d.locator("#libre-note").fill("Contrôle, rien à signaler")
    await d.getByRole("button", { name: /^Enregistrer$/ }).click()
    await expect(d).toBeHidden()

    const records = await recordsOf(api, p.id)
    expect(records.map((r) => [r.kind, r.appointmentId])).toEqual([["Libre", visit.id]])
    expect(await stillToClose(api, p.id, visit.id), "the line resolved as if a fiche were saved").toBe(false)
    expect((await api.invoices(`?patientId=${p.id}&pageSize=50`)).items, "nothing cashed, no note").toHaveLength(0)
  })

  test("LIBRE-03 · « Pour : devis » collects on the treatment and raises no note", async ({ api, page, patient, sharedContext }) => {
    const p = await patient("Libre03")
    const act = await api.protocolAct(2)
    const started = await api.startTreatment({ patientId: p.id, procedureTypeId: act.id, agreedTotal: 400, toothNumbers: [16], steps: null })
    expect(started.status, started.raw?.slice(0, 300)).toBe(200)
    const planId = body(started).id
    expect((await api.acceptPlan(planId, {})).status).toBe(200)
    const before = await api.plan(planId)

    await gotoApp(page, `/patients/${p.id}`, sharedContext)
    await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
    const d = sheet(page)
    await d.locator("#libre-amount").fill("150")
    await d.locator("#libre-target").click()
    await page.getByRole("option", { name: /reste 400,000/ }).click()
    await d.getByRole("button", { name: /^Enregistrer — 150,000/ }).click()
    await expect(d).toBeHidden()

    const after = await api.plan(planId)
    expect(mil(Number(after.amountPaid)) - mil(Number(before.amountPaid)), "the money went on the devis").toBe(mil(150))
    expect(await invoicesOf(api, p.id), "no note d'honoraires").toHaveLength(0)
    const records = await recordsOf(api, p.id)
    expect(records).toHaveLength(1)
    expect(mil(Number(records[0].amountPaid)), "never folded into « Payé »").toBe(0)
    expect(mil(Number(records[0].collectedOnTreatment ?? 0))).toBe(mil(150))
  })

  test("LIBRE-04 · today's visit is proposed, and « Aucun » keeps it in « À clôturer »", async ({ api, page, patient, sharedContext }) => {
    const p = await patient("Libre04")
    // Booked early TODAY whatever the hour: « 90 minutes ago » is yesterday for the first 90 minutes of a day.
    const act = await api.singleSeanceAct()
    const visit = await api.createAppointment({
      patientId: p.id,
      appointmentDateTime: new Date(`${todayIso()}T00:01:00`).toISOString(),
      durationMinutes: 1,
      procedures: [{ procedureTypeId: act.id, agreedCost: null }],
    })

    await gotoApp(page, `/patients/${p.id}`, sharedContext)
    await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
    const d = sheet(page)
    await expect(d.locator("#libre-visit"), "today's one visit is proposed").not.toHaveText(/Aucun/)
    await d.locator("#libre-visit").click()
    await page.getByRole("option", { name: "Aucun", exact: true }).click()
    await expect(d.locator("#libre-visit"), "« Aucun » is a real answer").toHaveText(/Aucun/)
    await d.locator("#libre-note").fill("Appel du patient")
    await d.getByRole("button", { name: /^Enregistrer$/ }).click()
    await expect(d).toBeHidden()

    const records = await recordsOf(api, p.id)
    expect(records.map((r) => r.appointmentId ?? null)).toEqual([null])
    expect(await stillToClose(api, p.id, visit.id), "the séance is still open").toBe(true)
  })

  test("LIBRE-05 · « Compléter en fiche » turns the same record into a fiche with acts", async ({ api, page, patient, sharedContext }) => {
    const p = await patient("Libre05")
    const act = await api.singleSeanceAct()
    const created = await api.createRecord(p.id, {
      kind: "Libre",
      noVisit: true,
      interventionDate: `${todayIso()}T00:00:00`,
      amountPaid: 0,
      isAdultTeeth: true,
      acts: [],
      notes: ["Douleur 36, à revoir"],
      importantNotes: [],
    })
    expect(created.status, created.raw?.slice(0, 300)).toBe(200)
    const libreId = body(created).id

    await gotoApp(page, `/patients/${p.id}`, sharedContext)
    await page.getByRole("button", { name: /^Modifier la saisie libre du/ }).first().click()
    await sheet(page).getByRole("button", { name: "Autres actions" }).click()
    await page.getByRole("menuitem", { name: /Compléter en fiche/ }).click()

    const fiche = page.locator('[role="dialog"]').filter({ hasText: /Actes de la séance/ }).last()
    await expect(fiche).toBeVisible()
    const search = fiche.getByPlaceholder(/Rechercher un acte/)
    if (!(await search.isVisible().catch(() => false))) {
      await fiche.getByRole("button", { name: /Ajouter (un autre )?acte/ }).click()
    }
    await fiche.getByPlaceholder(/Rechercher un acte/).fill(act.name)
    await fiche.getByPlaceholder(/Rechercher un acte/).press("Enter")
    await fiche.getByRole("button", { name: /^Enregistrer la séance|^Enregistrer$/ }).last().click()
    await expect(fiche).toBeHidden()

    const records = await recordsOf(api, p.id)
    expect(records, "the same row, not a second one").toHaveLength(1)
    expect(records[0].id).toBe(libreId)
    expect(records[0].kind).toBe("Fiche")
    expect((records[0].acts ?? []).map((a: any) => a.procedureTypeId)).toEqual([act.id])
  })

  test("LIBRE-05 · completing a BILLED libre corrects its note and carries the payment", async ({ api, patient }) => {
    const p = await patient("Libre05b")
    const act = await api.singleSeanceAct()
    const created = await api.createRecord(p.id, {
      kind: "Libre",
      noVisit: true,
      interventionDate: `${todayIso()}T00:00:00`,
      amountPaid: 50,
      paymentMethod: "Cash",
      isAdultTeeth: true,
      acts: [],
      notes: ["Acompte"],
      importantNotes: [],
    })
    expect(created.status, created.raw?.slice(0, 300)).toBe(200)
    const libre = body(created)
    const firstNote = (await invoicesOf(api, p.id))[0]

    const completion = {
      kind: "Fiche",
      interventionDate: `${todayIso()}T00:00:00`,
      amountPaid: 50,
      paymentMethod: "Cash",
      isAdultTeeth: true,
      acts: [{ procedureTypeId: act.id, procedureName: act.name, cost: Number(act.defaultCost), unitCost: Number(act.defaultCost), isPerTooth: false, toothNumbers: [] }],
      notes: ["Acompte"],
      importantNotes: [],
      version: libre.version,
    }
    const refused = await api.updateRecord(p.id, libre.id, completion)
    expect(refused.status, refused.raw?.slice(0, 400)).toBe(400)
    expect(body(refused)?.code ?? refused.body?.code, "a billed séance changes only through « Corriger la note »").toBe(
      "dental_record_acts_changed_after_billing",
    )

    const fresh = (await recordsOf(api, p.id))[0]
    const corrected = await api.updateRecord(p.id, libre.id, { ...completion, version: fresh.version, correctionReason: "Erreur de saisie" })
    expect(corrected.status, corrected.raw?.slice(0, 300)).toBe(200)

    const notes = await invoicesOf(api, p.id)
    const live = notes.filter((n) => n.status !== "Cancelled")
    expect(live, "one live note, the corrected one").toHaveLength(1)
    expect(mil(Number(live[0].amountCollected ?? 0)), "the 50 DT taken is carried, not re-asked").toBe(mil(50))
    expect(notes.find((n) => n.id === firstNote.id)?.status).toBe("Cancelled")
    expect((await recordsOf(api, p.id))[0].kind).toBe("Fiche")
  })

  test("LIBRE-06 · deleting a libre takes its money back: note cancelled, number kept", async ({ api, patient }) => {
    const p = await patient("Libre06")
    const created = await api.createRecord(p.id, {
      kind: "Libre",
      noVisit: true,
      interventionDate: `${todayIso()}T00:00:00`,
      amountPaid: 80,
      paymentMethod: "Cash",
      isAdultTeeth: true,
      acts: [],
      notes: ["Acompte"],
      importantNotes: [],
    })
    expect(created.status, created.raw?.slice(0, 300)).toBe(200)
    const note = (await invoicesOf(api, p.id))[0]
    expect(note?.number, "arranged: a numbered note").toBeTruthy()

    const del = await api.call("DELETE", `/patients/${p.id}/dental-records/${body(created).id}`)
    expect(del.status, del.raw?.slice(0, 300)).toBeLessThan(300)

    const after = await api.invoice(note.id)
    expect(after.status).toBe("Cancelled")
    expect(after.number, "the sequence loses no rank").toBe(note.number)
    const ledger = await api.caisseLedger(todayIso(), todayIso())
    const live = (ledger.movements as any[]).filter((m) => m.patientId === p.id && !m.isVoided)
    expect(live, "nothing of it is left in la caisse").toHaveLength(0)
  })

  test("LIBRE-07 · a 0 DT libre on a visit closes it and raises no note", async ({ api, patient }) => {
    const p = await patient("Libre07")
    const visit = await pastVisit(api, p.id)
    const created = await api.createRecord(p.id, {
      kind: "Libre",
      appointmentId: visit.id,
      interventionDate: `${todayIso()}T00:00:00`,
      amountPaid: 0,
      isAdultTeeth: true,
      acts: [],
      notes: ["Patient vu, rien fait"],
      importantNotes: [],
    })
    expect(created.status, created.raw?.slice(0, 300)).toBe(200)

    expect(await stillToClose(api, p.id, visit.id)).toBe(false)
    expect(await invoicesOf(api, p.id)).toHaveLength(0)
  })
})
