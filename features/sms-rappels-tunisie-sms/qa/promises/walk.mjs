// ⚠️ 2026-12-01 — « Rappels » was rebuilt (option A: band · chips · full-width log · side sheet). The /rappels rows
// below (A7, A8, A9's roll-over sentence, A10, B2, B3, C2b, E10, E11) were written against the old « Rappel SMS »
// card (`#rappels-sms`) and are superseded by `../redesign/walk.mjs`: A7/A8 → A1/A3, A10 → A5, B2/B3 → B4,
// C2b → C1/C2, E10/E11 → B3. The console rows here are unaffected.
// QA walk — Rappels : ce qui a été promis. Run from the scratchpad (playwright-core lives there):
//   node <repo>/features/sms-rappels-tunisie-sms/qa/promises/walk.mjs <scratchpad>
// Isolated stack: API :5099 (console site :5444) on clinic_sms_qa, web :3099, console :3444.
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRATCH = process.argv[2]
const pw = await import(pathToFileURL(path.join(SCRATCH, 'node_modules/playwright-core/index.js')).href)
const chromium = pw.chromium ?? pw.default?.chromium
const { totp } = await import(pathToFileURL(path.join(SCRATCH, 'totp.mjs')).href)

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SHOTS = path.join(HERE, 'shots')
fs.mkdirSync(SHOTS, { recursive: true })

const WEB = 'http://localhost:3099'
const CONSOLE = 'http://localhost:3444'
const API = 'http://localhost:5099/api'
const IBN = 'f64a8a75-94e1-4e08-a743-fa231abe438f'
const PATIENT = '41e9ecd7-0cf4-44d4-8a02-f34fb1a1d060' // Nadia Jelassi, +216 95 330 214, consent not recorded
const DOCTOR = '9ed3d280-e3a1-4f11-ad19-8c993dd0da93'
const SALMA = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', secret: '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO' }
// The console account is created on the DB copy by `platform-account create`; its one-time password and enrolment
// secret are saved to the scratchpad by the setup step, never committed.
const CONSOLE_ACCOUNT = {
  email: 'qa.sms@editeur.tn', password: 'QaSmsConsole2026!x',
  ...JSON.parse(fs.readFileSync(path.join(SCRATCH, 'console-account.json'), 'utf8')),
}
const STATE = path.join(SCRATCH, 'console-state.json')
const MARK = 'QA-SMS-PROMISES'
const MOCK_LOG = path.join(SCRATCH, 'sms-mock.log')
const SECRETARY = { email: 'qa.secretary@ibnkhaldoun.test', password: 'QaAudit2026!y' }
const DOCTOR_USER = { email: 'qa.doctor@ibnkhaldoun.test', password: 'QaAudit2026!y' }

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }

const sql = (q) => execSync(
  `docker exec clinic-postgres psql -U clinic_user -d clinic_sms_qa -tA -F "|" -c ${JSON.stringify(q)}`,
  { encoding: 'utf8' }).trim()

// ---- arrange: Ibn Khaldoun back to its pre-walk state (reverting this walk's own artefacts on the throwaway copy)
sql(`delete from "Notifications" where "AppointmentId" in (select "Id" from "Appointments" where "Notes" = '${MARK}')`)
sql(`delete from "Appointments" where "Notes" = '${MARK}'`)
sql(`delete from "MessagingAllowanceEntries" where "ClinicId" = '${IBN}'`)
sql(`delete from "StaffNotifications" where "ClinicId" = '${IBN}' and "MessagingAllowanceMonth" is not null`)
sql(`delete from "ClinicMessagingMonths" where "ClinicId" = '${IBN}' and "MonthKey" in ('2026-10', '2026-11')`)
sql(`update "ClinicSubscriptions" set "RemindersIncluded" = false, "RemindersIncludedChangedAtUtc" = null, "RemindersIncludedChangedBy" = null where "ClinicId" = '${IBN}'`)
sql(`update "ClinicReminderSettings" set "SmsEnabled" = null, "LeadTimeHours" = null where "ClinicId" = '${IBN}'`)

const browser = await chromium.launch({ channel: 'chrome', headless: true })

async function shot(page, id, w = null) {
  await page.mouse.move(0, 0).catch(() => {})
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, `${id}${w ? `-${w}` : ''}.png`), timeout: 15000 }).catch(() => {})
}
const mainOverflow = (page) => page.evaluate(() => {
  const m = document.querySelector('main') || document.documentElement
  return Math.max(m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth)
})
const visibleText = (page) => page.evaluate(() => document.body.innerText)
async function nextWindow() {
  const s = Math.floor(Date.now() / 1000) % 30
  await new Promise(r => setTimeout(r, (31 - s) * 1000))
}

// ---- console session
const consoleCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const cpage = await consoleCtx.newPage()
cpage.on('dialog', d => cpage.__dialog ? cpage.__dialog(d) : d.accept())

async function consoleSignIn() {
  // A fresh account: enrol the factor, note the codes, change the one-time password — once, then remembered.
  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { stage: 'new' }
  if (state.stage === 'new') {
    await cpage.goto(`${CONSOLE}/login`)
    await cpage.fill('#email', CONSOLE_ACCOUNT.email)
    await cpage.fill('#password', CONSOLE_ACCOUNT.temp)
    await cpage.fill('#totpCode', totp(CONSOLE_ACCOUNT.secret))
    await cpage.click('button[type=submit]')
    await cpage.getByRole('button', { name: /Enrôler le second facteur/ }).waitFor({ timeout: 30000 })
    await nextWindow()
    await cpage.fill('#totpCode', totp(CONSOLE_ACCOUNT.secret))
    await cpage.click('button[type=submit]')
    await cpage.getByRole('button', { name: /J.ai noté mes codes/ }).waitFor({ timeout: 30000 })
    fs.writeFileSync(STATE, JSON.stringify({ stage: 'enrolled' }))
    state.stage = 'enrolled'
    await nextWindow()
  }
  if (state.stage === 'enrolled') {
    await cpage.goto(`${CONSOLE}/login`)
    await cpage.fill('#email', CONSOLE_ACCOUNT.email)
    await cpage.fill('#password', CONSOLE_ACCOUNT.temp)
    await cpage.fill('#totpCode', totp(CONSOLE_ACCOUNT.secret))
    await cpage.click('button[type=submit]')
    await cpage.waitForURL(u => !u.toString().endsWith('/login'), { timeout: 30000 }).catch(() => {})
    await cpage.goto(`${CONSOLE}/mot-de-passe`)
    await cpage.locator('#currentPassword').waitFor({ timeout: 30000 })
    await cpage.fill('#currentPassword', CONSOLE_ACCOUNT.temp)
    await cpage.fill('#newPassword', CONSOLE_ACCOUNT.password)
    await cpage.click('button[type=submit]')
    await cpage.waitForURL(/login/, { timeout: 30000 })
    fs.writeFileSync(STATE, JSON.stringify({ stage: 'ready' }))
    await nextWindow()
  }
  await cpage.goto(`${CONSOLE}/login`)
  await cpage.fill('#email', CONSOLE_ACCOUNT.email)
  await cpage.fill('#password', CONSOLE_ACCOUNT.password)
  await cpage.fill('#totpCode', totp(CONSOLE_ACCOUNT.secret))
  await cpage.click('button[type=submit]')
  await cpage.waitForURL(/cabinets/, { timeout: 30000 })
}

// ---- web session (Salma, admin of Ibn Khaldoun)
const webCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const wpage = await webCtx.newPage()
async function webSignIn() {
  await wpage.goto(`${WEB}/login`)
  await wpage.fill('input[type=email]', SALMA.email)
  await wpage.fill('input[type=password]', SALMA.password)
  await wpage.getByRole('button', { name: /Se connecter/ }).click()
  const code = wpage.locator('input[inputmode=numeric]').first()
  await code.waitFor({ timeout: 20000 })
  await code.fill(totp(SALMA.secret))
  await wpage.waitForURL(u => !u.toString().includes('/login'), { timeout: 30000 })
  const t = await wpage.evaluate(async () => (await (await fetch('/bff/auth/token')).json()).accessToken)
  // The « Séance terminée » queue (`clinic:pvr-snooze`) swallows clicks: snooze every pending review for the walk.
  const reviews = await (await fetch(`${API}/notifications/pending-reviews`, { headers: { Authorization: `Bearer ${t}` } })).json()
  const until = Date.now() + 7 * 24 * 3600 * 1000
  const snooze = Object.fromEntries((Array.isArray(reviews) ? reviews : []).map(r => [r.id, until]))
  await webCtx.addInitScript((v) => {
    try {
      const cur = JSON.parse(localStorage.getItem('clinic:pvr-snooze') || '{}')
      localStorage.setItem('clinic:pvr-snooze', JSON.stringify({ ...JSON.parse(v), ...cur }))
    } catch {}
  }, JSON.stringify(snooze))
  return t
}
// A `goto` that only changes the hash does not reload the page — always leave first.
async function gotoFresh(page, url) {
  if (page === wpage && token) await resnooze()
  await page.goto('about:blank')
  await page.goto(url)
}
// Real visits of the copy end while the walk runs, each raising « Séance terminée »: snooze the queue again first.
async function resnooze() {
  const reviews = await (await fetch(`${API}/notifications/pending-reviews`, { headers: { Authorization: `Bearer ${token}` } })).json().catch(() => [])
  const until = Date.now() + 7 * 24 * 3600 * 1000
  const snooze = JSON.stringify(Object.fromEntries((Array.isArray(reviews) ? reviews : []).map(r => [r.id, until])))
  await wpage.goto(`${WEB}/manifest.webmanifest`).catch(() => {})
  await wpage.evaluate((v) => { try { localStorage.setItem('clinic:pvr-snooze', v) } catch {} }, snooze).catch(() => {})
}

let token = null
async function api(method, url, body) {
  const r = await fetch(`${API}${url}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  return { status: r.status, body: text }
}
function bookIn(days) {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + days); d.setUTCHours(9, 0, 0, 0)
  return d
}
async function book(days) {
  const at = bookIn(days)
  const r = await api('POST', '/appointments', {
    patientId: PATIENT, doctorId: DOCTOR, appointmentDateTime: at.toISOString(), durationMinutes: 30,
    allowOutsideWorkingHours: true, allowOverlap: true, notes: MARK,
  })
  let id = null
  try { const j = JSON.parse(r.body); id = j.id ?? j.value?.id ?? null } catch {}
  return { ...r, at, id }
}
async function bookAt(at) {
  const r = await api('POST', '/appointments', {
    patientId: PATIENT, doctorId: DOCTOR, appointmentDateTime: at.toISOString(), durationMinutes: 30,
    allowOutsideWorkingHours: true, allowOverlap: true, notes: MARK,
  })
  let id = null
  try { const j = JSON.parse(r.body); id = j.id ?? j.value?.id ?? null } catch {}
  return { ...r, at, id }
}
// An appointment whose 24 h reminder falls due `minutes` from now.
const dueIn = (minutes) => bookAt(new Date(Date.now() + (24 * 60 + minutes) * 60000))
async function waitUntil(fn, timeoutMs, everyMs = 10000) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return null
    await new Promise(r => setTimeout(r, everyMs))
  }
}
const rowOf = (apptId) => sql(`select "Status" || '|' || coalesce("ErrorMessage", '') from "Notifications" where "AppointmentId" = '${apptId}' and "Type" = 2 order by "ScheduledFor" limit 1`)
const monthNow = () => sql(`select "AllowanceMessages" || '|' || coalesce("CarriedInMessages"::text,'null') || '|' || "ConsumedMessages" from "ClinicMessagingMonths" where "ClinicId" = '${IBN}' and "MonthKey" = '2026-11'`)
const mockSms = () => fs.existsSync(MOCK_LOG)
  ? fs.readFileSync(MOCK_LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.url === '/sms')
  : []
async function passwordSignIn(ctx, who) {
  const p = await ctx.newPage()
  await p.goto(`${WEB}/login`)
  await p.fill('input[type=email]', who.email)
  await p.fill('input[type=password]', who.password)
  await p.getByRole('button', { name: /Se connecter/ }).click()
  await p.waitForURL(u => !u.toString().includes('/login'), { timeout: 30000 })
  return p
}

const bookedWhileOff = []

const smsRows = (apptId) => apptId
  ? sql(`select "ScheduledFor" from "Notifications" where "AppointmentId" = '${apptId}' and "Type" = 2 order by 1`)
  : ''

async function fiche() {
  await cpage.goto(`${CONSOLE}/cabinets/${IBN}`)
  // « Rappels », or « Rappels (SMS et WhatsApp) » where WhatsApp is offered.
  await cpage.locator('#messaging-heading').waitFor({ timeout: 30000 })
  return cpage.locator('section[aria-labelledby="messaging-heading"]')
}
async function figure(section, label) {
  return (await section.locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd').first().innerText()).trim()
}

const SCENARIOS = [
  { id: 'SETUP-web', run: async () => { token = await webSignIn(); ok('SETUP-web', `web signed in (token ${token ? 'ok' : 'MISSING'})`) } },
  { id: 'SETUP-console', run: async () => { await consoleSignIn(); ok('SETUP-console', 'console signed in') } },

  { id: 'D1a', run: async () => {
    await cpage.goto(`${CONSOLE}/cabinets`)
    await cpage.waitForTimeout(2500)
    const t = await visibleText(cpage)
    await shot(cpage, 'D1a-portfolio-before')
    t.includes('Non inclus') ? ok('D1a', 'portfolio shows « Non inclus »') : bad('D1a', 'no « Non inclus » in the portfolio', t.slice(0, 300))
  } },

  { id: 'A1', run: async () => {
    const s = await fiche()
    const t = await s.innerText()
    await shot(cpage, 'A1-fiche-off')
    ;/Rappels inclus :\s*non/.test(t) ? ok('A1', '« Rappels inclus : non »') : bad('A1', 'state line missing', t.slice(0, 300))
    t.includes('Rappels non inclus') ? ok('A1', 'note « Rappels non inclus »') : bad('A1', 'note missing')
    ;(await s.getByRole('button', { name: /Activer les rappels/ }).count()) ? ok('A1', 'button « Activer les rappels »') : bad('A1', 'button missing')
  } },

  { id: 'B4a', run: async () => {
    const r = await book(3)
    if (r.status >= 300 || !r.id) return bad('B4a', `booking refused (${r.status})`, r.body.slice(0, 200))
    bookedWhileOff.push(r.id)
    const rows = smsRows(r.id)
    rows === '' ? ok('B4a', 'option off: no SMS row for a new booking') : bad('B4a', 'SMS row created while not included', rows)
  } },

  { id: 'A2', run: async () => {
    const s = await fiche()
    await s.getByRole('button', { name: /Activer les rappels/ }).click()
    await cpage.waitForFunction(() => /Rappels inclus :\s*oui/.test(document.body.innerText), null, { timeout: 15000 })
    const s2 = await fiche()
    const t = await s2.innerText()
    await shot(cpage, 'A2-fiche-on')
    const standing = await figure(s2, 'Forfait mensuel')
    standing.replace(/\s/g, '') === '200' ? ok('A2', `« Forfait mensuel » ${standing}`) : bad('A2', 'standing figure', standing)
    t.includes('Rappels inclus : 200 messages par mois.') ? ok('A2', 'entry note present') : bad('A2', 'entry note missing', t.slice(0, 400))
  } },

  { id: 'A3', run: async () => {
    const inc = sql(`select "RemindersIncluded" from "ClinicSubscriptions" where "ClinicId" = '${IBN}'`)
    const entry = sql(`select "Messages", "EffectiveMonth" from "MessagingAllowanceEntries" where "ClinicId" = '${IBN}' and not "IsCancelled" order by "RecordedAtUtc" desc limit 1`)
    const journal = sql(`select count(*) from "PlatformAccessEntries" where "ClinicId" = '${IBN}' and "Action" = 11`)
    inc === 't' ? ok('A3', 'RemindersIncluded = true') : bad('A3', 'flag', inc)
    entry === '200|2026-11' ? ok('A3', `entry ${entry}`) : bad('A3', 'entry', entry)
    Number(journal) >= 1 ? ok('A3', `journal rows ${journal}`) : bad('A3', 'no journal row')
  } },

  { id: 'A6', run: async () => {
    const r = await book(3)
    if (r.status >= 300 || !r.id) return bad('A6', `booking refused (${r.status})`, r.body.slice(0, 200))
    const rows = smsRows(r.id).split('\n').filter(Boolean)
    const expected = new Date(r.at.getTime() - 24 * 3600 * 1000)
    if (rows.length !== 1) return bad('A6', `expected 1 SMS row, got ${rows.length}`, rows.join(', '))
    const got = new Date(rows[0].replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'))
    Math.abs(got - expected) < 60000 ? ok('A6', `one SMS at ${rows[0]} (24 h before)`) : bad('A6', 'send time', `${rows[0]} vs ${expected.toISOString()}`)
  } },

  { id: 'A4', run: async () => {
    await fiche()
    await cpage.getByRole('button', { name: /Enregistrer un forfait/ }).click()
    const dlg = cpage.getByRole('dialog')
    await dlg.waitFor()
    await shot(cpage, 'A4-sheet')
    const checked = await dlg.locator('label', { hasText: 'Ajouter chaque mois' }).locator('input[type=radio]').isChecked()
    checked ? ok('A4', '« Ajouter chaque mois » selected by default') : bad('A4', 'default radio is not « Ajouter chaque mois »')
    ;(await dlg.getByText('Rappels à ajouter chaque mois').count()) ? ok('A4', 'field label') : bad('A4', 'field label missing')
  } },

  { id: 'A5', run: async () => {
    const dlg = cpage.getByRole('dialog')
    await dlg.getByLabel(/Rappels à ajouter chaque mois/).fill('200')
    await dlg.getByLabel('Forfait offert').check()
    await dlg.getByRole('button', { name: /^Enregistrer/ }).last().click()
    await cpage.waitForTimeout(2500)
    const outcome = await dlg.innerText().catch(() => '')
    await shot(cpage, 'A5-sheet-after')
    await cpage.keyboard.press('Escape')
    const s = await fiche()
    const standing = await figure(s, 'Forfait mensuel')
    standing.replace(/\s/g, '') === '400' ? ok('A5', `« Forfait mensuel » ${standing}`) : bad('A5', 'standing after +200', `${standing} · ${outcome.slice(0, 200)}`)
    ;(await s.innerText()).includes('Ajout de 200 par mois (200 → 400).') ? ok('A5', 'entry note') : bad('A5', 'entry note missing')
  } },

  { id: 'B7', run: async () => {
    const s = await fiche()
    cpage.__dialog = (d) => d.dismiss()
    await s.getByRole('button', { name: /Couper les rappels/ }).click()
    await cpage.waitForTimeout(1500)
    cpage.__dialog = null
    ;/Rappels inclus :\s*oui/.test(await s.innerText()) ? ok('B7', 'dismissed confirm changes nothing') : bad('B7', 'state changed after dismiss')
  } },

  { id: 'ARRANGE-A9', run: async () => {
    // No product path makes a carry inside one month: insert this month's row as the daily pass would, with 140 carried.
    // A carry the chain agrees with: October (after roll-over existed) left 140 — 200 granted, 60 sent. Any later
    // refold recomputes November from it and keeps 140, which a bare 140 on November alone would not survive.
    sql(`insert into "ClinicMessagingMonths" ("Id","ClinicId","MonthKey","AllowanceMessages","ConsumedMessages","CarriedInMessages","CreatedAt") values (gen_random_uuid(), '${IBN}', '2026-10', 200, 60, 0, now()) on conflict ("ClinicId","MonthKey") do update set "AllowanceMessages" = 200, "ConsumedMessages" = 60, "CarriedInMessages" = 0`)
    sql(`insert into "ClinicMessagingMonths" ("Id","ClinicId","MonthKey","AllowanceMessages","ConsumedMessages","CarriedInMessages","CreatedAt") values (gen_random_uuid(), '${IBN}', '2026-11', 400, 0, 140, now()) on conflict ("ClinicId","MonthKey") do update set "AllowanceMessages" = 400, "CarriedInMessages" = 140`)
    ok('ARRANGE-A9', 'October left 140 (200 granted, 60 sent); November = 400 + 140 carried (SQL arrangement)')
  } },

  { id: 'A9', run: async () => {
    await wpage.goto(`${WEB}/rappels`)
    await wpage.getByText('Forfait de rappels').first().waitFor({ timeout: 30000 })
    await wpage.waitForFunction(() => /restants? sur/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {})
    const t = await visibleText(wpage)
    await shot(wpage, 'A9-rappels-strip', 1440)
    ;/540 restants sur 540|restants? sur 540/.test(t.replace(/\u202f|\u00a0/g, ' ')) ? ok('A9', '« … sur 540 »') : bad('A9', 'available figure', (t.match(/.{0,40}restant.{0,40}/) || [''])[0])
    t.includes('dont 140 reportés') ? ok('A9', '« dont 140 reportés »') : bad('A9', 'carried line missing')
    ;/nouveau forfait le 01\/12\/2026/.test(t) ? ok('A9', '« nouveau forfait le 01/12/2026 »') : bad('A9', 'renewal wording', (t.match(/.{0,30}forfait le.{0,20}/) || [''])[0])
    t.includes('Les rappels non utilisés passent au mois suivant') ? ok('A9', 'roll-over sentence') : bad('A9', 'roll-over sentence missing')
  } },

  { id: 'D3', run: async () => {
    const t = await visibleText(wpage)
    ;/Envoyés|En attente|Échecs|Bloqués/i.test(t) ? ok('D3', 'counters render') : bad('D3', 'counters missing')
    ;(await wpage.locator('table').count()) + (await wpage.getByText(/Aucun rappel/).count()) > 0 ? ok('D3', 'log renders') : bad('D3', 'log missing')
  } },

  { id: 'A10', run: async () => {
    const hist = wpage.getByText('540 (dont 140 reportés)')
    ;(await hist.count()) > 0 ? ok('A10', 'history « 540 (dont 140 reportés) »') : bad('A10', 'history line missing')
  } },

  { id: 'C2a', run: async () => {
    for (const [w, h] of [[320, 740], [1536, 730]]) {
      await wpage.setViewportSize({ width: w, height: h })
      await wpage.goto(`${WEB}/rappels`)
      await wpage.getByText('Forfait de rappels').first().waitFor({ timeout: 30000 })
      await wpage.waitForTimeout(1500)
      const o = await mainOverflow(wpage)
      await shot(wpage, 'C2a-rappels-included', `${w}x${h}`)
      o <= 1 ? ok('C2a', `/rappels included at ${w}×${h}: no horizontal overflow`) : bad('C2a', `/rappels overflow ${o}px at ${w}`)
    }
    await wpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'A7', run: async () => {
    await gotoFresh(wpage, `${WEB}/rappels#rappels-sms`)
    const card = wpage.locator('#rappels-sms')
    await card.waitFor({ timeout: 30000 })
    await card.locator('#sms-reminders-enabled').waitFor({ timeout: 30000 }).catch(() => {})
    const t = await card.innerText()
    await shot(wpage, 'A7-settings-included', 1440)
    t.includes('Activés') ? ok('A7', 'badge « Activés »') : bad('A7', 'badge', t.slice(0, 200))
    !t.includes('Non inclus') ? ok('A7', 'no « Non inclus »') : bad('A7', '« Non inclus » shown while included')
    const sw = card.locator('#sms-reminders-enabled')
    ;(await sw.count()) && (await sw.getAttribute('data-state')) === 'checked' ? ok('A7', 'switch on by default') : bad('A7', 'switch not on', String(await sw.getAttribute('data-state').catch(() => 'absent')))
  } },

  { id: 'A8', run: async () => {
    const card = wpage.locator('#rappels-sms')
    const second = card.getByRole('button', { name: /^12 h avant$/ })
    await second.click()
    const t = await card.innerText()
    await shot(wpage, 'A8-two-sends', 1440)
    t.includes('2 envois : chaque rendez-vous compte pour 2 messages.') ? ok('A8', 'two-send note shown') : bad('A8', 'two-send note missing', t.slice(0, 400))
    await second.click() // untick — nothing saved
  } },

  { id: 'C2b', run: async () => {
    for (const [w, h] of [[320, 740], [1536, 730]]) {
      await wpage.setViewportSize({ width: w, height: h })
      await gotoFresh(wpage, `${WEB}/rappels#rappels-sms`)
      await wpage.locator('#rappels-sms').waitFor({ timeout: 30000 })
      await wpage.waitForTimeout(1500)
      const o = await mainOverflow(wpage)
      await wpage.locator('#rappels-sms').scrollIntoViewIfNeeded()
      await shot(wpage, 'C2b-settings-included', `${w}x${h}`)
      o <= 1 ? ok('C2b', `/settings included at ${w}×${h}: no overflow`) : bad('C2b', `/settings overflow ${o}px at ${w}`)
    }
    await wpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'B1', run: async () => {
    const s = await fiche()
    cpage.__dialog = (d) => d.accept()
    await s.getByRole('button', { name: /Couper les rappels/ }).click()
    await cpage.waitForFunction(() => /Rappels inclus :\s*non/.test(document.body.innerText), null, { timeout: 15000 })
    cpage.__dialog = null
    const s2 = await fiche()
    await shot(cpage, 'B1-fiche-off-again')
    const standing = await figure(s2, 'Forfait mensuel')
    standing.replace(/\s/g, '') === '0' ? ok('B1', '« Forfait mensuel » 0') : bad('B1', 'standing after off', standing)
    ;(await s2.innerText()).includes('Rappels non inclus') ? ok('B1', 'note back') : bad('B1', 'note missing')
  } },

  { id: 'B2', run: async () => {
    await gotoFresh(wpage, `${WEB}/rappels#rappels-sms`)
    const card = wpage.locator('#rappels-sms')
    await card.waitFor({ timeout: 30000 })
    await card.getByText(/ne sont pas inclus/).waitFor({ timeout: 30000 }).catch(() => {})
    const t = await card.innerText()
    await shot(wpage, 'B2-settings-not-included', 1440)
    t.includes('Non inclus') ? ok('B2', 'badge « Non inclus »') : bad('B2', 'badge', t.slice(0, 200))
    ;(await card.getByRole('link', { name: 'Abonnement' }).count()) ? ok('B2', 'link « Abonnement »') : bad('B2', 'link missing')
    ;(await card.locator('#sms-reminders-enabled').count()) === 0 ? ok('B2', 'no switch') : bad('B2', 'switch still offered')
  } },

  { id: 'B3', run: async () => {
    await wpage.goto(`${WEB}/rappels`)
    await wpage.getByText('Forfait de rappels').first().waitFor({ timeout: 30000 })
    await wpage.waitForTimeout(2000)
    const t = await visibleText(wpage)
    await shot(wpage, 'B3-rappels-not-included', 1440)
    t.includes('Les rappels ne sont pas inclus dans votre abonnement') ? ok('B3', 'not-included sentence') : bad('B3', 'sentence missing')
    !/restants? sur/.test(t) ? ok('B3', 'no « restants sur »') : bad('B3', 'figures still shown')
  } },

  { id: 'C2c', run: async () => {
    await wpage.setViewportSize({ width: 320, height: 740 })
    for (const url of ['/rappels', '/rappels#rappels-sms']) {
      await gotoFresh(wpage, `${WEB}${url}`)
      await wpage.waitForTimeout(3000)
      const o = await mainOverflow(wpage)
      await shot(wpage, `C2c-${url.replace(/[^a-z]/g, '')}-not-included`, '320')
      o <= 1 ? ok('C2c', `${url} not included at 320: no overflow`) : bad('C2c', `${url} overflow ${o}px at 320`)
    }
    await wpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'B4', run: async () => {
    const r = await book(4)
    if (r.status >= 300 || !r.id) return bad('B4', `booking refused (${r.status})`, r.body.slice(0, 200))
    bookedWhileOff.push(r.id)
    const rows = smsRows(r.id)
    rows === '' ? ok('B4', 'after « Couper »: no SMS row for a new booking') : bad('B4', 'SMS row created while off', rows)
  } },

  { id: 'B5', run: async () => {
    const s = await fiche()
    await s.getByRole('button', { name: /Activer les rappels/ }).click()
    await cpage.waitForFunction(() => /Rappels inclus :\s*oui/.test(document.body.innerText), null, { timeout: 15000 })
    const s2 = await fiche()
    const standing = await figure(s2, 'Forfait mensuel')
    standing.replace(/\s/g, '') === '400' ? ok('B5', 'back on at 400 (the last figure)') : bad('B5', 'standing after re-enable', standing)
  } },

  // Switching a cabinet on must cover the visits it had ALREADY booked — « 24 h avant le rendez-vous » is the promise.
  { id: 'G1', run: async () => {
    if (bookedWhileOff.length === 0) return skip('G1', 'no booking was made while off')
    const missing = bookedWhileOff.filter(id => smsRows(id) === '')
    missing.length === 0
      ? ok('G1', `${bookedWhileOff.length} visit(s) booked while off now have their SMS`)
      : bad('G1', `${missing.length} of ${bookedWhileOff.length} visit(s) booked before « Activer » have no SMS reminder`)
  } },

  { id: 'B6', run: async () => {
    const env = {
      ...process.env,
      ConnectionStrings__DefaultConnection: 'Host=localhost;Port=5432;Database=clinic_sms_qa;Username=clinic_user;Password=clinic_password',
      ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development',
      DataProtection__KeyRingPath: 'C:/Users/Oumayma Benkhalifa/Desktop/clinic-management/api/ClinicManagement.API/.local/dataprotection-keys',
    }
    const apiDir = path.resolve(HERE, '../../../../api/ClinicManagement.API')
    try {
      execSync(`dotnet run --no-build --no-launch-profile -- messaging-grant --clinic ${IBN} --add 50`, { cwd: apiDir, env, encoding: 'utf8', stdio: 'pipe' })
    } catch (e) { return bad('B6', 'verb failed', (e.stdout || '') + (e.stderr || '')) }
    const entry = sql(`select "Messages", "EffectiveMonth", "Note" from "MessagingAllowanceEntries" where "ClinicId" = '${IBN}' and not "IsCancelled" order by "RecordedAtUtc" desc limit 1`)
    entry.startsWith('450|2026-11|Ajout de 50 par mois (400 → 450).') ? ok('B6', entry) : bad('B6', 'entry', entry)
    const month = sql(`select "AllowanceMessages" from "ClinicMessagingMonths" where "ClinicId" = '${IBN}' and "MonthKey" = '2026-11'`)
    month === '450' ? ok('B6', 'month row refolded to 450') : bad('B6', 'month row', month)
  } },

  // ---- deeper pass (run 2) ------------------------------------------------------------------------------------

  // Two send times saved through the card → two SMS per booking; back to one → one.
  { id: 'E13', run: async () => {
    const save = async () => {
      await card.getByRole('button', { name: /^Enregistrer$/ }).click()
      await wpage.locator('[data-sonner-toast]', { hasText: /Rappels SMS (activés|enregistrés)/ }).last().waitFor({ timeout: 15000 })
    }
    await gotoFresh(wpage, `${WEB}/rappels#rappels-sms`)
    const card = wpage.locator('#rappels-sms')
    await card.locator('#sms-reminders-enabled').waitFor({ timeout: 30000 })
    const pre = await book(4)
    const preBefore = smsRows(pre.id).split('\n').filter(Boolean).length
    await card.getByRole('button', { name: /^12 h avant$/ }).click()
    await save()
    const saved = sql(`select "LeadTimeHours" from "ClinicReminderSettings" where "ClinicId" = '${IBN}'`)
    const preAfter = smsRows(pre.id).split('\n').filter(Boolean).length
    preBefore === 1 && preAfter === 2
      ? ok('E13', 'a visit booked before the change follows the new send times (1 → 2 SMS rows)')
      : bad('E13', 'visit booked before the change did not follow the new send times', `${preBefore} → ${preAfter}`)
    const two = await book(5)
    const twoRows = smsRows(two.id).split('\n').filter(Boolean).length
    twoRows === 2 ? ok('E13', `two send times (${saved}) → 2 SMS rows`) : bad('E13', `expected 2 rows with « La veille » + « 12 h avant »`, `${twoRows} · saved ${saved}`)
    await card.getByRole('button', { name: /^12 h avant$/ }).click()
    await save()
    const one = await book(6)
    const oneRows = smsRows(one.id).split('\n').filter(Boolean).length
    oneRows === 1 ? ok('E13', 'back to one send time → 1 SMS row') : bad('E13', 'expected 1 row', String(oneRows))
    const twoBack = smsRows(two.id).split('\n').filter(Boolean).length
    twoBack === 1 ? ok('E13', 'the visit booked with two send times is back to 1 SMS row') : bad('E13', 'two-send-time visit not re-synced', String(twoBack))
  } },

  // The cabinet's own switch is a pause: off → no SMS, badge « Désactivés »; on again → back.
  { id: 'E18', run: async () => {
    await gotoFresh(wpage, `${WEB}/rappels#rappels-sms`)
    const card = wpage.locator('#rappels-sms')
    const sw = card.locator('#sms-reminders-enabled')
    await sw.waitFor({ timeout: 30000 }).catch(async (e) => {
      await shot(wpage, 'E18-no-switch')
      throw new Error(`${e.message} — on screen: ${(await visibleText(wpage)).replace(/\s+/g, ' ').slice(0, 300)}`)
    })
    await sw.click()
    await card.getByRole('button', { name: /^Enregistrer$/ }).click()
    await wpage.locator('[data-sonner-toast]', { hasText: 'Rappels SMS enregistrés' }).last().waitFor({ timeout: 15000 })
    const badge = await card.innerText()
    badge.includes('Désactivés') ? ok('E18', 'paused → badge « Désactivés »') : bad('E18', 'badge after pause', badge.slice(0, 120))
    const r = await book(7)
    smsRows(r.id) === '' ? ok('E18', 'paused → no SMS for a new booking') : bad('E18', 'SMS row while paused')
    await sw.click()
    await card.getByRole('button', { name: /^Enregistrer$/ }).click()
    await wpage.locator('[data-sonner-toast]', { hasText: 'Rappels SMS activés' }).last().waitFor({ timeout: 15000 })
    ;(await card.innerText()).includes('Activés') ? ok('E18', 'resumed → « Activés »') : bad('E18', 'badge after resume')
    smsRows(r.id) !== '' ? ok('E18', 'resumed → the visit booked during the pause now has its SMS') : bad('E18', 'visit booked during the pause still has no SMS after resume')
  } },

  // Carried messages count in « presque épuisé », not in « épuisé »: 540 sent of 450 + 140 carried is 91,5 %.
  { id: 'E4', run: async () => {
    sql(`update "ClinicMessagingMonths" set "ConsumedMessages" = 540 where "ClinicId" = '${IBN}' and "MonthKey" = '2026-11'`)
    ok('E4', `arranged (SQL): ${monthNow()} — forfait|carried|sent`)
    await cpage.goto(`${CONSOLE}/cabinets?messaging=near`)
    await cpage.waitForTimeout(2500)
    const near = await visibleText(cpage)
    await shot(cpage, 'E4-near')
    near.replace(/\s/g, '').includes('540/590') ? ok('E4', '« presque épuisé » lists the cabinet at 540 / 590') : bad('E4', 'cabinet missing from « presque épuisé »', near.slice(0, 400))
    await cpage.goto(`${CONSOLE}/cabinets?messaging=exhausted`)
    await cpage.waitForTimeout(2500)
    const ex = await visibleText(cpage)
    !ex.replace(/\s/g, '').includes('540/590') ? ok('E4', '« épuisé » does not list it') : bad('E4', 'listed as épuisé although 50 remain')
    const s = await fiche()
    const [cm, rep, rest] = [await figure(s, 'Ce mois-ci'), await figure(s, 'Reportés'), await figure(s, 'Restants')]
    cm.replace(/\s/g, '') === '590' && rep.replace(/\s/g, '') === '140' && rest.replace(/\s/g, '') === '50'
      ? ok('E4', `fiche: Ce mois-ci ${cm} · Reportés ${rep} · Restants ${rest}`)
      : bad('E4', 'fiche figures', `${cm} · ${rep} · ${rest}`)
    await gotoFresh(wpage, `${WEB}/rappels`)
    await wpage.waitForFunction(() => /restants? sur/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {})
    const t = (await visibleText(wpage)).replace(/[  ]/g, ' ')
    await shot(wpage, 'E4-rappels-near', 1440)
    ;/50 restants sur 590/.test(t) ? ok('E4', '/rappels « 50 restants sur 590 »') : bad('E4', '/rappels figure', (t.match(/.{0,30}restant.{0,30}/) || [''])[0])
  } },

  // A real reminder through the (fake) gateway: sent, counted, one SMS of ≤ 157 GSM characters, and the warning
  // thresholds measured on what can be spent (541 / 590 → 80 % only).
  { id: 'E1', run: async () => {
    const before = mockSms().length
    const r = await dueIn(2)
    if (!r.id) return bad('E1', `booking refused (${r.status})`, r.body.slice(0, 200))
    // The hosted profile's egress guard refuses any address on this machine (by design, no setting lifts it), so the
    // fake gateway is unreachable: what this row CAN prove is that the forfait gate let the reminder through to it.
    const tried = await waitUntil(() => {
      const t = sql(`select "Status" || '|' || "RetryCount" || '|' || coalesce("ErrorMessage",'') from "Notifications" where "AppointmentId" = '${r.id}' and "Type" = 2 limit 1`)
      return /^(1|3)\|[1-9]/.test(t) || t.startsWith('2|') ? t : null
    }, 5 * 60000)
    tried ? ok('E1', `not held — handed to the gateway (${tried})`) : bad('E1', 'reminder never reached the gateway', rowOf(r.id))
    if (!mockSms().slice(before).length) return skip('E1-gateway', 'the hosted egress guard refuses a gateway on this machine; the send path and counting are unit-tested')
    ok('E1', 'reminder sent by the dispatcher')
    const calls = mockSms().slice(before)
    const body = calls.length ? JSON.parse(calls[calls.length - 1].body) : null
    body && body.to === '21695330214' && body.sender === 'APEXA'
      ? ok('E1', `gateway got to=${body.to} sender=${body.sender}`) : bad('E1', 'gateway request', JSON.stringify(body))
    if (body) {
      const msg = body.message
      msg.length <= 157 ? ok('E1', `message ${msg.length} ≤ 157: « ${msg} »`) : bad('E1', `message ${msg.length} > 157`, msg)
      ;/^[\x0A\x0D\x20-\x7E£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà]*$/.test(msg) ? ok('E1', 'GSM-7 only') : bad('E1', 'non-GSM characters in the SMS', msg)
      ;/Nadia|Jelassi/.test(msg) && /\d{2}\/\d{2}\/\d{4}/.test(msg) ? ok('E1', 'names the patient and the date') : bad('E1', 'patient or date missing', msg)
    }
    const m = monthNow()
    m.endsWith('|541') ? ok('E1', `counted: ${m}`) : bad('E1', 'consumption', m)
    const th = sql(`select string_agg("MessagingThresholdPercent"::text, ',' order by "MessagingThresholdPercent") from "StaffNotifications" where "ClinicId" = '${IBN}' and "MessagingAllowanceMonth" = '2026-11'`)
    th === '80' ? ok('E1', 'warnings: 80 % only (measured on 590)') : bad('E1', 'warning thresholds', th || '(none)')
  } },

  // The console's cancel preview counts carried messages in « restants » but not in « forfait ».
  { id: 'E7', run: async () => {
    const s = await fiche()
    const newestLive = s.getByRole('button', { name: /Annuler l'allocation de 450 rappels/ }).first()
    await newestLive.click()
    const dlg = cpage.getByRole('alertdialog').or(cpage.getByRole('dialog')).first()
    await dlg.waitFor({ timeout: 15000 })
    await cpage.waitForTimeout(1500)
    const t = await dlg.innerText()
    await shot(cpage, 'E7-cancel-preview')
    ;/400 rappels/.test(t) ? ok('E7', 'preview: forfait de ce mois → 400') : bad('E7', 'preview forfait', t.slice(0, 500))
    ;/épuisé/.test(t) ? ok('E7', 'preview: « épuisé » (400 + 140 ≤ 540)') : bad('E7', 'preview exhaustion', t.slice(0, 500))
    await cpage.keyboard.press('Escape')
  } },

  // Spent to the last message: the strip says so, the next reminder is held, « Ajouter chaque mois » releases it.
  { id: 'E3', run: async () => {
    sql(`update "ClinicMessagingMonths" set "ConsumedMessages" = "AllowanceMessages" + "CarriedInMessages" where "ClinicId" = '${IBN}' and "MonthKey" = '2026-11'`)
    ok('E3', `arranged (SQL): ${monthNow()}`)
    await gotoFresh(wpage, `${WEB}/rappels`)
    await wpage.getByText('Forfait de rappels').first().waitFor({ timeout: 30000 })
    await wpage.waitForTimeout(2000)
    const t = await visibleText(wpage)
    await shot(wpage, 'E3-rappels-exhausted', 1440)
    t.includes('Votre forfait est épuisé') && /un nouveau\s+forfait s.ajoute le 01\/12\/2026/.test(t)
      ? ok('E3', '« épuisé » + « un nouveau forfait s\'ajoute le 01/12/2026 »') : bad('E3', 'exhausted wording', (t.match(/.{0,80}épuisé.{0,120}/) || [''])[0])
    const r = await dueIn(2)
    const held = await waitUntil(() => rowOf(r.id).startsWith('4|') ? rowOf(r.id) : null, 6 * 60000)
    held && /épuisé/i.test(held) ? ok('E3', `held: ${held}`) : bad('E3', 'not held as exhausted', rowOf(r.id))
    await fiche()
    await cpage.getByRole('button', { name: /Enregistrer un forfait/ }).click()
    const dlg = cpage.getByRole('dialog')
    await dlg.getByLabel(/Rappels à ajouter chaque mois/).fill('10')
    await dlg.getByLabel('Forfait offert').check()
    await dlg.getByRole('button', { name: /^Enregistrer le forfait$/ }).click()
    await cpage.waitForTimeout(2500)
    await cpage.keyboard.press('Escape')
    const released = await waitUntil(() => !rowOf(r.id).startsWith('4|') ? rowOf(r.id) : null, 4 * 60000)
    released ? ok('E3', `« Ajouter chaque mois » +10 released it (${released})`) : bad('E3', 'not released after +10', rowOf(r.id))
  } },

  // Switching off with a reminder about to leave parks it under its own sentence; a double-clicked « Activer »
  // records once and releases it.
  { id: 'E2', run: async () => {
    const r = await dueIn(2)
    const s = await fiche()
    cpage.__dialog = (d) => d.accept()
    await s.getByRole('button', { name: /Couper les rappels/ }).click()
    await cpage.waitForFunction(() => /Rappels inclus :\s*non/.test(document.body.innerText), null, { timeout: 15000 })
    cpage.__dialog = null
    const parked = await waitUntil(() => rowOf(r.id).startsWith('4|') ? rowOf(r.id) : null, 6 * 60000)
    parked && parked.includes('Rappels non inclus dans l\'abonnement de ce cabinet')
      ? ok('E2', `parked: ${parked}`) : bad('E2', 'parked reason', rowOf(r.id))
    await gotoFresh(wpage, `${WEB}/rappels`)
    await wpage.waitForTimeout(3000)
    ;(await visibleText(wpage)).includes('Rappels non inclus dans l\'abonnement de ce cabinet')
      ? ok('E2', '/rappels log shows the reason') : bad('E2', 'reason not on /rappels')
    await shot(wpage, 'E2-rappels-parked', 1440)
    const journalBefore = Number(sql(`select count(*) from "PlatformAccessEntries" where "ClinicId" = '${IBN}' and "Action" = 11`))
    const entriesBefore = Number(sql(`select count(*) from "MessagingAllowanceEntries" where "ClinicId" = '${IBN}'`))
    const s2 = await fiche()
    await s2.getByRole('button', { name: /Activer les rappels/ }).dblclick()
    await cpage.waitForFunction(() => /Rappels inclus :\s*oui/.test(document.body.innerText), null, { timeout: 15000 })
    await cpage.waitForTimeout(2000)
    const journalAfter = Number(sql(`select count(*) from "PlatformAccessEntries" where "ClinicId" = '${IBN}' and "Action" = 11`))
    const entriesAfter = Number(sql(`select count(*) from "MessagingAllowanceEntries" where "ClinicId" = '${IBN}'`))
    journalAfter - journalBefore === 1 && entriesAfter - entriesBefore === 1
      ? ok('E2', 'double-click « Activer »: one journal row, one entry') : bad('E2', 'double-click recorded twice', `journal +${journalAfter - journalBefore}, entries +${entriesAfter - entriesBefore}`)
    const released = await waitUntil(() => !rowOf(r.id).startsWith('4|') ? rowOf(r.id) : null, 4 * 60000)
    released ? ok('E2', `released after « Activer » (${released})`) : bad('E2', 'not released', rowOf(r.id))
  } },

  // « Remplacer » lower → next month; « Complément ponctuel » → this month only; a double-clicked save → one entry.
  { id: 'E8', run: async () => {
    const s = await fiche()
    const standingBefore = (await figure(s, 'Forfait mensuel')).replace(/\s/g, '')
    await cpage.getByRole('button', { name: /Enregistrer un forfait/ }).click()
    const dlg = cpage.getByRole('dialog')
    await dlg.locator('label', { hasText: 'Remplacer le forfait mensuel' }).click()
    await dlg.getByLabel(/Nombre de rappels/).fill('300')
    await dlg.getByLabel('Forfait offert').check()
    await dlg.getByRole('button', { name: /^Enregistrer le forfait$/ }).click()
    await cpage.waitForTimeout(2500)
    await cpage.keyboard.press('Escape')
    const s2 = await fiche()
    const t = await s2.innerText()
    const standingAfter = (await figure(s2, 'Forfait mensuel')).replace(/\s/g, '')
    standingAfter === standingBefore ? ok('E8', `a lowering leaves this month at ${standingAfter}`) : bad('E8', 'standing moved now', `${standingBefore} → ${standingAfter}`)
    ;/Prend effet en décembre 2026/.test(t) ? ok('E8', '« Prend effet en décembre 2026 »') : bad('E8', 'effective month not stated')
  } },

  { id: 'E9', run: async () => {
    const s = await fiche()
    const cmBefore = Number((await figure(s, 'Ce mois-ci')).replace(/\s/g, ''))
    const stBefore = (await figure(s, 'Forfait mensuel')).replace(/\s/g, '')
    const entriesBefore = Number(sql(`select count(*) from "MessagingAllowanceEntries" where "ClinicId" = '${IBN}'`))
    await cpage.getByRole('button', { name: /Enregistrer un forfait/ }).click()
    const dlg = cpage.getByRole('dialog')
    await dlg.locator('label', { hasText: 'Complément ponctuel' }).click()
    await dlg.getByLabel(/Nombre de rappels/).fill('30')
    await dlg.getByLabel('Mois concerné').fill('2026-11')
    await dlg.getByLabel('Forfait offert').check()
    await dlg.getByRole('button', { name: /^Enregistrer le forfait$/ }).dblclick()
    await cpage.waitForTimeout(3000)
    await cpage.keyboard.press('Escape')
    const s2 = await fiche()
    const cmAfter = Number((await figure(s2, 'Ce mois-ci')).replace(/\s/g, ''))
    const stAfter = (await figure(s2, 'Forfait mensuel')).replace(/\s/g, '')
    cmAfter === cmBefore + 30 && stAfter === stBefore ? ok('E9', `complément: this month ${cmBefore} → ${cmAfter}, forfait mensuel unchanged ${stAfter}`) : bad('E9', 'complément', `${cmBefore}→${cmAfter}, ${stBefore}→${stAfter}`)
    const entriesAfter = Number(sql(`select count(*) from "MessagingAllowanceEntries" where "ClinicId" = '${IBN}'`))
    entriesAfter - entriesBefore === 1 ? ok('E9', 'double-clicked save → one entry') : bad('E9', 'double save', `+${entriesAfter - entriesBefore}`)
  } },

  { id: 'E6', run: async () => {
    await cpage.goto(`${CONSOLE}/journal`)
    await cpage.waitForTimeout(3000)
    const t = await visibleText(cpage)
    await shot(cpage, 'E6-journal')
    t.includes('Rappels inclus') && t.includes('Rappels retirés') ? ok('E6', 'journal names « Rappels inclus » and « Rappels retirés »') : bad('E6', 'journal labels', t.slice(0, 400))
  } },

  // Other roles: the desk sees the figures, not the card; the dentist does not get the card either.
  { id: 'E10', run: async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p = await passwordSignIn(ctx, SECRETARY)
    await p.goto(`${WEB}/rappels`)
    await p.getByText('Forfait de rappels').first().waitFor({ timeout: 30000 })
    await p.waitForTimeout(2000)
    const t = await visibleText(p)
    await p.screenshot({ path: path.join(SHOTS, 'E10-secretary-rappels.png') }).catch(() => {})
    ;/restants? sur|épuisé/.test(t) ? ok('E10', 'secretary sees the forfait figures') : bad('E10', 'secretary strip', t.slice(0, 300))
    await p.goto(`${WEB}/rappels`)
    await p.waitForTimeout(3000)
    ;(await p.locator('#rappels-sms').count()) === 0 ? ok('E10', 'secretary has no « Rappels SMS » card') : bad('E10', 'card shown to the secretary')
    await ctx.close()
  } },

  { id: 'E11', run: async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p = await passwordSignIn(ctx, DOCTOR_USER)
    await p.goto(`${WEB}/rappels`)
    await p.waitForTimeout(4000)
    ;(await p.locator('#rappels-sms').count()) === 0 ? ok('E11', 'doctor has no « Rappels SMS » card') : bad('E11', 'card shown to a doctor')
    await p.goto(`${WEB}/rappels`)
    await p.getByText('Forfait de rappels').first().waitFor({ timeout: 30000 }).catch(() => {})
    ;/restants? sur|épuisé/.test(await visibleText(p)) ? ok('E11', 'doctor sees the forfait figures') : bad('E11', 'doctor strip')
    await ctx.close()
  } },

  { id: 'E15', run: async () => {
    for (const [w, h] of [[390, 844], [820, 1180], [1180, 820]]) {
      await wpage.setViewportSize({ width: w, height: h })
      for (const url of ['/rappels', '/rappels#rappels-sms']) {
        await gotoFresh(wpage, `${WEB}${url}`)
        await wpage.waitForTimeout(2500)
        if (url.includes('#rappels-sms')) await wpage.locator('#rappels-sms').scrollIntoViewIfNeeded().catch(() => {})
        const o = await mainOverflow(wpage)
        await shot(wpage, `E15-${url.replace(/[^a-z]/g, '')}`, `${w}x${h}`)
        o <= 1 ? ok('E15', `${url} at ${w}×${h}: no overflow`) : bad('E15', `${url} overflow ${o}px at ${w}`)
      }
      await cpage.setViewportSize({ width: w, height: h })
      const s = await fiche()
      await s.scrollIntoViewIfNeeded()
      const o = await mainOverflow(cpage)
      await shot(cpage, 'E15-console-fiche', `${w}x${h}`)
      o <= 1 ? ok('E15', `console fiche at ${w}×${h}: no overflow`) : bad('E15', `console fiche overflow ${o}px at ${w}`)
    }
    await wpage.setViewportSize({ width: 1440, height: 900 })
    await cpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'E19', run: async () => {
    await wpage.setViewportSize({ width: 320, height: 740 })
    await gotoFresh(wpage, `${WEB}/rappels`)
    await wpage.getByText('Forfait de rappels').first().waitFor({ timeout: 30000 })
    const hist = wpage.getByText(/\(dont 140 reportés\)/).first()
    await hist.scrollIntoViewIfNeeded().catch(() => {})
    await wpage.waitForTimeout(800)
    await shot(wpage, 'E19-history', '320')
    const box = await hist.boundingBox().catch(() => null)
    box && box.x >= 0 && box.x + box.width <= 320 ? ok('E19', 'history « (dont 140 reportés) » fits at 320') : bad('E19', 'history line at 320', JSON.stringify(box))
    await wpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'E16', run: async () => {
    const env = {
      ...process.env,
      ConnectionStrings__DefaultConnection: 'Host=localhost;Port=5432;Database=clinic_sms_qa;Username=clinic_user;Password=clinic_password',
      ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development',
    }
    const apiDir = path.resolve(HERE, '../../../../api/ClinicManagement.API')
    let out = ''
    try { out = execSync(`dotnet run --no-build --no-launch-profile -- messaging-report --clinic ${IBN}`, { cwd: apiDir, env, encoding: 'utf8', stdio: 'pipe' }) }
    catch (e) { out = (e.stdout || '') + (e.stderr || '') }
    const line = out.split('\n').find(l => l.includes('This month')) || ''
    ;/140 carried over/.test(line) ? ok('E16', line.trim()) : bad('E16', 'report line', line || out.slice(-300))
  } },

  { id: 'RESET', run: async () => {
    ok('RESET', `nothing to reset — the carry is the chain's own: ${monthNow()}`)
  } },

  { id: 'D1', run: async () => {
    await cpage.goto(`${CONSOLE}/cabinets?search=Ibn`)
    await cpage.waitForFunction(() => /\d+\s*\/\s*\d+|Non inclus/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {})
    const t = await visibleText(cpage)
    await shot(cpage, 'D1-portfolio-after')
    const ibnRow = await cpage.locator('tr:visible', { hasText: 'salma.benyoussef' }).first().innerText().catch(() => '')
    ;/\d+\s*\/\s*\d+/.test(ibnRow) && !ibnRow.includes('Non inclus') ? ok('D1', `Ibn Khaldoun's row shows its figures (${ibnRow.replace(/\s+/g, ' ').slice(-40)})`) : bad('D1', 'Ibn Khaldoun row', ibnRow)
    t.includes('Non inclus') ? ok('D1', 'cabinets without the option still read « Non inclus »') : bad('D1', 'no « Non inclus » row left')
  } },

  { id: 'D2', run: async () => {
    await cpage.goto(`${CONSOLE}/cabinets?messaging=near`)
    await cpage.waitForTimeout(2500)
    const t = await visibleText(cpage)
    await shot(cpage, 'D2-portfolio-near')
    !/erreur|pas pu/i.test(t) ? ok('D2', '« presque épuisé » filter loads') : bad('D2', 'error on the filter', t.slice(0, 300))
  } },

  { id: 'C1', run: async () => {
    await cpage.setViewportSize({ width: 320, height: 740 })
    const s = await fiche()
    await s.scrollIntoViewIfNeeded()
    const o = await mainOverflow(cpage)
    await shot(cpage, 'C1-console-fiche', '320')
    o <= 1 ? ok('C1', 'console fiche at 320: no overflow') : bad('C1', `overflow ${o}px`)
    const btn = s.getByRole('button', { name: /Couper les rappels|Activer les rappels/ })
    const box = await btn.boundingBox()
    box && box.x >= 0 && box.x + box.width <= 320 ? ok('C1', 'switch button inside 320') : bad('C1', 'switch button clipped', JSON.stringify(box))
    await cpage.getByRole('button', { name: /Enregistrer un forfait/ }).click()
    await cpage.getByRole('dialog').waitFor()
    await shot(cpage, 'C1-console-sheet', '320')
    const o2 = await cpage.evaluate(() => { const d = document.querySelector('[role=dialog]'); return d ? d.scrollWidth - d.clientWidth : -1 })
    o2 <= 1 ? ok('C1', 'sheet at 320: no overflow') : bad('C1', `sheet overflow ${o2}px`)
    await cpage.keyboard.press('Escape')
    await cpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'D4', run: async () => {
    const env = {
      ...process.env,
      ConnectionStrings__DefaultConnection: 'Host=localhost;Port=5432;Database=clinic_sms_qa;Username=clinic_user;Password=clinic_password',
      ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development',
    }
    const apiDir = path.resolve(HERE, '../../../../api/ClinicManagement.API')
    let out = ''
    try { out = execSync('dotnet run --no-build --no-launch-profile -- verify-schema', { cwd: apiDir, env, encoding: 'utf8', stdio: 'pipe' }) }
    catch (e) { out = (e.stdout || '') + (e.stderr || '') }
    const lines = out.split('\n').filter(l => /monthly-allowance-matches-ledger|carried-in-matches-chain/.test(l))
    lines.length === 2 && lines.every(l => l.includes('[  ok ]')) ? ok('D4', lines.map(l => l.trim()).join(' | ')) : bad('D4', 'verify-schema', lines.join(' | ') || out.slice(-400))
  } },
]

for (const s of SCENARIOS) {
  try { await s.run() } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]) }
}
await browser.close()
console.log('\n' + (findings.length ? findings.map(f => JSON.stringify(f)).join('\n') : 'ALL CLEAR'))
