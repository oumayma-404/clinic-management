// QA walk for console-usage-live — see plan.md. Usage: node walk.mjs [api|browser|all]
// Needs: the QA API (:5096 public, :5446 console) on the copy `clinic_usage_qa`, the console on :3096,
// playwright-core in the scratchpad (SCRATCH), its secret.txt, and USAGE_QA_CONSOLE_PASSWORD / USAGE_QA_CLINIC_PASSWORD.
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRATCH = 'C:/Users/Oumayma Benkhalifa/AppData/Local/Temp/claude/s/470915440836/scratchpad/qa'
const require = createRequire(path.join(SCRATCH, 'package.json'))
const { totp } = await import('file:///' + SCRATCH + '/totp.mjs')

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SHOTS = path.join(HERE, 'shots')
fs.mkdirSync(SHOTS, { recursive: true })
const CONSOLE_API = 'http://localhost:5446/api'
const PUBLIC_API = 'http://localhost:5096/api'
const CONSOLE = 'http://localhost:3096'
const D = '2026-09-08'
const ACCOUNT = { email: 'qa.usage@console.test', password: process.env.USAGE_QA_CONSOLE_PASSWORD, secret: fs.readFileSync(path.join(SCRATCH, 'secret.txt'), 'utf8').trim() }
const mode = process.argv[2] ?? 'all'

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }

const sql = (q) => execSync(`docker exec clinic-postgres psql -U clinic_user -d clinic_usage_qa -tA -F "|" -c "${q.replace(/"/g, '\\"')}"`, { encoding: 'utf8' })
  .trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('|'))
const REAL = `a."ClinicId" is not null and coalesce(a."UserId",'') <> '' and a."UserId" not like 'job|%' and a."UserId" not like 'console|%' and a."UserId" not like 'restore|%' and a."EntityType" not in ('StaffNotification','PushDelivery','User','DeviceRegistration','ClinicRelay','PatientLegacyHistoryEntry','AttendanceEntry','AttendanceTerminal','StaffLeaveRequest','FileUploadSession')`
const tunisDay = `((a."OccurredAt" at time zone 'UTC') + interval '1 hour')::date`

const signIn = await fetch(`${CONSOLE_API}/platform/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ACCOUNT.email, password: ACCOUNT.password, totpCode: totp(ACCOUNT.secret) }) })
const token = (await signIn.json().catch(() => ({}))).token
if (!token) { console.log(`console sign-in refused: ${signIn.status}`); process.exit(1) }
const get = async (base, p, tok = token) => {
  const r = await fetch(base + p, { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })
  const t = await r.text()
  let b = null; try { b = t ? JSON.parse(t) : null } catch { b = t }
  return { s: r.status, b }
}

async function apiRows() {
  console.log('\n— API / SQL rows')
  const u = await get(CONSOLE_API, `/platform/usage?day=${D}`)
  if (u.s === 200 && u.b.usageDay === D && Array.isArray(u.b.usageCabinets) && u.b.lastDayCounts?.length === 8 && Array.isArray(u.b.totalsRows)) ok('A1', `200, day ${u.b.usageDay}, ${u.b.usageCabinets.length} cabinets, ${u.b.usageFigures.actionCount} actions`)
  else bad('A1', 'shape', JSON.stringify(u).slice(0, 300))

  const perClinic = Object.fromEntries(sql(`select a."ClinicId", count(*) from "AuditEntries" a where ${REAL} and ${tunisDay} = '${D}' group by 1`))
  const apiPer = Object.fromEntries((u.b.usageCabinets ?? []).map((c) => [c.clinicId, String(c.actionCount)]))
  const known = new Set((u.b.totalsRows ?? []).map((t) => t.clinicId))
  const diffs = Object.entries(perClinic).filter(([id, n]) => known.has(id) && (apiPer[id] ?? '0') !== n)
  if (diffs.length === 0 && Object.keys(perClinic).length > 0) ok('A2', `per-cabinet actions match SQL (${JSON.stringify(perClinic)})`)
  else bad('A2', 'per-cabinet mismatch', JSON.stringify({ sql: perClinic, api: apiPer }))

  const perDay = Object.fromEntries(sql(`select ${tunisDay}, count(*) from "AuditEntries" a where ${REAL} and a."ClinicId" in (select "Id" from "Clinics") group by 1`))
  const dayDiffs = (u.b.lastDayCounts ?? []).filter((d) => String(d.actionCount) !== (perDay[d.usageDay] ?? '0'))
  if (dayDiffs.length === 0) ok('A3', `8 days match SQL: ${(u.b.lastDayCounts ?? []).map((d) => `${d.dayLabel}=${d.actionCount}`).join(' ')}`)
  else bad('A3', 'day mismatch', JSON.stringify(dayDiffs.map((d) => ({ ...d, sql: perDay[d.usageDay] ?? '0' }))))

  // A4 — freshness: one audited write through the clinic API, then the console read again.
  const before = await get(CONSOLE_API, '/platform/usage?fresh=true')
  const login = await fetch(`${PUBLIC_API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'qa.secretary@ibnkhaldoun.test', password: process.env.USAGE_QA_CLINIC_PASSWORD }) })
  const lb = await login.json().catch(() => ({}))
  const clinicToken = lb.token ?? lb.accessToken ?? lb.value?.accessToken
  if (!clinicToken) { skip('A4', `clinic sign-in refused (${login.status} ${JSON.stringify(lb).slice(0, 120)})`) } else {
    const stamp = Date.now().toString().slice(-6)
    const created = await fetch(`${PUBLIC_API}/patients`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clinicToken}` }, body: JSON.stringify({ firstName: 'Qa', lastName: `Usage${stamp}`, phoneNumber: `+2162${stamp.padStart(7, '0')}`, gender: 'Male', dateOfBirth: '1990-01-01' }) })
    const cb = await created.text()
    if (!created.ok) skip('A4', `patient create refused ${created.status} ${cb.slice(0, 160)}`)
    else {
      await new Promise((r) => setTimeout(r, 1500))
      const after = await get(CONSOLE_API, '/platform/usage?fresh=true')
      const sum = (x) => (x.b?.usageCabinets ?? []).reduce((s, c) => s + c.actionCount, 0)
      if (sum(after) > sum(before) && after.b.computedAt !== before.b.computedAt) ok('A4', `today's actions ${sum(before)} → ${sum(after)} right after the write; computedAt moved`)
      else bad('A4', 'write not visible', `${sum(before)} → ${sum(after)}`)
    }
  }

  const fut = await get(CONSOLE_API, '/platform/usage?day=2099-01-01')
  if (fut.s === 400 && fut.b?.code === 'usage_day_in_future') ok('B1-api', `400 ${fut.b.code} « ${fut.b.error} »`)
  else bad('B1-api', 'future day', JSON.stringify(fut))
  const inv = await get(CONSOLE_API, '/platform/usage?day=abc')
  if (inv.s === 400 && inv.b?.code === 'usage_day_invalid') ok('B2-api', `400 ${inv.b.code} « ${inv.b.error} »`)
  else bad('B2-api', 'invalid day', JSON.stringify(inv))
  const anon = await get(CONSOLE_API, '/platform/usage', null)
  if (anon.s === 401) ok('B3', 'no token → 401'); else bad('B3', 'no token', `${anon.s}`)
  const pub = await get(PUBLIC_API, '/platform/usage')
  if (pub.s === 404) ok('D2', 'public port → 404'); else bad('D2', 'public port', `${pub.s}`)

  const money = JSON.stringify(u.b).match(/amount|montant|encaiss|"dt"|collected|paiement/gi)
  if (!money) ok('C3-api', 'no money field or word in the payload'); else bad('C3-api', 'money in payload', money.join(','))

  // G — review fixes (round 2)
  const c1 = await get(CONSOLE_API, `/platform/usage?day=${D}`)
  const c2 = await get(CONSOLE_API, `/platform/usage?day=${D}`)
  const c3 = await get(CONSOLE_API, `/platform/usage?day=${D}&fresh=true`)
  c1.b?.computedAt === c2.b?.computedAt && c3.b?.computedAt !== c2.b?.computedAt
    ? ok('G1', `same day reused within 30 s (${c2.b.computedAt}); fresh=true recomputed (${c3.b.computedAt})`)
    : bad('G1', 'cache / fresh', JSON.stringify([c1.b?.computedAt, c2.b?.computedAt, c3.b?.computedAt]))
  const old = await get(CONSOLE_API, '/platform/usage?day=2019-12-31')
  if (old.s === 400 && old.b?.code === 'usage_day_invalid') ok('G2', `before 2020 → 400 ${old.b.code}`); else bad('G2', 'old day', JSON.stringify(old))
  const livePatients = Object.fromEntries(sql(`select "ClinicId", count(*) from "Patients" group by 1`))
  const liveDevis = Object.fromEntries(sql(`select "ClinicId", count(*) from "TreatmentPlans" where "Number" is not null and "Status" <> 4 group by 1`))
  const liveNotes = Object.fromEntries(sql(`select "ClinicId", count(*) from "Invoices" where "Status" not in (0, 4) group by 1`))
  const totalsDiff = (c3.b?.totalsRows ?? []).filter((t) => String(t.patients) !== (livePatients[t.clinicId] ?? '0') || String(t.devisCount) !== (liveDevis[t.clinicId] ?? '0') || String(t.noteCount) !== (liveNotes[t.clinicId] ?? '0'))
  totalsDiff.length === 0 && (c3.b?.totalsRows ?? []).length > 0
    ? ok('G3', `totals = live SQL (patients, numbered devis, notes w/o drafts) for ${(c3.b.totalsRows).length} cabinets`)
    : bad('G3', 'totals vs SQL', JSON.stringify(totalsDiff.slice(0, 3)))
  const VOCAB = new Set(['Navigateur', 'Autre appareil', 'Application Windows', 'Application Android', 'Application iOS'])
  const B = ['Edge', 'Opera', 'Firefox', 'Chrome', 'Safari'], S = ['Windows', 'Android', 'tablette Android', 'iPad', 'iOS', 'Mac', 'Linux']
  for (const x of [...B, ...S, ...B.flatMap((b) => S.map((s) => `${b} sur ${s}`))]) VOCAB.add(x)
  const todayPage = await get(CONSOLE_API, '/platform/usage?fresh=true')
  const staffAll = [c3, todayPage].flatMap((x) => (x.b?.usageCabinets ?? []).flatMap((c) => c.staffAccounts))
  const devices = staffAll.flatMap((p) => (p.deviceLabel ? p.deviceLabel.split(', ') : []))
  const offVocab = devices.filter((d) => !VOCAB.has(d))
  offVocab.length === 0 && devices.length > 0 ? ok('G4', `${devices.length} device words, all from the fixed list (${[...new Set(devices)].join(', ')})`) : bad('G4', 'free-text device', offVocab.join(' | '))
  const emails = staffAll.filter((p) => p.staffName.includes('@'))
  emails.length === 0 ? ok('G5', `${staffAll.length} staff names, none is an e-mail`) : bad('G5', 'e-mail shown as name', emails.map((p) => p.staffName).join(','))
  const liveWait = Object.fromEntries(sql(`select "ClinicId", concat_ws(',', count(*) filter (where "ArrivedAtUtc" is not null), count(*) filter (where "CalledInAtUtc" is not null), count(*) filter (where "LeftChairAtUtc" is not null), count(*) filter (where "IsWalkIn"), round(avg(extract(epoch from "CalledInAtUtc" - "ArrivedAtUtc") / 60) filter (where "CalledInAtUtc" >= "ArrivedAtUtc")), round(max(extract(epoch from "CalledInAtUtc" - "ArrivedAtUtc") / 60) filter (where "CalledInAtUtc" >= "ArrivedAtUtc"))) from "Appointments" where "ArrivedAtUtc" is not null or "CalledInAtUtc" is not null or "LeftChairAtUtc" is not null or "IsWalkIn" group by 1`))
  const apiWait = (w) => [w.arrivedCount, w.calledInCount, w.finishedCount, w.walkInCount, w.averageWaitMinutes ?? '', w.longestWaitMinutes ?? ''].join(',')
  const waitDiff = (c3.b?.waitingRoomRows ?? []).filter((w) => apiWait(w) !== liveWait[w.clinicId]).map((w) => ({ api: apiWait(w), sql: liveWait[w.clinicId] }))
  if (Object.keys(liveWait).length !== (c3.b?.waitingRoomRows ?? []).length) waitDiff.push({ rows: (c3.b?.waitingRoomRows ?? []).length, sqlRows: Object.keys(liveWait).length })
  waitDiff.length === 0 && Object.keys(liveWait).length > 0 ? ok('G6', `salle d'attente per cabinet = SQL aggregate (${(c3.b?.waitingRoomRows ?? []).map(apiWait).join(' | ')})`) : bad('G6', 'waiting room', JSON.stringify(waitDiff))
  const names = Object.keys(c3.b ?? {}).concat(Object.keys(c3.b?.usageFigures ?? {}), Object.keys(c3.b?.usageCabinets?.[0] ?? {}), Object.keys(c3.b?.usageCabinets?.[0]?.dayAppointments ?? {}))
  const generic = names.filter((n) => ['day', 'cabinets', 'staff', 'count', 'hour', 'week', 'booked', 'upcoming', 'cancelled', 'done', 'noShow'].includes(n))
  generic.length === 0 ? ok('G7', 'no generic field name left in the payload') : bad('G7', 'generic names', generic.join(','))
}

async function browserRows() {
  console.log('\n— Browser rows')
  const { chromium } = require('playwright-core')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const shot = async (name, w, h) => { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true, timeout: 20000 }) }
  const text = async () => page.locator('main').innerText()
  // The day streams in behind « Calcul de la journée… »: wait for the day bar or a refusal, and the expected words.
  const settle = async (re) => {
    // Scoped to main: Next's route announcer carries role="alert" too.
    await page.locator('main section[aria-label="Jour affiché"], main [role="alert"]').first().waitFor({ timeout: 30000 })
    if (re) await page.locator('main', { hasText: re }).waitFor({ timeout: 30000 })
  }

  try {
    await page.goto(`${CONSOLE}/login`)
    await page.fill('#email', ACCOUNT.email)
    await page.fill('#password', ACCOUNT.password)
    await page.waitForTimeout((30 - (Math.floor(Date.now() / 1000) % 30) + 1) * 1000)
    await page.fill('#totpCode', totp(ACCOUNT.secret))
    await page.click('button[type=submit]')
    await page.waitForURL(/\/cabinets/, { timeout: 30000 })
    ok('login', 'signed in, on /cabinets')
  } catch (e) { bad('login', 'sign-in failed', e.message); await browser.close(); return }

  const scenarios = [
    ['D4', async () => {
      const rows = await page.locator('table tbody tr:visible, ul li:visible').count()
      rows > 0 ? ok('D4', `/cabinets lists ${rows} visible rows/cards`) : bad('D4', 'empty portfolio')
    }],
    ['A6', async () => {
      await page.getByRole('link', { name: 'Utilisation', exact: true }).first().click()
      await page.waitForURL(/\/utilisation/, { timeout: 30000 })
      await page.locator('h1', { hasText: 'Utilisation' }).waitFor()
      const current = await page.locator('a[aria-current="page"]').innerText()
      current.trim() === 'Utilisation' ? ok('A6', 'nav → /utilisation, aria-current on « Utilisation »') : bad('A6', 'aria-current', current)
    }],
    ['B5-today', async () => {
      const t = await text()
      const next = /Jour suivant/.test(t), todayLink = /Aujourd’hui|Aujourd'hui/.test(t)
      !next && !todayLink ? ok('B5-today', 'today: no « Jour suivant », no « Aujourd\'hui »') : bad('B5-today', 'today links', `next=${next} today=${todayLink}`)
    }],
    ['A5', async () => {
      await page.goto(`${CONSOLE}/utilisation?jour=${D}`)
      await page.locator('h2', { hasText: 'Actions par heure' }).waitFor({ timeout: 30000 })
      const t = await text()
      const checks = {
        dayLabel: /mardi 8 septembre 2026/i.test(t),
        figures: (await page.locator('section[aria-label="Chiffres du jour"] > div').count()) === 6,
        cards: (await page.locator('article').count()) >= 1,
        staff: await page.locator('article table:visible tbody tr').count() > 0,
        device: /Application|Navigateur|—/.test(t),
        tables: /Semaine dernière/.test(t) && /Depuis l’inscription|Depuis l'inscription/.test(t) && /Salle d'attente depuis|Salle d’attente depuis/.test(t),
        clean: !/undefined|NaN|\bnull\b/.test(t),
      }
      const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k)
      failed.length === 0 ? ok('A5', `renders D: ${(t.match(/(\d+)\s*\n?\s*actions/g) ?? []).slice(0, 3).join(' · ')}`) : bad('A5', 'render', failed.join(',') + ' | ' + t.slice(0, 400).replace(/\n/g, ' ⏎ '))
      await shot('A5-1440', 1440, 900)
    }],
    ['F1', async () => {
      const t = await text()
      const firstRowLabel = await page.locator('section[aria-labelledby="usage-hours"] .truncate.text-sm.font-medium').first().innerText()
      ;/Cabinet sans nom/.test(t) && firstRowLabel.trim() === 'Cabinet sans nom' ? ok('F1', 'blank stored name reads « Cabinet sans nom » (card, hour row, tables)') : bad('F1', 'blank name', firstRowLabel)
    }],
    ['F2', async () => {
      const t = await text()
      ;/Mardi 8 septembre 2026/.test(t) ? ok('F2', 'day label « Mardi 8 septembre 2026 »') : bad('F2', 'day label case', (t.match(/\w+ 8 \w+ 2026/) ?? [''])[0])
    }],
    ['F3', async () => {
      const labels = await page.locator('section[aria-labelledby="usage-hours"] [aria-hidden="true"] span').allInnerTexts()
      const firstHour = labels.find((l) => /\d+h/.test(l))
      firstHour === '10h' ? ok('F3', `hour strip starts at the first active hour (${labels.filter(Boolean).join(' ')})`) : bad('F3', 'strip start', labels.join(' '))
    }],
    ['C3', async () => {
      const t = (await text()).replace(/aucun montant/gi, '')
      const hits = t.match(/\bDT\b|encaiss|paiement|montant/gi)
      !hits ? ok('C3', 'no money word on the page') : bad('C3', 'money word', hits.join(','))
    }],
    ['A7', async () => {
      await page.getByRole('link', { name: 'Jour précédent' }).click()
      await page.waitForURL(/jour=2026-09-07/, { timeout: 30000 })
      await settle(/lundi 7 septembre 2026/i)
      const t1 = await text()
      await page.fill('#jour', D)
      await page.getByRole('button', { name: 'Afficher' }).click()
      await page.waitForURL(new RegExp(`jour=${D}`), { timeout: 30000 })
      await settle(/mardi 8 septembre 2026/i)
      const t2 = await text()
      ;/lundi 7 septembre 2026/i.test(t1) && /mardi 8 septembre 2026/i.test(t2) ? ok('A7', 'previous day then date field both navigate') : bad('A7', 'day nav', t1.slice(0, 120) + ' / ' + t2.slice(0, 120))
    }],
    ['B5-past', async () => {
      const next = await page.getByRole('link', { name: 'Jour suivant' }).count()
      const todayLink = await page.getByRole('link', { name: /Aujourd/ }).count()
      next && todayLink ? ok('B5-past', 'past day: « Jour suivant » and « Aujourd\'hui » shown') : bad('B5-past', 'past-day links', `next=${next} today=${todayLink}`)
    }],
    ['B1', async () => {
      await page.goto(`${CONSOLE}/utilisation?jour=2099-01-01`)
      await settle()
      const t = await text()
      ;/Jour impossible à afficher/.test(t) && /Voir aujourd/.test(t) && /Cabinets/.test(t) && !/Réessayer/.test(t) ? ok('B1', 'future day: refusal + « Voir aujourd\'hui » + « Cabinets », no « Réessayer »') : bad('B1', 'future page', t.slice(0, 200))
    }],
    ['B2', async () => {
      await page.goto(`${CONSOLE}/utilisation?jour=abc`)
      await settle()
      const t = await text()
      ;/Jour impossible à afficher/.test(t) && /AAAA-MM-JJ/.test(t) && !/\b0\b actions/.test(t) ? ok('B2', 'invalid day: refusal sentence, no figures') : bad('B2', 'invalid page', t.slice(0, 200))
    }],
    ['B4', async () => {
      await page.goto(`${CONSOLE}/utilisation?jour=2025-01-01`)
      await settle()
      const t = await text()
      const allIdle = /Pas ouverts/.test(t)
      ;/Aucune action enregistrée ce jour-là/.test(t) && /Aucun cabinet n’a rien enregistré|Aucun cabinet n'a rien enregistré/.test(t) && allIdle ? ok('B4', 'empty day stated, cabinets under « Pas ouverts »') : bad('B4', 'empty day', t.slice(0, 300))
    }],
    ['C1', async () => {
      await page.goto(`${CONSOLE}/utilisation?jour=${D}`)
      await settle()
      await page.setViewportSize({ width: 320, height: 730 })
      await page.waitForTimeout(400)
      const m = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        tableShown: [...document.querySelectorAll('article table')].some((t) => t.offsetParent !== null),
        cards: [...document.querySelectorAll('article ul li')].filter((l) => l.offsetParent !== null).length,
        strip: (() => { const s = document.querySelector('section[aria-labelledby="usage-hours"] .overflow-x-auto'); return s ? s.scrollWidth > s.clientWidth : null })(),
        dateFont: parseFloat(getComputedStyle(document.querySelector('#jour')).fontSize),
      }))
      m.doc <= 0 && !m.tableShown && m.cards > 0 && m.strip === true && m.dateFont >= 16 ? ok('C1', `320 px: ${JSON.stringify(m)}`) : bad('C1', '320 px', JSON.stringify(m))
      await shot('C1-320', 320, 730)
    }],
    ['C2', async () => {
      for (const [w, h] of [[390, 844], [820, 1180], [1180, 820], [1536, 730]]) await shot(`C2-${w}x${h}`, w, h)
      ok('C2', 'screenshots 390 / 820 / 1180 / 1536×730 written — read below')
    }],
    ['D3', async () => {
      await page.goto(`${CONSOLE}/cabinets`)
      await page.setViewportSize({ width: 320, height: 730 })
      await page.waitForTimeout(400)
      const m = await page.evaluate(() => {
        const links = [...document.querySelectorAll('header a, header button')]
        return {
          doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          usage: links.some((l) => l.textContent.trim() === 'Utilisation'),
          outside: links.filter((l) => { const r = l.getBoundingClientRect(); return r.right > window.innerWidth + 0.5 || r.left < -0.5 }).map((l) => l.textContent.trim()),
        }
      })
      m.doc <= 0 && m.usage && m.outside.length === 0 ? ok('D3', `/cabinets header at 320 px: ${JSON.stringify(m)}`) : bad('D3', 'header 320', JSON.stringify(m))
      await shot('D3-cabinets-320', 320, 730)
    }],
    // H — review fixes (round 2)
    ['H1', async () => {
      await page.goto(`${CONSOLE}/utilisation?jour=${D}`)
      await page.locator('h2', { hasText: 'Actions par heure' }).waitFor({ timeout: 30000 })
      await page.setViewportSize({ width: 820, height: 1180 })
      await page.waitForTimeout(400)
      const m = await page.evaluate(() => ['usage-week', 'usage-totals', 'usage-waiting-room'].map((id) => {
        const sec = document.querySelector(`section[aria-labelledby="${id}"]`)
        return { id, table: [...sec.querySelectorAll('table')].some((t) => t.offsetParent !== null), cards: [...sec.querySelectorAll('ul > li')].filter((l) => l.offsetParent !== null).length }
      }))
      m.every((x) => !x.table && x.cards > 0) ? ok('H1', `820 px: cards, no squeezed table — ${JSON.stringify(m)}`) : bad('H1', '820 px tables', JSON.stringify(m))
    }],
    ['H2', async () => {
      await page.setViewportSize({ width: 1440, height: 900 })
      const m = await page.evaluate(() => ({
        hours: [...document.querySelectorAll('section[aria-labelledby="usage-hours"] .sr-only')].map((e) => e.textContent).slice(0, 3),
        days: [...document.querySelectorAll('section[aria-labelledby="usage-days"] .sr-only')].map((e) => e.textContent),
        hiddenRows: document.querySelectorAll('section[aria-labelledby="usage-days"] [aria-hidden="true"]').length,
      }))
      m.hours.length > 0 && m.hours.every((h) => /^\d+ h : $/.test(h)) && m.days.length === 8 && m.hiddenRows > 0
        ? ok('H2', `screen reader hears « ${m.hours[0]}12 » and « ${m.days[0]}… »`) : bad('H2', 'sr labels', JSON.stringify(m))
    }],
    ['H3', async () => {
      await page.setViewportSize({ width: 320, height: 730 })
      await page.waitForTimeout(400)
      const m = await page.evaluate(() => {
        const box = document.querySelector('section[aria-labelledby="usage-hours"] .overflow-x-auto')
        const name = box.querySelector('.sticky')
        const w0 = name.getBoundingClientRect().width
        box.scrollLeft = box.scrollWidth
        const left = name.getBoundingClientRect().left - box.getBoundingClientRect().left
        return { width: Math.round(w0), leftAfterSwipe: Math.round(left), scrolled: box.scrollLeft > 0 }
      })
      m.scrolled && Math.abs(m.leftAfterSwipe) <= 1 && m.width <= 110 ? ok('H3', `320 px: name column ${m.width}px, still pinned after a swipe`) : bad('H3', 'sticky name', JSON.stringify(m))
    }],
    ['H4', async () => {
      const m = await page.evaluate(() => {
        const sec = document.querySelector('section[aria-labelledby="usage-days"]')
        const box = sec.querySelector('.overflow-x-auto')
        const cols = [...box.querySelectorAll('.grid.h-36 > div')]
        const overlap = cols.filter((c) => { const v = c.querySelector('span'); return v.scrollWidth > c.clientWidth + 1 }).length
        return { scrolls: box.scrollWidth > box.clientWidth, colWidth: Math.round(cols[0].clientWidth), overlap, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth }
      })
      m.overlap === 0 && m.doc <= 0 && m.colWidth >= 38 ? ok('H4', `8 days at 320 px: ${JSON.stringify(m)}`) : bad('H4', '8 days 320', JSON.stringify(m))
      await shot('H4-320', 320, 730)
    }],
    ['H5', async () => {
      await page.setViewportSize({ width: 1440, height: 900 })
      const read = async () => (await page.locator('section[aria-label="Jour affiché"]').innerText()).match(/calculé à\s*(\d\d:\d\d:\d\d)/)?.[1]
      const t1 = await read()
      await page.waitForTimeout(1100)
      await page.getByRole('link', { name: 'Recalculer' }).click()
      let sawStatus = false
      for (let i = 0; i < 100 && !sawStatus; i++) { sawStatus = (await page.locator('[role="status"]', { hasText: 'Calcul de la journée' }).count()) > 0; if (!sawStatus) await page.waitForTimeout(20) }
      await page.waitForURL(/recalculer=/, { timeout: 30000 })
      await page.locator('h2', { hasText: 'Actions par heure' }).waitFor({ timeout: 30000 })
      const t2 = await read()
      t1 && t2 && t1 !== t2 ? ok('H5', `« calculé à » ${t1} → ${t2} after « Recalculer »`) : bad('H5', 'recalculer', `${t1} → ${t2}`)
      sawStatus ? ok('H5-loading', 'waiting line « Calcul de la journée en cours… » shown during the read') : skip('H5-loading', 'the read finished before the waiting line could be caught (copy DB is small)')
    }],
    ['H6', async () => {
      skip('H6', '« Réessayer » needs a failed read; the copy cannot fail one without stopping the API mid-walk — link checked in source')
    }],
    ['H7', async () => {
      const t = await text()
      !/ouvert à/.test(t) ? ok('H7', `no « ouvert à »${/vu à/.test(t) ? '; « vu à » present' : ''}`) : bad('H7', 'old wording', (t.match(/.{30}ouvert à.{10}/) ?? [''])[0])
      const chips = await page.locator('article section[aria-label^="Actions par type"] li').allInnerTexts()
      const labels = chips.map((c) => c.replace(/\s*[\d\s ]+$/, '').trim())
      const allowed = ['RDV créés', 'RDV modifiés ou clôturés', 'Nouveaux patients', 'Fiches', "Notes d'honoraires", 'Devis et traitements', 'Documents', 'Fichiers', 'Bons de labo', "Liste d'attente", 'Stock', 'Congés', 'Consultations', 'Autres']
      const unknown = labels.filter((l) => !allowed.includes(l))
      unknown.length === 0 ? ok('H7-chips', `chips: ${[...new Set(labels)].join(' · ')}`) : bad('H7-chips', 'chip label', unknown.join(','))
    }],
    ['H8', async () => {
      const m = await page.evaluate(() => {
        const main = document.querySelector('main').getBoundingClientRect().width
        const wr = document.querySelector('section[aria-labelledby="usage-waiting-room"]').getBoundingClientRect().width
        return { main: Math.round(main), waitingRoom: Math.round(wr) }
      })
      m.waitingRoom > m.main * 0.85 ? ok('H8', `1440 px: salle d'attente table full width (${m.waitingRoom}/${m.main})`) : bad('H8', 'half column at 1440', JSON.stringify(m))
    }],
    ['H9', async () => {
      const cols = async () => page.evaluate(() => getComputedStyle(document.querySelector('article > dl')).gridTemplateColumns.split(' ').length)
      const wide = await cols()
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(400)
      const narrow = await cols()
      wide === 4 && narrow === 2 ? ok('H9', `RDV tiles: 4 columns at 1440, 2 at 390`) : bad('H9', 'tiles', `${wide} / ${narrow}`)
    }],
    ['H10', async () => {
      const m = await page.evaluate(() => {
        const visible = (el) => el.offsetParent !== null
        const cards = (id) => [...document.querySelectorAll(`section[aria-labelledby="${id}"] ul > li`)].filter(visible)
        const zeroDd = ['usage-week', 'usage-totals', 'usage-waiting-room'].flatMap((id) => cards(id).flatMap((li) => [...li.querySelectorAll('dd')].map((d) => d.textContent.trim()))).filter((v) => v === '0')
        const week = cards('usage-week')
        return { totalCard: week.some((li) => li.querySelector('p')?.textContent.trim() === 'Total'), status: week[0]?.textContent.match(/Semaine : [\d\s ]+/)?.[0] ?? null, zeroDd: zeroDd.length }
      })
      m.totalCard && m.status && m.zeroDd === 0 ? ok('H10', `390 px: « Total » card, « ${m.status.trim()} », no « 0 » field`) : bad('H10', 'phone cards', JSON.stringify(m))
      await shot('H10-390', 390, 844)
    }],
    ['H11', async () => {
      await page.goto(`${CONSOLE}/cabinets`)
      await page.setViewportSize({ width: 1440, height: 900 })
      const current = await page.locator('nav[aria-label="Console"] a[aria-current="page"]').innerText()
      current.trim() === 'Cabinets' ? ok('H11', 'one shared menu: « Cabinets » current on /cabinets') : bad('H11', 'shared nav', current)
    }],
  ]

  for (const [id, run] of scenarios) {
    try { await run() } catch (e) { bad(id, 'threw', e.message.split('\n')[0]) }
  }
  await browser.close()
}

if (mode === 'api' || mode === 'all') await apiRows()
if (mode === 'browser' || mode === 'all') await browserRows()
console.log('')
findings.length ? findings.forEach((f) => console.log(JSON.stringify(f))) : console.log('ALL CLEAR')
