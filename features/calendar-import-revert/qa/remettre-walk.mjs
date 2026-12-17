// QA walk — « Remettre dans la liste » always restores (qa/remettre-plan.md). ONE launch, every scenario.
// Run:  PW=<path to playwright-core/index.js> node remettre-walk.mjs        (PROBE_OLD=1 → R0 only, no browser)
import { pathToFileURL, fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const WEB = 'http://localhost:3099'
const API = 'http://localhost:5099/api'
const DB = 'clinic_rm_qa'
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shots')
mkdirSync(SHOTS, { recursive: true })
const RUN = Date.now().toString(36).slice(-4)
const PASSWORD = 'QaAudit2026!y'
const DESK = 'qa.secretary@ibnkhaldoun.test'
const NADIA = '9ed3d280-e3a1-4f11-ad19-8c993dd0da94'
const PROBE_OLD = process.env.PROBE_OLD === '1'

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, skip: why }) }
const settle = ms => new Promise(r => setTimeout(r, ms))
const sql = q => execFileSync('docker', ['exec', 'clinic-postgres', 'psql', '-U', 'clinic_user', '-d', DB, '-tAc', q]).toString().trim()
const row = id => {
  const [disregarded, overlap, status] = sql(`SELECT "DisregardedAtUtc" IS NOT NULL, "BookedWithOverlap", "Status" FROM "Appointments" WHERE "Id"='${id}'`).split('|')
  return { disregarded: disregarded === 't', overlap: overlap === 't', status }
}

async function api(token, p, { method = 'GET', json } = {}) {
  const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined })
  let body = null
  try { body = await r.json() } catch { }
  return { status: r.status, body }
}
const token = await (async () => {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: DESK, password: PASSWORD }) })
  return (await r.json()).value.accessToken
})()

// A past day of its own per run (2–21 days back), so a re-run never meets the last run's rows. Hours are Tunis (UTC+1).
const dayBack = 2 + (parseInt(RUN, 36) % 20) + (PROBE_OLD ? 1 : 0)
const day = new Date(Date.now() - dayBack * 864e5).toISOString().slice(0, 10)
const at = (hh, mm) => `${day}T${String(hh - 1).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000Z`
const [dd, mo, yyyy] = [day.slice(8, 10), day.slice(5, 7), day.slice(0, 4)]

async function patient(name) {
  const r = await api(token, '/patients', { method: 'POST', json: { firstName: name, lastName: `Rm${RUN}`, gender: 'Female', allowDuplicate: true } })
  if (r.status >= 300) throw new Error(`patient ${name}: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body.id ?? r.body.value?.id
}
async function book(patientId, start, minutes, { doctorId = NADIA } = {}) {
  const r = await api(token, '/appointments', { method: 'POST', json: { patientId, doctorId, appointmentDateTime: start, durationMinutes: minutes, allowOutsideWorkingHours: true } })
  if (r.status >= 300) throw new Error(`book ${start}: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body.id ?? r.body.value?.id
}
const deleteByMistake = id => api(token, `/appointments/${id}/disregard`, { method: 'POST', json: {} })
const putBack = ids => api(token, '/appointments/disregard', { method: 'POST', json: { appointmentIds: ids, disregard: false } })
const mine = []

// The prod case: a « créneau occupé » 13:00–14:30, deleted « créé par erreur », then the slot booked twice.
async function prodCase(prefix) {
  const block = await book(null, at(13, 0), 90)
  const del = await deleteByMistake(block)
  if (del.status !== 200) throw new Error(`« Supprimer (créé par erreur) » ${del.status} ${JSON.stringify(del.body)}`)
  const a = await book(await patient(`${prefix}A`), at(13, 0), 45)
  const b = await book(await patient(`${prefix}B`), at(13, 45), 90)
  mine.push(block, a, b)
  return { block, a, b }
}

if (PROBE_OLD) {
  const { block } = await prodCase('Old')
  const r = await putBack([block])
  r.status === 409 && /vient d'être réservé/.test(r.body?.error ?? '')
    ? ok('R0', `old code refuses: ${r.status} « ${r.body.error} »`)
    : bad('R0', 'old code did not reproduce the prod refusal', `${r.status} ${JSON.stringify(r.body)}`)
  for (const id of mine) await deleteByMistake(id)
  console.log(findings.filter(f => !f.skip).length ? 'RED' : 'ALL CLEAR')
  process.exit(0)
}

const P = await prodCase('Prod')
console.log(`run ${RUN}: day ${day}, block ${P.block}`)

// R2 setup — a visit with a patient in a free slot (10:00), set aside.
const freeName = `Libre Rm${RUN}`
const freePatient = await patient('Libre')
const free = await book(freePatient, at(10, 0), 30)
mine.push(free)
await deleteByMistake(free)

// ── API rows, before the browser ───────────────────────────────────────────────────────────────────────────
{ // R3 — two set-aside rows overlapping each other, put back in ONE call (each booked while the other was set aside, so neither carries a mark)
  const x = await book(await patient('PairX'), at(16, 0), 60)
  await deleteByMistake(x)
  const y = await book(await patient('PairY'), at(16, 30), 60)
  await deleteByMistake(y)
  mine.push(x, y)
  const r = await putBack([x, y])
  const rx = row(x), ry = row(y)
  r.status === 200 && r.body?.changed === 2 && !rx.disregarded && !ry.disregarded && rx.overlap !== ry.overlap
    ? ok('R3', `200, changed 2, both restored, one overlap mark (${rx.overlap ? 'x' : 'y'})`)
    : bad('R3', 'bulk put-back of two overlapping rows', `${r.status} ${JSON.stringify(r.body)} x=${JSON.stringify(rx)} y=${JSON.stringify(ry)}`)
}
{ // R4 — a cancelled set-aside row over a booked visit
  const c = await book(await patient('Annule'), at(18, 0), 60)
  mine.push(c)
  const cancel = await api(token, `/appointments/${c}`, { method: 'PUT', json: { id: c, status: 'Cancelled', cancellationReason: 'QA' } })
  await deleteByMistake(c)
  const over = await book(await patient('Dessus'), at(18, 0), 60)
  mine.push(over)
  const r = await putBack([c])
  const rc = row(c)
  cancel.status === 200 && r.status === 200 && r.body?.changed === 1 && !rc.disregarded && !rc.overlap
    ? ok('R4', `cancelled row (status ${rc.status}) restored, no overlap mark`)
    : bad('R4', 'cancelled put-back', `cancel=${cancel.status} ${JSON.stringify(cancel.body)?.slice(0, 160)} put=${r.status} ${JSON.stringify(r.body)} row=${JSON.stringify(rc)}`)
}
{ // R5 — retiring still works: single-id « Supprimer (créé par erreur) » and bulk « Retirer »
  const s = await book(await patient('Retire1'), at(8, 0), 30)
  const m = await book(await patient('Retire2'), at(8, 30), 30)
  mine.push(s, m)
  const r1 = await deleteByMistake(s)
  const r2 = await api(token, '/appointments/disregard', { method: 'POST', json: { appointmentIds: [m], disregard: true } })
  r1.status === 200 && r2.status === 200 && r2.body?.changed === 1 && row(s).disregarded && row(m).disregarded
    ? ok('R5', 'single and bulk retire: 200, both set aside')
    : bad('R5', 'retire', `single=${r1.status} ${JSON.stringify(r1.body)} bulk=${r2.status} ${JSON.stringify(r2.body)}`)
}

// ── Browser ────────────────────────────────────────────────────────────────────────────────────────────────
const pw = await import(pathToFileURL(process.env.PW).href)
const chromium = pw.chromium ?? pw.default?.chromium
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const pageErrors = []
const pending = await api(token, '/notifications/pending-reviews')
const snooze = Object.fromEntries((Array.isArray(pending.body) ? pending.body : []).map(r => [r.id ?? r.reviewId, Date.now() + 864e5]))
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', timezoneId: 'Africa/Tunis' })
await ctx.addInitScript(s => { try { localStorage.setItem('clinic:pvr-snooze', s) } catch { } }, JSON.stringify(snooze))
const page = await ctx.newPage()
page.on('pageerror', e => { pageErrors.push(e.message.slice(0, 160)); console.log(`    [pageerror] ${e.message.slice(0, 160)}`) })
await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' })
await page.fill('input[type=email]', DESK)
await page.fill('input[type=password]', PASSWORD)
await page.click("button:has-text('Se connecter')")
await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 90000 })

async function waitFor(fn, timeout = 20000, step = 400) {
  const end = Date.now() + timeout
  while (Date.now() < end) { try { if (await fn()) return true } catch { } await settle(step) }
  return false
}
async function shot(name) { await page.screenshot({ path: path.join(SHOTS, `rm-${name}.png`), timeout: 20000 }).catch(e => console.log(`    shot ${name} failed: ${e.message}`)) }
const toastWith = (re, timeout = 10000) => waitFor(async () => (await page.locator('[data-sonner-toast]').allInnerTexts()).some(t => re.test(t)), timeout, 200)
const toasts = async () => (await page.locator('[data-sonner-toast]').allInnerTexts()).map(t => t.replace(/\s+/g, ' ')).join(' / ')
async function closeStrays() {
  const later = page.locator(':is([role=dialog],[role=alertdialog]) button:has-text("Plus tard"):visible')
  if (await later.count()) { await later.first().click().catch(() => { }); await settle(400) }
}
async function openRetired() {
  await page.goto(`${WEB}/a-cloturer`, { waitUntil: 'domcontentloaded' })
  await closeStrays()
  const toggle = page.locator('button:visible', { hasText: /Voir (la|les) .*retirée/ })
  if (!(await waitFor(async () => (await toggle.count()) > 0, 60000))) return false
  await toggle.first().click()
  return waitFor(async () => (await page.locator('button[aria-label^="Remettre "]:visible').count()) > 0, 20000)
}

const SCENARIOS = []
const S = (id, run) => SCENARIOS.push({ id, run })

S('R1', async () => {
  if (!(await openRetired())) return bad('R1', 'retired list never showed a « Remettre » control')
  const label = `Remettre le créneau occupé du ${dd}/${mo}/${yyyy} 13:00 dans la liste`
  const btn = page.locator(`button[aria-label="${label}"]:visible`)
  if (!(await waitFor(async () => (await btn.count()) > 0, 15000))) {
    const all = await page.locator('button[aria-label^="Remettre "]').evaluateAll(b => b.map(x => x.getAttribute('aria-label')))
    return bad('R1', `no « ${label} »`, `have: ${all.join(' | ')}`)
  }
  await shot('R1-before-1440')
  await btn.first().click()
  const success = await toastWith(/Séance remise dans la liste/)
  const refused = /réservé|erreur|impossible/i.test(await toasts())
  const gone = await waitFor(async () => (await btn.count()) === 0, 15000)
  await shot('R1-after-1440')
  success && !refused && gone
    ? ok('R1', 'toast « Séance remise dans la liste. », the block left the retired list')
    : bad('R1', 'put-back from the screen', `success=${success} refusedToast=${refused} gone=${gone} toasts=« ${await toasts()} »`)
  // R1s — the database says why it could be saved.
  const b = row(P.block), a = row(P.a), c = row(P.b)
  !b.disregarded && b.overlap && !a.overlap && !c.overlap && !a.disregarded && !c.disregarded
    ? ok('R1s', 'block restored with BookedWithOverlap; the two visits untouched')
    : bad('R1s', 'stored state', `block=${JSON.stringify(b)} a=${JSON.stringify(a)} b=${JSON.stringify(c)}`)
})

S('R2', async () => {
  if (!(await openRetired())) return bad('R2', 'retired list did not open')
  const btn = page.locator(`button[aria-label="Remettre la séance de ${freeName} dans la liste"]:visible`)
  if (!(await waitFor(async () => (await btn.count()) > 0, 15000))) return bad('R2', `no « Remettre » for ${freeName}`)
  await btn.first().click()
  const success = await toastWith(/Séance remise dans la liste/)
  const stored = row(free)
  await shot('R2-after-1440')
  // Back on the ordinary list: the screen's own read, by patient (the list may run to several pages).
  const listed = JSON.stringify((await api(token, `/appointments/to-close?patientId=${freePatient}`)).body ?? '').includes(free)
  success && !stored.disregarded && !stored.overlap && listed
    ? ok('R2', 'restored into a free slot: no overlap mark, back on « À clôturer »')
    : bad('R2', 'free-slot put-back', `success=${success} row=${JSON.stringify(stored)} listed=${listed}`)
})

S('R6', async () => {
  await page.goto(`${WEB}/appointments?date=${day}&view=day`, { waitUntil: 'domcontentloaded' })
  // The card of a « créneau occupé » reads « Occupé » (`isBusySlot`); « Créneau occupé » is only the legend.
  const want = { Occupé: /(^|\s)Occupé(\s|$)/, ProdA: /ProdA/, ProdB: /ProdB/ }
  let missing = Object.keys(want)
  const drawn = await waitFor(async () => {
    await closeStrays()   // the restored visit raises its own « Séance terminée » popup, after the snooze was taken
    const t = await page.locator('main').innerText()
    missing = Object.entries(want).filter(([, re]) => !re.test(t)).map(([k]) => k)
    return missing.length === 0
  }, 45000)
  await closeStrays(); await settle(500)
  await shot('R6-agenda-day-1440')
  drawn ? ok('R6', `agenda ${day}: the restored « Occupé » block and both visits drawn`) : bad('R6', 'agenda day view', `missing: ${missing.join(', ')}`)
})

for (const s of SCENARIOS) {
  try { await s.run() } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]) }
}

pageErrors.length ? bad('PAGE', `${pageErrors.length} page error(s)`, pageErrors.join(' || ')) : ok('PAGE', 'no page errors')
await browser.close()
// Leave the copy tidy: every row this run made goes back to « retirée ».
for (const id of mine) await deleteByMistake(id)
console.log('\n──────── RESULT')
const real = findings.filter(f => !f.skip)
findings.forEach(f => console.log(f))
console.log(real.length ? `RED (${real.length})` : 'ALL CLEAR')
