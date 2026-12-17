// QA walk — « Rappels activés : le cabinet est prévenu ». Plan: ./plan.md. Run from the scratchpad:
//   node <repo>/features/rappels-announcement/qa/walk.mjs <scratchpad>
// Isolated stack: API :5098 (console site :5498) on clinic_ann_qa, web :3098, console :3498, Mailpit :8025.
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

const WEB = 'http://localhost:3098'
const CONSOLE = 'http://localhost:3498'
const API = 'http://localhost:5098/api'
const MAILPIT = 'http://localhost:8025/api/v1'
const A = 'f64a8a75-94e1-4e08-a743-fa231abe438f'
const C = '706c78a2-48c4-4513-a03b-b5d44381a564'
const B_ACCOUNT = JSON.parse(fs.readFileSync(path.join(SCRATCH, 'ann-cabinet-b.json'), 'utf8'))
const B = B_ACCOUNT.clinicId
const SALMA = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', secret: '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO' }
const C_ADMIN = 'hours.test@example.com'
// Created on the DB copy by `platform-account create`; its one-time password and secret live in the scratchpad.
const CONSOLE_ACCOUNT = { email: 'qa.ann@editeur.tn', password: 'QaAnnConsole2026!x', ...JSON.parse(fs.readFileSync(path.join(SCRATCH, 'ann-console-account.json'), 'utf8')) }
const STATE = path.join(SCRATCH, 'ann-console-state.json')
const SUBJECT = 'Les rappels SMS sont activés pour votre cabinet'
const PRODUCT = 'QA-ANN produit'

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }

const sql = (q) => execSync(
  `docker exec clinic-postgres psql -U clinic_user -d clinic_ann_qa -tA -F "|" -c ${JSON.stringify(q)}`,
  { encoding: 'utf8' }).trim()

// ---- arrange (throwaway copy): A and C off, no announcement, A named; earlier runs' artefacts removed
sql(`update "Clinics" set "Name" = 'Cabinet Ibn Khaldoun' where "Id" = '${A}' and "Name" = ''`)
sql(`delete from "PlatformNewsBroadcasts" where "AudienceClinicId" in ('${A}','${B}','${C}') or "Subject" = '${PRODUCT}'`)
sql(`delete from "PlatformNewsReadMarkers" where "ClinicId" in ('${A}','${B}')`)
sql(`update "ClinicSubscriptions" set "RemindersIncluded" = false, "RemindersIncludedChangedAtUtc" = null, "RemindersIncludedChangedBy" = null where "ClinicId" in ('${A}','${C}')`)
const startedAt = new Date()

const browser = await chromium.launch({ channel: 'chrome', headless: true })

async function shot(page, id, w = null) {
  await page.bringToFront().catch(() => {})
  await page.mouse.move(0, 0).catch(() => {})
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, `${id}${w ? `-${w}` : ''}.png`), timeout: 15000 }).catch(() => {})
}
const overflow = (page) => page.evaluate(() => {
  const m = document.querySelector('main') || document.documentElement
  return Math.max(m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth)
})
async function nextWindow() {
  const s = Math.floor(Date.now() / 1000) % 30
  await new Promise(r => setTimeout(r, (31 - s) * 1000))
}
async function mails(to, subject) {
  const q = encodeURIComponent(`to:"${to}" subject:"${subject}"`)
  const r = await (await fetch(`${MAILPIT}/search?query=${q}&limit=20`)).json()
  return (r.messages ?? []).filter(m => new Date(m.Created) >= startedAt)
}
async function mailText(id) {
  const m = await (await fetch(`${MAILPIT}/message/${id}`)).json()
  return `${m.Text ?? ''}\n${m.HTML ?? ''}`
}
async function poll(fn, ms = 20000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v || Date.now() > end) return v
    await new Promise(r => setTimeout(r, 1000))
  }
}

// ---- console session
const consoleCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const cpage = await consoleCtx.newPage()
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
const remindersBox = () => cpage.locator('#messaging-heading').locator('xpath=ancestor::section[1]')
async function openCabinet(id) {
  await cpage.goto(`${CONSOLE}/cabinets/${id}`)
  await cpage.locator('#messaging-heading').waitFor({ timeout: 30000 })
}
const boxText = async () => (await remindersBox().innerText()).replace(/\s+/g, ' ')
async function bff(pathname, method = 'GET', body) {
  return cpage.evaluate(async ([p, m, b]) => {
    const r = await fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }, [pathname, method, body])
}

// ---- web session (Salma, admin of A)
const webCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const wpage = await webCtx.newPage()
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
  const reviews = await (await fetch(`${API}/notifications/pending-reviews`, { headers: { Authorization: `Bearer ${token}` } })).json().catch(() => [])
  const until = Date.now() + 7 * 24 * 3600 * 1000
  const snooze = Object.fromEntries((Array.isArray(reviews) ? reviews : []).map(r => [r.id, until]))
  await webCtx.addInitScript((v) => {
    try { localStorage.setItem('clinic:pvr-snooze', JSON.stringify({ ...JSON.parse(v), ...JSON.parse(localStorage.getItem('clinic:pvr-snooze') || '{}') })) } catch {}
  }, JSON.stringify(snooze))
}
const apiGet = async (p, t) => {
  const r = await fetch(`${API}${p}`, { headers: { Authorization: `Bearer ${t}` } })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
async function bToken() {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: B_ACCOUNT.email, password: B_ACCOUNT.password }) })
  const b = await r.json()
  return (b.value ?? b).accessToken
}
const newsBadge = async () => {
  const link = wpage.locator('a[href="/nouveautes"]:visible').first()
  await link.waitFor({ timeout: 20000 })
  return (await link.innerText()).replace(/\s+/g, ' ')
}

const SCENARIOS = [
  { id: 'SETUP', run: async () => { await consoleSignIn(); ok('SETUP', 'console signed in') } },

  { id: 'A1', run: async () => {
    await openCabinet(A)
    await cpage.getByRole('button', { name: /^Activer les rappels de/ }).click()
    await poll(async () => /Rappels inclus : oui/.test(await boxText()))
    await poll(async () => { await openCabinet(A); return /Annonce : envoyée le .* adresse/.test(await boxText()) && !/envoi en cours/.test(await boxText()) })
    const t = await boxText()
    console.log('     box:', t.slice(0, 260))
    await shot(cpage, 'A1-console-annonce', 1440)
    ;/Rappels inclus : oui/.test(t) && /Annonce : envoyée le \d\d\/\d\d\/\d{4}.* · \d+\/\d+ adresse/.test(t)
      ? ok('A1', 'switched on, box states the announcement') : bad('A1', 'announcement line not shown', t.slice(0, 300))
  } },

  { id: 'A2', run: async () => {
    const list = await poll(() => mails(SALMA.email, SUBJECT).then(l => l.length ? l : null), 30000)
    if (!list) return bad('A2', 'no e-mail to Salma in Mailpit')
    const text = await mailText(list[0].ID)
    const want = ['Bonne nouvelle pour votre cabinet', 'SMS par mois, cumulables', 'SMS par an', 'Le SMS part 24 h avant', 'Rappels → « Modifier le message »', 'Rappels : suivez chaque SMS', 'Comment ça marche']
    const missing = want.filter(w => !text.includes(w) && !text.includes(w.replace(/«|»/g, '&#171;')))
    if (/choisissez quand le SMS part|Par défaut, le SMS/.test(text)) missing.push('timing step still advertised')
    list.length === 1 && missing.length === 0
      ? ok('A2', `one e-mail, subject + intro + rows + 3 steps (${list.length})`)
      : bad('A2', `e-mails=${list.length}, missing: ${missing.join(' | ')}`)
    const figure = /(\d+) SMS par mois/.exec(text)?.[1]
    fs.writeFileSync(path.join(SCRATCH, 'ann-a-figure.txt'), figure ?? '')
  } },

  { id: 'D4', run: async () => {
    await openCabinet(A)
    const t = await boxText()
    const forfait = /Forfait mensuel\s*([\d\s ]+)/.exec(t)?.[1]?.replace(/\D/g, '')
    const mailed = fs.readFileSync(path.join(SCRATCH, 'ann-a-figure.txt'), 'utf8')
    // 11 = PlatformAccessAction.RemindersIncluded
    const journal = sql(`select count(*) from "PlatformAccessEntries" where "ClinicId" = '${A}' and "Action" = 11 and "OccurredAt" >= '${startedAt.toISOString()}'`)
    forfait && forfait === mailed && Number(journal) >= 1
      ? ok('D4', `forfait ${forfait} = the e-mail's figure, journal row written`)
      : bad('D4', `forfait=${forfait} mailed=${mailed} journal=${journal}`)
  } },

  { id: 'D5', run: async () => {
    const n = Number(sql(`select count(*) from "Notifications" n join "Appointments" a on a."Id" = n."AppointmentId" where a."ClinicId" = '${A}' and n."Status" in (1, 4) and a."AppointmentDateTime" > now()`))
    n > 0 ? ok('D5', `${n} reminder row(s) queued for A's upcoming visits`) : bad('D5', 'no reminder rows queued after switch-on')
  } },

  { id: 'B3', run: async () => {
    // « Switched on before the feature »: switch C on, then drop its announcement row (the copy only).
    await openCabinet(C)
    await cpage.getByRole('button', { name: /^Activer les rappels de/ }).click()
    await poll(async () => /Rappels inclus : oui/.test(await boxText()))
    sql(`delete from "PlatformNewsBroadcasts" where "AudienceClinicId" = '${C}'`)
    await openCabinet(C)
    const t = await boxText()
    await shot(cpage, 'B3-console-non-envoyee', 1440)
    ;/Annonce : non envoyée/.test(t) && (await cpage.getByRole('button', { name: /Envoyer l.annonce des rappels/ }).count()) === 1
      ? ok('B3', '« Annonce : non envoyée » + « Envoyer l\'annonce »') : bad('B3', 'not offered', t.slice(0, 300))
  } },

  { id: 'C1', run: async () => {
    for (const w of [320, 390]) {
      await cpage.setViewportSize({ width: w, height: 800 })
      await openCabinet(C)
      await remindersBox().scrollIntoViewIfNeeded()
      const o = await overflow(cpage)
      await shot(cpage, 'C1-console-c', w)
      o <= 1 ? ok('C1', `cabinet C at ${w}px: no overflow`) : bad('C1', `overflow ${o}px at ${w}`)
    }
    await cpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'B4', run: async () => {
    await openCabinet(C)
    // B3's arrange switched C on through the product, which mailed C once already: count from here.
    const before = (await mails(C_ADMIN, SUBJECT)).length
    await cpage.getByRole('button', { name: /Envoyer l.annonce des rappels/ }).click()
    await poll(async () => { await openCabinet(C); return /Annonce : envoyée le/.test(await boxText()) && !/envoi en cours/.test(await boxText()) })
    const t = await boxText()
    const list = await poll(() => mails(C_ADMIN, SUBJECT).then(l => l.length > before ? l : null), 30000)
    await shot(cpage, 'B4-console-envoyee', 1440)
    ;/Annonce : envoyée le .* 1\/1 adresse/.test(t) && list?.length === before + 1
      ? ok('B4', 'sent: line updated, one e-mail to C\'s admin') : bad('B4', `line/mail mismatch (mails=${list?.length ?? 0}, before=${before})`, t.slice(0, 300))
    await cpage.setViewportSize({ width: 320, height: 800 })
    await openCabinet(C)
    const o = await overflow(cpage)
    await shot(cpage, 'C1-console-c-after', 320)
    o <= 1 ? ok('C1', 'cabinet C after the press at 320px: no overflow') : bad('C1', `overflow ${o}px after press`)
    await cpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'B5', run: async () => {
    const id = sql(`select "RequestId" from "PlatformNewsBroadcasts" where "AudienceClinicId" = '${C}'`)
    const same = await bff('/bff/rappels/annonce', 'POST', { clinicId: C, requestId: id })
    const fresh = await bff('/bff/rappels/annonce', 'POST', { clinicId: C, requestId: crypto.randomUUID() })
    const rows = sql(`select count(*) from "PlatformNewsBroadcasts" where "AudienceClinicId" = '${C}'`)
    same.status === 202 && same.body.alreadySent && fresh.status === 202 && fresh.body.alreadySent
      && same.body.broadcastId === fresh.body.broadcastId && rows === '1'
      ? ok('B5', 'repeat (same key and new key) answers the first, still one row')
      : bad('B5', JSON.stringify({ same, fresh, rows }))
  } },

  { id: 'B6', run: async () => {
    const r = await bff('/bff/rappels/annonce', 'POST', { clinicId: B, requestId: crypto.randomUUID() })
    r.status === 409 && r.body.code === 'reminders_off' && /coupés/.test(r.body.error ?? '')
      ? ok('B6', `refused 409: « ${r.body.error} »`) : bad('B6', JSON.stringify(r))
  } },

  { id: 'D1', run: async () => {
    const r = await cpage.evaluate(async () => {
      const x = await fetch('/bff/nouveautes/apercu', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject: 'Aperçu', items: [{ emoji: '✨', text: 'Ligne' }] }) })
      return { status: x.status, html: (await x.json().catch(() => ({}))).newsHtml ?? '' }
    })
    r.status === 200 && /Voici les nouveaut/.test(r.html) && !/Bonne nouvelle/.test(r.html)
      ? ok('D1', 'product news preview still opens on « Voici les nouveautés d\'Apexa »') : bad('D1', `status ${r.status}`)
  } },

  { id: 'D6', run: async () => {
    const r = await bff('/bff/nouveautes/audience')
    const n = r.body.recipients?.length ?? r.body.recipientCount ?? 0
    r.status === 200 && (n > 0 || r.body.clinics > 0) ? ok('D6', `audience preview answers (${JSON.stringify(Object.keys(r.body)).slice(0, 80)})`) : bad('D6', JSON.stringify(r).slice(0, 200))
  } },

  { id: 'D2', run: async () => {
    const r = await bff('/bff/nouveautes', 'POST', { requestId: crypto.randomUUID(), subject: PRODUCT, items: [{ emoji: '✨', text: 'Ligne produit QA' }] })
    const h = await bff('/bff/nouveautes/historique')
    const subjects = (Array.isArray(h.body) ? h.body : h.body.broadcasts ?? h.body.items ?? []).map(x => x.subject)
    ;(r.status === 202 || r.status === 200) && subjects.includes(PRODUCT) && !subjects.includes(SUBJECT)
      ? ok('D2', 'product news sent and listed; no cabinet announcement in the history') : bad('D2', JSON.stringify({ send: r.status, subjects }).slice(0, 300))
  } },

  { id: 'B8', run: async () => {
    await cpage.goto(`${CONSOLE}/nouveautes`)
    await cpage.getByText(PRODUCT).first().waitFor({ timeout: 30000 }).catch(() => {})
    const t = await cpage.evaluate(() => document.body.innerText)
    await shot(cpage, 'B8-console-historique', 1440)
    t.includes(PRODUCT) && !t.includes(SUBJECT) ? ok('B8', 'console history: product news yes, announcements no') : bad('B8', 'history content unexpected')
  } },

  { id: 'A3', run: async () => {
    await webSignIn()
    await wpage.goto(`${WEB}/`)
    const badge = await newsBadge()
    const s = await apiGet('/news/summary', token)
    await shot(wpage, 'A3-web-badge', 1440)
    ;/\d/.test(badge) && s.body.unread >= 2 ? ok('A3', `rail « ${badge} », unread ${s.body.unread}`) : bad('A3', `badge « ${badge} » unread ${JSON.stringify(s.body)}`)
  } },

  { id: 'A4', run: async () => {
    await wpage.goto(`${WEB}/nouveautes`)
    const entry = wpage.locator('article').filter({ hasText: SUBJECT }).first()
    await entry.waitFor({ timeout: 30000 })
    const t = (await entry.innerText()).replace(/\s+/g, ' ')
    const steps = await entry.locator('ol li, ul li').count()
    await entry.scrollIntoViewIfNeeded()
    await shot(wpage, 'A4-web-nouveautes', 1440)
    ;/SMS par mois/.test(t) && /Comment ça marche/.test(t) && /Modifier le message/.test(t)
      ? ok('A4', `entry shown with its rows and guide (${steps} list items)`) : bad('A4', t.slice(0, 300))
  } },

  { id: 'A5', run: async () => {
    await wpage.waitForTimeout(1500)
    await wpage.goto(`${WEB}/`)
    const s = await poll(async () => { const r = await apiGet('/news/summary', token); return r.body.unread === 0 ? r : null }, 15000)
    const badge = await newsBadge()
    !/\d/.test(badge) && s ? ok('A5', 'read: badge gone, unread 0') : bad('A5', `badge « ${badge} »`)
  } },

  { id: 'C2', run: async () => {
    await wpage.setViewportSize({ width: 390, height: 844 })
    await wpage.goto(`${WEB}/nouveautes`)
    await wpage.locator('article').filter({ hasText: SUBJECT }).first().waitFor({ timeout: 30000 })
    const o = await overflow(wpage)
    await shot(wpage, 'C2-web-nouveautes', 390)
    o <= 1 ? ok('C2', '/nouveautes at 390px: no overflow') : bad('C2', `overflow ${o}px`)
    await wpage.setViewportSize({ width: 1440, height: 900 })
  } },

  { id: 'B1', run: async () => {
    const t = await bToken()
    const feed = await apiGet('/news', t)
    const sum = await apiGet('/news/summary', t)
    const subjects = (feed.body.entries ?? []).map(e => e.subject)
    !subjects.includes(SUBJECT) && subjects.includes(PRODUCT) && sum.body.unread === 1
      ? ok('B1', `B sees the product news only (unread ${sum.body.unread})`) : bad('B1', JSON.stringify({ subjects, unread: sum.body.unread }))
  } },

  { id: 'D3', run: async () => {
    const a = await apiGet('/news', token)
    const subjects = (a.body.entries ?? []).map(e => e.subject)
    subjects.includes(PRODUCT) && subjects.includes(SUBJECT) ? ok('D3', 'A sees the product news and its own announcement') : bad('D3', JSON.stringify(subjects))
  } },

  { id: 'B2', run: async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p = await ctx.newPage()
    try {
      await p.goto(`${WEB}/login`)
      await p.fill('input[type=email]', B_ACCOUNT.email)
      await p.fill('input[type=password]', B_ACCOUNT.password)
      await p.getByRole('button', { name: /Se connecter/ }).click()
      await p.waitForURL(u => !u.toString().includes('/login'), { timeout: 30000 })
      await p.goto(`${WEB}/nouveautes`)
      await p.getByText(PRODUCT).first().waitFor({ timeout: 30000 })
      const t = await p.evaluate(() => document.body.innerText)
      await shot(p, 'B2-web-b-nouveautes', 1440)
      !t.includes(SUBJECT) ? ok('B2', 'B\'s page: product news, no announcement') : bad('B2', 'B sees A\'s announcement')
    } catch (e) {
      skip('B2', `B's browser sign-in did not reach the page: ${e.message.split('\n')[0]}`)
    } finally { await ctx.close() }
  } },

  { id: 'B7', run: async () => {
    await openCabinet(A)
    await cpage.getByRole('button', { name: /^Couper les rappels de/ }).click()
    await poll(async () => /Rappels inclus : non/.test(await boxText()))
    const off = await boxText()
    await cpage.getByRole('button', { name: /^Activer les rappels de/ }).click()
    await poll(async () => { await openCabinet(A); return /Annonce : envoyée le/.test(await boxText()) && !/envoi en cours/.test(await boxText()) })
    const rows = sql(`select count(*) from "PlatformNewsBroadcasts" where "AudienceClinicId" = '${A}'`)
    const list = await poll(() => mails(SALMA.email, SUBJECT).then(l => l.length >= 2 ? l : null), 30000)
    !/Annonce :/.test(off) && rows === '2' && list?.length === 2
      ? ok('B7', 'off hides the line; on again → a second announcement and e-mail')
      : bad('B7', JSON.stringify({ offHasLine: /Annonce :/.test(off), rows, mails: list?.length ?? 0 }))
  } },
]

for (const s of SCENARIOS) {
  try { await s.run() } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]) }
}
await browser.close()
console.log('\n' + (findings.length ? findings.map(f => JSON.stringify(f)).join('\n') : 'ALL CLEAR'))
