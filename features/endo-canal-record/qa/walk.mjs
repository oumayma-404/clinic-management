// QA walk — features/endo-canal-record/qa/plan.md. One launch, every scenario; fixes nothing.
// Run: QA_SCRATCH=<dir holding node_modules/playwright-core> QA_PASSWORD=<dev QA password> node walk.mjs
import { pathToFileURL, fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const SCRATCH = process.env.QA_SCRATCH
const pw = await import(pathToFileURL(path.join(SCRATCH, 'node_modules/playwright-core/index.js')).href)
const chromium = pw.chromium ?? pw.default.chromium

const WEB = process.env.QA_WEB ?? 'http://localhost:3093'
const API = process.env.QA_API ?? 'http://localhost:5093/api'
const DB = process.env.QA_DB ?? 'clinic_endo_qa'
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shots')
fs.mkdirSync(SHOTS, { recursive: true })
const DOCTOR = { email: 'qa.doctor@ibnkhaldoun.test', password: process.env.QA_PASSWORD }
if (!DOCTOR.password) throw new Error('set QA_PASSWORD (the dev QA account password)')
const LEGACY = { patient: '6c4ecf4b-d665-4960-a495-aa5bb8481fb3', record: '95b6140c-fd7f-4a43-ab65-9e8d18a85001' }
const ENDO_ACT = 'Traitement de canal (dévitalisation)'
const LT_LINE = /MV 20,5 · ML 20,0 · D 21,5 mm/

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }
const check = (id, cond, m, d = '') => (cond ? ok(id, m) : bad(id, m, d))
const settle = (ms) => new Promise((r) => setTimeout(r, ms))

const sql = (q) => execFileSync('docker', ['exec', 'clinic-postgres', 'psql', '-U', 'clinic_user', '-d', DB, '-tAc', q], { encoding: 'utf8' }).trim()

// Tunisian « today » as the app prints it, and the control month six months on.
const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const TODAY = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const ctl = new Date(now.getFullYear(), now.getMonth() + 6, 1)
const CONTROL_MONTH = `${MONTHS[ctl.getMonth()]} ${ctl.getFullYear()}`

const state = {}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR' })
const page = await ctx.newPage()
page.on('pageerror', (e) => console.log('  [pageerror]', e.message.slice(0, 160)))

const dialog = (p = page) => p.locator('[role="dialog"]:visible').last()
const shot = async (name, target = page) => { try { await page.bringToFront(); await target.screenshot({ path: path.join(SHOTS, `${name}.png`), timeout: 15000 }) } catch (e) { console.log(`  (shot ${name} failed: ${e.message.slice(0, 80)})`) } }

async function signIn() {
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' })
  await page.fill('input[type=email]', DOCTOR.email)
  await page.fill('input[type=password]', DOCTOR.password)
  await page.click("button:has-text('Se connecter')")
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 })
}

async function openFiche(query, p = page, pid = state.pid) {
  await p.goto(`${WEB}/patients/${pid}?${query}`, { waitUntil: 'domcontentloaded' })
  const dlg = dialog(p)
  await dlg.getByRole('button', { name: /^Enregistrer la séance/ }).waitFor({ timeout: 60000 })
  await settle(800)
  return dlg
}

async function pickAct(dlg, name) {
  const search = dlg.locator('[aria-label="Rechercher un acte au catalogue"]:visible').first()
  await search.waitFor({ timeout: 15000 })
  await search.fill(name.slice(0, 18))
  await dlg.getByRole('option', { name: new RegExp(name.replace(/[()/]/g, '.')) }).first().click()
  await settle(400)
}

// A one-act fiche reopens already armed; a several-act one needs its card pressed.
async function armAct(dlg, name) {
  const atRest = dlg.getByRole('button', { name: `Modifier ${name}`, exact: true })
  if (await atRest.count()) { await atRest.first().click(); await settle(500) }
}
// Appends to the séance note, opening the section and its field only when they are not already open.
async function writeNote(dlg, text) {
  const area = dlg.locator('textarea[placeholder="Saisir une note…"]')
  const add = dlg.getByRole('button', { name: /^Ajouter une note$/ })
  if (!(await area.filter({ visible: true }).count()) && !(await add.filter({ visible: true }).count())) {
    await dlg.getByRole('button', { name: /Notes de séance/ }).first().click(); await settle(300)
  }
  if (!(await area.filter({ visible: true }).count())) { await add.first().click(); await settle(200) }
  const current = await area.last().inputValue()
  await area.last().fill(current ? `${current}\n${text}` : text)
}
const tapTooth = async (dlg, n) => { await dlg.locator(`[aria-label="Dent ${n}"]`).first().click(); await settle(300) }
const endoBlock = (dlg, tooth) => dlg.locator(`section[aria-label="Endodontie, dent ${tooth}"]`)
const ltInput = (dlg, tooth, canal) => dlg.locator(`[aria-label="Longueur de travail canal ${canal}, dent ${tooth}"]`)
const stateText = async (dlg, tooth, canal) => (await dlg.locator(`[aria-label="État du canal ${canal}, dent ${tooth}"]`).textContent())?.trim()
const unfinishedBox = (dlg) => dlg.getByRole('checkbox', { name: /À continuer une autre séance/ })
const num = (v) => Number(String(v).replace(',', '.'))

async function fillLt(dlg, tooth, canal, value) {
  const input = ltInput(dlg, tooth, canal)
  await input.fill(value)
  await input.press('Tab')
  await settle(150)
}

async function save(dlg, p = page) {
  await dlg.getByRole('button', { name: /^Enregistrer la séance/ }).click()
  try { await p.locator('[role="dialog"]:visible').first().waitFor({ state: 'hidden', timeout: 25000 }); return 'closed' }
  catch { return 'open' }
}

const latestRecord = () => sql(`select "Id" from "DentalRecords" where "PatientId"='${state.pid}' order by "CreatedAt" desc limit 1`)
const endoOf = (rec) => sql(`select coalesce("Endo",'NULL') from "DentalRecordActs" where "DentalRecordId"='${rec}' and "ProcedureName"='${ENDO_ACT}'`)
const statesOn = (tooth, cond, pid = state.pid) => Number(sql(`select count(*) from "ToothStates" where "PatientId"='${pid}' and "ToothNumber"=${tooth} and "Condition"=${cond}`))

async function cell(tooth) {
  const c = page.locator(`[aria-label^="Dent ${tooth} —"]:visible`).first()
  await c.waitFor({ timeout: 30000 })
  return c
}
const hasDashedRing = (c) => c.evaluate((el) => {
  let n = el
  for (let i = 0; i < 4 && n; i++, n = n.parentElement) if (n.classList?.contains('outline-dashed')) return true
  return !!el.querySelector('.outline-dashed')
})
const ENDO_DASH = 'path[stroke-dasharray="5 4"][stroke="var(--chart-mark-done)"]'
const hasDashedCanals = (c) => c.evaluate((el, sel) => !!el.querySelector(sel), ENDO_DASH)
async function tooltipOf(c) {
  await page.mouse.move(5, 5); await settle(200)
  await c.hover(); await settle(900)
  const t = page.locator('[role="tooltip"]').first()
  const txt = (await t.count()) ? (await t.textContent()) ?? '' : ''
  await page.mouse.move(5, 5); await settle(300)
  return txt
}
async function setView(name) {
  await page.locator('[aria-label="Dessin de l\'odontogramme"]').getByRole('button', { name, exact: true }).click()
  await settle(400)
}
const overflowX = (loc) => loc.evaluate((el) => el.scrollWidth - el.clientWidth)

async function run(id, fn) {
  try { await fn() } catch (e) {
    const lines = e.message.split('\n')
    const wait = lines.find((l) => /waiting for/.test(l)) ?? ''
    bad(id, 'threw', `${lines[0].slice(0, 120)} ${wait.trim().slice(0, 200)}`)
    await shot(`${id}-threw`)
  }
}

// ── setup ────────────────────────────────────────────────────────────────────────────────────────────
console.log(`QA walk — ${WEB} · DB ${DB} · today ${TODAY} · control ${CONTROL_MONTH}`)
await signIn()
const stamp = String(Date.now()).slice(-6)
state.lastName = `Endo ${stamp}`
const setup = await page.evaluate(async ({ api, lastName }) => {
  const t = await (await fetch('/bff/auth/token')).json()
  const h = { Authorization: `Bearer ${t.accessToken}`, 'Content-Type': 'application/json' }
  const pr = await fetch(`${api}/patients`, { method: 'POST', headers: h, body: JSON.stringify({ firstName: 'QA', lastName, dentition: 'Adult' }) })
  const patient = await pr.json()
  const id = patient.id ?? patient.value?.id
  const dr = await fetch(`${api}/patients/${id}/odontogram/conditions`, { method: 'POST', headers: h, body: JSON.stringify({ toothNumber: 36, condition: 'LesionPeriapicale' }) })
  return { status: pr.status, id, diag: dr.status }
}, { api: API, lastName: state.lastName })
state.pid = setup.id
console.log(`setup: patient ${setup.status} ${state.pid} · diagnosis ${setup.diag}`)
if (!state.pid) { console.log('SETUP FAILED — no patient'); await browser.close(); process.exit(1) }

// ── A1 + C1–C3: the first fiche, endo section, every width ────────────────────────────────────────────
let dlg
await run('A1', async () => {
  dlg = await openFiche('addRecord=1')
  await pickAct(dlg, ENDO_ACT)
  await tapTooth(dlg, 36)
  await endoBlock(dlg, 36).waitFor({ timeout: 20000 })
  const names = []
  for (const c of ['MV', 'ML', 'D']) names.push(`${c}:${await dlg.locator(`[role="group"][aria-label="Canal ${c}, dent 36"]`).count()}`)
  check('A1', names.join(',') === 'MV:1,ML:1,D:1', '« Dent 36 » carries canals MV · ML · D', names.join(','))
  const holders = await endoBlock(dlg, 36).locator('input[aria-label*="canal MV"]').evaluateAll((els) => els.map((e) => e.placeholder).filter(Boolean))
  check('A1', holders.length === 0, 'empty canal measurements show no example number (F-1)', JSON.stringify(holders))
  state.a1 = true
})

await run('C1-C2', async () => {
  if (!state.a1) return skip('C1-C2', 'A1 failed')
  for (const w of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width: w, height: 900 }); await settle(700)
    const d = dialog()
    const body = d.locator('[data-slot="dialog-body"]').first()
    const bodyOver = (await body.count()) ? await overflowX(body) : await overflowX(d)
    const docOver = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    const ltW = (await ltInput(d, 36, 'MV').boundingBox())?.width ?? 0
    const ltLabels = endoBlock(d, 36).getByText('LT (mm)', { exact: true })
    let visibleLabels = 0
    for (let i = 0; i < (await ltLabels.count()); i++) if (await ltLabels.nth(i).isVisible()) visibleLabels++
    const cardLabel = w <= 390 ? visibleLabels >= 3 : visibleLabels === 1
    const still = await endoBlock(d, 36).isVisible()
    const id = w <= 390 ? 'C1' : 'C2'
    console.log(`     ${w}px: body overflow ${bodyOver} · page overflow ${docOver} · LT field ${Math.round(ltW)}px · visible « LT (mm) » ${visibleLabels} · block kept ${still}`)
    check(id, bodyOver <= 1 && docOver <= 1 && ltW >= 40 && still, `${w}px: no sideways scroll, LT field ≥ 40 px, section survives the resize`, `body ${bodyOver} doc ${docOver} lt ${ltW}`)
    check(id, cardLabel, w <= 390 ? `${w}px: canal rows are cards (a « LT (mm) » label per canal)` : `${w}px: canal rows are a table (one « LT (mm) » header)`, `visible ${visibleLabels}`)
    await shot(`C-${w}-fiche-endo`, endoBlock(d, 36))
  }
  await page.setViewportSize({ width: 1536, height: 730 }); await settle(700)
  const btn = dialog().getByRole('button', { name: /^Enregistrer la séance/ })
  const bb = await btn.boundingBox()
  check('C3', !!bb && bb.y >= 0 && bb.y + bb.height <= 730, '1536×730: « Enregistrer la séance » on screen', JSON.stringify(bb))
  await shot('C3-1536x730')
  await page.setViewportSize({ width: 1440, height: 900 }); await settle(600)
})

// ── A2: type, save; A3/A4/D1a from the database ───────────────────────────────────────────────────────
await run('A2', async () => {
  if (!state.a1) return skip('A2', 'A1 failed')
  dlg = dialog()
  await fillLt(dlg, 36, 'MV', '20,5'); await fillLt(dlg, 36, 'ML', '20,0'); await fillLt(dlg, 36, 'D', '21,5')
  await dlg.getByRole('button', { name: 'Ca(OH)₂', exact: true }).click()
  await unfinishedBox(dlg).click()
  console.log(`     états before save: ${await stateText(dlg, 36, 'MV')} / ${await stateText(dlg, 36, 'ML')} / ${await stateText(dlg, 36, 'D')}`)
  await shot('A2-before-save', endoBlock(dlg, 36))
  const out = await save(dlg)
  check('A2', out === 'closed', 'first endo fiche saved (dialog closed)', out)
  state.rec1 = latestRecord()
})

await run('A3', async () => {
  if (!state.rec1) return skip('A3', 'no saved fiche')
  const raw = endoOf(state.rec1)
  console.log(`     Endo = ${raw.slice(0, 300)}`)
  const j = JSON.parse(raw)
  const t = j.teeth?.find((b) => b.tooth === 36)
  const lts = t?.canals?.map((c) => `${c.name}=${c.workingLengthMm}/${c.state}`).join(' ')
  check('A3', lts === 'MV=20.5/EnCours ML=20/EnCours D=21.5/EnCours' && j.session?.medication === 'HydroxydeDeCalcium',
    'stored camelCase, by name: LT 20.5/20/21.5, EnCours, HydroxydeDeCalcium', `${lts} · med ${j.session?.medication}`)
  state.endo1 = raw
})

await run('A4', async () => {
  if (!state.rec1) return skip('A4', 'no saved fiche')
  check('A4', statesOn(36, 4) === 0, 'no « Traitement de canal » state on 36 while canals are open', `count ${statesOn(36, 4)}`)
  check('D1', statesOn(36, 13) === 1, '« Lésion périapicale » on 36 kept while canals are open', `count ${statesOn(36, 13)}`)
})

// ── A2 read-back + B1 (notes only) ────────────────────────────────────────────────────────────────────
await run('A2b', async () => {
  if (!state.rec1) return skip('A2b', 'no saved fiche')
  dlg = await openFiche(`editRecord=${state.rec1}`)
  await armAct(dlg, ENDO_ACT)
  await endoBlock(dlg, 36).waitFor({ timeout: 15000 })
  const vals = []
  for (const c of ['MV', 'ML', 'D']) vals.push(num(await ltInput(dlg, 36, c).inputValue()))
  const med = await dlg.getByRole('button', { name: 'Ca(OH)₂', exact: true }).getAttribute('aria-pressed')
  const unf = await unfinishedBox(dlg).getAttribute('aria-checked')
  check('A2', vals.join('/') === '20.5/20/21.5' && med === 'true' && unf === 'true', 'reopened: LT 20,5/20,0/21,5, Ca(OH)₂ pressed, « à continuer » ticked', `${vals.join('/')} med=${med} unf=${unf}`)
  // B1: change only the notes
  await writeNote(dlg, 'Note QA B1')
  const out = await save(dlg)
  const after = endoOf(state.rec1)
  check('B1', out === 'closed' && after === state.endo1, 'notes-only re-save leaves the endo JSON byte-identical', out === 'closed' ? `${after.length} vs ${state.endo1.length} chars` : 'save did not close')
})

// ── A5: the chart while canals are open ──────────────────────────────────────────────────────────────
await run('A5', async () => {
  if (!state.rec1) return skip('A5', 'no saved fiche')
  await page.goto(`${WEB}/patients/${state.pid}`, { waitUntil: 'domcontentloaded' })
  let c = await cell(36); await settle(1200)
  await setView('Cases'); c = await cell(36)
  const ring = await hasDashedRing(c)
  const tip = await tooltipOf(c)
  console.log(`     Cases tooltip: ${tip.replace(/\s+/g, ' ').slice(0, 200)}`)
  check('A5', ring && /Traitement de canal · en cours/.test(tip) && LT_LINE.test(tip), 'Cases: dashed ring + « Traitement de canal · en cours » + LT line', `ring=${ring}`)
  await shot('A5-cases', c.locator('xpath=ancestor::*[4]'))
  await setView('Symboles'); c = await cell(36)
  const canals = await hasDashedCanals(c)
  const tip2 = await tooltipOf(c)
  const legend = await page.getByText('Traitement de canal en cours', { exact: true }).count()
  check('A5', canals && /en cours/.test(tip2) && legend > 0, 'Symboles: dashed canals + tooltip + legend entry', `canals=${canals} legend=${legend}`)
  await shot('A5-symbols')
})

// ── B3 + A6 + B6 + A7: second fiche, failed read, seed, obturation ───────────────────────────────────
await run('B3', async () => {
  if (!state.rec1) return skip('B3', 'no first fiche')
  dlg = await openFiche('addRecord=1')
  const fail = (u) => u.pathname.endsWith(`/patients/${state.pid}/dental-records`)
  await page.route(fail, (r) => (r.request().method() === 'GET' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"qa"}' }) : r.continue()))
  await pickAct(dlg, ENDO_ACT)
  await tapTooth(dlg, 36)
  const notice = dlg.getByText("Les séances précédentes n'ont pas pu être lues.")
  await notice.waitFor({ timeout: 20000 })
  const seeded = await dlg.getByText(/Repris de la séance du/).count()
  check('B3', seeded === 0, 'failed read: notice shown, no seeded « Repris de la séance »')
  await shot('B3-failed-read', dlg.locator('section[aria-label="Endodontie"]').first())
  await page.unroute(fail)
  await dlg.locator('section[aria-label="Endodontie"]').getByRole('button', { name: /Réessayer/ }).click()
  await dlg.getByText(`Repris de la séance du ${TODAY}`).waitFor({ timeout: 20000 })
  ok('B3', '« Réessayer » recovers the seed')
  state.seedOpen = true
})

await run('A6', async () => {
  if (!state.seedOpen) {
    dlg = await openFiche('addRecord=1'); await pickAct(dlg, ENDO_ACT); await tapTooth(dlg, 36)
    await dlg.getByText(/Repris de la séance du/).waitFor({ timeout: 20000 })
  }
  dlg = dialog()
  const vals = []
  for (const c of ['MV', 'ML', 'D']) vals.push(num(await ltInput(dlg, 36, c).inputValue()))
  check('A6', vals.join('/') === '20.5/20/21.5', `seeded from ${TODAY}: LT 20,5 / 20,0 / 21,5`, vals.join('/'))
  const s0 = [await stateText(dlg, 36, 'MV'), await stateText(dlg, 36, 'ML'), await stateText(dlg, 36, 'D')]
  await unfinishedBox(dlg).click(); await settle(300)
  const s1 = [await stateText(dlg, 36, 'MV'), await stateText(dlg, 36, 'ML'), await stateText(dlg, 36, 'D')]
  check('B6', s0.every((s) => s === 'Bouché') && s1.every((s) => s === 'En cours'), 'seeded états: « Bouché », then « En cours » once « à continuer » is ticked', `${s0} → ${s1}`)
  await dlg.getByRole('button', { name: 'Condensation latérale', exact: true }).click(); await settle(300)
  const s2 = [await stateText(dlg, 36, 'MV'), await stateText(dlg, 36, 'ML'), await stateText(dlg, 36, 'D')]
  await unfinishedBox(dlg).click(); await settle(300)
  const s3 = [await stateText(dlg, 36, 'MV'), await stateText(dlg, 36, 'ML'), await stateText(dlg, 36, 'D')]
  check('A7', s2.every((s) => s === 'Bouché') && s3.every((s) => s === 'Bouché'), 'obturation closes every open canal (and stays closed when unticked)', `${s2} → ${s3}`)
  await shot('A7-before-save', endoBlock(dlg, 36))
  const out = await save(dlg)
  state.rec2 = latestRecord()
  check('A7', out === 'closed' && statesOn(36, 4) >= 1, 'saved: 36 charts « Traitement de canal »', `out=${out} count=${statesOn(36, 4)}`)
  check('D1', statesOn(36, 13) === 0, '« Lésion périapicale » on 36 closed once the canals are bouchés', `count ${statesOn(36, 13)}`)
})

// ── A8–A11: the chart once bouché ─────────────────────────────────────────────────────────────────────
await run('A8', async () => {
  await page.goto(`${WEB}/patients/${state.pid}`, { waitUntil: 'domcontentloaded' })
  let c = await cell(36); await settle(1200)
  for (const v of ['Cases', 'Symboles']) {
    await setView(v); c = await cell(36)
    const tip = await tooltipOf(c)
    console.log(`     ${v} tooltip: ${tip.replace(/\s+/g, ' ').slice(0, 200)}`)
    check('A8', /Traitement de canal · bouché/.test(tip) && LT_LINE.test(tip), `${v}: « Traitement de canal · bouché » + LT line`)
    if (v === 'Cases') check('A8', !(await hasDashedRing(c)), 'Cases: no dashed « en cours » ring once bouché')
    else check('A8', !(await hasDashedCanals(c)), 'Symboles: no dashed canals once bouché')
  }
  await setView('Cases')
})

await run('A9', async () => {
  const c = await cell(36)
  await c.click()
  const d = dialog()
  await d.getByText('Dent 36').first().waitFor({ timeout: 15000 })
  const panel = d.locator('section[aria-label="Endodontie"]')
  await panel.waitFor({ timeout: 10000 })
  const text = (await panel.textContent()).replace(/\s+/g, ' ')
  console.log(`     panel: ${text.slice(0, 320)}`)
  const canals = await panel.locator('ul[aria-label="Canaux"] > li').count()
  const seances = await panel.locator('ul[aria-label="Séances"] > li').count()
  check('A9', text.includes(`Bouché le ${TODAY} · 2 séances`) && text.includes(`Radio de contrôle à 6 mois : ${CONTROL_MONTH}`) && canals === 3 && seances === 2,
    `« Bouché le ${TODAY} · 2 séances », 3 canals, 2 séances, control ${CONTROL_MONTH}`, `canals=${canals} séances=${seances}`)
  await shot('A9-dent-36', d)
  await page.setViewportSize({ width: 390, height: 844 }); await settle(700)
  const d2 = dialog()
  const over = await overflowX(d2)
  const cls = await d2.getByRole('link', { name: /Planifier/ }).getAttribute('class')
  check('C4', over <= 1 && /coarse:min-h-11/.test(cls ?? ''), '390px: « Dent 36 » sheet fits, « Planifier » grows on a coarse pointer', `overflow ${over}`)
  await shot('C4-dent-36-390', d2)
  await page.setViewportSize({ width: 1440, height: 900 }); await settle(600)
  state.a9 = true
})

await run('A10', async () => {
  if (!state.a9) return skip('A10', 'A9 failed')
  await dialog().getByRole('link', { name: /Planifier/ }).click()
  await page.waitForURL(/\/appointments/, { timeout: 30000 })
  const d = dialog()
  await d.waitFor({ timeout: 30000 }); await settle(1500)
  const text = (await d.textContent()).replace(/\s+/g, ' ')
  const named = text.includes(state.lastName) || (await d.locator(`input[value*="${state.lastName}"]`).count()) > 0
  check('A10', page.url().includes(`patientId=${state.pid}`) || named, '« Planifier » → booking dialog for this patient', `url=${page.url().slice(-60)} named=${named}`)
  check('A10', named, 'the booking dialog names the patient', text.slice(0, 160))
  await shot('A10-booking')
  await page.keyboard.press('Escape')
})

await run('A11', async () => {
  await page.goto(`${WEB}/patients/${state.pid}`, { waitUntil: 'domcontentloaded' })
  await cell(36); await settle(1000)
  await page.getByRole('tab', { name: 'Actes faits' }).click(); await settle(600)
  const c = page.locator('[aria-label^="Dent 36 —"][aria-label*="réalisé"]:visible').first()
  await c.click(); await settle(600)
  const pop = page.locator('[data-slot="popover-content"]:visible').first()
  const text = ((await pop.textContent()) ?? '').replace(/\s+/g, ' ')
  console.log(`     popover: ${text.slice(0, 200)}`)
  check('A11', LT_LINE.test(text), '« Actes faits » popover carries the LT line')
  await shot('A11-acts-popover')
  await page.keyboard.press('Escape')
})

// ── D3 / D4: both tabs × both drawings, ours and a legacy patient ─────────────────────────────────────
async function fourViews(id, pid, expectEndo) {
  await page.goto(`${WEB}/patients/${pid}`, { waitUntil: 'domcontentloaded' })
  await page.locator('[aria-label^="Dent 1"]:visible').first().waitFor({ timeout: 30000 }); await settle(1000)
  for (const tab of ['État dentaire', 'Actes faits']) {
    await page.getByRole('tab', { name: tab }).click(); await settle(400)
    for (const v of ['Cases', 'Symboles']) {
      await setView(v)
      const teeth = tab === 'État dentaire'
        ? await page.locator('[aria-label^="Dent "][aria-label*="—"]:visible').count()
        : await page.locator('[aria-label^="Dent "][aria-label*="réalisé"]:visible').count()
      const err = await page.getByText(/Erreur|n'a pas pu|introuvable/).count()
      const legend = await page.getByText('Traitement de canal en cours', { exact: true }).count()
      const dashedCanals = await page.locator(ENDO_DASH).count()
      const tag = `${tab} × ${v}`
      const floor = tab === 'État dentaire' ? 32 : 1
      if (expectEndo) check(id, teeth >= floor && err === 0, `${tag}: ${teeth} teeth drawn, no error`)
      else check(id, teeth >= floor && err === 0 && legend === 0 && dashedCanals === 0, `${tag}: drawn, no endo mark on a legacy patient`, `teeth=${teeth} err=${err} legend=${legend} dashed=${dashedCanals}`)
      await shot(`${id}-${tab === 'État dentaire' ? 'etat' : 'actes'}-${v.toLowerCase()}`)
    }
  }
  await page.getByRole('tab', { name: 'État dentaire' }).click()
  await setView('Cases')
}
await run('D3', () => fourViews('D3', state.pid, true))
await run('D4', () => fourViews('D4', LEGACY.patient, false))

// ── B2 + B4: refusal, then no canal listed ────────────────────────────────────────────────────────────
await run('B2', async () => {
  const before = Number(sql(`select count(*) from "DentalRecords" where "PatientId"='${state.pid}'`))
  dlg = await openFiche('addRecord=1')
  await pickAct(dlg, ENDO_ACT); await tapTooth(dlg, 46)
  await endoBlock(dlg, 46).waitFor({ timeout: 20000 })
  await fillLt(dlg, 46, 'MV', '45')
  await dlg.getByRole('button', { name: /^Enregistrer la séance/ }).click()
  await settle(4000)
  const open = await dialog().isVisible()
  const toast = (await page.locator('[data-sonner-toast]').allTextContents()).join(' | ')
  const banner = (await dialog().locator('[role="alert"]').allTextContents()).join(' | ')
  const value = await ltInput(dialog(), 46, 'MV').inputValue()
  const after = Number(sql(`select count(*) from "DentalRecords" where "PatientId"='${state.pid}'`))
  console.log(`     refusal: toast «${toast.slice(0, 160)}» banner «${banner.slice(0, 160)}»`)
  check('B2', open && num(value) === 45 && after === before && (toast + banner).length > 0, 'LT 45 refused in French, dialog open, input kept, nothing written', `open=${open} value=${value} records ${before}→${after}`)
  await shot('B2-refusal')
  state.b2 = open
})

await run('B4', async () => {
  if (!state.b2) return skip('B4', 'B2 dialog not open')
  dlg = dialog()
  for (const c of ['MV', 'ML', 'D']) { await dlg.getByRole('button', { name: `Retirer le canal ${c}, dent 46` }).click(); await settle(200) }
  await endoBlock(dlg, 46).getByText('Aucun canal pour cette dent.').waitFor({ timeout: 5000 })
  const out = await save(dlg)
  check('B4', out === 'closed' && statesOn(46, 4) === 1, 'no canal listed, not « à continuer » → 46 charts « Traitement de canal » (DEV-1)', `out=${out} count=${statesOn(46, 4)}`)
})

// ── D2 + D6 + D7: an ordinary fiche ───────────────────────────────────────────────────────────────────
await run('D7', async () => {
  dlg = await openFiche('addRecord=1')
  let reads = 0
  const onReq = (r) => { if (r.method() === 'GET' && new URL(r.url()).pathname.endsWith(`/patients/${state.pid}/dental-records`)) reads++ }
  page.on('request', onReq)
  await pickAct(dlg, 'Soin de carie / obturation'); await tapTooth(dlg, 25)
  await dlg.getByRole('button', { name: /Ajouter un autre acte/ }).click(); await settle(400)
  await pickAct(dlg, 'Détartrage'); await tapTooth(dlg, 11)
  await unfinishedBox(dlg).click()
  await settle(2000)
  page.off('request', onReq)
  const sections = await dlg.locator('section[aria-label="Endodontie"]').count()
  check('D7', reads === 0 && sections === 0, 'a fiche with no endo act reads no history and shows no endo section', `reads=${reads} sections=${sections}`)
  const out = await save(dlg)
  const rec = latestRecord()
  const rows = sql(`select "ProcedureName"||'|'||coalesce("Endo",'NULL')||'|'||"IsUnfinished" from "DentalRecordActs" where "DentalRecordId"='${rec}' order by "ProcedureName"`)
  console.log(`     acts: ${rows.replace(/\n/g, ' ; ')}`)
  check('D2', out === 'closed' && /Soin de carie \/ obturation\|NULL\|f/.test(rows) && statesOn(25, 2) >= 1, 'obturation on 25: Endo NULL, 25 charts « Obturation »', `out=${out}`)
  check('D6', /Détartrage\|NULL\|t/.test(rows), '« à continuer » on a non-endo act is stored')
})

// ── D5: bridge roles ─────────────────────────────────────────────────────────────────────────────────
await run('D5', async () => {
  const BRIDGE = 'Couronne / bridge (par élément)'
  dlg = await openFiche('addRecord=1')
  await pickAct(dlg, BRIDGE)
  for (const t of [14, 15, 16]) await tapTooth(dlg, t)
  await dlg.getByRole('button', { name: /^Détails/ }).first().click(); await settle(300)
  await dlg.getByRole('button', { name: `Corriger l'état résultant de ${BRIDGE}` }).click(); await settle(300)
  await dlg.locator(`[aria-label="État résultant de ${BRIDGE}"]`).click()
  await page.getByRole('option', { name: 'Bridge', exact: true }).click(); await settle(400)
  await dlg.getByRole('button', { name: 'Dent 15 : pontique' }).click(); await settle(200)
  const sections = await dlg.locator('section[aria-label="Endodontie"]').count()
  const out = await save(dlg)
  const row = sql(`select coalesce("PonticToothNumbers",'NULL')||'|'||coalesce("Endo",'NULL') from "DentalRecordActs" where "DentalRecordId"='${latestRecord()}'`)
  check('D5', out === 'closed' && sections === 0 && /^\[15\]\|NULL$/.test(row.replace(/\s/g, '')), 'bridge 14·15·16 with 15 pontique saved; no endo section; Endo NULL', `out=${out} sections=${sections} row=${row}`)
})

// ── D8: a legacy canal fiche re-saved unchanged ──────────────────────────────────────────────────────
await run('D8', async () => {
  const statesQ = `select string_agg("ToothNumber"||':'||"Condition"||':'||"Source", ',' order by "Id") from "ToothStates" where "PatientId"='${LEGACY.patient}'`
  const before = sql(statesQ)
  dlg = await openFiche(`editRecord=${LEGACY.record}`, page, LEGACY.patient)
  await armAct(dlg, ENDO_ACT)
  const offer = await dlg.getByRole('button', { name: 'Renseigner les canaux' }).count()
  const btn = dlg.getByRole('button', { name: /^Enregistrer la séance/ })
  if (await btn.isDisabled()) return skip('D8', `save disabled on the legacy fiche: ${(await dlg.locator('[role="alert"]').allTextContents()).join(' | ').slice(0, 160)}`)
  const out = await save(dlg)
  if (out !== 'closed') {
    const why = (await page.locator('[role="alertdialog"]:visible, [data-sonner-toast]').allTextContents()).join(' | ')
    return skip('D8', `legacy re-save did not complete (${why.slice(0, 160)})`)
  }
  const endo = sql(`select coalesce("Endo",'NULL') from "DentalRecordActs" where "DentalRecordId"='${LEGACY.record}'`)
  check('D8', endo === 'NULL' && sql(statesQ) === before, 'legacy canal fiche re-saved: Endo stays NULL, tooth states unchanged', `offer=${offer} endo=${endo}`)
})

// ── C5: two tabs, a stale version ────────────────────────────────────────────────────────────────────
await run('C5', async () => {
  if (!state.rec1) return skip('C5', 'no first fiche')
  const d1 = await openFiche(`editRecord=${state.rec1}`)
  const page2 = await ctx.newPage()
  const d2 = await openFiche(`editRecord=${state.rec1}`, page2)
  await writeNote(d2, 'Note QA C5')
  const out2 = await save(d2, page2)
  await page2.close()
  await page.bringToFront(); await settle(1500)
  await armAct(d1, ENDO_ACT)
  await fillLt(d1, 36, 'ML', '19,5')
  await d1.getByRole('button', { name: /^Enregistrer la séance/ }).click()
  let conflict = false
  try {
    await d1.getByRole('button', { name: /Recharger/ }).waitFor({ timeout: 8000 })
    conflict = true
    await d1.getByRole('button', { name: /Recharger/ }).click(); await settle(1500)
    const status = (await d1.locator('[role="status"]').allTextContents()).join(' | ')
    console.log(`     after « Recharger »: ${status.slice(0, 200)}`)
    await save(d1)
  } catch { /* no 409: the open fiche was reconciled live */ }
  await settle(1000)
  const j = JSON.parse(endoOf(state.rec1))
  const ml = j.teeth?.[0]?.canals?.find((c) => c.name === 'ML')?.workingLengthMm
  const notes = sql(`select "Notes" from "DentalRecords" where "Id"='${state.rec1}'`)
  console.log(`     tab 2 saved: ${out2} · 409 offered: ${conflict} · ML ${ml} · notes ${notes.slice(0, 120)}`)
  check('C5', out2 === 'closed' && ml === 19.5 && /Note QA C5/.test(notes), 'both edits kept: ML 19,5 (tab 1) and tab 2\'s note', `ml=${ml}`)
})

// ── B5: a tooth added to a saved endo act ────────────────────────────────────────────────────────────
await run('B5', async () => {
  if (!state.rec1) return skip('B5', 'no first fiche')
  dlg = await openFiche(`editRecord=${state.rec1}`)
  await armAct(dlg, ENDO_ACT)
  await tapTooth(dlg, 37)
  const offer = dlg.getByRole('button', { name: 'Renseigner les canaux' })
  await offer.waitFor({ timeout: 8000 })
  await offer.click(); await settle(400)
  const groups = []
  for (const c of ['MV', 'ML', 'D']) groups.push(await dlg.locator(`[role="group"][aria-label="Canal ${c}, dent 37"]`).count())
  check('B5', groups.join('') === '111', '« Renseigner les canaux » adds « Dent 37 » with MV · ML · D', groups.join(','))
  const own36 = await endoBlock(dlg, 36).getByText(/Repris de la séance/).count()
  check('B5', own36 === 0, '« Dent 36 » (this fiche\'s own values) carries no « Repris de la séance » line (F-2)', `count ${own36}`)
  await shot('B5-dent-37', dlg.locator('section[aria-label="Endodontie"]').first())
  await page.keyboard.press('Escape'); await settle(600)
  const confirm = page.locator('[role="alertdialog"]:visible')
  if (await confirm.count()) await confirm.getByRole('button').last().click()
  await settle(800)
  const teeth = sql(`select "ToothNumbers" from "DentalRecordActs" where "DentalRecordId"='${state.rec1}' and "ProcedureName"='${ENDO_ACT}'`)
  check('B5', /^\[36\]$/.test(teeth.replace(/\s/g, '')), 'discarded: the saved act still names 36 only', teeth)
})

await browser.close()
console.log('\n── summary ──')
console.log(`patient ${state.pid} · rec1 ${state.rec1} · rec2 ${state.rec2}`)
findings.length ? findings.forEach((f) => console.log(JSON.stringify(f))) : console.log('ALL CLEAR')
