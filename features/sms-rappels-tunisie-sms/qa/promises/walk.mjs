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
const CONSOLE_ACCOUNT = { email: 'qa.sms@editeur.tn', temp: 'Kkgr6YfU7rQD', password: 'QaSmsConsole2026!x', secret: 'FKNDJ776SL7ZZW2DNKLBDAMND5DNGJTH' }
const STATE = path.join(SCRATCH, 'console-state.json')
const MARK = 'QA-SMS-PROMISES'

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
sql(`delete from "ClinicMessagingMonths" where "ClinicId" = '${IBN}' and "MonthKey" = '2026-11'`)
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
  // The account was enrolled by a probe run; what is left the first time is the one-time password's change.
  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { stage: 'enrolled' }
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
  await webCtx.addInitScript((v) => { try { localStorage.setItem('clinic:pvr-snooze', v) } catch {} }, JSON.stringify(snooze))
  return t
}
// A `goto` that only changes the hash does not reload the page — always leave first.
async function gotoFresh(page, url) {
  await page.goto('about:blank')
  await page.goto(url)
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
const smsRows = (apptId) => apptId
  ? sql(`select "ScheduledFor" from "Notifications" where "AppointmentId" = '${apptId}' and "Type" = 2 order by 1`)
  : ''

async function fiche() {
  await cpage.goto(`${CONSOLE}/cabinets/${IBN}`)
  await cpage.getByRole('heading', { name: /Rappels \(SMS et WhatsApp\)/ }).waitFor({ timeout: 30000 })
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
    sql(`insert into "ClinicMessagingMonths" ("Id","ClinicId","MonthKey","AllowanceMessages","ConsumedMessages","CarriedInMessages","CreatedAt") values (gen_random_uuid(), '${IBN}', '2026-11', 400, 0, 140, now()) on conflict ("ClinicId","MonthKey") do update set "AllowanceMessages" = 400, "CarriedInMessages" = 140`)
    ok('ARRANGE-A9', 'row 2026-11 = 400 + 140 carried (SQL arrangement, display only)')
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
    sql(`update "ClinicMessagingMonths" set "CarriedInMessages" = 0 where "ClinicId" = '${IBN}' and "MonthKey" = '2026-11'`)
  } },

  { id: 'A7', run: async () => {
    await gotoFresh(wpage, `${WEB}/settings#rappels-sms`)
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
      await gotoFresh(wpage, `${WEB}/settings#rappels-sms`)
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
    await gotoFresh(wpage, `${WEB}/settings#rappels-sms`)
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
    for (const url of ['/rappels', '/settings#rappels-sms']) {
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

  { id: 'D1', run: async () => {
    await cpage.goto(`${CONSOLE}/cabinets?search=Ibn`)
    await cpage.waitForTimeout(2500)
    const t = await visibleText(cpage)
    await shot(cpage, 'D1-portfolio-after')
    ;/450/.test(t) && !/Ibn[^\n]*Non inclus/.test(t) ? ok('D1', 'Ibn Khaldoun shows its figures, not « Non inclus »') : bad('D1', 'row', t.slice(0, 500))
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
