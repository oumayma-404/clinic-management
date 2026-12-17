// Browser walk for qa/plan.md — one launch, every scenario, collects findings, fixes nothing.
// node walk.mjs <od-qa dir>   (the dir holds account.json and node_modules/playwright-core; shots go there too —
// they show real patient data and must never land in the repo). Prints numbers and ids only.
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const QA = process.argv[2]
const { chromium } = await import(pathToFileURL(join(QA, 'node_modules/playwright-core/index.mjs')).href)
const { freshCode } = await import('file:///C:/dev/clinic-migration/lib.mjs')
const account = JSON.parse(readFileSync(join(QA, 'account.json'), 'utf8'))
const WEB = 'http://localhost:3099'
const CLINIC = '706c78a2-48c4-4513-a03b-b5d44381a564'
const SHOTS = join(QA, 'shots'); mkdirSync(SHOTS, { recursive: true })

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }

const sql = q => execSync(`docker exec -i clinic-postgres psql -U clinic_user -d clinic_od_qa -At -F "|"`, { input: q }).toString().trim()
const one = q => sql(q).split('\n')[0] ?? ''

// ---------- picks (numbers/ids only) ----------
const H = `"PatientLegacyHistoryEntries"`
const pickBy = cat => one(`select h."PatientId" from ${H} h where h."ClinicId"='${CLINIC}' and h."Category"='${cat}' limit 1;`)
const RICH = one(`select h."PatientId" from ${H} h join "Patients" p on p."Id"=h."PatientId" where h."ClinicId"='${CLINIC}'
  group by h."PatientId" having count(*) < 80 order by count(distinct h."Category") desc, count(*) asc limit 1;`)
const ORD = pickBy('Ordonnance'), DIAG = pickBy('Diagnostic'), MATCH = pickBy('Fiche OpenDental'), DENTS = pickBy('Dents')
const DESK = one(`select p."Id" from "Patients" p where p."ClinicId"='${CLINIC}' and p."Number" > 12390
  and not exists (select 1 from ${H} h where h."PatientId"=p."Id") order by p."Number" limit 1;`)
const richNumber = one(`select "Number" from "Patients" where "Id"='${RICH}';`)
const richCounts = Object.fromEntries(sql(`select "Category", count(*) from ${H} where "PatientId"='${RICH}' group by 1;`)
  .split('\n').filter(Boolean).map(l => { const [c, n] = l.split('|'); return [c, Number(n)] }))
console.log('picks', { RICH: `N° ${richNumber}`, cats: Object.keys(richCounts).length, ORD: !!ORD, DIAG: !!DIAG, MATCH: !!MATCH, DENTS: !!DENTS, DESK: !!DESK })

const ORDER = [['Consultation', 'Consultations'], ['Ordonnance', 'Ordonnances'], ['Radio', 'Radios'], ['Devis', 'Devis'],
  ['À faire', 'À faire'], ['Paiement', 'Paiements'], ['Ajustement', 'Ajustements'], ['Solde', 'Solde'], ['Labo', 'Labo'],
  ['Rendez-vous', 'Rendez-vous'], ['Communication', 'Communications'], ['Dents', 'Dents'], ['Rappel', 'Rappels']]
const COLS = { Paiements: ['Paiement', 'Détails', 'Date'], Consultations: ['Actes', 'Compte rendu', 'Date'], 'À faire': ['Acte', 'Note', 'Date'],
  Communications: ['Objet', 'Message', 'Date'], Labo: ['Travail', 'Détails', 'Date'] }

// ---------- browser ----------
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR' })
const page = await ctx.newPage()

async function signIn() {
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=email]').fill(account.email)
  await page.locator('input[type=password]').fill(account.password)
  await page.getByRole('button', { name: /^Se connecter$/ }).click()
  // The second factor is optional: an account without one goes straight in.
  const hint = page.getByText('Le code change toutes les 30 secondes.')
  await Promise.race([
    hint.waitFor({ timeout: 60000 }),
    page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 60000 }),
  ])
  if (new URL(page.url()).pathname.startsWith('/login')) {
    if (!account.totpSecret) throw new Error('code asked but account.json has no totpSecret')
    await page.keyboard.type(await freshCode(account.totpSecret))
    await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 60000 })
  }
}

async function openTab(id) {
  await page.goto(`${WEB}/patients/${id}?tab=legacy-history`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('tab', { name: /Ancien logiciel/ }).waitFor({ timeout: 60000 })
  await page.locator('[role=tabpanel] h3').first().waitFor({ timeout: 60000 })
}
const headings = async () => (await page.locator('[role=tabpanel] h3').allInnerTexts()).map(t => t.trim().replace(/\s*\(/, ' ('))
const overflowX = () => page.evaluate(() => { const m = document.querySelector('main'); return m ? m.scrollWidth - m.clientWidth : -1 })
const shot = async (name) => { await page.locator('[role=tabpanel] h3').first().scrollIntoViewIfNeeded().catch(() => {}); await page.evaluate(() => { const h = document.querySelector('[role=tabpanel] h3'); h?.scrollIntoView({ block: 'start' }) }); await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, `${name}.png`) }) }
const section = title => page.locator('[role=tabpanel] section').filter({ has: page.locator('h3', { hasText: new RegExp(`^${title}`) }) })

const SCENARIOS = [
  ['A4', async () => {
    if (!RICH) return skip('A4', 'no imported patient found')
    await openTab(RICH)
    const hs = await headings()
    const expected = ORDER.filter(([c]) => richCounts[c]).map(([c, h]) => `${h} (${richCounts[c]})`)
    const got = hs.filter(h => !/^(Diagnostic|Autres)/.test(h))
    JSON.stringify(got) === JSON.stringify(expected) ? ok('A4', `${got.length} groups in order, counts match`) : bad('A4', 'groups/counts differ', `got ${JSON.stringify(got)} expected ${JSON.stringify(expected)}`)
    await shot('A4-rich-1440')
  }],
  ['A5', async () => {
    let checked = 0
    for (const [heading, cols] of Object.entries(COLS)) {
      const s = section(heading)
      if (!(await s.count())) continue
      const th = (await s.locator('table th').allInnerTexts()).map(t => t.trim().toLowerCase())
      const visible = await s.locator('table').first().isVisible()
      cols.every(c => th.includes(c.toLowerCase())) && visible ? checked++ : bad('A5', `${heading} columns`, `${JSON.stringify(th)} visible=${visible}`)
    }
    checked ? ok('A5', `${checked} tables with the right columns at 1440`) : skip('A5', 'RICH has none of the sampled groups')
  }],
  ['C4', async () => {
    if (!DENTS) return skip('C4', 'no Dents line')
    if (DENTS !== RICH) await openTab(DENTS)
    const txt = await section('Dents').innerText()
    ;/Sans date/.test(txt) ? ok('C4', '« Sans date » on the undated Dents line') : bad('C4', 'no « Sans date »', txt.slice(0, 120).replace(/\d{2}\/\d{2}\/\d{4}/g, 'dd/mm'))
  }],
  ['C1', async () => {
    await page.setViewportSize({ width: 320, height: 800 }); await openTab(RICH)
    const tables = await page.locator('[role=tabpanel] table:visible').count()
    const ox = await overflowX()
    tables === 0 && ox <= 0 ? ok('C1', 'cards only, no horizontal scroll at 320') : bad('C1', '320', `visible tables ${tables}, overflow ${ox}px`)
    await shot('C1-rich-320')
  }],
  ['C2', async () => {
    await page.setViewportSize({ width: 390, height: 844 }); await openTab(RICH)
    const ox = await overflowX()
    ox <= 0 ? ok('C2', 'no horizontal scroll at 390') : bad('C2', '390 overflow', `${ox}px`)
    await shot('C2-rich-390')
  }],
  ['C3', async () => {
    await page.setViewportSize({ width: 1536, height: 730 }); await openTab(RICH)
    const tables = await page.locator('[role=tabpanel] table:visible').count()
    const ox = await overflowX()
    tables > 0 && ox <= 0 ? ok('C3', `${tables} tables, no overflow at 1536×730`) : bad('C3', '1536×730', `tables ${tables}, overflow ${ox}px`)
    await shot('C3-rich-1536x730')
    await page.setViewportSize({ width: 1440, height: 900 })
  }],
  ['B2', async () => {
    if (!MATCH) return skip('B2', 'no matched desk patient')
    await openTab(MATCH)
    const s = section('Autres')
    const txt = (await s.count()) ? await s.innerText() : ''
    ;/Fiche patient OpenDental/.test(txt) ? ok('B2', '« Autres » holds the Fiche OpenDental line') : bad('B2', 'no Fiche OpenDental line under « Autres »', JSON.stringify(await headings()))
    await shot('B2-match-1440')
  }],
  ['B3', async () => {
    if (!DESK) return skip('B3', 'no unmatched desk patient')
    await page.goto(`${WEB}/patients/${DESK}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('tab').first().waitFor({ timeout: 60000 })
    await page.waitForTimeout(3000) // the legacy read is phase 2
    const tabs = (await page.getByRole('tab').allInnerTexts()).map(t => t.trim())
    tabs.length && !tabs.some(t => /Ancien logiciel/.test(t)) ? ok('B3', `no « Ancien logiciel » tab (${tabs.length} tabs)`) : bad('B3', 'tabs', JSON.stringify(tabs))
  }],
  ['D1', async () => {
    if (!ORD) return skip('D1', 'no Ordonnance line in the plan')
    await openTab(ORD)
    const s = section('Ordonnances')
    const th = (await s.count()) ? (await s.locator('table th').allInnerTexts()).map(t => t.trim().toLowerCase()) : []
    ;['médicament', 'posologie'].every(c => th.includes(c)) ? ok('D1', 'Ordonnances table renders') : bad('D1', 'Ordonnances', JSON.stringify(th))
  }],
  ['D2', async () => {
    if (!DIAG) return skip('D2', 'no Diagnostic line')
    await openTab(DIAG)
    const hs = await headings()
    const d = hs.findIndex(h => h.startsWith('Diagnostic')), c = hs.findIndex(h => h.startsWith('Consultations'))
    d === 0 && (c === -1 || c > d) ? ok('D2', 'Diagnostic first, above Consultations') : bad('D2', 'Diagnostic position', JSON.stringify(hs.map(h => h.replace(/\(\d+\)/, ''))))
  }],
  ['A6', async () => {
    await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
    const box = page.locator('main').getByPlaceholder('Nom ou téléphone…')
    await box.waitFor({ timeout: 60000 })
    await box.fill(richNumber)
    let first = null
    for (let i = 0; i < 30 && first !== richNumber; i++) {
      await page.waitForTimeout(500)
      first = (await page.locator('main table tbody tr:visible td').first().innerText().catch(() => '')).trim() || null
    }
    first === richNumber ? ok('A6', `search « ${richNumber} » → that patient first`) : bad('A6', 'search by N°', `first row N° is ${first ?? 'none'}`)
    await shot('A6-search')
  }],
]

try {
  await signIn()
  ok('login', 'signed in on :3099')
  for (const [id, run] of SCENARIOS) {
    try { await run() } catch (e) { bad(id, 'threw', e.message.split('\n')[0]) }
  }
} catch (e) {
  bad('login', 'sign-in failed', e.message.split('\n')[0])
  await page.screenshot({ path: join(SHOTS, 'login-failure.png') }).catch(() => {})
  console.log('  login page text:', (await page.locator('body').innerText().catch(() => '')).slice(0, 400).replace(/\s+/g, ' '))
} finally {
  await browser.close()
}
console.log(findings.length ? `\n${findings.length} finding(s)` : '\nALL CLEAR')
for (const f of findings) console.log(JSON.stringify(f))
