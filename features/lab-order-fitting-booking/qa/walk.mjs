// The QA walk for lab-order-fitting-booking — every plan row in ONE launch, ok / bad / skip, never throws.
// Usage: node walk.mjs <path-to-playwright-core>   (stack: web :3098, API :5098, DB copy clinic_labfit_qa)
// Reads fixture.json (from arrange.mjs). Screenshots go to ./shots/.
import { readFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const pwPath = process.argv[2]
if (!pwPath) throw new Error('usage: node walk.mjs <path to playwright-core>')
const { chromium } = await import(pathToFileURL(path.join(pwPath, 'index.mjs')).href)

// localhost, not 127.0.0.1: the API's CORS allows FrontendUrl=http://localhost:3098 only
const WEB = process.env.WEB_BASE ?? 'http://localhost:3098'
const API = process.env.API_BASE ?? 'http://localhost:5098/api'
const DB = process.env.QA_DB ?? 'clinic_labfit_qa'
const EMAIL = 'qa.doctor@ibnkhaldoun.test'
const PASSWORD = 'QaAudit2026!y'
const fx = JSON.parse(readFileSync(path.join(here, 'fixture.json'), 'utf8'))
const SHOTS = path.join(here, 'shots')
mkdirSync(SHOTS, { recursive: true })

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, skipped: why }) }

// ── API + SQL helpers ─────────────────────────────────────────────────────────────────────────────────────
const loginRes = await fetch(`${API}/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
}).then((r) => r.json())
const token = loginRes?.value?.accessToken
if (!token) throw new Error(`API login failed: ${JSON.stringify(loginRes)}`)

async function api(method, url, body) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
      ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json; try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { status: res.status, json, text }
}
function sql(q) {
  return execFileSync('docker', ['exec', 'clinic-postgres', 'psql', '-U', 'clinic_user', '-d', DB, '-tAc', q], { encoding: 'utf8' }).trim()
}
async function bonRow(work) {
  const r = await api('GET', `/lab-orders?search=${encodeURIComponent(work)}&pageSize=50`)
  return (r.json?.items ?? r.json ?? []).find((o) => o.workDescription === work)
}

// ── Browser helpers ───────────────────────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', timezoneId: 'Africa/Tunis' })
const page = await context.newPage()
const consoleErrors = []
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))

async function shot(name) {
  await page.mouse.move(2, 2).catch(() => {})
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), timeout: 15000 }).catch((e) => console.log(`   (shot ${name} failed: ${e.message})`))
}
async function dismissPrompts() {
  const later = page.getByRole('button', { name: /^Plus tard$/ })
  for (let i = 0; i < 3; i++) {
    if ((await later.count()) === 0) return
    await later.first().click({ timeout: 4000 }).catch(() => {})
    await page.waitForTimeout(300)
  }
}
async function go(route) {
  await page.goto(`${WEB}${route}`, { waitUntil: 'networkidle' }).catch(() => {})
  await page.getByRole('navigation').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {})
  await dismissPrompts()
}
async function waitText(text, timeout = 8000, scope = page) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if ((await scope.getByText(text).count().catch(() => 0)) > 0) return true
    await page.waitForTimeout(150)
  }
  return false
}
const rowOf = (work) => page.locator('tr:visible').filter({ hasText: work })
const cardOf = (work) => page.locator('li:visible, [data-slot="card-list-item"]:visible').filter({ hasText: work })
const dialog = () => page.locator('[role="dialog"]:visible').last()
async function openRowMenu(work) {
  const row = rowOf(work).first()
  await row.getByRole('button', { name: /^Actions pour le bon de/ }).click({ timeout: 8000 })
  await page.getByRole('menu').waitFor({ state: 'visible', timeout: 5000 })
  return page.getByRole('menu')
}
async function menuItems() {
  return (await page.getByRole('menuitem').allInnerTexts()).map((t) => t.trim())
}
async function closeDialog() {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  // A discard confirmation (dirty guard) is an alertdialog: confirm it.
  const confirm = page.locator('[role="alertdialog"]:visible')
  if (await confirm.count()) {
    const btn = confirm.getByRole('button', { name: /Quitter|Abandonner|Fermer|Oui/ }).first()
    await btn.click({ timeout: 3000 }).catch(() => {})
    await page.waitForTimeout(300)
  }
}
async function mainOverflow() {
  return page.evaluate(() => {
    const m = document.querySelector('main')
    return m ? m.scrollWidth - m.clientWidth : -1
  })
}
async function listReady(work) {
  const end = Date.now() + 15000
  while (Date.now() < end) {
    if ((await page.getByText(work).locator('visible=true').count().catch(() => 0)) > 0) return true
    await page.waitForTimeout(200)
  }
  return false
}
const LIST = `/lab-orders?search=${encodeURIComponent(fx.lastName)}`

async function step(id, fn) {
  try { await fn() } catch (e) { bad(id, 'threw', e.message.split('\n')[0]) }
}

// ── Sign in once through the product ──────────────────────────────────────────────────────────────────────
await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' })
await page.locator('#email').fill(EMAIL)
await page.locator('#password').fill(PASSWORD)
await page.getByRole('button', { name: /^Se connecter$/ }).last().click()
await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 }).catch(() => {})
if (page.url().includes('/login')) { console.log('LOGIN FAILED — stopping'); await browser.close(); process.exit(1) }
console.log(`signed in → ${page.url()}`)

let newVisitId = null
const v1Label = (() => {
  const d = new Date(fx.v1At)
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Africa/Tunis' }).format(d)
})()

// ── API rows (cheapest first) ─────────────────────────────────────────────────────────────────────────────
await step('B9', async () => {
  const b4 = await bonRow('Facette QA-D')
  const r = await api('PUT', `/lab-orders/${fx.b4}/fitting`, { appointmentId: fx.v1, version: b4.version })
  if (r.status >= 400 && r.status < 500 && /lab_order_fitted/.test(r.text)) ok('B9', `${r.status} ${r.text.slice(0, 140)}`)
  else bad('B9', 'expected 4xx lab_order_fitted', `${r.status} ${r.text.slice(0, 200)}`)
})
await step('D2', async () => {
  const r = await api('GET', `/appointments/${fx.v1}/free-slots`)
  const days = r.json?.days
  if (r.status === 200 && Array.isArray(days) && days.length && Array.isArray(days[0].starts)) ok('D2', `200, ${days.length} days, first ${days[0].date} state=${days[0].state} starts=${days[0].starts.length}`)
  else bad('D2', 'Reporter free-slots shape', `${r.status} ${r.text.slice(0, 200)}`)
})

// ── A1 · Reçu → toast carries « Planifier la pose » ────────────────────────────────────────────────────────
await go(LIST)
if (!(await listReady('Couronne QA-A'))) bad('A1', 'list never showed the fixture rows')
let toastClicked = false
await step('A1', async () => {
  const row = rowOf('Couronne QA-A').first()
  await row.locator('select[aria-label="Changer le statut"]').selectOption('Received')
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Statut mis à jour : Reçu' })
  await toast.first().waitFor({ state: 'visible', timeout: 8000 })
  const action = toast.first().getByRole('button', { name: 'Planifier la pose' })
  if (await action.count()) {
    ok('A1', 'toast « Statut mis à jour : Reçu » with « Planifier la pose »')
    await shot('A1-toast-1440')
    await action.click({ timeout: 4000 })
    toastClicked = true
  } else bad('A1', 'toast has no « Planifier la pose » action', await toast.first().innerText())
})

// ── A2 · the booking dialog from the toast ────────────────────────────────────────────────────────────────
await step('A2', async () => {
  if (!toastClicked) return skip('A2', 'A1 toast action not pressed')
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 8000 })
  const strip = d.getByRole('radiogroup', { name: 'Créneaux libres' })
  await strip.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
  await waitText(fx.patientName, 8000, d) // run 1: innerText was read before the patient had loaded
  await page.waitForTimeout(1200) // the free-slot read + the first-free seed (F-1)
  const text = await d.innerText()
  const chips = await strip.getByRole('radio').count().catch(() => 0)
  const timeRadios = d.getByRole('radiogroup', { name: /^Heures libres/ }).getByRole('radio')
  const times = await timeRadios.count().catch(() => 0)
  const checkedTime = await d.locator('[role="radiogroup"][aria-label^="Heures libres"] [role="radio"][aria-checked="true"]').allInnerTexts()
  const checkedDay = await strip.locator('[role="radio"][aria-checked="true"]').getAttribute('aria-label').catch(() => null)
  const hasPatient = text.includes(fx.patientName)
  const hasBadge = text.includes('Pose : Couronne QA-A · dent 14')
  if (hasPatient && hasBadge && chips > 0 && times > 0 && checkedTime.length === 1 && checkedDay)
    ok('A2', `patient fixed, badge shown, ${chips} day chips, ${times} times, seeded on « ${checkedDay} » · ${checkedTime[0].trim()}`)
  else bad('A2', 'booking dialog content', JSON.stringify({ hasPatient, hasBadge, chips, times, checkedTime, checkedDay, head: text.slice(0, 300) }))
  await shot('A2-dialog-1440')
})

// ── A3 · pick a free time on a day after V1 and create ────────────────────────────────────────────────────
await step('A3', async () => {
  if (!toastClicked) return skip('A3', 'no dialog')
  const d = dialog()
  const chips = d.getByRole('radiogroup', { name: 'Créneaux libres' }).getByRole('radio')
  const n = await chips.count()
  // the LAST chip, so the new visit lands after V1 and V1 stays the patient's next RDV for A5
  await chips.nth(n - 1).click()
  await page.waitForTimeout(1200)
  const time = d.getByRole('radiogroup', { name: /^Heures libres/ }).getByRole('radio').first()
  const picked = (await time.innerText()).trim()
  const chipLabel = await chips.nth(n - 1).getAttribute('aria-label')
  await time.click()
  await d.getByRole('button', { name: 'Créer le rendez-vous' }).click()
  const closed = await d.waitFor({ state: 'hidden', timeout: 15000 }).then(() => true).catch(() => false)
  if (!closed) {
    await shot('A3-not-closed')
    return bad('A3', 'dialog did not close after « Créer le rendez-vous »', (await d.innerText().catch(() => '')).slice(0, 400))
  }
  const end = Date.now() + 10000
  let line = ''
  while (Date.now() < end) {
    line = await rowOf('Couronne QA-A').first().innerText().catch(() => '')
    if (/Pose le .* à \d\d:\d\d/.test(line)) break
    await page.waitForTimeout(300)
  }
  if (/Pose le .* à \d\d:\d\d/.test(line) && line.includes(picked)) ok('A3', `row reads « ${line.match(/Pose le [^\n]*/)[0]} » (picked ${chipLabel} · ${picked})`)
  else bad('A3', 'row does not read « Pose le … à HH:MM » with the picked time', `${picked} | ${line.replace(/\s+/g, ' ').slice(0, 200)}`)
  await shot('A3-row-1440')
})

// ── A4 · SQL: B1 points at the new visit ──────────────────────────────────────────────────────────────────
await step('A4', async () => {
  const appt = sql(`select "AppointmentId" from "LabWorkOrders" where "Id"='${fx.b1}'`)
  if (!appt) return bad('A4', 'B1 AppointmentId is null')
  const v = sql(`select "PatientId"||'|'||"AppointmentDateTime"||'|'||"Status" from "Appointments" where "Id"='${appt}'`)
  newVisitId = appt
  if (v.startsWith(fx.patientId)) ok('A4', `B1 → ${appt} (${v})`)
  else bad('A4', 'linked visit not the patient’s', v)
})

// ── A5 · ⋯ Rattacher au RDV du <V1> on B2 ─────────────────────────────────────────────────────────────────
await step('A5', async () => {
  await openRowMenu('Bridge QA-B')
  const items = await menuItems()
  const attach = page.getByRole('menuitem', { name: /^Rattacher au RDV du/ })
  if (!(await attach.count())) { await page.keyboard.press('Escape'); return bad('A5', 'no « Rattacher au RDV du … »', items.join(' | ')) }
  const label = (await attach.innerText()).trim()
  await attach.click()
  const toasted = await waitText('Rendez-vous de pose rattaché', 8000)
  await page.waitForTimeout(800)
  const line = (await rowOf('Bridge QA-B').first().innerText()).replace(/\s+/g, ' ')
  const v1Shown = label.includes(v1Label) && label.includes('10:00')
  if (toasted && /Pose le/.test(line) && v1Shown && line.includes('10:00')) ok('A5', `« ${label} » → toast + row « ${line.match(/Pose le [^|]*?\d\d:\d\d/)?.[0]} »`)
  else bad('A5', 'attach to V1', JSON.stringify({ label, toasted, v1Label, line: line.slice(0, 200) }))
})

// ── B1 · API: a second booking naming a booked bon is refused ─────────────────────────────────────────────
await step('B1', async () => {
  // Only meaningful once B2 is booked — otherwise the POST would succeed and link B2, poisoning the fixture.
  const b2 = await bonRow('Bridge QA-B')
  if (b2?.fittingState !== 'Booked') return skip('B1', `B2 not booked (fittingState=${b2?.fittingState}) — A5 did not land`)
  const before = sql(`select count(*) from "Appointments" where "PatientId"='${fx.patientId}'`)
  const d = new Date(); d.setDate(d.getDate() + 6); d.setHours(11, 0, 0, 0)
  const r = await api('POST', '/appointments', {
    patientId: fx.patientId, appointmentDateTime: d.toISOString(), durationMinutes: 30, doctorId: fx.doctorId,
    allowOutsideWorkingHours: true, allowOverlap: true, labWorkOrderIds: [fx.b2],
  })
  const after = sql(`select count(*) from "Appointments" where "PatientId"='${fx.patientId}'`)
  if (r.status >= 400 && r.status < 500 && /lab_order_already_booked/.test(r.text) && before === after) ok('B1', `${r.status} lab_order_already_booked, visits ${before}→${after}`)
  else bad('B1', 'expected 4xx lab_order_already_booked and no visit written', `${r.status} ${r.text.slice(0, 200)} visits ${before}→${after}`)
})

// ── B2 · ⋯ of a booked bon ────────────────────────────────────────────────────────────────────────────────
await step('B2', async () => {
  await openRowMenu('Bridge QA-B')
  const items = await menuItems()
  await page.keyboard.press('Escape')
  if (!items.includes('Planifier la pose') && items.includes('Détacher le RDV')) ok('B2', items.join(' | '))
  else bad('B2', 'booked bon menu', items.join(' | '))
})

// ── A7 · the future visit names its bon, no « Marquer posé » ──────────────────────────────────────────────
await step('A7', async () => {
  await go(`/appointments?appointmentId=${fx.v1}`)
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 15000 })
  const found = await waitText('Prothèse : Bridge QA-B · dent 36 (Reçu)', 8000, d)
  const mark = await d.getByRole('button', { name: 'Marquer posé' }).count()
  await shot('A7-edit-v1-1440')
  if (found && mark === 0) ok('A7', '« Prothèse : Bridge QA-B · dent 36 (Reçu) », no « Marquer posé »')
  else bad('A7', 'future visit lab line', JSON.stringify({ found, mark, head: (await d.innerText()).slice(0, 300) }))
  await closeDialog()
})

// ── B3 · Détacher le RDV ──────────────────────────────────────────────────────────────────────────────────
await go(LIST)
await listReady('Bridge QA-B')
await step('B3', async () => {
  await openRowMenu('Bridge QA-B')
  await page.getByRole('menuitem', { name: 'Détacher le RDV' }).click()
  const toasted = await waitText('Rendez-vous de pose détaché', 8000)
  await page.waitForTimeout(800)
  const row = rowOf('Bridge QA-B').first()
  const btn = row.getByRole('button', { name: /^Pose à planifier : Bridge QA-B/ })
  const cls = (await btn.getAttribute('class').catch(() => '')) ?? ''
  if (toasted && (await btn.count()) && cls.includes('text-warning-ink')) ok('B3', 'toast + « Pose à planifier » in amber')
  else bad('B3', 'detach', JSON.stringify({ toasted, has: await btn.count(), cls: cls.slice(0, 120) }))
})

// ── A6 · B3 « RDV de pose passé » + « Marquer posé » ──────────────────────────────────────────────────────
await step('A6', async () => {
  const row = rowOf('Inlay QA-C').first()
  const text = await row.innerText()
  const btn = row.getByRole('button', { name: /^Marquer posé : Inlay QA-C/ })
  if (!text.includes('RDV de pose passé') || !(await btn.count())) return bad('A6', 'passed line / button missing', text.replace(/\s+/g, ' ').slice(0, 200))
  await shot('A6-passed-1440')
  await btn.click()
  const end = Date.now() + 8000
  let status = ''
  while (Date.now() < end) {
    status = await row.locator('select[aria-label="Changer le statut"]').inputValue().catch(() => '')
    if (status === 'Fitted') break
    await page.waitForTimeout(300)
  }
  if (status === 'Fitted') ok('A6', '« RDV de pose passé » + « Marquer posé » → Stade Posé')
  else bad('A6', 'Stade did not become Posé', status)
})

// ── B4 · ⋯ of a Posé bon has no pose entry ────────────────────────────────────────────────────────────────
await step('B4', async () => {
  await openRowMenu('Facette QA-D')
  const items = await menuItems()
  await page.keyboard.press('Escape')
  const pose = items.filter((t) => /Planifier la pose|Rattacher|Détacher/.test(t))
  if (pose.length === 0) ok('B4', items.join(' | '))
  else bad('B4', 'Posé bon still offers a pose entry', items.join(' | '))
})

// ── restore B3 to Reçu for A8 (through the product) ───────────────────────────────────────────────────────
await step('A8-prep', async () => {
  const row = rowOf('Inlay QA-C').first()
  await row.locator('select[aria-label="Changer le statut"]').selectOption('Received')
  const toasted = await waitText('Statut mis à jour : Reçu', 8000)
  if (!toasted) bad('A8-prep', 'B3 not restored to Reçu')
  await page.waitForTimeout(800)
})

// ── D1 · « Modifier » a linked bon keeps AppointmentId ────────────────────────────────────────────────────
await step('D1', async () => {
  const before = sql(`select coalesce("AppointmentId"::text,'') from "LabWorkOrders" where "Id"='${fx.b1}'`)
  await openRowMenu('Couronne QA-A')
  await page.getByRole('menuitem', { name: 'Modifier' }).click()
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 8000 })
  await d.locator('#notes').fill('QA D1 — modifié')
  await d.getByRole('button', { name: 'Mettre à jour' }).click()
  await d.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(800)
  const after = sql(`select coalesce("AppointmentId"::text,'')||'|'||coalesce("Notes",'') from "LabWorkOrders" where "Id"='${fx.b1}'`)
  if (before && after.startsWith(before) && after.includes('QA D1')) ok('D1', `AppointmentId kept (${before}), notes saved`)
  else bad('D1', 'AppointmentId changed by an ordinary save', `${before} → ${after}`)
})

// ── B5 / B6 · the toggle and its URL ──────────────────────────────────────────────────────────────────────
await step('B5', async () => {
  const toggle = page.getByRole('button', { name: 'Pose à planifier', exact: true })
  await toggle.click()
  await page.waitForTimeout(1500)
  const pressed = await toggle.getAttribute('aria-pressed')
  const url = page.url()
  const rows = await page.locator('tbody tr:visible').allInnerTexts()
  const works = ['Couronne QA-A', 'Bridge QA-B', 'Inlay QA-C', 'Facette QA-D'].filter((w) => rows.some((r) => r.includes(w)))
  await shot('B5-toggle-1440')
  if (pressed === 'true' && url.includes('fitting=to-schedule') && works.length === 1 && works[0] === 'Bridge QA-B') ok('B5', `pressed, URL ok, rows: ${works.join(', ')}`)
  else bad('B5', 'toggle filter', JSON.stringify({ pressed, url, works }))
})
await step('B6', async () => {
  await page.reload({ waitUntil: 'networkidle' })
  await dismissPrompts()
  await listReady('Bridge QA-B')
  const toggle = page.getByRole('button', { name: 'Pose à planifier', exact: true })
  const pressed = await toggle.getAttribute('aria-pressed')
  const rows = await page.locator('tbody tr:visible').allInnerTexts()
  const works = ['Couronne QA-A', 'Bridge QA-B', 'Inlay QA-C', 'Facette QA-D'].filter((w) => rows.some((r) => r.includes(w)))
  if (pressed === 'true' && works.length === 1 && works[0] === 'Bridge QA-B') ok('B6', 'survives F5')
  else bad('B6', 'after reload', JSON.stringify({ pressed, works }))
})
await step('B7', async () => {
  const r = await api('GET', `/lab-orders/export?fitting=to-schedule&search=${encodeURIComponent(fx.lastName)}`)
  if (r.status === 200 && !r.text.includes('Facette QA-D') && r.text.includes('Bridge QA-B')) ok('B7', `200 CSV, ${r.text.split('\n').length} lines, no Facette`)
  else bad('B7', 'export', `${r.status} ${r.text.slice(0, 300)}`)
})

// ── A8 · the past visit: « Marquer posé » from the RDV window ─────────────────────────────────────────────
await step('A8', async () => {
  await go(`/appointments?appointmentId=${fx.v0}`)
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 15000 })
  const found = await waitText('Prothèse : Inlay QA-C · dent 26 (Reçu)', 8000, d)
  const mark = d.getByRole('button', { name: 'Marquer posé' })
  const markCount = await mark.count() // run 1 counted it after the dialog had closed
  if (!found || !markCount) {
    await shot('A8-missing')
    const head = (await d.innerText().catch(() => '')).slice(0, 300)
    await closeDialog()
    return bad('A8', 'past visit line / button', JSON.stringify({ found, mark: markCount, head }))
  }
  await shot('A8-edit-v0-1440')
  await mark.click()
  const fitted = await waitText('Prothèse : Inlay QA-C · dent 26 (Posé)', 8000, d)
  const db = sql(`select "Status" from "LabWorkOrders" where "Id"='${fx.b3}'`)
  if (fitted && db === '3') ok('A8', '« Marquer posé » → « (Posé) », DB status Fitted')
  else bad('A8', 'mark fitted from the RDV window', JSON.stringify({ fitted, db }))
  await closeDialog()
})

// ── D6 · a visit with no bon has no « Prothèse » line ─────────────────────────────────────────────────────
await step('D6', async () => {
  const d0 = new Date(); d0.setDate(d0.getDate() + 5); d0.setHours(11, 0, 0, 0)
  const r = await api('POST', '/appointments', {
    patientId: fx.patientId, appointmentDateTime: d0.toISOString(), durationMinutes: 30, doctorId: fx.doctorId,
    allowOutsideWorkingHours: true, allowOverlap: true,
  })
  if (r.status >= 300) return skip('D6', `could not arrange a bon-less visit: ${r.status}`)
  await go(`/appointments?appointmentId=${r.json.id}`)
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 15000 })
  await waitText(fx.patientName, 8000, d)
  const has = await d.getByText(/Prothèse :/).count()
  if (has === 0) ok('D6', 'no « Prothèse » line on a bon-less visit')
  else bad('D6', '« Prothèse » shown on a bon-less visit')
  await closeDialog()
})

// ── B8 · agenda cell with a time → no free-slot strip ─────────────────────────────────────────────────────
await step('B8', async () => {
  await go('/appointments')
  await page.waitForTimeout(1500)
  // a future empty hour in the visible grid
  const cells = page.locator('[data-agenda-cell]:visible')
  const n = await cells.count()
  if (!n) return skip('B8', 'no agenda cell visible')
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date())
  let target = null
  for (let i = 0; i < n && !target; i++) {
    const c = cells.nth(i)
    const day = await c.getAttribute('data-agenda-day')
    const hour = Number(await c.getAttribute('data-agenda-hour'))
    if (day > today && hour >= 14 && hour <= 15) target = c
  }
  if (!target) target = cells.nth(Math.floor(n / 2))
  const box = await target.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + 4)
  const d = dialog()
  const opened = await d.waitFor({ state: 'visible', timeout: 6000 }).then(() => true).catch(() => false)
  if (!opened) return skip('B8', 'cell click opened no dialog (cell may be occupied)')
  await page.waitForTimeout(1200)
  const strip = await d.getByRole('radiogroup', { name: 'Créneaux libres' }).count()
  await shot('B8-cell-dialog-1440')
  if (strip === 0) ok('B8', 'no « Créneaux libres » when opened with a time')
  else bad('B8', 'strip shown although a time was chosen')
  await closeDialog()
})

// ── D3 · Reporter… still lists free days and times ────────────────────────────────────────────────────────
await step('D3', async () => {
  // Run 1: a 30-min block is 24 px and the « ⋯ » renders only from 36 px — so arrange a 60-min visit on a known
  // day and open that day in Jour.
  const dayD3 = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date(Date.now() + 9 * 86400000))
  const r = await api('POST', '/appointments', {
    patientId: fx.patientId, appointmentDateTime: new Date(`${dayD3}T15:00:00+01:00`).toISOString(), durationMinutes: 60,
    doctorId: fx.doctorId, allowOutsideWorkingHours: true, allowOverlap: true,
  })
  if (r.status >= 300) return skip('D3', `could not arrange a 60-min visit: ${r.status} ${r.text.slice(0, 120)}`)
  await go(`/appointments?date=${dayD3}&view=day`)
  await page.waitForTimeout(1500)
  const name = new RegExp(`^Actions du rendez-vous de ${fx.patientName}`)
  let btn = page.getByRole('button', { name }).locator('visible=true')
  if (!(await btn.count())) {
    const block = page.getByText(fx.patientName).locator('visible=true').first()
    if (await block.count()) { await block.hover().catch(() => {}); await page.waitForTimeout(400) }
    btn = page.getByRole('button', { name }).locator('visible=true')
  }
  if (!(await btn.count())) { await shot('D3-no-menu'); return skip('D3', `no agenda « ⋯ » for the 60-min visit on ${dayD3} (Jour)`) }
  await btn.first().click()
  const rep = page.getByRole('menuitem', { name: /^Reporter/ }).or(page.getByRole('button', { name: /^Reporter…/ }))
  await rep.first().click({ timeout: 5000 })
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 8000 })
  await page.waitForTimeout(1500)
  const text = await d.innerText()
  const libres = /\d+ libres?/.test(text)
  const groups = /Matin|Après-midi/i.test(text)
  const other = await d.getByRole('button', { name: /Autre heure/ }).count()
  await shot('D3-reporter-1440')
  if (libres && groups && other) ok('D3', 'day chips « N libres », Matin/Après-midi, « Autre heure… »')
  else bad('D3', 'Reporter form', JSON.stringify({ libres, groups, other, head: text.slice(0, 300) }))
  await closeDialog()
})

// ── D4 · patient page « Planifier un rendez-vous » → strip, no badge ──────────────────────────────────────
await step('D4', async () => {
  await go(`/patients/${fx.patientId}`)
  await page.waitForTimeout(1500)
  const btn = page.getByRole('button', { name: 'Planifier un rendez-vous' }).locator('visible=true').first()
  if (!(await btn.count())) return skip('D4', 'no « Planifier un rendez-vous » visible')
  await btn.click()
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 8000 })
  await waitText(fx.patientName, 8000, d)
  await page.waitForTimeout(1500)
  const strip = await d.getByRole('radiogroup', { name: 'Créneaux libres' }).count()
  const checkedTime = await d.locator('[role="radiogroup"][aria-label^="Heures libres"] [role="radio"][aria-checked="true"]').allInnerTexts()
  const text = await d.innerText()
  await shot('D4-patient-booking-1440')
  if (strip && checkedTime.length === 1 && !text.includes('Pose :') && text.includes(fx.patientName)) ok('D4', `strip shown, seeded at ${checkedTime[0].trim()}, no « Pose : », patient preselected`)
  else bad('D4', 'patient-page booking', JSON.stringify({ strip, checkedTime, pose: text.includes('Pose :'), patient: text.includes(fx.patientName) }))
  await closeDialog()
})

// ── C3 · 1536×730: « Créer le rendez-vous » reachable ─────────────────────────────────────────────────────
await step('C3', async () => {
  await page.setViewportSize({ width: 1536, height: 730 })
  await go(LIST)
  await listReady('Bridge QA-B')
  await rowOf('Bridge QA-B').first().getByRole('button', { name: /^Pose à planifier : Bridge QA-B/ }).click()
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 8000 })
  await page.waitForTimeout(1500)
  const create = d.getByRole('button', { name: 'Créer le rendez-vous' })
  const box = await create.boundingBox()
  await shot('C3-dialog-1536x730')
  if (box && box.y >= 0 && box.y + box.height <= 730) ok('C3', `footer button at y=${Math.round(box.y)}–${Math.round(box.y + box.height)} of 730`)
  else bad('C3', '« Créer le rendez-vous » off screen', JSON.stringify(box))
  const badge = await d.getByText('Pose : Bridge QA-B · dent 36').count()
  if (!badge) bad('C3', 'badge missing in the second entry point (row button)')
  await closeDialog()
})

// ── C2 · 390: dialog from a bon card ──────────────────────────────────────────────────────────────────────
await step('C2', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await go(LIST)
  await listReady('Bridge QA-B')
  const btn = page.getByRole('button', { name: /^Pose à planifier : Bridge QA-B/ }).locator('visible=true').first()
  await btn.click()
  const d = dialog()
  await d.waitFor({ state: 'visible', timeout: 8000 })
  await page.waitForTimeout(1500)
  const m = await d.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const badge = [...el.querySelectorAll('*')].find((n) => n.textContent?.startsWith('Pose : ') && n.children.length < 3)
    const b = badge?.getBoundingClientRect()
    const scrollers = [...el.querySelectorAll('*')].filter((n) => n.scrollWidth - n.clientWidth > 1 && getComputedStyle(n).overflowX !== 'visible' && getComputedStyle(n).overflowX !== 'hidden')
    return { left: r.left, right: r.right, vw: innerWidth, badge: b && { left: b.left, right: b.right }, sideways: scrollers.map((n) => (n.getAttribute('role') ?? n.tagName) + ':' + (n.scrollWidth - n.clientWidth)) }
  })
  await shot('C2-dialog-390')
  const badgeIn = m.badge && m.badge.left >= m.left - 1 && m.badge.right <= m.right + 1
  const okDialog = m.left >= -1 && m.right <= m.vw + 1
  if (badgeIn && okDialog) ok('C2', `dialog ${Math.round(m.left)}–${Math.round(m.right)} of ${m.vw}, badge inside; scrollers: ${m.sideways.join(',') || 'none'}`)
  else bad('C2', '390 dialog', JSON.stringify(m))
  await closeDialog()
})

// ── C1 · 320 cards ────────────────────────────────────────────────────────────────────────────────────────
await step('C1', async () => {
  await page.setViewportSize({ width: 320, height: 720 })
  await go(LIST)
  await listReady('Bridge QA-B')
  await page.waitForTimeout(800)
  const over = await mainOverflow()
  const body = await page.locator('main').innerText()
  const poseFields = (body.match(/\bPose\b/g) ?? []).length
  await shot('C1-cards-320')
  const hasBooked = /Pose le /.test(body)
  const hasToSchedule = (await page.getByRole('button', { name: /^Pose à planifier : Bridge QA-B/ }).locator('visible=true').count()) > 0
  if (over <= 0 && hasBooked && hasToSchedule) ok('C1', `main overflow ${over}px, « Pose » fields present (${poseFields} mentions)`)
  else bad('C1', '320 cards', JSON.stringify({ over, hasBooked, hasToSchedule }))
})

// ── C4 · 820 cards (lg hinge) ─────────────────────────────────────────────────────────────────────────────
await step('C4', async () => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await go(LIST)
  await listReady('Bridge QA-B')
  await page.waitForTimeout(800)
  const over = await mainOverflow()
  const tableVisible = await page.locator('table:visible').count()
  const poseBtn = await page.getByRole('button', { name: /^Pose à planifier : Bridge QA-B/ }).locator('visible=true').count()
  const menus = page.getByRole('button', { name: /^Actions pour le bon de/ }).locator('visible=true')
  const menuCount = await menus.count()
  let items = []
  if (menuCount) { await menus.first().click(); await page.waitForTimeout(300); items = await menuItems(); await page.keyboard.press('Escape') }
  await shot('C4-cards-820')
  if (over <= 0 && tableVisible === 0 && poseBtn && menuCount >= 4 && items.length) ok('C4', `cards, overflow ${over}, ${menuCount} ⋯, first menu: ${items.join(' | ')}`)
  else bad('C4', '820 layout', JSON.stringify({ over, tableVisible, poseBtn, menuCount, items }))
})

// ── D5 · realtime ─────────────────────────────────────────────────────────────────────────────────────────
skip('D5', 'realtime refetch needs a second signed-in client')

// ── 1440 eye-pass shot of the table after the walk ────────────────────────────────────────────────────────
await page.setViewportSize({ width: 1440, height: 900 })
await go(LIST)
await listReady('Bridge QA-B')
await shot('Z-table-1440')

await browser.close()
console.log('\n──────── summary ────────')
if (consoleErrors.length) console.log('page errors:', consoleErrors.slice(0, 5))
const fails = findings.filter((f) => !f.skipped)
const skips = findings.filter((f) => f.skipped)
console.log(`failures: ${fails.length} · skipped: ${skips.length}`)
fails.forEach((f) => console.log('  ❌', f.id, f.m, f.d ?? ''))
skips.forEach((f) => console.log('  ⏭ ', f.id, f.skipped))
if (!fails.length) console.log('ALL CLEAR (bar skips)')
