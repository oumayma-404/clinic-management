// QA — « Rappels », option A (plan.md beside this file). One launch, every row, collect — never stop.
// Run: node walk.mjs <scratchpad dir>   (the scratchpad holds playwright-core and totp.mjs)
// Stack: API :5099 on the throwaway copy clinic_sms_qa, web :3099. Arrangement writes to that copy only.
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
const API = 'http://localhost:5099/api'
const DB = 'clinic_sms_qa'
const IBN = 'f64a8a75-94e1-4e08-a743-fa231abe438f'
const DOCTOR = '9ed3d280-e3a1-4f11-ad19-8c993dd0da93'
const MARK = 'QA-REDESIGN'
const SALMA = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', secret: '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO' }
const SECRETARY = { email: 'qa.secretary@ibnkhaldoun.test', password: 'QaAudit2026!y' }

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }
const check = (id, cond, m, d = '') => (cond ? ok(id, m) : bad(id, m, d))

if (!/clinic_sms_qa/.test(DB)) throw new Error('refusing to arrange outside the throwaway copy')
const sql = (q) => execSync(
  `docker exec clinic-postgres psql -U clinic_user -d ${DB} -tA -F "|" -c ${JSON.stringify(q)}`,
  { encoding: 'utf8' }).trim()

async function signIn(page, account) {
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', account.email)
  await page.fill('input[type=password]', account.password)
  await page.getByRole('button', { name: /Se connecter/ }).click()
  if (account.secret) {
    const code = page.locator('input[inputmode=numeric]').first()
    await code.waitFor({ timeout: 20000 })
    await code.fill(totp(account.secret))
  }
  await page.waitForURL((u) => !u.toString().includes('/login'), { timeout: 30000 })
  // ONE token per context: the exchange rotates the refresh credential.
  return page.evaluate(async () => (await (await fetch('/bff/auth/token')).json()).accessToken)
}

async function newContext(browser, viewport) {
  const ctx = await browser.newContext({ viewport })
  // The post-visit question would cover the page: answer « nothing pending ».
  await ctx.route('**/notifications/pending-reviews**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  return ctx
}

const api = (token) => async (method, url, body) => {
  const res = await fetch(API + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, json, text }
}

const shot = async (page, name) => {
  await page.mouse.move(0, 0)
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), timeout: 15000 })
}

const mainOverflow = (page) => page.evaluate(() => {
  const main = document.querySelector('main')
  return main ? main.scrollWidth - main.clientWidth : -1
})

async function openRappels(page, url = '/rappels') {
  await page.goto(`${WEB}${url}`)
  // Positive: the band and the log have answered.
  await page.locator('section[aria-label="Votre rappel"]').waitFor({ timeout: 30000 })
  await page.waitForFunction(() => /sur \d+ |^0 /m.test(document.querySelector('main')?.innerText ?? '') || /Aucun message|pas encore activés/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(1200)
}

const band = (page) => page.locator('section[aria-label="Votre rappel"]')
const sheet = (page) => page.getByRole('dialog', { name: 'Message de rappel' })
const chipGroup = (page) => page.getByRole('group', { name: 'Filtrer par statut' })

async function chipNumbers(page) {
  const texts = await chipGroup(page).getByRole('button').allInnerTexts()
  return texts.map((t) => ({ text: t.replace(/\s+/g, ' ').trim(), n: Number((t.match(/\d+/) ?? ['NaN'])[0]) }))
}

async function pagerTotal(page) {
  const t = await page.locator('main [role="status"]').filter({ hasText: /sur \d+|^0 / }).first().innerText().catch(() => '')
  const m = t.match(/sur (\d+)/)
  return m ? Number(m[1]) : (/^0 /.test(t) ? 0 : null)
}

// ── Arrange (throwaway copy only) ─────────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const adminCtx = await newContext(browser, { width: 1440, height: 900 })
const page = await adminCtx.newPage()
const token = await signIn(page, SALMA)
const call = api(token)

// Every run starts from the same state: an earlier run that stopped halfway must not decide this one's results.
sql(`delete from "Notifications" where "ClinicId"='${IBN}'`)
sql(`delete from "Appointments" where "ClinicId"='${IBN}' and "Notes"='${MARK}'`)
sql(`update "ClinicReminderSettings" set "SmsEnabled"=null, "MessageTemplateBody"=null, "LeadTimeHours"=null, "SmsClinicName"=null where "ClinicId"='${IBN}'`)
{
  // Reminders included for this cabinet (the vendor's switch — arranged here, the console is not part of this walk).
  sql(`update "ClinicSubscriptions" set "RemindersIncluded"=false where "ClinicId"='${IBN}'`)
  const patients = sql(`select "Id" from "Patients" where "ClinicId"='${IBN}' and "PhoneNumber" is not null and coalesce("IsArchived",false)=false order by "CreatedAt" limit 26`).split('\n')
  const created = []
  for (let i = 0; i < 26; i++) {
    const at = new Date()
    at.setUTCDate(at.getUTCDate() + (i - 12)); at.setUTCHours(i % 2 ? 13 : 9, 0, 0, 0)
    const r = await call('POST', '/appointments', {
      patientId: patients[i % patients.length], doctorId: DOCTOR, appointmentDateTime: at.toISOString(),
      durationMinutes: 30, allowOutsideWorkingHours: true, allowOverlap: true, notes: MARK,
    })
    const id = r.json?.id ?? r.json?.value?.id
    if (id) created.push({ id, at, patientId: patients[i % patients.length] })
  }
  console.log(`arranged ${created.length} appointments`)
  const now = Date.now()
  const values = created.map((a, i) => {
    const sched = new Date(a.at.getTime() - 24 * 3600e3)
    const future = sched.getTime() > now + 3600e3
    let status = 2, sent = `'${new Date(sched.getTime() + 5000).toISOString()}'`, err = 'null', reason = 'null'
    if (future) { status = 1; sent = 'null' }
    else if (i === 1 || i === 4 || i === 7) { status = 3; sent = 'null'; err = `'Numéro refusé par l''opérateur'` }
    else if (i === 2) { status = 4; sent = 'null'; err = `'Forfait de rappels épuisé pour ce mois-ci.'`; reason = '5' }
    return `(gen_random_uuid(), '${a.id}', '${a.patientId}', 2, '${MARK}', 'Rappel de rendez-vous', ${status}, '${sched.toISOString()}', ${sent}, ${err}, 0, now(), '${IBN}', ${reason}, '${a.at.toISOString()}')`
  })
  if (values.length) {
    sql(`insert into "Notifications" ("Id","AppointmentId","PatientId","Type","Subject","Message","Status","ScheduledFor","SentAt","ErrorMessage","RetryCount","CreatedAt","ClinicId","BlockedReason","AppointmentMomentUtc") values ${values.join(',')}`)
  }
  const month = new Date().toISOString().slice(0, 7)
  sql(`insert into "ClinicMessagingMonths" ("Id","ClinicId","MonthKey","AllowanceMessages","ConsumedMessages","CreatedAt","CarriedInMessages") values (gen_random_uuid(),'${IBN}','${month}',340,52,now(),140) on conflict ("ClinicId","MonthKey") do update set "AllowanceMessages"=340,"ConsumedMessages"=52,"CarriedInMessages"=140`)
  sql(`update "ClinicSubscriptions" set "RemindersIncluded"=true where "ClinicId"='${IBN}'`)
}
const truth = Object.fromEntries(sql(`select "Status", count(*) from "Notifications" where "ClinicId"='${IBN}' group by 1`).split('\n').filter(Boolean).map((l) => l.split('|').map(Number)))
console.log('rows by status (1 pending · 2 sent · 3 failed · 4 blocked):', JSON.stringify(truth))

// ── A ─────────────────────────────────────────────────────────────────────────────────────────────────────
try {
  await openRappels(page)
  const headerBtn = page.getByRole('button', { name: 'Modifier le message' })
  check('A1', await headerBtn.isVisible(), '« Modifier le message » beside the title at 1440')
  const cells = await band(page).evaluate((el) => [...el.querySelector('div').children].map((c) => Math.round(c.getBoundingClientRect().top)))
  check('A1', cells.length === 3 && new Set(cells).size === 1, `band: 3 cells side by side (tops ${cells.join(',')})`)
  const bandText = await band(page).innerText()
  check('A1', /Activés/.test(bandText) && /Ce que reçoit le patient/.test(bandText) && /restants sur/.test(bandText),
    'band states the switch, the message and the forfait', JSON.stringify(bandText.slice(0, 300)))
  const headers = (await page.locator('main table thead').first().innerText().catch(() => '')).replace(/\s+/g, ' ').toUpperCase()
  check('A1', /PATIENT.*RENDEZ-VOUS.*ENVOI PRÉVU.*ENVOYÉ.*STATUT/.test(headers), 'log: five columns', headers)
  check('A1', (await mainOverflow(page)) <= 0, 'no horizontal overflow at 1440')
  await shot(page, 'A1-1440')
} catch (e) { bad('A1', 'threw', e.message) }

try {
  const chips = await chipNumbers(page)
  console.log('     chips:', chips.map((c) => c.text).join(' | '))
  const [all, ...rest] = chips
  const sum = rest.reduce((s, c) => s + (Number.isFinite(c.n) ? c.n : 0), 0)
  check('A2', all.n === sum, `« Tous » (${all.n}) is the sum of the four (${sum})`)
  check('A2', all.n === (await pagerTotal(page)), `« Tous » equals the list's total (${await pagerTotal(page)})`)
  // The dispatcher runs every minute on this copy and may move a row between two reads (it expired the held one
  // in run 1), so the invariant is checked on ONE read: after the tap, the chip's own figure and the list agree.
  for (const [i, c] of rest.entries()) {
    if (!(c.n > 0)) continue
    await chipGroup(page).getByRole('button').nth(i + 1).click()
    await page.waitForTimeout(1500)
    const now = (await chipNumbers(page))[i + 1]
    const total = (await pagerTotal(page)) ?? 0
    check('A2', total === now.n, `« ${now.text} » lists ${total} rows`)
    await chipGroup(page).getByRole('button').nth(i + 1).click()
    await page.waitForTimeout(600)
  }
  // The arranged truth, so a green chip cannot be two wrong numbers agreeing.
  const sent = rest.find((c) => /envoy/.test(c.text))?.n
  check('A2', sent === (truth[2] ?? 0), `« envoyés » matches the database (${truth[2] ?? 0})`)
} catch (e) { bad('A2', 'threw', e.message) }

try {
  await page.setViewportSize({ width: 1536, height: 730 })
  await page.getByRole('button', { name: 'Modifier le message' }).click()
  await sheet(page).waitFor({ timeout: 10000 })
  await page.locator('#sms-reminder-message').waitFor({ timeout: 10000 })
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '')
  check('A3', /Message de rappel/.test(focused), 'focus lands on the sheet title', focused)
  await page.waitForFunction(() => /\d+ \/ \d+ caractères · 1 SMS/.test(document.body.innerText), null, { timeout: 10000 }).catch(() => {})
  const sheetText = await sheet(page).innerText()
  check('A3', /\d+ \/ 157 caractères · 1 SMS/.test(sheetText), 'the count reads « N / 157 caractères · 1 SMS »', sheetText.match(/\d+ \/ \d+ caractères[^\n]*/)?.[0] ?? '')
  check('A3', /Quand l.envoyer/.test(sheetText) && /La veille/.test(sheetText) && /Ce que reçoit le patient/.test(sheetText), 'switch, send times and preview are there')
  const save = sheet(page).getByRole('button', { name: 'Enregistrer' })
  const box = await save.boundingBox()
  check('A3', box && box.y + box.height <= 730, `« Enregistrer » inside the 730 px window (bottom ${box ? Math.round(box.y + box.height) : '?'})`)
  await shot(page, 'A3-sheet-1536x730')

  // A4 — append « QA », save, the band follows; then put the default back through the product.
  const area = page.locator('#sms-reminder-message')
  await area.click()
  await area.press('End')
  await area.type(' QA')
  await page.waitForTimeout(500)
  await save.click()
  await sheet(page).waitFor({ state: 'hidden', timeout: 10000 })
  const toast = await page.waitForFunction(() => /Message de rappel enregistré/.test(document.body.innerText), null, { timeout: 8000 }).then(() => true).catch(() => false)
  check('A4', toast, 'toast « Message de rappel enregistré »')
  await page.waitForFunction(() => /QA/.test(document.querySelector('section[aria-label="Votre rappel"]')?.innerText ?? ''), null, { timeout: 8000 }).catch(() => {})
  check('A4', /QA/.test(await band(page).innerText()), 'the band\'s bubble shows the new wording')
  const stored = sql(`select coalesce("MessageTemplateBody",'<null>') from "ClinicReminderSettings" where "ClinicId"='${IBN}'`)
  check('A4', / QA$/.test(stored), 'stored wording ends with « QA »', stored)
  await page.getByRole('button', { name: 'Modifier le message' }).click()
  await sheet(page).getByRole('button', { name: 'Message par défaut' }).click()
  await sheet(page).getByRole('button', { name: 'Enregistrer' }).click()
  await sheet(page).waitFor({ state: 'hidden', timeout: 10000 })
  const restored = sql(`select coalesce("MessageTemplateBody",'<null>') from "ClinicReminderSettings" where "ClinicId"='${IBN}'`)
  check('A4', restored === '<null>', '« Message par défaut » stores the default as nothing again', restored)
} catch (e) { bad('A3/A4', 'threw', e.message) }

try {
  await page.setViewportSize({ width: 1440, height: 900 })
  await band(page).getByRole('button', { name: 'Historique' }).click()
  const dlg = page.getByRole('dialog', { name: 'Historique du forfait' })
  await dlg.waitFor({ timeout: 8000 })
  await page.waitForTimeout(600)
  const t = await dlg.innerText()
  check('A5', /Chaque SMS envoyé compte pour un rappel/.test(t) && /(décembre|novembre|Aucun mois)/i.test(t), 'history dialog: months and the counting note', t.slice(0, 200).replace(/\n/g, ' · '))
  await shot(page, 'A5-history')
  await page.keyboard.press('Escape')
  await dlg.waitFor({ state: 'hidden', timeout: 5000 })
} catch (e) { bad('A5', 'threw', e.message) }

// ── E — the new wording and the SMS's cabinet name (owner, 2026-12-01) ──────────────────────────────────────
try {
  await openRappels(page)
  const bubble = await band(page).innerText()
  check('E1', /Rappel : Bonjour, n'oubliez pas votre rendez-vous pour Détartrage le/.test(bubble),
    'the band shows the new default wording, with the act', bubble.match(/Rappel[^\n]*/)?.[0] ?? '')
  check('E1', !/Mohamed|Ben Abdallah/.test(bubble), 'no patient name in the default wording')

  // A cabinet with no name is sent as « votre cabinet » — and this copy's cabinet has none, so both are checked.
  const cabinet = sql(`select "Name" from "Clinics" where "Id"='${IBN}'`) || 'votre cabinet'
  check('E2', cabinet.length > 0, `the expected name is not empty (${cabinet})`)
  await page.getByRole('button', { name: 'Modifier le message' }).click()
  const field = page.locator('#sms-reminder-clinic-name')
  await field.waitFor({ timeout: 10000 })
  check('E2', (await field.inputValue()) === cabinet, `« Nom du cabinet » prefilled with the cabinet's name (${cabinet})`)
  await field.fill('Dr Salma Ben Youssef')
  const follows = await page.waitForFunction(
    () => /chez Dr Salma Ben Youssef\./.test(document.querySelector('[role="dialog"]')?.innerText ?? ''), null, { timeout: 8000 })
    .then(() => true).catch(() => false)
  check('E2', follows, 'the preview follows the name being typed')
  await shot(page, 'E2-clinic-name')
  await sheet(page).getByRole('button', { name: 'Enregistrer' }).click()
  await sheet(page).waitFor({ state: 'hidden', timeout: 10000 })
  await page.waitForFunction(() => /chez Dr Salma Ben Youssef/.test(document.querySelector('section[aria-label="Votre rappel"]')?.innerText ?? ''), null, { timeout: 8000 }).catch(() => {})
  check('E2', /chez Dr Salma Ben Youssef/.test(await band(page).innerText()), 'the band states the new name after the save')
  const storedName = sql(`select coalesce("SmsClinicName",'<null>') from "ClinicReminderSettings" where "ClinicId"='${IBN}'`)
  check('E2', storedName === 'Dr Salma Ben Youssef', 'stored as the SMS name', storedName)

  // E3 — emptied, it goes back to the cabinet's own name and stores nothing.
  await page.getByRole('button', { name: 'Modifier le message' }).click()
  await field.waitFor({ timeout: 10000 })
  await field.fill('')
  await sheet(page).getByRole('button', { name: 'Enregistrer' }).click()
  await sheet(page).waitFor({ state: 'hidden', timeout: 10000 })
  const cleared = sql(`select coalesce("SmsClinicName",'<null>') from "ClinicReminderSettings" where "ClinicId"='${IBN}'`)
  check('E3', cleared === '<null>', 'an emptied field stores nothing (the cabinet\'s own name)', cleared)
  await page.waitForTimeout(1200)
  check('E3', (await band(page).innerText()).includes(`chez ${cabinet}`), `the band is back to « chez ${cabinet} »`)
} catch (e) { bad('E', 'threw', e.message) }

// ── B ─────────────────────────────────────────────────────────────────────────────────────────────────────
try {
  await page.getByRole('button', { name: 'Modifier le message' }).click()
  await page.locator('#sms-reminder-message').waitFor({ timeout: 10000 })
  await page.locator('#sms-reminder-message').type(' brouillon')
  await sheet(page).getByRole('button', { name: 'Annuler' }).click()
  const confirm = page.getByRole('alertdialog')
  const asked = await confirm.waitFor({ timeout: 5000 }).then(() => true).catch(() => false)
  check('B1', asked, 'leaving with typed text asks first')
  if (asked) {
    await confirm.getByRole('button', { name: 'Continuer la saisie' }).click()
    await page.waitForTimeout(400)
    const kept = await page.locator('#sms-reminder-message').inputValue()
    check('B1', /brouillon/.test(kept), '« Continuer la saisie » keeps the text', kept.slice(-40))
    await sheet(page).getByRole('button', { name: 'Annuler' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Abandonner' }).click()
    check('B1', await sheet(page).waitFor({ state: 'hidden', timeout: 5000 }).then(() => true).catch(() => false), '« Abandonner » closes the sheet')
  }
} catch (e) { bad('B1', 'threw', e.message) }

try {
  await openRappels(page, '/rappels#rappels-sms')
  check('B2', await sheet(page).waitFor({ timeout: 8000 }).then(() => true).catch(() => false), '`#rappels-sms` opens the sheet')
  await page.keyboard.press('Escape')
  await sheet(page).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
} catch (e) { bad('B2', 'threw', e.message) }

try {
  await openRappels(page)
  const failedChip = chipGroup(page).getByRole('button').filter({ hasText: /échec/ })
  await failedChip.click()
  await page.waitForTimeout(700)
  check('B5', (await failedChip.getAttribute('aria-pressed')) === 'true', '« échecs » pressed after a tap')
  await failedChip.click()
  await page.waitForTimeout(700)
  check('B5', (await chipGroup(page).getByRole('button').first().getAttribute('aria-pressed')) === 'true', 'a second tap returns to « Tous »')
} catch (e) { bad('B5', 'threw', e.message) }

try {
  await page.getByRole('button', { name: 'Modifier le message' }).click()
  await page.locator('#sms-reminder-message').waitFor({ timeout: 10000 })
  // A colleague saves meanwhile (a field the sheet does not own, so the row's xmin really moves).
  const cur = (await call('GET', '/clinics/reminder-settings')).json?.value
  const body = {
    smsEnabled: cur.smsEnabled, whatsAppEnabled: cur.whatsAppEnabled, smsSenderId: null, smsApiUrl: null,
    whatsAppPhoneNumberId: null, whatsAppTemplateName: null, whatsAppTemplateLanguage: null, whatsAppApiUrl: null,
    leadTimeHours: cur.leadTimeHours, messageTemplateBody: cur.messageTemplateBody, smtpHost: cur.smtpHost,
    smtpPort: cur.smtpPort, smtpUseTls: cur.smtpUseTls, smtpUsername: cur.smtpUsername,
    smtpFromAddress: cur.smtpFromAddress, smtpFromName: `QA ${Date.now()}`, version: cur.version,
  }
  const peer = await call('PUT', '/clinics/reminder-settings', body)
  check('B6', peer.status === 200, `the colleague's save lands (${peer.status})`)
  await page.locator('#sms-reminder-message').type(' B6')
  await sheet(page).getByRole('button', { name: 'Enregistrer' }).click()
  const reload = sheet(page).getByRole('button', { name: 'Recharger' })
  const offered = await reload.waitFor({ timeout: 8000 }).then(() => true).catch(() => false)
  check('B6', offered, 'the stale save is refused with « Recharger »')
  if (offered) {
    await reload.click()
    await page.waitForTimeout(800)
    await sheet(page).getByRole('button', { name: 'Enregistrer' }).click()
    check('B6', await sheet(page).waitFor({ state: 'hidden', timeout: 8000 }).then(() => true).catch(() => false), 'after « Recharger » the save goes through')
  }
} catch (e) { bad('B6', 'threw', e.message) }

try {
  sql(`update "ClinicSubscriptions" set "RemindersIncluded"=false where "ClinicId"='${IBN}'`)
  await openRappels(page)
  const t = await band(page).innerText()
  check('B4', /Non inclus/.test(t) && !/restants sur/.test(t), 'not included: « Non inclus », no meter', t.slice(0, 160).replace(/\n/g, ' · '))
  check('B4', !(await page.getByRole('button', { name: 'Modifier le message' }).isVisible()), 'no « Modifier le message »')
  await shot(page, 'B4-non-inclus')
} catch (e) { bad('B4', 'threw', e.message) } finally {
  sql(`update "ClinicSubscriptions" set "RemindersIncluded"=true where "ClinicId"='${IBN}'`)
}

// ── C ─────────────────────────────────────────────────────────────────────────────────────────────────────
for (const [w, h] of [[320, 740], [390, 844], [820, 1180], [1180, 820], [1280, 800]]) {
  const id = `C-${w}`
  try {
    await page.setViewportSize({ width: w, height: h })
    await openRappels(page)
    const tops = await band(page).evaluate((el) => [...el.querySelector('div').children].map((c) => Math.round(c.getBoundingClientRect().top)))
    const tableShown = await page.locator('main table').first().isVisible().catch(() => false)
    const overflow = await mainOverflow(page)
    check(id, overflow <= 0, `no page overflow (${overflow})`)
    console.log(`     ${w}×${h}: band ${new Set(tops).size === 1 ? 'side by side' : 'stacked'} · log as ${tableShown ? 'table' : 'cards'}`)
    if (w < 640) {
      check(id, !(await page.getByRole('button', { name: 'Modifier le message' }).isVisible()), 'header button withheld below sm')
      const bandEdit = band(page).getByRole('button', { name: 'Modifier', exact: true })
      check(id, await bandEdit.isVisible(), '« Modifier » on the band\'s status row')
      check(id, new Set(tops).size > 1 && !tableShown, 'band stacked, log as cards')
      await shot(page, `${id}`)
      await bandEdit.click()
      await sheet(page).waitFor({ timeout: 8000 })
      await page.locator('#sms-reminder-message').waitFor({ timeout: 8000 })
      const sb = await sheet(page).boundingBox()
      const save = await sheet(page).getByRole('button', { name: 'Enregistrer' }).boundingBox()
      check(id, sb && Math.round(sb.width) === w, `sheet is full width (${sb ? Math.round(sb.width) : '?'})`)
      check(id, save && save.y + save.height <= h, '« Enregistrer » on screen')
      await shot(page, `${id}-sheet`)
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
    } else {
      await shot(page, id)
    }
  } catch (e) { bad(id, 'threw', e.message) }
}

// ── D ─────────────────────────────────────────────────────────────────────────────────────────────────────
try {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${WEB}/settings`)
  const link = page.getByRole('link', { name: /Ouvrir « Rappels »/ })
  await link.waitFor({ timeout: 20000 })
  await link.click()
  await page.waitForURL(/\/rappels/, { timeout: 15000 })
  ok('D1', 'Paramètres → « Ouvrir « Rappels » » lands on /rappels')
} catch (e) { bad('D1', 'threw', e.message) }

try {
  await openRappels(page)
  // SMS off through the sheet, then a window with nothing in it.
  await page.getByRole('button', { name: 'Modifier le message' }).click()
  await page.locator('#sms-reminders-enabled').waitFor({ timeout: 10000 })
  if ((await page.locator('#sms-reminders-enabled').getAttribute('aria-checked')) === 'true') await page.locator('#sms-reminders-enabled').click()
  await sheet(page).getByRole('button', { name: 'Enregistrer' }).click()
  await sheet(page).waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByLabel('Du', { exact: true }).fill('2031-01-01')
  await page.getByLabel('Au', { exact: true }).fill('2031-01-31')
  const empty = await page.waitForFunction(() => /pas encore activés/.test(document.body.innerText), null, { timeout: 10000 }).then(() => true).catch(() => false)
  check('D2', empty, 'empty state « Les rappels ne sont pas encore activés »')
  check('D2', /Désactivés/.test(await band(page).innerText()), 'the band says « Désactivés »')
  if (empty) {
    await page.getByRole('button', { name: 'Activer les rappels SMS' }).click()
    check('D2', await sheet(page).waitFor({ timeout: 8000 }).then(() => true).catch(() => false), '« Activer les rappels SMS » opens the sheet')
  }
  await page.locator('#sms-reminders-enabled').waitFor({ timeout: 8000 })
  if ((await page.locator('#sms-reminders-enabled').getAttribute('aria-checked')) !== 'true') await page.locator('#sms-reminders-enabled').click()
  await sheet(page).getByRole('button', { name: 'Enregistrer' }).click()
  await sheet(page).waitFor({ state: 'hidden', timeout: 10000 })
  check('D2', /Activés/.test(await band(page).innerText()), 'switched back on')
} catch (e) { bad('D2', 'threw', e.message) }

try {
  await openRappels(page, '/rappels?status=failed')
  const pressed = await chipGroup(page).getByRole('button').filter({ hasText: /échec/ }).getAttribute('aria-pressed')
  check('D3', pressed === 'true', '`?status=failed` presses « échecs »')
  check('D3', new URL(page.url()).search === '', 'the URL is cleaned', page.url())
  check('D4', !/WhatsApp/i.test(await page.locator('main').innerText()), 'WhatsApp named nowhere on /rappels')
} catch (e) { bad('D3/D4', 'threw', e.message) }

try {
  const r = await call('GET', '/clinics/reminder-log')
  const c = r.json?.value?.statusCounts
  check('D5', c && ['sent', 'pending', 'blocked', 'failed'].every((k) => Number.isInteger(c[k])), 'reminder-log carries statusCounts', JSON.stringify(c))
} catch (e) { bad('D5', 'threw', e.message) }

// ── B3 — the desk ─────────────────────────────────────────────────────────────────────────────────────────
try {
  const ctx = await newContext(browser, { width: 1440, height: 900 })
  const p2 = await ctx.newPage()
  await signIn(p2, SECRETARY)
  await openRappels(p2)
  const t = await band(p2).innerText()
  check('B3', !(await p2.getByRole('button', { name: 'Modifier le message' }).isVisible()), 'no « Modifier le message » for the secretary')
  check('B3', !/Ce que reçoit le patient/.test(t) && /(Activés|Désactivés)/.test(t), 'no message cell; the status still says whether SMS go out', t.slice(0, 160).replace(/\n/g, ' · '))
  check('B3', await p2.locator('main table').first().isVisible(), 'the log is there')
  check('B3', (await mainOverflow(p2)) <= 0, 'no overflow')
  await shot(p2, 'B3-secretary-1440')
  await p2.setViewportSize({ width: 390, height: 844 })
  await openRappels(p2)
  check('B3', (await mainOverflow(p2)) <= 0, 'no overflow at 390')
  await shot(p2, 'B3-secretary-390')
  await ctx.close()
} catch (e) { bad('B3', 'threw', e.message) }

await browser.close()
console.log('\n' + (findings.length ? `FINDINGS (${findings.length}):\n` + findings.map((f) => JSON.stringify(f)).join('\n') : 'ALL CLEAR'))
