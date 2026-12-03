// QA walk — patient-replies. One launch, every scenario; findings collected, nothing fixed.
// Run: node walk.mjs <dir holding node_modules/playwright-core>
// Isolated stack: API :5093 on clinic_replies_qa, web :3093. Arranges fresh visits each run (links minted in SQL).
import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import crypto from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const PW = process.argv[2]
const require = createRequire(path.join(PW, 'package.json'))
const { chromium } = require('playwright-core')

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUN = process.env.RUN ?? '1'
const SHOTS = path.join(HERE, 'shots', `run-${RUN}`)
fs.mkdirSync(SHOTS, { recursive: true })

const WEB = 'http://localhost:3093'
const API = 'http://localhost:5093/api'
const CLINIC = 'f64a8a75-94e1-4e08-a743-fa231abe438f'
const NADIA = '9ed3d280-e3a1-4f11-ad19-8c993dd0da94'
const SECRETARY = { email: 'qa.secretary@ibnkhaldoun.test', password: process.env.QA_PASSWORD }
const ADMIN = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: process.env.QA_PASSWORD, totp: process.env.QA_TOTP }

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, skipped: why }) }

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────
const sql = (q) => execSync('docker exec -i clinic-postgres psql -U clinic_user -d clinic_replies_qa -At -F "|"',
  { input: q, encoding: 'utf8' }).trim()

function totp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of secret.replace(/=+$/, '')) bits += alphabet.indexOf(c).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = crypto.createHmac('sha1', key).update(counter).digest()
  const o = h[h.length - 1] & 0xf
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1000000)).padStart(6, '0')
}

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const mintCode = () => Array.from(crypto.randomBytes(8), b => BASE62[b % 62]).join('')
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex')

// Tunis is UTC+1, no DST.
const tunisDay = (d) => new Date(d.getTime() + 3600_000).toISOString().slice(0, 10)
const tunisAt = (dayIso, hh, mm = 0) => new Date(`${dayIso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+01:00`)
const addDays = (dayIso, n) => { const d = new Date(`${dayIso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

async function signIn(ctx, who) {
  const page = await ctx.newPage()
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', who.email)
  await page.fill('input[type=password]', who.password)
  await page.click('button:has-text("Se connecter")')
  const outcome = await Promise.race([
    page.waitForURL(u => !/\/login/.test(u.toString()), { timeout: 60000 }).then(() => 'in'),
    page.waitForSelector('input[inputmode=numeric]', { timeout: 60000 }).then(() => 'code'),
  ])
  if (outcome === 'code') {
    if (!who.totp) throw new Error(`${who.email} asks for a code`)
    await page.waitForTimeout((30 - (Math.floor(Date.now() / 1000) % 30) + 1) * 1000)
    await page.fill('input[inputmode=numeric]', totp(who.totp))
    await page.waitForURL(u => !/\/login/.test(u.toString()), { timeout: 60000 })
  }
  console.log(`signed in ${who.email} → ${page.url()}`)
  return page
}

let TOKEN = null
async function api(method, p, body, { anonymous = false } = {}) {
  const r = await fetch(`${API}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(anonymous ? {} : { Authorization: `Bearer ${TOKEN}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  return { status: r.status, json, text }
}
const unwrap = (j) => (j && typeof j === 'object' && 'value' in j && 'isSuccess' in j) ? j.value : j

async function textOf(locator, timeout = 15000) {
  try { await locator.first().waitFor({ timeout }); return (await locator.first().innerText()).trim() } catch { return null }
}
async function waitFor(fn, timeout = 20000, step = 500) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v } catch { /* retry */ }
    await new Promise(r => setTimeout(r, step))
  }
  return null
}
async function shot(page, name) {
  try { await page.bringToFront(); await page.screenshot({ path: path.join(SHOTS, `${name}.png`), timeout: 15000 }) } catch (e) { console.log(`   (shot ${name} failed: ${e.message})`) }
}
const mainOverflow = (page) => page.evaluate(() => {
  const m = document.querySelector('main')
  const doc = document.documentElement.scrollWidth - document.documentElement.clientWidth
  return { main: m ? m.scrollWidth - m.clientWidth : null, doc }
})

// ── launch ──────────────────────────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const noReviews = (ctx) => ctx.route('**/notifications/pending-reviews**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))

const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR' })
await noReviews(adminCtx)
await adminCtx.route(/\/api\/clinics\/reminder-(settings|allowance)(\?|$)/, async (route) => {
  const res = await route.fetch()
  const body = (await res.text()).replace(/"remindersIncluded":false/g, '"remindersIncluded":true')
  await route.fulfill({ response: res, body })
})
const A = await signIn(adminCtx, ADMIN)
TOKEN = (await A.evaluate(() => fetch('/bff/auth/token').then(r => r.json()))).accessToken
if (!TOKEN) throw new Error('no token')

// ── arrange ─────────────────────────────────────────────────────────────────────────────────────────
const tag = `${Date.now().toString(36).slice(-4)}`
const now = new Date()
const today = tunisDay(now)
const tomorrow = addDays(today, 1)
const yesterday = addDays(today, -1)
const v4Day = addDays(today, 3 + (Math.floor(Date.now() / 60000) % 10))
const v1Start = new Date(Math.ceil((now.getTime() + 15 * 60_000) / 300_000) * 300_000)
const sameDayPossible = tunisDay(v1Start) === today && tunisDay(new Date(v1Start.getTime() + 30 * 60_000)) === today

const plan = [
  ['V1', v1Start, 'Sami'],
  ['V2', tunisAt(tomorrow, 10), 'Rania'],
  ['V3', tunisAt(tomorrow, 11), 'Karim'],
  ['V4', tunisAt(v4Day, 8), 'Leila'],
  ['V5', tunisAt(yesterday, 10), 'Omar'],
  ['V6', tunisAt(tomorrow, 15), 'Hela'],
]
const V = {}
for (const [key, start, first] of plan) {
  const last = `QAR${tag}${key}`
  const phone = `+2162${String(crypto.randomInt(1000000, 9999999))}`
  const pr = await api('POST', '/patients', { firstName: first, lastName: last, gender: 'Unknown', phoneNumber: phone, phoneRegion: 'TN' })
  const patient = unwrap(pr.json)
  if (!patient?.id) throw new Error(`patient ${key}: ${pr.status} ${pr.text.slice(0, 300)}`)
  const ar = await api('POST', '/appointments', {
    patientId: patient.id, doctorId: NADIA, appointmentDateTime: start.toISOString(), durationMinutes: 30,
    allowOutsideWorkingHours: true, allowOverlap: true,
  })
  const appt = unwrap(ar.json)
  if (!appt?.id) throw new Error(`appointment ${key}: ${ar.status} ${ar.text.slice(0, 300)}`)
  const code = mintCode()
  sql(`insert into "PatientReplyLinks" ("Id","ClinicId","AppointmentId","NotificationId","TokenHash","CreatedAtUtc")
       values ('${crypto.randomUUID()}','${CLINIC}','${appt.id}','${crypto.randomUUID()}','${sha(code)}', now());`)
  V[key] = { id: appt.id, patientId: patient.id, first, last, name: `${first} ${last}`, code, start }
  console.log(`arranged ${key} ${first} ${last} ${start.toISOString()} code=${code}`)
}
{
  const cr = await api('PUT', `/appointments/${V.V6.id}`, { status: 'Cancelled', cancellationReason: 'QA — annulé par le cabinet' })
  if (cr.status >= 300) console.log(`   (V6 cancel ${cr.status} ${cr.text.slice(0, 200)})`)
  const v2 = V.V2
  sql(`insert into "Notifications" ("Id","AppointmentId","PatientId","Type","Subject","Message","Status","ScheduledFor","SentAt","RetryCount","CreatedAt","ClinicId","AppointmentMomentUtc")
       values ('${crypto.randomUUID()}','${v2.id}','${v2.patientId}',2,'Rappel','Rappel : ${v2.name}, RDV demain à 10:00.
Répondre : localhost:3093/r/********',2, now() - interval '1 hour', now() - interval '1 hour', 0, now(), '${CLINIC}', '${v2.start.toISOString()}');`)
}

// ── contexts ────────────────────────────────────────────────────────────────────────────────────────
const deskCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR' })
await noReviews(deskCtx)
const S = await signIn(deskCtx, SECRETARY)
const patientCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', isMobile: true, hasTouch: true })
const P = await patientCtx.newPage()

const block = (page, v) => page.locator(`[aria-label^="${v.name} · "]:visible`)
const notice = (page, v) => page.locator('[data-staff-chat-notice]').filter({ hasText: v.last })
const replyStatus = () => P.locator('[role=status][tabindex="-1"]')
async function openReply(v) {
  await P.goto(`${WEB}/r/${v.code}`)
  await P.waitForFunction(() => !/Chargement…/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {})
}
async function dismissNotices(page) {
  for (let i = 0; i < 6; i++) {
    const close = page.locator('[data-staff-chat-notice] button[aria-label^="Fermer la notification"]')
    if (await close.count() === 0) return
    await close.first().click().catch(() => {})
    await page.waitForTimeout(300)
  }
}
async function openWindow(page, v) {
  await page.goto(`${WEB}/appointments?appointmentId=${v.id}`)
  const dlg = page.locator('[role=dialog]').filter({ hasText: v.last })
  await dlg.first().waitFor({ timeout: 45000 })
  await page.waitForTimeout(1500)
  return dlg.first()
}

const scenarios = [
  ['S0', async () => {
    await S.goto(`${WEB}/appointments?view=day&date=${today}`)
    const label = await waitFor(async () => (await block(S, V.V1).count()) > 0, 45000)
    label ? ok('S0', 'desk agenda open on today with V1') : bad('S0', 'V1 block not found on the desk agenda')
  }],
  ['A1', async () => {
    await openReply(V.V1)
    const h = await textOf(P.locator('h1'))
    h === `Bonjour ${V.V1.first},` ? ok('A1', `« ${h} »`) : bad('A1', 'greeting', String(h))
    const body = await P.locator('main').innerText()
    const want = ['Je confirme ma présence', 'Je serai en retard', "J'annule"]
    const missing = []
    for (const w of want) if (await P.getByRole('button', { name: w, exact: true }).count() === 0) missing.push(w)
    !missing.length ? ok('A1', 'three answers offered') : bad('A1', 'missing buttons', missing.join(', '))
    ;/\d\d:\d\d/.test(body) ? ok('A1', 'time shown') : bad('A1', 'no time', body.slice(0, 200))
    P.url().includes(`/r/${V.V1.code}`) ? ok('A1', 'stays on /r/…') : bad('A1', 'redirected', P.url())
    await shot(P, 'A1-patient-390')
  }],
  ['C1', async () => {
    await P.setViewportSize({ width: 320, height: 640 })
    await P.getByRole('button', { name: 'Je serai en retard', exact: true }).click()
    await P.waitForTimeout(400)
    const o = await P.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    o <= 0 ? ok('C1', 'no horizontal scroll at 320') : bad('C1', 'horizontal overflow', String(o))
    const small = await P.evaluate(() => [...document.querySelectorAll('main button, main a')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).map(b => `${b.textContent.trim().slice(0, 30)}=${Math.round(b.getBoundingClientRect().height)}`))
    small.length === 0 ? ok('C1', 'every control ≥ 44 px') : bad('C1', 'controls under 44 px', small.join(' | '))
    await shot(P, 'C1-patient-late-320')
    await P.getByRole('button', { name: 'Je serai en retard', exact: true }).click()
    await P.setViewportSize({ width: 1440, height: 900 })
    await P.waitForTimeout(300)
    const w = await P.evaluate(() => document.querySelector('main > div')?.getBoundingClientRect().width ?? 0)
    w > 0 && w <= 448 ? ok('C2', `centred column ${Math.round(w)} px`) : bad('C2', 'column width', String(w))
    await shot(P, 'C2-patient-1440')
    await P.setViewportSize({ width: 390, height: 844 })
  }],
  ['A2', async () => {
    await P.getByRole('button', { name: 'Je confirme ma présence', exact: true }).click()
    const s = await waitFor(async () => { const t = await replyStatus().innerText(); return /présence est confirmée/.test(t) ? t : null }, 15000)
    s ? ok('A2', `« ${s.trim()} »`) : bad('A2', 'no confirmation status', await replyStatus().innerText().catch(() => ''))
    const still = await P.getByRole('button', { name: 'Je confirme ma présence', exact: true }).count()
    still === 0 ? ok('A2', 'confirm button withdrawn') : bad('A2', 'confirm still offered')
  }],
  ['A3', async () => {
    const r = sql(`select "Kind" from "PatientReplies" where "AppointmentId"='${V.V1.id}' order by "AnsweredAtUtc"`)
    r === '0' ? ok('A3', 'one Confirmed reply stored') : bad('A3', 'replies', r)
    const m = sql(`select count(*) from "StaffMessages" where "AppointmentId"='${V.V1.id}'`)
    m === '0' ? ok('A3', 'no staff message for a confirmation') : bad('A3', 'staff messages', m)
  }],
  ['A4', async () => {
    const label = await waitFor(async () => { const l = await block(S, V.V1).first().getAttribute('aria-label'); return /Présence confirmée par le patient/.test(l) ? l : null }, 20000)
    label ? ok('A4', 'desk block updated live: « … Présence confirmée par le patient »') : bad('A4', 'block label', await block(S, V.V1).first().getAttribute('aria-label').catch(() => 'n/a'))
    const marks = await block(S, V.V1).first().locator('.bg-success-wash').count().catch(() => 0)
    marks > 0 ? ok('A4', 'visible green « Confirmé » mark on the block') : bad('A4', 'no visible mark on the block', JSON.stringify(await block(S, V.V1).first().innerText().catch(() => '')))
    await shot(S, 'A4-desk-day-confirmed')
  }],
  ['A5', async () => {
    if (!sameDayPossible) return skip('A5', 'too close to midnight for a same-day visit')
    await P.getByRole('button', { name: 'Je serai en retard', exact: true }).click()
    await P.getByRole('radio', { name: '15 min' }).click()
    await P.getByRole('button', { name: 'Prévenir le cabinet', exact: true }).click()
    const s = await waitFor(async () => { const t = await replyStatus().innerText(); return /15 min de retard/.test(t) ? t : null }, 15000)
    s ? ok('A5', `« ${s.trim()} »`) : bad('A5', 'no late status', await replyStatus().innerText().catch(() => ''))
    ;(await P.getByRole('button', { name: 'Changer le retard annoncé' }).count()) ? ok('A5', '« Changer le retard annoncé » offered') : bad('A5', 'late button label')
    ;(await P.getByRole('button', { name: "Je serai à l'heure" }).count()) ? ok('A5', "« Je serai à l'heure » offered") : bad('A5', 'on-time button missing')
    await shot(P, 'A5-patient-late')
  }],
  ['A6', async () => {
    if (!sameDayPossible) return skip('A6', 'no same-day late answer')
    const n = await waitFor(async () => (await notice(S, V.V1).count()) ? await notice(S, V.V1).first().innerText() : null, 20000)
    n && /15 min/.test(n) ? ok('A6', `notice « ${n.replace(/\s+/g, ' ').slice(0, 140)} »`) : bad('A6', 'no urgent notice for the late answer', String(n))
    n && /Je m'en occupe/.test(n) ? ok('A6', '« Je m\'en occupe » on the notice') : bad('A6', 'no claim control', String(n))
    const label = await waitFor(async () => { const l = await block(S, V.V1).first().getAttribute('aria-label'); return /15 min/.test(l) ? l : null }, 15000)
    label ? ok('A6', 'block label states the retard') : bad('A6', 'block label', await block(S, V.V1).first().getAttribute('aria-label').catch(() => ''))
    const mark = await block(S, V.V1).first().innerText().catch(() => '')
    ;/\+15/.test(mark) ? ok('A6', '« +15 » on the block') : bad('A6', 'no +15 mark', JSON.stringify(mark))
    await shot(S, 'A6-desk-notice')
  }],
  ['A7', async () => {
    if (!sameDayPossible) return skip('A7', 'no ring to claim')
    const btn = notice(S, V.V1).getByRole('button', { name: "Je m'en occupe" })
    if (!(await btn.count())) return bad('A7', 'no claim button')
    await btn.first().click()
    const gone = await waitFor(async () => (await notice(S, V.V1).count()) === 0, 10000)
    gone ? ok('A7', 'notice left the screen') : bad('A7', 'notice still shown')
    const c = await waitFor(() => sql(`select count(*) from "StaffMessages" where "AppointmentId"='${V.V1.id}' and "ClaimedByUserId" is not null`) === '1', 8000)
    c ? ok('A7', 'message claimed in the database') : bad('A7', 'not claimed', sql(`select "ClaimedByUserId","SenderUserId" from "StaffMessages" where "AppointmentId"='${V.V1.id}'`))
  }],
  ['C3', async () => {
    if (!sameDayPossible) return skip('C3', 'no late answer to replace')
    await P.getByRole('button', { name: "Je serai à l'heure" }).click()
    const s = await waitFor(async () => { const t = await replyStatus().innerText(); return /présence est confirmée/.test(t) ? t : null }, 15000)
    s ? ok('C3', 'patient page back to « confirmée »') : bad('C3', 'status', await replyStatus().innerText().catch(() => ''))
    const label = await waitFor(async () => { const l = await block(S, V.V1).first().getAttribute('aria-label'); return /Présence confirmée/.test(l) && !/Retard annoncé/.test(l) ? l : null }, 20000)
    label ? ok('C3', 'desk block back to Confirmé') : bad('C3', 'block label', await block(S, V.V1).first().getAttribute('aria-label').catch(() => ''))
    const mark = await block(S, V.V1).first().innerText().catch(() => '')
    !/\+15/.test(mark) ? ok('C3', '« +15 » gone') : bad('C3', '+15 still on the block')
  }],
  ['D6', async () => {
    await dismissNotices(S)
    await S.goto(`${WEB}/salle-attente`)
    const card = S.locator(`text=${V.V1.name}`).first()
    if (!(await waitFor(async () => (await card.count()) > 0, 30000))) return bad('D6', 'V1 not on the board')
    const lane = await S.evaluate((name) => {
      const el = [...document.querySelectorAll('*')].find(e => e.childElementCount === 0 && e.textContent.trim() === name)
      let n = el
      for (let i = 0; i < 8 && n; i++) n = n.parentElement
      return n ? n.innerText : ''
    }, V.V1.name)
    const cardText = await S.evaluate((name) => {
      const el = [...document.querySelectorAll('*')].find(e => e.childElementCount === 0 && e.textContent.trim() === name)
      let n = el
      for (let i = 0; i < 4 && n; i++) n = n.parentElement
      return n ? n.innerText : ''
    }, V.V1.name)
    ;/Confirmé/.test(cardText) ? ok('D6', '« Confirmé » tag on V1 in the board') : bad('D6', 'no Confirmé tag', JSON.stringify(cardText.slice(0, 200)))
    ;/À venir/.test(lane) ? ok('D6', 'in « À venir »') : console.log('   (lane text not resolved)')
    await shot(S, 'D6-salle-attente')
  }],
  ['A8', async () => {
    await openReply(V.V3)
    await P.getByRole('button', { name: "J'annule", exact: true }).click()
    await P.locator('label[for="cancel-reason-Sick"]').click()
    await P.getByRole('button', { name: "Envoyer la demande d'annulation" }).click()
    const s = await waitFor(async () => { const t = await replyStatus().innerText(); return /demande d'annulation est envoyée/.test(t) ? t : null }, 15000)
    s && /Je suis malade/.test(s) ? ok('A8', `« ${s.replace(/\s+/g, ' ').trim()} »`) : bad('A8', 'status', await replyStatus().innerText().catch(() => ''))
    const left = await P.locator('main button').filter({ hasText: /confirme|retard|annule/i }).count()
    left === 0 ? ok('A8', 'no answer button left') : bad('A8', 'answer buttons still offered', String(left))
    await shot(P, 'A8-patient-cancel')
  }],
  ['B5', async () => {
    await openReply(V.V3)
    const t = await textOf(replyStatus())
    t && /demande d'annulation est envoyée/.test(t) ? ok('B5', 'reload keeps the request message') : bad('B5', 'after reload', String(t))
    const left = await P.locator('main button').filter({ hasText: /confirme|retard|annule/i }).count()
    left === 0 ? ok('B5', 'still no answer button') : bad('B5', 'buttons came back', String(left))
  }],
  ['A9', async () => {
    const n = await waitFor(async () => (await notice(S, V.V3).count()) ? await notice(S, V.V3).first().innerText() : null, 20000)
    n ? ok('A9', `cancel request rang: « ${n.replace(/\s+/g, ' ').slice(0, 120)} »`) : bad('A9', 'no notice for the cancel request')
    await dismissNotices(S)
    await S.goto(`${WEB}/appointments?view=day&date=${tomorrow}`)
    const label = await waitFor(async () => { const l = await block(S, V.V3).first().getAttribute('aria-label'); return /Annulation demandée/.test(l) ? l : null }, 30000)
    label ? ok('A9', 'block label « Annulation demandée »') : bad('A9', 'block label', await block(S, V.V3).first().getAttribute('aria-label').catch(() => 'n/a'))
    const outline = await block(S, V.V3).first().evaluate(e => getComputedStyle(e).outlineStyle).catch(() => 'n/a')
    outline === 'dashed' ? ok('A9', 'dashed outline on the block') : bad('A9', 'outline', outline)
    await shot(S, 'A9-desk-tomorrow')
  }],
  ['A10', async () => {
    const dlg = await openWindow(S, V.V3)
    const t = await dlg.innerText()
    ;/Annulation demandée : Je suis malade/.test(t) ? ok('A10', 'panel « Annulation demandée : Je suis malade »') : bad('A10', 'panel text', t.slice(0, 300))
    for (const name of ['Libérer le créneau', 'Garder le rendez-vous']) {
      ;(await dlg.getByRole('button', { name }).count()) ? ok('A10', `« ${name} »`) : bad('A10', `missing « ${name} »`)
    }
    const call = await waitFor(async () => dlg.getByRole('link', { name: /Appeler/ }).first().getAttribute('href'), 8000)
    call && /^tel:\+?216/.test(call) ? ok('A10', `« Appeler » → ${call}`) : bad('A10', 'call link', String(call))
    await shot(S, 'A10-window-cancel-request')
  }],
  ['A11', async () => {
    const dlg = S.locator('[role=dialog]').filter({ hasText: V.V3.last }).first()
    await dlg.getByRole('button', { name: 'Libérer le créneau' }).click()
    const alert = S.locator('[role=alertdialog]')
    const t = await textOf(alert, 10000)
    t && /Motif : Annulé par le patient \(SMS\) : Je suis malade/.test(t) ? ok('A11', 'confirm names the motif') : bad('A11', 'confirm text', String(t))
    await alert.getByRole('button', { name: 'Oui, annuler le rendez-vous' }).click()
    const done = await waitFor(() => sql(`select "Status" from "Appointments" where "Id"='${V.V3.id}'`) === '5', 15000)
    done ? ok('A11', 'visit cancelled') : bad('A11', 'status', sql(`select "Status" from "Appointments" where "Id"='${V.V3.id}'`))
  }],
  ['A12', async () => {
    const r = sql(`select "Status","CancellationReason" from "Appointments" where "Id"='${V.V3.id}'`)
    r === '5|Annulé par le patient (SMS) : Je suis malade' ? ok('A12', `stored « ${r} »`) : bad('A12', 'stored', r)
  }],
  ['A13', async () => {
    await openReply(V.V4)
    await P.getByRole('button', { name: "J'annule", exact: true }).click()
    await P.locator('label[for="cancel-reason-Other"]').click()
    await P.fill('#cancel-note', 'Voyage imprévu')
    await P.getByRole('button', { name: "Envoyer la demande d'annulation" }).click()
    const s = await waitFor(async () => { const t = await replyStatus().innerText(); return /Voyage imprévu/.test(t) ? t : null }, 15000)
    s ? ok('A13', 'request with note sent') : bad('A13', 'status', await replyStatus().innerText().catch(() => ''))
  }],
  ['C6', async () => {
    await dismissNotices(S)
    await S.goto(`${WEB}/appointments?view=month&date=${v4Day}`)
    const chip = S.locator(`[aria-label*="${V.V4.name} · "]:visible`).first()
    if (!(await waitFor(async () => (await chip.count()) > 0, 30000))) return bad('C6', 'V4 chip not found in Mois')
    const o = await chip.evaluate(e => getComputedStyle(e).outlineStyle)
    o === 'dashed' ? ok('C6', 'month chip dashed') : bad('C6', 'outline', o)
    await shot(S, 'C6-month')
  }],
  ['C4', async () => {
    await S.setViewportSize({ width: 1536, height: 730 })
    const dlg = await openWindow(S, V.V4)
    const t = await dlg.innerText()
    ;/Annulation demandée : Autre raison/.test(t) && /Voyage imprévu/.test(t) ? ok('A13', 'desk panel shows reason + note') : bad('A13', 'panel', t.slice(0, 300))
    const geo = await dlg.evaluate((d) => {
      const body = d.querySelector('[data-slot="dialog-body"]')
      const first = body?.firstElementChild
      const footer = d.querySelector('[data-slot="dialog-footer"]') ?? [...d.querySelectorAll('button')].pop()?.parentElement
      return { firstText: first?.textContent?.slice(0, 60) ?? null, footerBottom: footer?.getBoundingClientRect().bottom ?? null, vh: innerHeight }
    })
    geo.firstText && /Annulation demandée/.test(geo.firstText) ? ok('C4', 'panel first in the body') : bad('C4', 'first child of the body', JSON.stringify(geo.firstText))
    geo.footerBottom !== null && geo.footerBottom <= geo.vh ? ok('C4', `footer visible (${Math.round(geo.footerBottom)} ≤ ${geo.vh})`) : bad('C4', 'footer off screen', JSON.stringify(geo))
    await shot(S, 'C4-window-1536x730')
  }],
  ['A13b', async () => {
    const dlg = S.locator('[role=dialog]').filter({ hasText: V.V4.last }).first()
    await dlg.getByRole('button', { name: 'Garder le rendez-vous' }).click()
    const t = await waitFor(async () => { const x = await dlg.innerText(); return /rendez-vous gardé/.test(x) ? x : null }, 15000)
    t ? ok('A13', 'panel reads « rendez-vous gardé »') : bad('A13', 'after keep', (await dlg.innerText()).slice(0, 300))
    const r = sql(`select a."Status", r."KeptAtUtc" is not null from "Appointments" a join "PatientReplies" r on r."AppointmentId"=a."Id" where a."Id"='${V.V4.id}' order by r."AnsweredAtUtc" desc limit 1`)
    r === '1|t' ? ok('A13', 'V4 still Scheduled, request kept') : bad('A13', 'stored', r)
    await S.keyboard.press('Escape')
    await S.setViewportSize({ width: 1440, height: 900 })
    await openReply(V.V4)
    const st = await textOf(replyStatus())
    st && /Le cabinet a gardé votre rendez-vous/.test(st) ? ok('A13', 'patient told « gardé »') : bad('A13', 'patient status', String(st))
    const offered = await Promise.all(['Je confirme ma présence', "J'annule"].map(n => P.getByRole('button', { name: n, exact: true }).count()))
    offered.every(c => c > 0) ? ok('A13', 'confirm + cancel offered again') : bad('A13', 'offered', JSON.stringify(offered))
  }],
  ['B2', async () => {
    await openReply(V.V2)
    const late = await P.getByRole('button', { name: 'Je serai en retard', exact: true }).count()
    const conf = await P.getByRole('button', { name: 'Je confirme ma présence', exact: true }).count()
    const canc = await P.getByRole('button', { name: "J'annule", exact: true }).count()
    late === 0 && conf && canc ? ok('B2', 'tomorrow: confirm + cancel, no retard') : bad('B2', 'offered', JSON.stringify({ late, conf, canc }))
    await P.getByRole('button', { name: 'Je confirme ma présence', exact: true }).click()
    await waitFor(async () => /présence est confirmée/.test(await replyStatus().innerText()), 15000)
  }],
  ['B1', async () => {
    await P.goto(`${WEB}/r/ZZZZZZZZ`)
    const t = await textOf(P.locator('main [role=alert]'), 30000)
    t === "Ce lien n'est pas valable. Appelez le cabinet si besoin." ? ok('B1', `« ${t} »`) : bad('B1', 'unknown code', String(t))
    ;(await P.locator('main button').count()) === 0 ? ok('B1', 'no button') : bad('B1', 'buttons on an unknown link')
  }],
  ['B3', async () => {
    await openReply(V.V5)
    const body = await P.locator('main').innerText()
    ;/Ce rendez-vous est passé : ce lien n'est plus valable\./.test(body) ? ok('B3', 'past visit closed') : bad('B3', 'past visit', body.slice(0, 300))
    ;(await P.locator('main button').filter({ hasText: /confirme|retard|annule/i }).count()) === 0 ? ok('B3', 'no answer') : bad('B3', 'answers offered on a past visit')
  }],
  ['B4', async () => {
    await openReply(V.V6)
    const body = await P.locator('main').innerText()
    ;/Ce rendez-vous a été annulé par le cabinet\./.test(body) ? ok('B4', 'cabinet-cancelled visit') : bad('B4', 'cancelled visit', body.slice(0, 300))
    ;(await P.locator('main button').filter({ hasText: /confirme|retard|annule/i }).count()) === 0 ? ok('B4', 'no answer') : bad('B4', 'answers offered on a cancelled visit')
  }],
  ['B6', async () => {
    const r = await api('POST', '/public/replies/answer', { code: V.V2.code, kind: 'Late', lateMinutes: 15 }, { anonymous: true })
    r.status >= 400 && r.status < 500 && typeof r.json?.error === 'string' ? ok('B6', `refused ${r.status} « ${r.json.error} »`) : bad('B6', 'late on tomorrow', `${r.status} ${r.text.slice(0, 200)}`)
    const n = sql(`select count(*) from "PatientReplies" where "AppointmentId"='${V.V2.id}' and "Kind"=1`)
    n === '0' ? ok('B6', 'nothing written') : bad('B6', 'late rows', n)
  }],
  ['B7', async () => {
    const r = await api('POST', `/patient-replies/${V.V2.id}/keep`, {})
    r.status >= 400 && r.json?.code === 'reply_nothing_to_keep' ? ok('B7', `refused ${r.status} code reply_nothing_to_keep`) : bad('B7', 'keep refusal', `${r.status} ${r.text.slice(0, 200)}`)
  }],
  ['B9', async () => {
    await S.route('**/api/patient-replies?**', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }))
    const dlg = await openWindow(S, V.V2)
    const t = await waitFor(async () => { const x = await dlg.innerText(); return /n'a pas pu être lue/.test(x) ? x : null }, 15000)
    t ? ok('B9', 'failure stated') : bad('B9', 'no failure sentence', (await dlg.innerText()).slice(0, 300))
    await S.unroute('**/api/patient-replies?**')
    const retry = dlg.getByRole('button', { name: 'Réessayer' })
    if (await retry.count()) {
      await retry.first().click()
      const back = await waitFor(async () => /Présence confirmée/.test(await dlg.innerText()), 15000)
      back ? ok('B9', 'Réessayer brings the answer') : bad('B9', 'after retry', (await dlg.innerText()).slice(0, 300))
    } else bad('B9', 'no « Réessayer »')
    await shot(S, 'B9-window-failed')
    await S.keyboard.press('Escape')
  }],
  ['B10', async () => {
    const tab = await deskCtx.newPage()
    await tab.goto(`${WEB}/r/${V.V2.code}`)
    const h = await textOf(tab.locator('h1'), 30000)
    h === `Bonjour ${V.V2.first},` && tab.url().includes('/r/') ? ok('B10', 'signed-in staff sees the patient page') : bad('B10', 'staff context', `${h} ${tab.url()}`)
    await tab.close()
  }],
  ['A14', async () => {
    await A.bringToFront()
    await A.goto(`${WEB}/rappels`)
    await dismissNotices(A)
    const row = A.locator('tr').filter({ hasText: V.V2.last })
    if (!(await waitFor(async () => (await row.count()) > 0, 45000))) return bad('A14', 'V2 not in the log')
    const t = await row.first().innerText()
    ;/Confirmé/.test(t) ? ok('A14', `log row « ${t.replace(/\s+/g, ' ').slice(0, 120)} »`) : bad('A14', 'no Confirmé in the row', t)
    !new RegExp(V.V2.code).test(await A.locator('main').innerText()) ? ok('D3', 'no live code on the page') : bad('D3', 'live code printed')
    const head = await A.locator('thead').first().innerText().catch(() => '')
    ;/réponse/i.test(head) ? ok('C5', 'table column « Réponse » at 1440') : bad('C5', 'header', head)
    const o = await mainOverflow(A)
    o.main <= 0 && o.doc <= 0 ? ok('C5', 'no sideways scroll at 1440') : bad('C5', 'overflow 1440', JSON.stringify(o))
    await shot(A, 'A14-rappels-1440')
  }],
  ['C5', async () => {
    await A.setViewportSize({ width: 820, height: 1180 })
    await A.waitForTimeout(800)
    const cards = await A.locator('main').innerText()
    const tableVisible = await A.locator('table:visible').count()
    tableVisible === 0 && /réponse/i.test(cards) && /Confirmé/.test(cards) ? ok('C5', 'cards at 820 carry « Réponse » = Confirmé') : bad('C5', '820', `tables=${tableVisible} ${cards.slice(0, 300)}`)
    const o = await mainOverflow(A)
    o.main <= 0 && o.doc <= 0 ? ok('C5', 'no sideways scroll at 820') : bad('C5', 'overflow 820', JSON.stringify(o))
    await shot(A, 'C5-rappels-820')
    await A.setViewportSize({ width: 1440, height: 900 })
  }],
  ['A15', async () => {
    await dismissNotices(A)
    await A.getByRole('button', { name: 'Modifier le message' }).locator('visible=true').first().click()
    const sw = A.locator('#sms-reminder-reply-link')
    if (!(await waitFor(async () => (await sw.count()) > 0, 20000))) return bad('A15', 'reply-link switch not offered')
    ;(await sw.getAttribute('aria-checked')) === 'true' ? ok('A15', 'switch ON by default') : bad('A15', 'switch state', await sw.getAttribute('aria-checked'))
    const sheet = A.locator('[role=dialog]').first()
    const txt = await waitFor(async () => { const x = await sheet.innerText(); return /Répondre : localhost:3093\/r\//.test(x) ? x : null }, 15000)
    txt ? ok('A15', 'preview carries « Répondre : localhost:3093/r/… »') : bad('A15', 'preview', (await sheet.innerText()).slice(0, 400))
    const alerts = (await sheet.locator('[role=alert]').allInnerTexts()).map(t => t.trim()).filter(Boolean)
    alerts.length === 0 ? ok('D2', 'preview renders, no error') : bad('D2', 'error in the sheet', alerts.join(' | '))
    await shot(A, 'A15-sheet')
  }],
  ['B8', async () => {
    const sw = A.locator('#sms-reminder-reply-link')
    const sheet = A.locator('[role=dialog]').first()
    const save = async () => { await sheet.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await A.waitForTimeout(1500) }
    await sw.click()
    await save()
    const off = sql(`select "ReplyLinkDisabled" from "ClinicReminderSettings" where "ClinicId"='${CLINIC}'`)
    off === 't' ? ok('B8', 'saved OFF') : bad('B8', 'after OFF save', off)
    await openReply(V.V4)
    const body = await P.locator('main').innerText()
    ;/Pour répondre, appelez le cabinet\./.test(body) ? ok('B8', 'patient page « appelez le cabinet »') : bad('B8', 'patient page when off', body.slice(0, 200))
    if (!(await sw.count())) { await A.getByRole('button', { name: 'Modifier le message' }).locator('visible=true').first().click(); await sw.waitFor({ timeout: 20000 }) }
    await sw.click()
    await save()
    const on = sql(`select "ReplyLinkDisabled" from "ClinicReminderSettings" where "ClinicId"='${CLINIC}'`)
    on === 'f' ? ok('B8', 'saved back ON') : bad('B8', 'after ON save', on)
    await openReply(V.V4)
    ;(await P.getByRole('button', { name: 'Je confirme ma présence', exact: true }).count()) ? ok('B8', 'answers back') : bad('B8', 'answers not back')
  }],
  ['D1', async () => {
    await S.bringToFront()
    await dismissNotices(S)
    await S.goto(`${WEB}/appointments`)
    await S.locator('button[aria-label^="Messages"]:visible').first().click()
    const list = S.locator('ul[aria-label="Conversations"]')
    await list.waitFor({ timeout: 20000 }).catch(() => {})
    const convo = list.locator('li').filter({ hasText: /Nadia Trabelsi/ }).filter({ hasText: /riat/ }).first()
    if (await convo.count()) await convo.locator('button, [role=button], a').first().click().catch(() => convo.click())
    else bad('D1', 'no desk conversation for Dr Nadia Trabelsi', (await list.innerText().catch(() => '')).slice(0, 200))
    await S.waitForTimeout(2000)
    const all = await S.locator('body').innerText()
    new RegExp(V.V4.last).test(all) ? ok('D1', 'patient message in the thread') : bad('D1', 'patient message not found in the panel', all.slice(0, 300))
    const box = S.locator('textarea:visible').last()
    if (await box.count()) {
      await box.fill(`QA D1 ${tag}`)
      await box.press('Enter')
      const sent = await waitFor(async () => new RegExp(`QA D1 ${tag}`).test(await S.locator('body').innerText()), 10000)
      const stored = sql(`select count(*) from "StaffMessages" where "Body"='QA D1 ${tag}'`)
      sent && stored === '1' ? ok('D1', 'ordinary message sent') : bad('D1', 'send', `${sent} stored=${stored}`)
    } else bad('D1', 'no composer')
    await shot(S, 'D1-messages')
  }],
  ['D4', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p = await ctx.newPage()
    await p.goto(`${WEB}/login`)
    ;(await p.locator('input[type=email]').waitFor({ timeout: 30000 }).then(() => true).catch(() => false)) ? ok('D4', '/login renders') : bad('D4', '/login', p.url())
    await p.goto(`${WEB}/pointage`)
    await p.waitForTimeout(2000)
    ;/\/pointage/.test(p.url()) ? ok('D4', '/pointage stays public') : bad('D4', '/pointage', p.url())
    await p.goto(`${WEB}/rappels`)
    await p.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {})
    ;/\/login/.test(p.url()) ? ok('D4', '/rappels → /login') : bad('D4', '/rappels', p.url())
    await ctx.close()
  }],
  ['D5', async () => {
    for (const [w, h] of [[390, 844], [1180, 820], [1440, 900]]) {
      await S.setViewportSize({ width: w, height: h })
      for (const view of ['day', 'week', 'month']) {
        await S.goto(`${WEB}/appointments?view=${view}&date=${tomorrow}`)
        const seen = await waitFor(async () => (await S.locator(`[aria-label*="${V.V2.name} · "]:visible`).count()) > 0, 30000)
        const o = await mainOverflow(S)
        seen && o.doc <= 0 && o.main <= 0 ? ok('D5', `${view} @${w}: V2 drawn, no sideways scroll`) : bad('D5', `${view} @${w}`, JSON.stringify({ seen: !!seen, ...o }))
        await shot(S, `D5-${view}-${w}`)
      }
    }
    await S.setViewportSize({ width: 1440, height: 900 })
  }],
]

for (const [id, run] of scenarios) {
  try { await run() } catch (e) { bad(id, 'threw', e.message.split('\n')[0]) }
}

console.log('\n── findings ──')
const real = findings.filter(f => !f.skipped)
findings.length ? findings.forEach(f => console.log(JSON.stringify(f))) : console.log('ALL CLEAR')
console.log(`\n${real.length} failure(s), ${findings.length - real.length} not exercised`)
fs.writeFileSync(path.join(HERE, `arranged-run-${RUN}.json`), JSON.stringify(V, null, 2))
await browser.close()
