// QA walk — « Plusieurs fauteuils » (qa/pf-plan.md). ONE launch, every scenario.
// Run:  PW=<path to playwright-core/index.js> node pf-walk.mjs
import { pathToFileURL, fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const pw = await import(pathToFileURL(process.env.PW).href)
const chromium = pw.chromium ?? pw.default?.chromium

const WEB = 'http://localhost:3099'
const API = 'http://localhost:5099/api'
const DB = 'clinic_pf_qa'
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shots')
mkdirSync(SHOTS, { recursive: true })
const RUN = Date.now().toString(36).slice(-4)
const PASSWORD = 'QaAudit2026!y'
const DESK = 'qa.secretary@ibnkhaldoun.test'
const CHAIR = 'qa.doctor@ibnkhaldoun.test'
const NADIA = '9ed3d280-e3a1-4f11-ad19-8c993dd0da94'
const SALMA = '9ed3d280-e3a1-4f11-ad19-8c993dd0da93'

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, skip: why }) }
const settle = ms => new Promise(r => setTimeout(r, ms))
const sql = q => execFileSync('docker', ['exec', 'clinic-postgres', 'psql', '-U', 'clinic_user', '-d', DB, '-tAc', q]).toString().trim()
const flat = t => t.replace(/\s+/g, ' ').trim()

async function apiLogin(email) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) })
  return (await r.json()).value.accessToken
}
async function api(token, p, { method = 'GET', json } = {}) {
  const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined })
  let body = null
  try { body = await r.json() } catch { }
  return { status: r.status, body }
}
// Slots 20–42 min ahead: today in Tunis, and not started before the walk ends (the progress job acts at a slot's start).
const slot = i => { const d = new Date(Date.now() + (20 + 2 * i) * 60000); d.setUTCSeconds(0, 0); return d.toISOString() }

// ── Arrange, through the product's API ─────────────────────────────────────────────────────────────────────
const deskToken = await apiLogin(DESK)
const chairToken = await apiLogin(CHAIR)
const move = (token, id, lane, doctorId = null) => api(token, `/appointments/${id}/waiting-room`, { method: 'POST', json: { lane, doctorId } })
const board = async (token = deskToken) => (await api(token, '/appointments/waiting-room')).body
const setChairs = on => api(chairToken, '/appointments/waiting-room/chairs', { method: 'PUT', json: { twoChairs: on } })
const nadiaSeated = async () => ((await board())?.inChair ?? []).filter(v => v.chairDoctorId === NADIA).map(v => v.patientName)

// Earlier runs leave cards on today's board: close only ours, and put Nadia back on one chair.
{
  await setChairs(false)
  const b = await board()
  for (const v of [...(b?.waiting ?? []), ...(b?.inChair ?? [])]) {
    if (!/ Pf[0-9a-z]{4}[a-z]$/.test(v.patientName)) continue
    const r = await move(deskToken, v.appointmentId, 'Done')
    console.log(`  (arrange) closed leftover ${v.patientName}: ${r.status}`)
  }
}
const P = {}
// p8 carries a long name: the panel must wrap or truncate it, never paint it under a button (run 1, F2).
const FIRST = ['Amira', 'Karim', 'Leila', 'Youssef', 'Sonia', 'Hedi', 'Nabil', 'Mohamed Aziz Ben Abdallah', 'Fares', 'Ines', 'Omar', 'Salma']
for (const [i, first] of FIRST.entries()) {
  const key = `p${i + 1}`
  const last = `Pf${RUN}${String.fromCharCode(97 + i)}`
  const r = await api(deskToken, '/patients', { method: 'POST', json: { firstName: first, lastName: last, gender: 'Female', allowDuplicate: true } })
  if (r.status >= 300) throw new Error(`arrange patient ${key}: ${r.status} ${JSON.stringify(r.body)}`)
  P[key] = { id: r.body.id ?? r.body.value?.id, name: `${first} ${last}` }
  const doctorId = key === 'p12' ? SALMA : NADIA
  const b = await api(deskToken, '/appointments', { method: 'POST', json: { patientId: P[key].id, doctorId, appointmentDateTime: slot(i), durationMinutes: 15, allowOutsideWorkingHours: true, allowOverlap: true } })
  if (b.status >= 300) throw new Error(`arrange RDV ${key}: ${b.status} ${JSON.stringify(b.body)}`)
  P[key].appt = b.body.id ?? b.body.value?.id
}
const N = k => P[k].name
console.log(`run ${RUN}: p1=${N('p1')} … p12=${N('p12')} (Salma)`)
const status = k => sql(`SELECT "Status" FROM "Appointments" WHERE "Id"='${P[k].appt}'`)

// ── API rows, before the browser ───────────────────────────────────────────────────────────────────────────
{ // B3 — a secretary cannot set a dentist's chairs
  const r = await api(deskToken, '/appointments/waiting-room/chairs', { method: 'PUT', json: { doctorId: NADIA, twoChairs: true } })
  r.status === 403 && r.body?.code === 'waiting-room-not-your-chairs' ? ok('B3', '403 waiting-room-not-your-chairs') : bad('B3', 'secretary set the chairs', `${r.status} ${JSON.stringify(r.body)}`)
}

// ── Browser ────────────────────────────────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const pageErrors = []
async function contextFor(email, token) {
  const pending = await api(token, '/notifications/pending-reviews')
  const snooze = Object.fromEntries((Array.isArray(pending.body) ? pending.body : []).map(r => [r.id ?? r.reviewId, Date.now() + 864e5]))
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', timezoneId: 'Africa/Tunis' })
  await ctx.addInitScript(s => { try { localStorage.setItem('clinic:pvr-snooze', s) } catch { } }, JSON.stringify(snooze))
  const page = await ctx.newPage()
  page.on('pageerror', e => { pageErrors.push(`${email.split('@')[0]}: ${e.message.slice(0, 160)}`); console.log(`    [${email.split('@')[0]} pageerror] ${e.message.slice(0, 160)}`) })
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' })
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', PASSWORD)
  await page.click("button:has-text('Se connecter')")
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 90000 })
  return { ctx, page }
}
const desk = await contextFor(DESK, deskToken)
const chair = await contextFor(CHAIR, chairToken)

async function closeStrays(page) {
  const later = page.locator('[role=dialog] button:has-text("Plus tard"):visible')
  if (await later.count()) { await later.first().click().catch(() => { }); await settle(400) }
}
async function shot(page, name) { await page.bringToFront(); await page.screenshot({ path: path.join(SHOTS, `pf-${name}.png`), timeout: 20000 }).catch(e => console.log(`    shot ${name} failed: ${e.message}`)) }
const laneOf = (page, lane) => page.locator(`section[data-lane="${lane}"]`)
const cardIn = (page, lane, name) => laneOf(page, lane).locator('article', { hasText: name })
async function waitFor(fn, timeout = 20000, step = 400) {
  const end = Date.now() + timeout
  while (Date.now() < end) { try { if (await fn()) return true } catch { } await settle(step) }
  return false
}
const inLane = (page, lane, name, timeout) => waitFor(async () => (await cardIn(page, lane, name).count()) > 0, timeout)
async function openBoard(page) {
  await page.goto(`${WEB}/salle-attente`, { waitUntil: 'domcontentloaded' })
  await laneOf(page, 'Upcoming').waitFor({ timeout: 90000 })
  await closeStrays(page)
}
const panelOf = page => page.locator('section[aria-label="Mon fauteuil"]')
const terminers = page => panelOf(page).locator('button[aria-label^="Terminer la séance de"]')
const terminerNames = page => terminers(page).evaluateAll(b => b.map(x => x.getAttribute('aria-label').replace('Terminer la séance de ', '')))
const nextBtn = page => panelOf(page).locator('button[aria-label^="Patient suivant"]')
const toastWith = (page, re, timeout = 10000) => waitFor(async () => (await page.locator('[data-sonner-toast]').allInnerTexts()).some(t => re.test(t)), timeout, 200)
const switchOf = page => panelOf(page).getByRole('switch')
// What the eye caught in run 1 (F1, F2): text painted under a sibling control. Names are measured by their clipped
// box (they truncate); the heading by its text range (it does not).
const collisions = page => page.evaluate(() => {
  const panel = document.querySelector('section[aria-label="Mon fauteuil"]')
  if (!panel) return ['no panel']
  const hit = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
  const out = []
  for (const li of panel.querySelectorAll('li')) {
    const name = li.querySelector('a[href^="/patients/"] span.truncate'); if (!name) continue
    const nr = name.getBoundingClientRect()
    for (const child of li.children) if (!child.contains(name) && hit(nr, child.getBoundingClientRect())) out.push(`« ${name.textContent} » under « ${child.textContent.trim().slice(0, 20)} »`)
  }
  const heading = [...panel.querySelectorAll('span')].find(s => /^(Mes fauteuils|Au fauteuil)$/.test(s.textContent.trim()))
  if (heading) {
    const range = document.createRange(); range.selectNodeContents(heading)
    const hr = range.getBoundingClientRect()
    for (const el of [panel.querySelector('[role=switch]'), panel.querySelector('label')]) if (el && hit(hr, el.getBoundingClientRect())) out.push(`heading « ${heading.textContent} » under « ${el.textContent.trim() || 'switch'} »`)
  } else out.push('no heading')
  return out
})
async function pressNext(page, expectName) {
  const btn = nextBtn(page)
  if (!(await waitFor(async () => ((await btn.getAttribute('aria-label')) ?? '').includes(expectName), 20000))) return `« Patient suivant » never named ${expectName} (has « ${await btn.getAttribute('aria-label').catch(() => 'none')} »)`
  await btn.click()
  return (await waitFor(async () => (await nadiaSeated()).includes(expectName), 15000)) ? '' : `${expectName} not seated after « Patient suivant »`
}

const SCENARIOS = []
const S = (id, run) => SCENARIOS.push({ id, run })

// D1 — switch off (default): « Patient suivant » ends whoever is in the chair.
S('D1', async () => {
  await openBoard(desk.page); await openBoard(chair.page)
  await move(deskToken, P.p1.appt, 'Waiting'); await move(deskToken, P.p2.appt, 'Waiting')
  const label = flat(await panelOf(chair.page).innerText())
  if (!/Au fauteuil/.test(label) || (await switchOf(chair.page).getAttribute('aria-checked')) !== 'false') return bad('D1', 'panel not on one chair at start', label.slice(0, 120))
  let e = await pressNext(chair.page, N('p1')); if (e) return bad('D1', e)
  e = await pressNext(chair.page, N('p2')); if (e) return bad('D1', e)
  const seated = await nadiaSeated()
  seated.length === 1 && seated[0] === N('p2') && status('p1') === '4'
    ? ok('D1', `p1 ended (status 4), only p2 seated`)
    : bad('D1', 'one-chair rule', `seated=[${seated}] p1 status=${status('p1')}`)
  await move(deskToken, P.p2.appt, 'Done')
})

// A1 — the switch reads « Plusieurs fauteuils » and turns on.
S('A1', async () => {
  const sw = switchOf(chair.page)
  const labelText = flat(await panelOf(chair.page).locator('label').allInnerTexts().then(t => t.join(' / ')))
  await sw.click()
  const on = await waitFor(async () => (await sw.getAttribute('aria-checked')) === 'true' && /Mes fauteuils/.test(await panelOf(chair.page).innerText()), 15000)
  const toast = await toastWith(chair.page, /Plusieurs fauteuils : « Patient suivant » ne termine plus personne/)
  const page = await chair.page.locator('body').innerText()
  const stale = /2 fauteuils|deux fauteuils/i.test(page)
  await shot(chair.page, 'A1-switch-on-1440')
  on && toast && !stale && /Plusieurs fauteuils/.test(labelText)
    ? ok('A1', `label « ${labelText} », heading « Mes fauteuils », toast shown, no « 2 fauteuils » text`)
    : bad('A1', 'switch on', `on=${on} toast=${toast} label=« ${labelText} » staleText=${stale}`)
})

// A2 · A3 — four seated for one dentist, nobody ended, « Patient suivant » still offered.
S('A2', async () => {
  for (const k of ['p3', 'p4', 'p5', 'p6', 'p7']) await move(deskToken, P[k].appt, 'Waiting')
  for (const k of ['p3', 'p4', 'p5', 'p6']) {
    const e = await pressNext(chair.page, N(k)); if (e) return bad('A2', e)
  }
  await waitFor(async () => (await terminers(chair.page).count()) === 4, 15000)
  const names = await terminerNames(chair.page)
  const offered = ((await nextBtn(chair.page).getAttribute('aria-label').catch(() => '')) ?? '').includes(N('p7'))
  const full = await panelOf(chair.page).locator('text=occupés').count()
  const seated = await nadiaSeated()
  await shot(chair.page, 'A2-four-seated-1440')
  names.length === 4 && ['p3', 'p4', 'p5', 'p6'].every(k => names.includes(N(k))) && seated.length === 4 && offered && full === 0
    ? ok('A2', `4 « Terminer » (${names.length}), « Patient suivant » names p7, no « occupés » state`)
    : bad('A2', 'four chairs', `terminer=[${names}] seated=${seated.length} nextNamesP7=${offered} occupés=${full}`)
  // A3 — the desk board shows the same four in « Au fauteuil ».
  const allThere = await waitFor(async () => { for (const k of ['p3', 'p4', 'p5', 'p6']) if (!(await cardIn(desk.page, 'InChair', N(k)).count())) return false; return true }, 15000)
  const ended = (await Promise.all(['p3', 'p4', 'p5', 'p6'].map(k => cardIn(desk.page, 'Done', N(k)).count()))).reduce((a, b) => a + b, 0)
  await shot(desk.page, 'A3-desk-board-1440')
  allThere && ended === 0 ? ok('A3', 'desk « Au fauteuil » holds the 4, none in « Terminé »') : bad('A3', 'desk board', `allInChair=${allThere} inDone=${ended}`)
})

// C1 — the panel with four seated at 390, 320 and 1536 × 730; two queued so a queue row carries « Appeler ».
S('C1', async () => {
  await move(deskToken, P.p8.appt, 'Waiting')
  const appeler = await waitFor(async () => (await panelOf(chair.page).locator('button[aria-label^="Appeler "]').count()) > 0, 15000)
  if (!appeler) bad('C1', 'no queue row with « Appeler » to measure')
  for (const [w, h] of [[390, 844], [320, 640], [1536, 730]]) {
    await chair.page.setViewportSize({ width: w, height: h }); await settle(800)
    // The walk's own « X est appelé » toasts cover the panel at 320: close them so the shot shows it.
    await waitFor(async () => { for (const b of await chair.page.locator('[data-sonner-toast] [data-close-button]').all()) await b.click({ timeout: 2000 }).catch(() => { }); return (await chair.page.locator('[data-sonner-toast]').count()) === 0 }, 15000)
    const ov = await chair.page.evaluate(() => { const m = document.querySelector('main'); return m ? m.scrollWidth - m.clientWidth : -1 })
    const visible = await terminers(chair.page).evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.width >= 24 && r.height >= 24 }).length)
    await panelOf(chair.page).scrollIntoViewIfNeeded().catch(() => { })
    const coll = await collisions(chair.page)
    await shot(chair.page, `C1-panel-${w}x${h}`)
    ov <= 0 && visible === 4 && coll.length === 0 ? ok('C1', `${w}×${h}: no sideways scroll, 4 « Terminer » laid out, no text under a control`) : bad('C1', `${w}×${h}`, `overflow=${ov}px terminerLaidOut=${visible} collisions=[${coll.join(' ; ')}]`)
  }
  await chair.page.setViewportSize({ width: 1440, height: 900 }); await settle(500)
})

// A5 — the header pill keeps « Suivant » with several seated.
S('A5', async () => {
  await chair.page.goto(`${WEB}/appointments`, { waitUntil: 'domcontentloaded' })
  await closeStrays(chair.page)
  const pill = chair.page.locator(`header button[aria-label="Patient suivant : faire entrer ${N('p7')}"], button[aria-label="Patient suivant : faire entrer ${N('p7')}"]`)
  const shown = await waitFor(async () => (await pill.count()) > 0 && await pill.first().isVisible(), 30000)
  await shot(chair.page, 'A5-pill-appointments-1440')
  shown ? ok('A5', 'pill offers « Suivant » for p7 with 4 seated') : bad('A5', 'pill hides « Suivant » with several seated')
  await openBoard(chair.page)
})

// B2 — the desk seats a 5th and a 6th: no limit, nobody ended.
S('B2', async () => {
  const r5 = await move(deskToken, P.p7.appt, 'InChair', NADIA)
  await move(deskToken, P.p8.appt, 'Waiting')
  const r6 = await move(deskToken, P.p8.appt, 'InChair', NADIA)
  const seated = await nadiaSeated()
  r5.status === 200 && r6.status === 200 && seated.length === 6
    ? ok('B2', '5th and 6th seated (200, 200), 6 in Nadia\'s chairs')
    : bad('B2', 'no limit', `r5=${r5.status} ${r5.body?.code ?? ''} r6=${r6.status} ${r6.body?.code ?? ''} seated=${seated.length}`)
})

// D2 — another dentist's patient seated: Nadia's stay.
S('D2', async () => {
  await move(deskToken, P.p12.appt, 'Waiting')
  const r = await move(deskToken, P.p12.appt, 'InChair', SALMA)
  const seated = await nadiaSeated()
  r.status === 200 && seated.length === 6 ? ok('D2', 'Salma\'s patient seated, Nadia keeps 6') : bad('D2', 'other dentist', `status=${r.status} ${r.body?.code ?? ''} nadia=${seated.length}`)
  await move(deskToken, P.p12.appt, 'Done')
})

// A4 — « Terminer » on one patient ends only him.
S('A4', async () => {
  await waitFor(async () => (await terminers(chair.page).count()) === 6, 15000)
  await panelOf(chair.page).locator(`button[aria-label="Terminer la séance de ${N('p4')}"]`).click()
  const gone = await waitFor(async () => !(await nadiaSeated()).includes(N('p4')), 15000)
  const seated = await nadiaSeated()
  const panelCount = await waitFor(async () => (await terminers(chair.page).count()) === 5, 10000)
  const done = await inLane(desk.page, 'Done', N('p4'), 15000)
  gone && seated.length === 5 && panelCount && done && status('p4') === '4'
    ? ok('A4', 'p4 « Terminé », 5 still seated, panel shows 5 « Terminer »')
    : bad('A4', 'single Terminer', `gone=${gone} seated=${seated.length} panel5=${panelCount} deskDone=${done} status=${status('p4')}`)
})

// B1 — switch off with several seated: the next call ends them all (one-chair rule).
S('B1', async () => {
  const sw = switchOf(chair.page)
  await sw.scrollIntoViewIfNeeded().catch(() => { })
  await sw.click()
  const off = await waitFor(async () => (await sw.getAttribute('aria-checked')) === 'false' && !/Mes fauteuils/.test(await panelOf(chair.page).innerText()), 15000)
  const toast = await toastWith(chair.page, /Un seul fauteuil/)
  if (!off || !toast) bad('B1', 'switch off', `off=${off} toast=${toast}`)
  await move(deskToken, P.p9.appt, 'Waiting')
  const e = await pressNext(chair.page, N('p9')); if (e) return bad('B1', e)
  const before = ['p3', 'p5', 'p6', 'p7', 'p8']
  const allEnded = await waitFor(async () => { const s = await nadiaSeated(); return s.length === 1 && s[0] === N('p9') }, 15000)
  const statuses = before.map(k => status(k))
  await shot(chair.page, 'B1-one-chair-after-1440')
  off && toast && allEnded && statuses.every(s => s === '4')
    ? ok('B1', 'toast « Un seul fauteuil », p9 alone in the chair, the 5 others ended (status 4)')
    : bad('B1', 'back to one chair', `allEnded=${allEnded} seated=[${await nadiaSeated()}] statuses=${statuses}`)
  await move(deskToken, P.p9.appt, 'Done')
})

// B4 — « Pas là » with several chairs: only the absent one goes back.
S('B4', async () => {
  await setChairs(true)
  await openBoard(chair.page)
  if ((await switchOf(chair.page).getAttribute('aria-checked')) !== 'true') return bad('B4', 'switch not on after reload')
  await move(deskToken, P.p10.appt, 'Waiting'); await move(deskToken, P.p11.appt, 'Waiting')
  let e = await pressNext(chair.page, N('p10')); if (e) return bad('B4', e)
  e = await pressNext(chair.page, N('p11')); if (e) return bad('B4', e)
  const notHere = panelOf(chair.page).locator(`button[aria-label="${N('p11')} n'est pas là"]`)
  if (!(await waitFor(async () => (await notHere.count()) > 0, 10000))) return bad('B4', 'no « Pas là » on p11 in the panel')
  await notHere.click()
  const back = await inLane(desk.page, 'Waiting', N('p11'), 15000)
  const tag = back ? flat(await cardIn(desk.page, 'Waiting', N('p11')).innerText()) : ''
  const seated = await nadiaSeated()
  await shot(chair.page, 'B4-pas-la-1440')
  back && /Pas là/.test(tag) && seated.includes(N('p10')) && !seated.includes(N('p11'))
    ? ok('B4', `p11 back waiting « ${tag.slice(0, 60)} », p10 still seated`)
    : bad('B4', '« Pas là » with several chairs', `back=${back} tag=« ${tag} » seated=[${seated}]`)
})

for (const s of SCENARIOS) {
  try { await s.run() } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]) }
}

// Leave the copy as we found it: one chair, our cards closed.
await setChairs(false)
{
  const b = await board()
  for (const v of [...(b?.waiting ?? []), ...(b?.inChair ?? [])]) if (/ Pf[0-9a-z]{4}[a-z]$/.test(v.patientName)) await move(deskToken, v.appointmentId, 'Done')
}
pageErrors.length ? bad('PAGE', `${pageErrors.length} page error(s)`, pageErrors.join(' || ')) : ok('PAGE', 'no page errors')
await browser.close()
console.log('\n──────── RESULT')
const real = findings.filter(f => !f.skip)
findings.forEach(f => console.log(f))
console.log(real.length ? `RED (${real.length})` : 'ALL CLEAR')
