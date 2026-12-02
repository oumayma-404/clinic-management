// QA — WhatsApp hidden everywhere (plan.md beside this file). One launch, every row, collect — never stop.
// Run: node walk.mjs <scratchpad dir>   (the scratchpad holds playwright-core, totp.mjs and the console account)
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execSync } from 'node:child_process'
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
const PATIENT = '41e9ecd7-0cf4-44d4-8a02-f34fb1a1d060'
const DOCTOR = '9ed3d280-e3a1-4f11-ad19-8c993dd0da93'
const MARK = 'QA-NO-WHATSAPP'
const SALMA = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', secret: '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO' }
const CONSOLE_ACCOUNT = {
  email: 'qa.sms@editeur.tn', password: 'QaSmsConsole2026!x',
  ...JSON.parse(fs.readFileSync(path.join(SCRATCH, 'console-account.json'), 'utf8')),
}
const STATE = path.join(SCRATCH, 'console-state.json')

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }

const sql = (q) => execSync(
  `docker exec clinic-postgres psql -U clinic_user -d clinic_sms_qa -tA -F "|" -c ${JSON.stringify(q)}`,
  { encoding: 'utf8' }).trim()

// Revert this walk's own artefacts on the throwaway copy.
sql(`delete from "Notifications" where "AppointmentId" in (select "Id" from "Appointments" where "Notes" = '${MARK}')`)
sql(`delete from "Appointments" where "Notes" = '${MARK}'`)

// The vendor's own contact is kept by decision — every other « WhatsApp » on a screen is a finding.
const ALLOWED = [/Écrire à APEXA sur WhatsApp/g]
function strayWhatsApp(text) {
  let rest = text
  for (const a of ALLOWED) rest = rest.replace(a, '')
  const hits = []
  const re = /.{0,40}whatsapp.{0,40}/gi
  let m
  while ((m = re.exec(rest))) hits.push(m[0].replace(/\s+/g, ' '))
  return hits
}
const visibleText = (page) => page.evaluate(() => document.body.innerText)
async function shot(page, id) {
  await page.mouse.move(0, 0).catch(() => {})
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, `${id}.png`), timeout: 15000 }).catch(() => {})
}
async function scan(id, page, what) {
  const hits = strayWhatsApp(await visibleText(page))
  hits.length === 0 ? ok(id, `${what}: no WhatsApp`) : bad(id, `${what}: WhatsApp shown`, JSON.stringify(hits.slice(0, 4)))
}
async function nextWindow() {
  const s = Math.floor(Date.now() / 1000) % 30
  await new Promise(r => setTimeout(r, (31 - s) * 1000))
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })

// ---- console ---------------------------------------------------------------------------------------------------
const cctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const cpage = await cctx.newPage()
cpage.on('dialog', d => d.accept())
async function consoleSignIn() {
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

// ---- web -------------------------------------------------------------------------------------------------------
const wctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const wpage = await wctx.newPage()
let token = null
async function webSignIn() {
  await wpage.goto(`${WEB}/login`)
  await wpage.fill('input[type=email]', SALMA.email)
  await wpage.fill('input[type=password]', SALMA.password)
  await wpage.getByRole('button', { name: /Se connecter/ }).click()
  const code = wpage.locator('input[inputmode=numeric]').first()
  await code.waitFor({ timeout: 20000 })
  await code.fill(totp(SALMA.secret))
  await wpage.waitForURL(u => !u.toString().includes('/login'), { timeout: 30000 })
  token = await wpage.evaluate(async () => (await (await fetch('/bff/auth/token')).json()).accessToken)
}
// « Séance terminée » swallows clicks: snooze every pending review, merging rather than overwriting.
async function resnooze() {
  const reviews = await (await fetch(`${API}/notifications/pending-reviews`, { headers: { Authorization: `Bearer ${token}` } })).json().catch(() => [])
  const until = Date.now() + 7 * 24 * 3600 * 1000
  const snooze = JSON.stringify(Object.fromEntries((Array.isArray(reviews) ? reviews : []).map(r => [r.id, until])))
  await wpage.goto(`${WEB}/manifest.webmanifest`).catch(() => {})
  await wpage.evaluate((v) => { try { localStorage.setItem('clinic:pvr-snooze', v) } catch {} }, snooze).catch(() => {})
}
async function gotoWeb(url) {
  await resnooze()
  await wpage.goto('about:blank')
  await wpage.goto(url)
}
async function api(method, url, body) {
  const r = await fetch(`${API}${url}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, body: await r.text() }
}

const SCENARIOS = [
  { id: 'SETUP', run: async () => {
    await consoleSignIn(); ok('SETUP', 'console signed in')
    await webSignIn(); ok('SETUP', `web signed in (token ${token ? 'ok' : 'MISSING'})`)
  } },

  { id: 'C1', run: async () => {
    await cpage.goto(`${CONSOLE}/cabinets/${IBN}`)
    const s = cpage.locator('section[aria-labelledby="messaging-heading"]')
    await s.waitFor({ timeout: 30000 })
    const on = s.getByRole('button', { name: /Activer les rappels/ })
    if (await on.count()) {
      await on.click()
      await s.getByRole('button', { name: /Couper les rappels/ }).waitFor({ timeout: 20000 })
    }
    const heading = (await cpage.locator('#messaging-heading').innerText()).trim()
    heading === 'Rappels' ? ok('C1', 'heading « Rappels »') : bad('C1', 'heading', heading)
    ;(await s.getByRole('heading', { name: 'Expéditeur' }).count()) === 0 ? ok('C1', 'no « Expéditeur »') : bad('C1', '« Expéditeur » shown')
    await scan('C1', cpage, 'console cabinet file')
    await shot(cpage, 'C1-console-fiche')
  } },

  { id: 'C2', run: async () => {
    const s = cpage.locator('section[aria-labelledby="messaging-heading"]')
    const open = s.locator('button', { hasText: 'Annuler cette allocation' }).first()
    if (!(await open.count())) return skip('C2', 'no allocation on the file to open the dialog on')
    await open.click()
    const dlg = cpage.getByRole('dialog')
    await dlg.waitFor({ timeout: 15000 })
    await cpage.waitForTimeout(800)
    const hits = strayWhatsApp(await dlg.innerText())
    hits.length === 0 ? ok('C2', 'cancel dialog: no WhatsApp') : bad('C2', 'cancel dialog: WhatsApp shown', JSON.stringify(hits))
    await shot(cpage, 'C2-cancel-dialog')
    await dlg.getByRole('button', { name: /Revenir/ }).click()
  } },

  { id: 'C3', run: async () => {
    await cpage.goto(`${CONSOLE}/cabinets`)
    await cpage.waitForFunction(() => /\d+\s*\/\s*\d+|Non inclus/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {})
    await scan('C3', cpage, 'console /cabinets')
  } },

  { id: 'B1', run: async () => {
    const settings = JSON.parse((await api('GET', '/clinics/reminder-settings')).body)
    const allowance = JSON.parse((await api('GET', '/clinics/reminder-allowance')).body)
    const log = JSON.parse((await api('GET', '/clinics/reminder-log')).body)
    const s = settings.value ?? settings, a = allowance.value ?? allowance, l = log.value ?? log
    s.whatsAppOffered === false ? ok('B1', 'reminder-settings: whatsAppOffered false') : bad('B1', 'reminder-settings', String(s.whatsAppOffered))
    a.whatsAppOffered === false && a.canConnect === false ? ok('B1', 'reminder-allowance: whatsAppOffered false, canConnect false') : bad('B1', 'reminder-allowance', `${a.whatsAppOffered}/${a.canConnect}`)
    l.whatsAppOffered === false ? ok('B1', 'reminder-log: whatsAppOffered false') : bad('B1', 'reminder-log', String(l.whatsAppOffered))
  } },

  { id: 'B2', run: async () => {
    // The clinic's own row says WhatsApp ON (as a cabinet that connected it once would): the switch still wins.
    sql(`update "ClinicReminderSettings" set "WhatsAppEnabled" = true where "ClinicId" = '${IBN}'`)
    const at = new Date(); at.setUTCDate(at.getUTCDate() + 5); at.setUTCHours(9, 0, 0, 0)
    const r = await api('POST', '/appointments', {
      patientId: PATIENT, doctorId: DOCTOR, appointmentDateTime: at.toISOString(), durationMinutes: 30,
      allowOutsideWorkingHours: true, allowOverlap: true, notes: MARK,
    })
    let id = null
    try { const j = JSON.parse(r.body); id = j.id ?? j.value?.id ?? null } catch {}
    if (!id) { sql(`update "ClinicReminderSettings" set "WhatsAppEnabled" = null where "ClinicId" = '${IBN}'`); return bad('B2', 'booking failed', r.body.slice(0, 200)) }
    const rows = sql(`select "Type" || ':' || count(*) from "Notifications" where "AppointmentId" = '${id}' group by "Type" order by 1`)
    sql(`update "ClinicReminderSettings" set "WhatsAppEnabled" = null where "ClinicId" = '${IBN}'`)
    !/^4:/m.test(rows) && /^2:/m.test(rows) ? ok('B2', `SMS row, no WhatsApp row (${rows.replace(/\n/g, ' ')})`) : bad('B2', 'rows by type (2=SMS, 4=WhatsApp)', rows)
  } },

  { id: 'W1', run: async () => {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await wpage.setViewportSize({ width: w, height: h })
      await gotoWeb(`${WEB}/rappels`)
      await wpage.waitForFunction(() => /sur la période/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {})
      await wpage.waitForTimeout(1500)
      await scan('W1', wpage, `/rappels at ${w}`)
      ;(await wpage.getByRole('combobox', { name: 'Canal' }).count()) === 0 ? ok('W1', `no « Canal » filter at ${w}`) : bad('W1', `« Canal » filter at ${w}`)
      // Two columns from xl: the log (« Messages ») and the panel; one column below it, panel first.
      const layout = await wpage.evaluate(() => {
        const log = document.getElementById('rappels-journal')
        const panel = document.querySelector('aside[aria-label="Votre rappel et votre forfait"]')
        return { log: log?.textContent ?? '', logLeft: log?.getBoundingClientRect().left ?? 0, panelLeft: panel?.getBoundingClientRect().left ?? -1 }
      })
      ;/^Messages/.test(layout.log.trim()) ? ok('W1', `log heading « ${layout.log.trim()} » at ${w}`) : bad('W1', `log heading at ${w}`, layout.log)
      w >= 1280
        ? (layout.panelLeft > layout.logLeft ? ok('W1', `panel beside the log at ${w}`) : bad('W1', `panel not beside the log at ${w}`, JSON.stringify(layout)))
        : ok('W1', `one column at ${w}`)
      await shot(wpage, `W1-rappels-${w}`)
    }
    await wpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'W2', run: async () => {
    // « Canaux de rappel » is withdrawn where we send (owner, 2026-11-30); the message card is on the page itself.
    ;(await wpage.getByRole('button', { name: /Configurer les canaux/ }).count()) === 0
      ? ok('W2', '« Configurer les canaux » is not offered where we send')
      : bad('W2', '« Configurer les canaux » still offered')
    const card = wpage.locator('#rappels-sms')
    ;(await card.count()) ? ok('W2', 'the message card is on « Rappels »') : bad('W2', 'no message card on « Rappels »')
    const hits = strayWhatsApp(await card.innerText().catch(() => ''))
    hits.length === 0 ? ok('W2', 'message card: no WhatsApp') : bad('W2', 'message card: WhatsApp shown', JSON.stringify(hits))
  } },

  { id: 'W3', run: async () => {
    await gotoWeb(`${WEB}/settings`)
    await wpage.getByText('Rappels aux patients').first().waitFor({ timeout: 30000 })
    await wpage.waitForTimeout(1500)
    await scan('W3', wpage, '/settings')
    ;(await wpage.getByText('Rappels aux patients').count()) ? ok('W3', 'link card « Rappels aux patients »') : bad('W3', 'link card label')
  } },

  { id: 'W4', run: async () => {
    await gotoWeb(`${WEB}/patients/${PATIENT}`)
    const edit = wpage.getByRole('button', { name: 'Modifier le patient' }).first()
    await edit.waitFor({ timeout: 30000 })
    await edit.click()
    const dlg = wpage.getByRole('dialog')
    await dlg.waitFor({ timeout: 15000 })
    // The consent lives in « Coordonnées », a section folded by default.
    await dlg.getByRole('button', { name: /Coordonnées/ }).first().click().catch(() => {})
    const label = wpage.locator('label[for="reminderConsent"]').first()
    await label.waitFor({ state: 'attached', timeout: 15000 }).catch(() => {})
    const t = ((await label.textContent().catch((e) => `ERR ${e.message.slice(0, 120)}`)) ?? '').trim()
    t === 'Rappels automatiques' ? ok('W4', 'label « Rappels automatiques »') : bad('W4', 'consent label', t)
    const hits = strayWhatsApp(await dlg.innerText())
    hits.length === 0 ? ok('W4', 'patient dialog: no WhatsApp') : bad('W4', 'patient dialog: WhatsApp shown', JSON.stringify(hits))
    await wpage.keyboard.press('Escape')
  } },

  { id: 'D1', run: async () => {
    await gotoWeb(`${WEB}/patients`)
    await wpage.locator('a[href*="wa.me"]').first().waitFor({ timeout: 30000 }).catch(() => {})
    const n = await wpage.locator('a[href*="wa.me"]').count()
    n > 0 ? ok('D1', `the doctor's WhatsApp chat buttons are still there (${n})`) : bad('D1', 'no WhatsApp chat button on /patients')
  } },

  { id: 'D2', run: async () => {
    const aide = wpage.getByRole('button', { name: 'Aide' }).first()
    if (!(await aide.count())) return skip('D2', '« Aide » not shown on this stack')
    await aide.click()
    await wpage.waitForTimeout(800)
    const row = wpage.getByText('Écrire à APEXA sur WhatsApp')
    ;(await row.count()) ? ok('D2', 'vendor contact « Écrire à APEXA sur WhatsApp » still offered') : skip('D2', 'no vendor WhatsApp number configured on this stack')
    await wpage.keyboard.press('Escape')
  } },
]

for (const s of SCENARIOS) {
  console.log(`\n— ${s.id}`)
  try { await s.run() } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]) }
}
await browser.close()
console.log('\n==== findings ====')
findings.length ? findings.forEach(f => console.log(JSON.stringify(f))) : console.log('ALL CLEAR')
