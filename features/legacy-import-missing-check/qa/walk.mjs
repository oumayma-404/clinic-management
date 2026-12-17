// QA walk — « Vérifier ce qui manque » (qa/plan.md), in one launch. Isolated stack only: API :5096, web :3096,
// DB clinic_lmc_qa, bucket lmc-qa-throwaway. Fixes nothing: every failure is collected and printed at the end.
// Prerequisites (in order): gen.mjs → api.sh (provision-clinic) → setup.mjs → seed.mjs.
// Usage: node walk.mjs <scratchDir> <runLabel>
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { call, clinicSignIn, freshCode } from 'file:///C:/dev/clinic-migration/lib.mjs'
import { person } from './gen-person.mjs'

const SCRATCH = process.argv[2]
const LABEL = process.argv[3] ?? 'run'
if (!SCRATCH) throw new Error('usage: node walk.mjs <scratchDir> <runLabel>')
const { chromium } = createRequire(join(SCRATCH, 'x.js'))('playwright-core')
const API = 'http://localhost:5096/api'
const WEB = 'http://localhost:3096'
const S = JSON.parse(readFileSync(join(SCRATCH, 'lmc', 'state.json'), 'utf8'))
const SEEDED = JSON.parse(readFileSync(join(SCRATCH, 'lmc', 'seeded.json'), 'utf8'))
const DATA = join(SCRATCH, 'lmc', 'data')
const SHOTS = fileURLToPath(new URL(`./shots/${LABEL}/`, import.meta.url))
mkdirSync(SHOTS, { recursive: true })

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d: String(d).slice(0, 600) }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** One scenario: a throw is a finding of THAT scenario, and the walk goes on (skill rule 3; run 1's probe flaw). */
async function step(id, fn) {
  try { await fn() } catch (e) { bad(id, 'threw', String(e.message ?? e).split(/\r?\n/)[0]) }
}
const sql = (q) => execFileSync('docker', ['exec', 'clinic-postgres', 'psql', '-U', 'clinic_user', '-d', 'clinic_lmc_qa', '-tAc', q]).toString().trim()
const esc = (s) => s.replace(/'/g, "''")
const CLINIC = sql('select "Id" from "Clinics" limit 1')
const P = (n) => person(n)

// ---- API as a person (one sign-in per role, re-signed on 401) ----------------------------------------------------
const tokens = {}
async function api(who, method, path, opts = {}) {
  const sign = async () => (tokens[who] = (await clinicSignIn(API, { email: S[who].email, password: S[who].password, totpSecret: S[who].totp, log: () => {} })).token)
  if (!tokens[who]) await sign()
  let r = await call(API, method, path, { token: tokens[who], ...opts })
  if (r.status === 401) { await sign(); r = await call(API, method, path, { token: tokens[who], ...opts }) }
  return r
}
const val = (r) => (r.data && typeof r.data === 'object' && 'value' in r.data ? r.data.value : r.data)

// ---- SQL reads (reads only; every write goes through the product) ------------------------------------------------
const marker = (numero) => `(dossier n° ${numero}).`
const withMarker = (numero) => sql(`select "Id" from "Patients" where "ClinicId"='${CLINIC}' and "Notes" like '%${esc(marker(numero))}%' order by "CreatedAt"`).split('\n').filter(Boolean)
const filesOf = (pid) => sql(`select f."FileName"||'|'||f."FileSize"||'|'||coalesce(fo."Name",'(racine)') from "PatientFiles" f left join "PatientFolders" fo on fo."Id"=f."FolderId" where f."PatientId"='${pid}' order by 1`).split('\n').filter(Boolean)
const linesOf = (pid) => sql(`select "Category"||'|'||"Title"||'|'||coalesce("Details",'')||'|'||coalesce("Date"::text,'') from "PatientLegacyHistoryEntries" where "PatientId"='${pid}' order by 1`).split('\n').filter(Boolean)
const totals = () => sql(`select (select count(*) from "Patients" where "ClinicId"='${CLINIC}')||' '||(select count(*) from "PatientFiles" where "ClinicId"='${CLINIC}')||' '||(select count(*) from "PatientLegacyHistoryEntries" where "ClinicId"='${CLINIC}')`)

// ---- the browser -------------------------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const pageErrors = []
async function session(who, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport })
  await ctx.route('**/notifications/pending-reviews**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  const page = await ctx.newPage()
  page.setDefaultTimeout(60_000)
  page.on('pageerror', (e) => pageErrors.push(`${who}: ${e.message}`))
  await page.goto(`${WEB}/login`, { timeout: 180_000 })
  await page.fill('input[type=email]', S[who].email)
  await page.fill('input[type=password]', S[who].password)
  await page.click('button:has-text("Se connecter")')
  const code = page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first()
  await Promise.race([
    page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 120_000 }),
    code.waitFor({ timeout: 120_000 }),
  ]).catch(() => {})
  if (new URL(page.url()).pathname.includes('/login') && S[who].totp) {
    await code.fill(await freshCode(S[who].totp))
    await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 15_000 }).catch(async () => {
      await page.click('button:has-text("Vérifier")')
      await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 120_000 })
    })
  }
  return { ctx, page }
}
async function openImport(page) {
  await page.goto(`${WEB}/import-ancien-logiciel`, { timeout: 180_000 })
  await page.getByRole('heading', { name: "Importer l'ancien logiciel" }).waitFor({ timeout: 180_000 })
}
const pickers = (page) => page.locator('main input[type=file][webkitdirectory]')
const footer = (page) => page.locator('div.sticky p[role=status]').first()
const checkButton = (page) => page.getByRole('button', { name: 'Vérifier ce qui manque' })
async function shot(page, name) {
  await page.mouse.move(0, 0)
  await sleep(400)
  await page.screenshot({ path: `${SHOTS}${name}.png`, timeout: 30_000 }).catch(() => {})
}
/** Presses an import run button and waits for the end (the prior walks' helper). */
async function runImport(page, label) {
  await page.getByRole('button', { name: label, exact: true }).click()
  const started = Date.now()
  for (;;) {
    await sleep(500)
    const again = page.getByRole('button', { name: "Relancer l'import", exact: true })
    if ((await again.isVisible().catch(() => false)) && (await again.isEnabled().catch(() => false))) {
      await sleep(800)
      return { text: await footer(page).innerText().catch(() => ''), seconds: Math.round((Date.now() - started) / 1000) }
    }
    if (Date.now() - started > 10 * 60_000) return { text: `TIMEOUT: ${await footer(page).innerText().catch(() => '')}`, seconds: 600 }
  }
}
async function planFigure(page, label) {
  const li = page.locator('li', { has: page.getByText(label, { exact: true }) }).first()
  return (await li.locator('p').nth(1).evaluate((p) => p.firstChild?.textContent ?? '')).trim()
}
/** Everything the check screen states: its four figures, every listed row, and its prose. */
async function readCheck(page) {
  return page.evaluate(() => {
    const main = document.querySelector('main')
    const out = { figures: {}, sections: {}, text: main?.innerText ?? '' }
    for (const li of main.querySelectorAll('ul > li')) {
      const ps = li.querySelectorAll(':scope > p')
      if (ps.length === 2 && /^\d+$/.test(ps[1].textContent.trim())) out.figures[ps[0].textContent.trim()] = Number(ps[1].textContent.trim())
    }
    for (const sec of main.querySelectorAll('section')) {
      const title = sec.querySelector('h2')?.firstChild?.textContent.trim()
      out.sections[title] = [...sec.querySelectorAll(':scope > ul > li')].map((li) => {
        const ps = li.querySelectorAll(':scope > p')
        return {
          key: ps[0].textContent.replace(/\s+/g, ' ').replace(/^Dossier « /, '').replace(/ »$/, '').trim(),
          text: (ps[1]?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        }
      })
    }
    return out
  })
}
/** Presses « Vérifier ce qui manque » (or « Revérifier ») and waits for a settled result; returns seconds. */
async function check(page, button = checkButton(page)) {
  const t0 = Date.now()
  await button.click()
  await page.getByText('Déjà importés', { exact: true }).waitFor({ timeout: 300_000 })
  for (;;) {
    const busy = await footer(page).innerText().catch(() => '')
    if (!/Vérification en cours|Connexion perdue|dates de naissance|Nouvelle vérification/.test(busy)) break
    if (Date.now() - t0 > 300_000) break
    await sleep(150)
  }
  return (Date.now() - t0) / 1000
}
const row = (page, key) => page.locator('main section li').filter({ hasText: key }).first()
const names = (rows) => (rows ?? []).map((r) => r.key).sort()
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
async function waitText(page, re, ms = 60_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const t = await page.locator('body').innerText().catch(() => '')
    const m = t.match(re)
    if (m) return m[0]
    await sleep(200)
  }
  return null
}
async function overflow(page) {
  return page.evaluate(() => {
    const main = document.querySelector('main')
    const lis = [...document.querySelectorAll('main section li')]
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === "Préparer l'import")
    const r = btn?.getBoundingClientRect()
    return {
      main: main ? main.scrollWidth - main.clientWidth : -1,
      doc: document.documentElement.scrollWidth - innerWidth,
      liOverflow: lis.filter((li) => li.scrollWidth > li.clientWidth + 1).length,
      buttonInView: !!r && r.bottom <= innerHeight + 1 && r.top >= 0 && r.right <= innerWidth + 1,
    }
  })
}

// ===================================================================================================================
const RUN1 = join(DATA, 'dossiers-1'), RADIOS1 = join(DATA, 'radios-1'), RUN2 = join(DATA, 'dossiers-2')
const CHECK = join(DATA, 'dossiers-check'), RADIOS_ONLY = join(DATA, 'radios-only')
const K = (n) => P(n).file.replace(/\.pdf$/, '')

try {
  // ---- D1 · run 1 through the page, as the gestionnaire --------------------------------------------------------
  const mgr = await session('manager')
  await step('D1', async () => {
    await openImport(mgr.page)
    await pickers(mgr.page).nth(0).setInputFiles(RUN1)
    await pickers(mgr.page).nth(1).setInputFiles(RADIOS1)
    await mgr.page.getByRole('button', { name: 'Analyser' }).click()
    await mgr.page.getByText('Patients à créer', { exact: true }).waitFor({ timeout: 180_000 })
    const d1plan = `${await planFigure(mgr.page, 'Patients à créer')} à créer · ${await planFigure(mgr.page, 'Déjà dans le cabinet')} déjà là`
    const d1 = await runImport(mgr.page, 'Importer')
    const issues = []
    for (const n of [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1022]) if (withMarker(P(n).numero).length !== 1) issues.push(`${n}: ${withMarker(P(n).numero).length} patients`)
    if (withMarker(P(1012).numero).length !== 0) issues.push('1012 has its own patient (should be merged into 1011)')
    if (withMarker(P(1013).numero).length + withMarker(P(1014).numero).length !== 0) issues.push('1013/1014 created instead of attached')
    const merged = withMarker(P(1011).numero)[0]
    const mFiles = merged ? filesOf(merged) : []
    if (mFiles.length !== 6) issues.push(`merged patient holds ${mFiles.length} files, expected 6: ${mFiles.join(' ; ')}`)
    if (merged && linesOf(merged).filter((l) => l.includes('Contrôle annuel')).length !== 2) issues.push('merged patient: « Contrôle annuel » not twice')
    if (filesOf(SEEDED.nour).length !== 3) issues.push(`hand-made Nour holds ${filesOf(SEEDED.nour).length} files`)
    if (filesOf(SEEDED.kais).length !== 3) issues.push(`hand-made Kais holds ${filesOf(SEEDED.kais).length} files`)
    const leila = sql(`select count(*) from "Patients" where "ClinicId"='${CLINIC}' and "Notes" like '%(dossier Leila Ayari).%'`)
    if (leila !== '1') issues.push(`Leila Ayari key-note patients: ${leila}`)
    ;/Import terminé\./.test(d1.text) && !issues.length
      ? ok('D1', `run 1 (${d1plan}) « ${d1.text} » in ${d1.seconds} s; every dossier where it belongs`)
      : bad('D1', 'run 1 import', `${d1.text} · ${issues.join(' | ')}`)
  })

  // ---- D2 · relaunch the same import on a fresh page: nothing twice -------------------------------------------
  await step('D2', async () => {
    const before = totals()
    await openImport(mgr.page)
    await pickers(mgr.page).nth(0).setInputFiles(RUN1)
    await pickers(mgr.page).nth(1).setInputFiles(RADIOS1)
    await mgr.page.getByRole('button', { name: 'Analyser' }).click()
    await mgr.page.getByText('Patients à créer', { exact: true }).waitFor({ timeout: 180_000 })
    const r = await runImport(mgr.page, 'Importer')
    const after = totals()
    before === after && /Import terminé\./.test(r.text)
      ? ok('D2', `relaunch « ${r.text} »; patients/files/history unchanged (${after})`)
      : bad('D2', 'relaunch created something', `${before} → ${after} · ${r.text}`)
  })

  // ---- D4 · run 2: 1023 attaches to 1022's patient, the identical line is not doubled --------------------------
  await step('D4', async () => {
    await openImport(mgr.page)
    await pickers(mgr.page).nth(0).setInputFiles(RUN2)
    await mgr.page.getByRole('button', { name: 'Analyser' }).click()
    await mgr.page.getByText('Patients à créer', { exact: true }).waitFor({ timeout: 180_000 })
    const existing = await planFigure(mgr.page, 'Déjà dans le cabinet')
    const r = await runImport(mgr.page, 'Importer')
    const amel = withMarker(P(1022).numero)[0]
    const f = filesOf(amel)
    const ctl = linesOf(amel).filter((l) => l.includes('Contrôle annuel')).length
    existing === '1' && f.some((x) => x.startsWith(`${K(1023)}.pdf`)) && ctl === 1 && withMarker(P(1023).numero).length === 0
      ? ok('D4', `1023 attached to 1022's patient; « Contrôle annuel » once; ${f.length} files`)
      : bad('D4', 'run 2', `existing=${existing} files=${f.join(';')} ctl=${ctl} 1023 patients=${withMarker(P(1023).numero).length} · ${r.text}`)
  })

  // ---- D3 · radios-only pass: « 1001 - … » goes to 1001's patient through the note's number --------------------
  await step('D3', async () => {
    await openImport(mgr.page)
    await pickers(mgr.page).nth(1).setInputFiles(RADIOS_ONLY)
    await mgr.page.getByRole('button', { name: 'Analyser' }).click()
    await mgr.page.getByText('Patients à créer', { exact: true }).waitFor({ timeout: 180_000 })
    const r = await runImport(mgr.page, 'Importer')
    const riadh = withMarker(P(1001).numero)[0]
    filesOf(riadh).some((x) => x.startsWith('controle-2024.jpg'))
      ? ok('D3', `radios-only folder filed on 1001's patient · « ${r.text} »`)
      : bad('D3', 'radios-only pass', `${filesOf(riadh).join(';')} · ${r.text}`)
  })

  // ---- the fixture's after-import changes, through the API ------------------------------------------------------
  await step('FIX', async () => {
    const p1002 = withMarker(P(1002).numero)[0]
    const arch = await api('admin', 'POST', `/patients/${p1002}/archive`, { json: { reason: 'QA' } })
    const pdfOf = async (pid, name) => {
      const folders = val(await api('admin', 'GET', `/patients/${pid}/files/folders`))
      for (const f of folders) {
        const files = val(await api('admin', 'GET', `/patients/${pid}/files?folderId=${f.id}`))
        const items = files.items ?? files
        const hit = items.find((x) => x.fileName === name)
        if (hit) return { ...hit, folderId: f.id }
      }
      return null
    }
    const p1003 = withMarker(P(1003).numero)[0]
    const f1003 = await pdfOf(p1003, P(1003).file)
    const ren = await api('admin', 'PUT', `/patients/${p1003}/files/${f1003.id}`, { json: { fileName: 'dossier renomme', version: f1003.version } })
    const p1004 = withMarker(P(1004).numero)[0]
    const f1004 = await pdfOf(p1004, P(1004).file)
    const del = await api('admin', 'DELETE', `/patients/${p1004}/files/${f1004.id}`)
    const dup = await api('admin', 'POST', '/patients', { json: { firstName: P(1006).first, lastName: P(1006).last, notes: `Importé de l'ancien logiciel ${marker(P(1006).numero)}`, allowDuplicate: true } })
    const bulk1 = SEEDED.bulk['1']
    const bulkFolder = val(await api('admin', 'GET', `/patients/${bulk1}/files/folders`)).find((f) => f.name === 'Ancien logiciel')
    const form = new FormData()
    form.append('file', new Blob([await readFile(join(CHECK, P(1007).file))], { type: 'application/pdf' }), P(1007).file)
    form.append('folderId', bulkFolder.id)
    const up = await api('admin', 'POST', `/patients/${bulk1}/files/upload`, { form })
    ;[arch, ren, del, dup, up].every((r) => r.ok)
      ? ok('FIX', 'archived 1002 · renamed 1003 · deleted 1004 PDF · 1006 twice · 1007 on two')
      : bad('FIX', 'fixture changes', [arch, ren, del, dup, up].map((r) => `${r.status}`).join(','))
  })

  // ---- A0 · B14 · the button, before a folder -----------------------------------------------------------------
  await step('A0', async () => {
    await openImport(mgr.page)
    ;(await checkButton(mgr.page).isVisible()) && !(await checkButton(mgr.page).isEnabled())
      ? ok('A0/B14', 'gestionnaire: « Vérifier ce qui manque » shown, disabled with no PDF folder')
      : bad('A0/B14', 'button state', `visible=${await checkButton(mgr.page).isVisible()} enabled=${await checkButton(mgr.page).isEnabled().catch(() => '?')}`)
  })

  // ---- B1 · B2 · the secretary --------------------------------------------------------------------------------
  await step('B1', async () => {
    const sec = await session('secretary')
    await openImport(sec.page)
    const n = await checkButton(sec.page).count()
    const analyse = await sec.page.getByRole('button', { name: 'Analyser' }).isVisible()
    n === 0 && analyse ? ok('B1', 'secretary: no « Vérifier ce qui manque », « Analyser » still there') : bad('B1', 'secretary sees the button', `count=${n} analyse=${analyse}`)
    await shot(sec.page, 'B1-secretary')
    await sec.ctx.close()
    const r = await api('secretary', 'GET', '/backup/file-manifest')
    r.status === 403 ? ok('B2', 'secretary GET /backup/file-manifest → 403') : bad('B2', 'manifest for a secretary', `${r.status}`)
  })

  // ---- B3 · the admin runs it too -------------------------------------------------------------------------------
  await step('B3', async () => {
    const adm = await session('admin')
    await openImport(adm.page)
    await pickers(adm.page).nth(0).setInputFiles(CHECK)
    const secs = await check(adm.page)
    const st = await readCheck(adm.page)
    st.figures['Déjà importés'] === 1010 ? ok('B3', `admin: check in ${secs.toFixed(1)} s, ${st.figures['Déjà importés']} déjà importés`) : bad('B3', 'admin check', JSON.stringify(st.figures))
    await adm.ctx.close()
  })

  // ---- A1 · C4 · C5 · C6 · the check as the gestionnaire ---------------------------------------------------------
  await step('A1', async () => {
    await pickers(mgr.page).nth(0).setInputFiles(CHECK)
    const a1secs = await check(mgr.page)
    const st = await readCheck(mgr.page)
    const issues = []
    const want = { 'Déjà importés': 1010, 'À importer': 5, 'À vérifier': 5, 'Pour information': 2 }
    for (const [k, v] of Object.entries(want)) if (st.figures[k] !== v) issues.push(`${k}=${st.figures[k]} (≠${v})`)
    if (!same(names(st.sections['À importer']), [K(1004), K(1015), K(1016), K(1017), K(1020)])) issues.push(`À importer: ${names(st.sections['À importer'])}`)
    if (!same(names(st.sections['À vérifier']), [K(1012), K(1013), K(1018), K(1019), K(1023)])) issues.push(`À vérifier: ${names(st.sections['À vérifier'])}`)
    if (!same(names(st.sections['Pour information']), [K(1006), K(1007)])) issues.push(`Pour information: ${names(st.sections['Pour information'])}`)
    const text = (key) => st.sections['À importer']?.concat(st.sections['À vérifier'] ?? [], st.sections['Pour information'] ?? []).find((r) => r.key === key)?.text ?? ''
    const expectText = {
      [K(1015)]: /^Absent du cabinet$/, [K(1004)]: /^Patient créé, sans son PDF : Olfa Tebourbi/,
      [K(1018)]: /nom proche/, [K(1019)]: /nom proche/,
      [K(1012)]: new RegExp(`fiche de Mohamed Ben Salah, qui vient du dossier n° ${P(1011).numero}`),
      [K(1023)]: new RegExp(`fiche de Amel Trabelsi, qui vient du dossier n° ${P(1022).numero}`),
      [K(1013)]: /Nour Jlassi, une fiche créée à la main/,
      [K(1006)]: /^Créé 2 fois/, [K(1007)]: /^Son PDF est sur 2 fiches/,
    }
    for (const [key, re] of Object.entries(expectText)) if (!re.test(text(key))) issues.push(`${key}: « ${text(key)} »`)
    for (const s of ['1022 dossiers dans ce dossier', '1016 patients importés dans le cabinet', "3 patients importés n'ont pas de dossier ici", '1 archivé', '1 PDF renommé dans le logiciel', '1 PDF différent de celui importé', '1 rattaché à une fiche existante']) {
      if (!st.text.replace(/\s+/g, ' ').includes(s)) issues.push(`missing text « ${s} »`)
    }
    // the namesake candidates
    const sami = await row(mgr.page, K(1018)).getByRole('button').allInnerTexts()
    if (!sami.some((t) => /^C'est Sami Ben Ali/.test(t))) issues.push(`1018 choices: ${sami.join(' / ')}`)
    // F-4 (run 2): a « nom proche » row shows the birth date the dossier's own PDF prints.
    const born = (n) => { const b = P(n).birth; return `${String(b.getUTCDate()).padStart(2, '0')}/${String(b.getUTCMonth() + 1).padStart(2, '0')}/${b.getUTCFullYear()}` }
    for (const n of [1018, 1019]) {
      const t = (await row(mgr.page, K(n)).innerText()).replace(/\s+/g, ' ')
      if (!t.includes(`D'après le dossier : né(e) le ${born(n)}.`)) issues.push(`${n}: no dossier birth date « ${t.slice(0, 160)} »`)
    }
    issues.length ? bad('A1', 'first check', issues.join(' | ')) : ok('A1', `every status as the fixture says (${st.figures['Déjà importés']} · ${st.figures['À importer']} · ${st.figures['À vérifier']} · ${st.figures['Pour information']}); C4 accent and C5 scanned file imported`)
    a1secs < 10 ? ok('C6', `1 022 dossiers checked in ${a1secs.toFixed(1)} s (click → settled result)`) : bad('C6', 'speed', `${a1secs.toFixed(1)} s`)
    await shot(mgr.page, 'A1-result-1440')
  })

  // ---- C1 · C2 · widths of the result ---------------------------------------------------------------------------
  await step('C1', async () => {
    for (const [w, h] of [[320, 640], [390, 844], [820, 1180], [1180, 820], [1440, 900], [1536, 730]]) {
      await mgr.page.setViewportSize({ width: w, height: h })
      await sleep(700)
      const m = await overflow(mgr.page)
      m.main <= 0 && m.doc <= 0 && m.liOverflow === 0 && m.buttonInView
        ? ok(`C1-${w}x${h}`, 'no sideways scroll, cards fit, « Préparer l\'import » on screen')
        : bad(`C1-${w}x${h}`, 'layout', JSON.stringify(m))
      await shot(mgr.page, `C1-result-${w}x${h}`)
    }
    await mgr.page.setViewportSize({ width: 1440, height: 900 })
  })

  // ---- C7 · B8 · keyboard on a choice -----------------------------------------------------------------------------
  await step('C7', async () => {
    const b = row(mgr.page, K(1017)).getByRole('button', { name: 'Ne pas importer' })
    await b.focus()
    await mgr.page.keyboard.press('Space')
    await sleep(200)
    const pressed = await b.getAttribute('aria-pressed')
    const create = await row(mgr.page, K(1017)).getByRole('button', { name: 'Créer le patient' }).getAttribute('aria-pressed')
    pressed === 'true' && create === 'false' ? ok('C7', 'Space on « Ne pas importer » → aria-pressed true, « Créer » false') : bad('C7', 'keyboard choice', `${pressed}/${create}`)
  })

  // ---- B7 · changed since shown → « Préparer » refuses ----------------------------------------------------------
  await step('B7', async () => {
    await api('admin', 'POST', '/patients', { json: { firstName: P(1016).first, lastName: P(1016).last, notes: `Importé de l'ancien logiciel ${marker(P(1016).numero)}`, allowDuplicate: true } })
    await mgr.page.getByRole('button', { name: "Préparer l'import" }).click()
    const notice = await waitText(mgr.page, /La vérification a changé pour 1 dossier[^.]*\./, 60_000)
    await sleep(500)
    const planOpen = await mgr.page.getByText('Patients à créer', { exact: true }).isVisible().catch(() => false)
    const st = await readCheck(mgr.page)
    const t1016 = st.sections['À importer']?.find((r) => r.key === K(1016))?.text ?? ''
    notice && !planOpen && /^Patient créé, sans son PDF : Asma Bougatef/.test(t1016) && st.figures['Déjà importés'] === 1010
      ? ok('B7', `« ${notice} » · plan not opened · 1016 now « ${t1016} » (its patient was made without its PDF)`)
      : bad('B7', 'changed since shown', `notice=${notice} planOpen=${planOpen} figures=${JSON.stringify(st.figures)}`)
    await shot(mgr.page, 'B7-changed')
  })

  // ---- A2 · B8 · the decisions → the plan ---------------------------------------------------------------------------
  await step('A2', async () => {
    await row(mgr.page, K(1020)).getByRole('button', { name: 'Ne pas importer' }).click()
    await row(mgr.page, K(1018)).getByRole('button', { name: 'Une autre personne : créer' }).click()
    await row(mgr.page, K(1019)).getByRole('button', { name: /^C'est Hela Mansour/ }).click()
    await mgr.page.getByRole('button', { name: "Préparer l'import" }).click()
    await mgr.page.getByText('Patients à créer', { exact: true }).waitFor({ timeout: 120_000 })
    const toCreate = await planFigure(mgr.page, 'Patients à créer')
    const already = await planFigure(mgr.page, 'Déjà dans le cabinet')
    const body = (await mgr.page.locator('main').innerText()).replace(/\s+/g, ' ')
    const card1018 = mgr.page.locator('main li', { hasText: K(1018) }).first()
    const other = await card1018.getByRole('checkbox', { name: /autre personne/ }).isChecked().catch(() => null)
    const issues = []
    if (toCreate !== '2' || already !== '3') issues.push(`figures ${toCreate}/${already}`)
    for (const n of [1015, 1018, 1004, 1016, 1019]) if (!body.includes(K(n))) issues.push(`${n} missing from the plan`)
    for (const n of [1017, 1020]) if (body.includes(K(n))) issues.push(`${n} should not be in the plan`)
    if (!/Déjà dans le cabinet : Asma Bougatef/.test(body)) issues.push('1016 not on its patient')
    if (!/Déjà dans le cabinet : Hela Mansour/.test(body)) issues.push('1019 not on Hela Mansour')
    if (!/Déjà dans le cabinet : Olfa Tebourbi/.test(body)) issues.push('1004 not on Olfa Tebourbi')
    if (other !== true) issues.push(`1018 « autre personne » = ${other}`)
    issues.length ? bad('A2', 'plan from the decisions', issues.join(' | ')) : ok('A2/B8', 'plan: 1015 + 1018 to create (1018 « une autre personne » ticked), 1004 · 1016 · 1019 to existing patients; 1017/1020 absent')
    await shot(mgr.page, 'A2-plan')
  })

  // ---- B12 · A3 · import, with the first « create » answer of 1018 dropped ----------------------------------------
  await step('B12', async () => {
    let dropped = 0
    await mgr.ctx.route((u) => u.href === `${API}/patients`, async (route) => {
      const req = route.request()
      if (req.method() === 'POST' && dropped === 0 && (req.postData() ?? '').includes('Ben Ali')) {
        dropped++
        await route.fetch()
        await route.abort('failed')
        return
      }
      await route.continue()
    })
    const r = await runImport(mgr.page, 'Importer')
    await mgr.ctx.unroute((u) => u.href === `${API}/patients`)
    const p1018 = withMarker(P(1018).numero)
    dropped === 1 && p1018.length === 1 ? ok('B12', 'first create answer of 1018 dropped after it reached the server → exactly 1 patient') : bad('B12', 'lost create answer', `dropped=${dropped} patients=${p1018.length}`)
    const issues = []
    const p1015 = withMarker(P(1015).numero)
    if (p1015.length !== 1 || !filesOf(p1015[0]).some((f) => f.startsWith(P(1015).file)) || linesOf(p1015[0]).length === 0) issues.push('1015 not fully created')
    if (p1018[0] === SEEDED.sami) issues.push('1018 landed on the hand-made namesake')
    const p1004 = withMarker(P(1004).numero)[0]
    if (!filesOf(p1004).some((f) => f.startsWith(P(1004).file))) issues.push('1004 PDF not back')
    const p1016 = withMarker(P(1016).numero)
    if (p1016.length !== 1 || !filesOf(p1016[0]).some((f) => f.startsWith(P(1016).file))) issues.push('1016 PDF not on its patient')
    if (!filesOf(SEEDED.hela).some((f) => f.startsWith(P(1019).file))) issues.push('1019 PDF not on Hela')
    if (withMarker(P(1017).numero).length || withMarker(P(1020).numero).length) issues.push('1017/1020 created although skipped')
    ;/Import terminé\./.test(r.text) && !issues.length ? ok('A3', `« ${r.text} » in ${r.seconds} s; 1015/1018 created, 1004 and 1019 sent`) : bad('A3', 'import of the chosen', `${r.text} · ${issues.join(' | ')}`)
  })

  // ---- B9 · A4 · back, check again -----------------------------------------------------------------------------------
  await step('B9', async () => {
    await mgr.page.getByRole('button', { name: 'Changer de dossiers' }).click()
    const back = await mgr.page.getByRole('heading', { name: 'Dossiers PDF' }).isVisible().catch(() => false)
    back ? ok('B9', '« Changer de dossiers » → the two pickers again') : bad('B9', 'back to the pickers')
    await pickers(mgr.page).nth(0).setInputFiles(CHECK)
    await check(mgr.page)
    const st = await readCheck(mgr.page)
    const issues = []
    if (!same(names(st.sections['À importer']), [K(1017), K(1020)])) issues.push(`À importer: ${names(st.sections['À importer'])}`)
    if (!same(names(st.sections['À vérifier']), [K(1012), K(1013), K(1019), K(1023)])) issues.push(`À vérifier: ${names(st.sections['À vérifier'])}`)
    const t1019 = st.sections['À vérifier']?.find((r) => r.key === K(1019))?.text ?? ''
    if (!/fiche de Hela Mansour[^,]*, qui vient du dossier n° 5000\/2020/.test(t1019)) issues.push(`1019: « ${t1019} »`)
    if (st.figures['Déjà importés'] !== 1014) issues.push(`déjà importés ${st.figures['Déjà importés']}`)
    issues.length ? bad('A4', 'check after the import', issues.join(' | ')) : ok('A4', 'after the import: only 1017 and 1020 to import; 1019 now « partagé » on Hela Mansour (two dossiers, one fiche); 1 014 déjà importés')
  })

  // ---- B11 · « Même personne » ------------------------------------------------------------------------------------
  await step('B11', async () => {
    await row(mgr.page, K(1019)).getByRole('button', { name: 'Même personne' }).click()
    await sleep(300)
    const st = await readCheck(mgr.page)
    !names(st.sections['À vérifier']).includes(K(1019)) && /1 dossier confirmé « même personne » : rien à faire\./.test(st.text.replace(/\s+/g, ' '))
      ? ok('B11', '« Même personne » on 1019 → leaves « À vérifier », « 1 dossier confirmé … » shown')
      : bad('B11', 'même personne', names(st.sections['À vérifier']).join(','))
  })

  // ---- B10 · « Séparer » → Annuler ---------------------------------------------------------------------------------
  const dialog = mgr.page.getByRole('dialog')
  await step('B10', async () => {
    const before = totals()
    await row(mgr.page, K(1012)).getByRole('button', { name: 'Deux patients : séparer…' }).click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'Annuler' }).click()
    await sleep(500)
    !(await dialog.isVisible().catch(() => false)) && totals() === before && withMarker(P(1012).numero).length === 0
      ? ok('B10', '« Annuler » closes the dialog; nothing written')
      : bad('B10', 'cancel', `${before} → ${totals()}`)
  })

  // ---- A5 · C2 · C3 · « Séparer » 1012 with its radios -----------------------------------------------------------
  await step('A5', async () => {
    const merged = withMarker(P(1011).numero)[0]
    const beforeA = linesOf(merged)
    await row(mgr.page, K(1012)).getByRole('button', { name: 'Deux patients : séparer…' }).click()
    await dialog.waitFor()
    await dialog.locator('input[type=file]').setInputFiles(RADIOS1)
    await dialog.getByText('BEN SALAH Mohamed (2)', { exact: false }).first().waitFor({ timeout: 30_000 })
    // C2 / C3: the dialog at the owner's laptop height and on a phone, before pressing.
    for (const [w, h, id] of [[1536, 730, 'C2'], [390, 844, 'C3'], [1440, 900, 'A5']]) {
      await mgr.page.setViewportSize({ width: w, height: h })
      await sleep(600)
      const m = await mgr.page.evaluate(() => {
        const b = [...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent.trim() === 'Séparer')
        const r = b?.getBoundingClientRect()
        const d = document.querySelector('[role=dialog]')?.getBoundingClientRect()
        return { inView: !!r && r.bottom <= innerHeight + 1 && r.top >= 0, dialogFits: !!d && d.right <= innerWidth + 1 && d.left >= -1 }
      })
      m.inView && m.dialogFits ? ok(`${id}-dialog-${w}x${h}`, '« Séparer » on screen, dialog inside the viewport') : bad(`${id}-dialog-${w}x${h}`, 'dialog layout', JSON.stringify(m))
      await shot(mgr.page, `${id}-separer-${w}x${h}`)
    }
    const labels = await dialog.locator('label').allInnerTexts()
    const idx = labels.findIndex((t) => t.includes('BEN SALAH Mohamed (2)'))
    await dialog.locator(`#split-radio-${idx}`).click()
    await mgr.page.getByRole('option', { name: 'Au nouveau patient' }).click()
    await dialog.getByRole('button', { name: 'Séparer' }).click()
    const toast = await waitText(mgr.page, /Dossier séparé[^\n]*/, 120_000)
    await sleep(1500)
    const B = withMarker(P(1012).numero)
    const issues = []
    if (!toast) issues.push('no « Dossier séparé » toast')
    if (B.length !== 1) issues.push(`1012 patients: ${B.length}`)
    if (B.length === 1) {
      const bf = filesOf(B[0])
      if (!bf.some((f) => f.startsWith(`${P(1012).file}|`) && f.endsWith('|Ancien logiciel'))) issues.push(`B PDF: ${bf.join(';')}`)
      if (bf.filter((f) => /^(panoramique\.jpg|retroalveolaire\.png)\|/.test(f) && f.endsWith('|Ancien logiciel')).length !== 2) issues.push(`B radios: ${bf.join(';')}`)
      const bl = linesOf(B[0]), al = linesOf(merged)
      if (bl.some((l) => l.includes('1011')) || al.some((l) => l.includes('1012'))) issues.push('a line on the wrong person')
      if (bl.filter((l) => l.includes('Contrôle annuel')).length !== 1 || al.filter((l) => l.includes('Contrôle annuel')).length !== 1) issues.push('« Contrôle annuel » not once each')
      if (bl.length + al.length !== beforeA.length) issues.push(`history ${beforeA.length} → A ${al.length} + B ${bl.length}`)
      // the radio that has the same name AND size on both: B must hold ITS bytes.
      const want = await readFile(join(RADIOS1, 'BEN SALAH Mohamed (2)', 'retroalveolaire.png'))
      const fileId = sql(`select "Id" from "PatientFiles" where "PatientId"='${B[0]}' and "FileName"='retroalveolaire.png'`)
      const got = await api('admin', 'GET', `/patients/${B[0]}/files/${fileId}/download`, { raw: true })
      const bytes = Buffer.from(await got.arrayBuffer())
      if (!bytes.equals(want)) issues.push('B holds the OTHER retroalveolaire.png (same name and size)')
    }
    const af = filesOf(merged)
    if (!af.some((f) => f.startsWith(`${P(1011).file}|`)) || af.some((f) => f.startsWith(`${P(1012).file}|`)) || af.length !== 3) issues.push(`A files: ${af.join(';')}`)
    issues.length ? bad('A5', 'séparer 1012', issues.join(' | ')) : ok('A5', `« ${toast} »; PDF, 2 radios (the right bytes) and history on the new patient; 1011 keeps its own; « Contrôle annuel » once each`)
  })

  // ---- A6 · « Séparer » 1013 off the hand-made Nour -------------------------------------------------------------------
  await step('A6', async () => {
    await check(mgr.page, mgr.page.getByRole('button', { name: 'Revérifier' }))
    await row(mgr.page, K(1013)).getByRole('button', { name: 'Deux patients : séparer…' }).click()
    await dialog.waitFor()
    const labels = await dialog.locator('label').allInnerTexts()
    const idx = labels.findIndex((t) => t.includes('JLASSI Nour'))
    if (idx >= 0) {
      await dialog.locator(`#split-radio-${idx}`).click()
      await mgr.page.getByRole('option', { name: 'Au nouveau patient' }).click()
    }
    await dialog.getByRole('button', { name: 'Séparer' }).click()
    const toast = await waitText(mgr.page, /Dossier séparé[^\n]*/, 120_000)
    await sleep(1500)
    const B = withMarker(P(1013).numero)
    const issues = []
    if (!toast) issues.push('no toast')
    if (idx < 0) issues.push(`no « JLASSI Nour » folder offered: ${labels.join(' / ')}`)
    if (B.length !== 1) issues.push(`1013 patients ${B.length}`)
    else {
      if (filesOf(B[0]).length !== 3) issues.push(`B files ${filesOf(B[0]).join(';')}`)
      if (!linesOf(B[0]).some((l) => l.includes('1013'))) issues.push('B has no 1013 history')
    }
    if (filesOf(SEEDED.nour).length !== 0 || linesOf(SEEDED.nour).some((l) => l.includes('1013'))) issues.push(`hand-made Nour still holds ${filesOf(SEEDED.nour).join(';')}`)
    issues.length ? bad('A6', 'séparer 1013', issues.join(' | ')) : ok('A6', 'new « Nour Jlassi » holds 1013\'s PDF, radios and history; the hand-made one keeps nothing of it')
  })

  // ---- B13 · A7 · « Séparer » 1023, its first try refused mid-way, then pressed again -------------------------------
  await step('B13', async () => {
    const A = withMarker(P(1022).numero)[0]
    const beforeA = linesOf(A)
    await check(mgr.page, mgr.page.getByRole('button', { name: 'Revérifier' }))
    await row(mgr.page, K(1023)).getByRole('button', { name: 'Deux patients : séparer…' }).click()
    await dialog.waitFor()
    let refused = 0
    const isAdd = (u) => /\/legacy-history$/.test(u.pathname)
    await mgr.ctx.route((u) => isAdd(u), async (route) => {
      if (route.request().method() === 'POST' && refused === 0) {
        refused++
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Refus de test (QA).' }) })
        return
      }
      await route.continue()
    })
    await dialog.getByRole('button', { name: 'Séparer' }).click()
    const err = await waitText(mgr.page, /Refus de test \(QA\)\.[^\n]*Rien n'est perdu[^\n]*/, 120_000)
    const midPdfOnA = filesOf(A).some((f) => f.startsWith(`${P(1023).file}|`))
    await mgr.ctx.unroute((u) => isAdd(u))
    await dialog.getByRole('button', { name: 'Séparer' }).click()
    const toast = await waitText(mgr.page, /Dossier séparé[^\n]*/, 120_000)
    await sleep(1500)
    const B = withMarker(P(1023).numero)
    const issues = []
    if (!err) issues.push('no error with « Rien n\'est perdu » on the refused try')
    if (!midPdfOnA) issues.push('the PDF had already left A when the try failed (resume would be blocked)')
    if (!toast) issues.push('second press did not finish')
    if (B.length !== 1) issues.push(`1023 patients ${B.length}`)
    else {
      const bl = linesOf(B[0]), al = linesOf(A)
      if (al.some((l) => l.includes('1023'))) issues.push('1023 lines left on A')
      if (al.filter((l) => l.includes('Contrôle annuel')).length !== 1 || bl.filter((l) => l.includes('Contrôle annuel')).length !== 1) issues.push('« Contrôle annuel » not once each (the deduped line must be ADDED to B)')
      if (bl.length !== new Set(bl).size) issues.push('a line twice on B')
      if (al.length + bl.length !== beforeA.length + 1) issues.push(`A ${beforeA.length} → ${al.length}, B ${bl.length} (expected one line added)`)
      if (!filesOf(B[0]).some((f) => f.startsWith(`${P(1023).file}|`) && f.endsWith('|Ancien logiciel'))) issues.push('B has no PDF in « Ancien logiciel »')
    }
    issues.length ? bad('B13/A7', 'interrupted séparer', issues.join(' | ')) : ok('B13/A7', '1st try refused mid-way (PDF still on A, « Rien n\'est perdu »), 2nd press finished; the deduped « Contrôle annuel » added to B, A keeps its own; nothing twice')
  })

  // ---- A8 · nothing left to verify ------------------------------------------------------------------------------------
  await step('A8', async () => {
    await check(mgr.page, mgr.page.getByRole('button', { name: 'Revérifier' }))
    const st = await readCheck(mgr.page)
    names(st.sections['À vérifier']).length === 0 && same(names(st.sections['À importer']), [K(1017), K(1020)]) && st.figures['Déjà importés'] === 1017
      ? ok('A8', 'after the three « Séparer »: nothing « À vérifier »; 1017 and 1020 (skipped) still to import; 1 017 déjà importés')
      : bad('A8', 'final check', `${JSON.stringify(st.figures)} · ${names(st.sections['À vérifier'])}`)
    await shot(mgr.page, 'A8-final')
  })

  // ---- B4 · the connection drops for a few seconds ------------------------------------------------------------------
  await step('B4', async () => {
    await mgr.ctx.setOffline(true)
    const t0 = Date.now()
    await mgr.page.getByRole('button', { name: 'Revérifier' }).click()
    const paused = await waitText(mgr.page, /Connexion perdue : nouvel essai dans \d+ s\./, 20_000)
    await sleep(4000)
    await mgr.ctx.setOffline(false)
    let settled = false
    while (Date.now() - t0 < 120_000) {
      const f = await footer(mgr.page).innerText().catch(() => '')
      if (!/Vérification en cours|Connexion perdue/.test(f)) { settled = true; break }
      await sleep(300)
    }
    const st = await readCheck(mgr.page)
    const failedNotice = /Vérification impossible/.test(st.text)
    paused && settled && !failedNotice && st.figures['Déjà importés'] === 1017
      ? ok('B4', `« ${paused} » shown, then the full result once back online (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
      : bad('B4', 'lost connection during the check', `paused=${paused} settled=${settled} failed=${failedNotice} figures=${JSON.stringify(st.figures)}`)
  })

  // ---- B6 · an incomplete list of files ------------------------------------------------------------------------------
  await step('B6', async () => {
    const isManifest = (u) => u.pathname.endsWith('/backup/file-manifest')
    await mgr.ctx.route((u) => isManifest(u), async (route) => {
      const res = await route.fetch()
      const body = await res.json()
      body.totalCount += 1
      await route.fulfill({ response: res, json: body })
    })
    await mgr.page.getByRole('button', { name: 'Revérifier' }).click()
    const msg = await waitText(mgr.page, /La vérification n'a pas abouti : la liste des fichiers du cabinet est arrivée incomplète\. Relancez la vérification\./, 60_000)
    const kept = await waitText(mgr.page, /Le résultat affiché est celui de la vérification précédente\./, 5_000)
    // F-3 (run 2): said in the footer too, where « Revérifier » was pressed.
    const foot = await footer(mgr.page).innerText().catch(() => '')
    ;/La vérification n'a pas abouti : le résultat affiché est celui d'avant\./.test(foot) ? ok('B6-F3', `footer: « ${foot} »`) : bad('B6-F3', 'footer does not say the check failed', foot)
    await mgr.ctx.unroute((u) => isManifest(u))
    msg && kept ? ok('B6', `« ${msg} » — the previous result stays, labelled as such`) : bad('B6', 'incomplete manifest', `msg=${msg} kept=${kept}`)
    await shot(mgr.page, 'B6-incomplete')
  })

  // ---- B5 · the list of files never arrives (≈ 2 min of pauses) -----------------------------------------------------------
  await step('B5', async () => {
    const isManifest = (u) => u.pathname.endsWith('/backup/file-manifest')
    await mgr.ctx.route((u) => isManifest(u), (route) => route.abort('failed'))
    const t0 = Date.now()
    await mgr.page.getByRole('button', { name: 'Revérifier' }).click()
    const msg = await waitText(mgr.page, /La vérification n'a pas abouti : [^\n]*/, 200_000)
    const foot = await footer(mgr.page).innerText().catch(() => '')
    ;/La vérification n'a pas abouti : le résultat affiché est celui d'avant\./.test(foot) ? ok('B5-F3', `footer: « ${foot} »`) : bad('B5-F3', 'footer does not say the check failed', foot)
    const secs = Math.round((Date.now() - t0) / 1000)
    const retry = mgr.page.getByRole('button', { name: 'Réessayer' })
    const hasRetry = await retry.isVisible().catch(() => false)
    await shot(mgr.page, 'B5-failed')
    await mgr.ctx.unroute((u) => isManifest(u))
    if (hasRetry) await retry.click()
    let back = false
    const t1 = Date.now()
    while (Date.now() - t1 < 60_000) {
      const t = await mgr.page.locator('main').innerText()
      if (!/La vérification n'a pas abouti/.test(t) && !/Vérification en cours/.test(await footer(mgr.page).innerText().catch(() => ''))) { back = true; break }
      await sleep(300)
    }
    msg && hasRetry && back ? ok('B5', `after ${secs} s of pauses: « ${msg} » + « Réessayer »; Réessayer → result again`) : bad('B5', 'permanent failure', `msg=${msg} retry=${hasRetry} back=${back} after ${secs}s`)
  })

  // ---- D5 · D6 · the API ---------------------------------------------------------------------------------------------
  await step('D5', async () => {
    const p1002 = withMarker(P(1002).numero)[0]
    const plain = val(await api('admin', 'GET', '/patients'))
    const all = val(await api('admin', 'GET', '/patients?includeArchived=true'))
    const items = (x) => x.items ?? x
    !items(plain).some((p) => p.id === p1002) && items(all).some((p) => p.id === p1002)
      ? ok('D5', '/patients leaves the archived 1002 out; includeArchived=true brings it')
      : bad('D5', 'archived filter', `${items(plain).length}/${items(all).length}`)
    const p1009 = withMarker(P(1009).numero)[0], p1010 = withMarker(P(1010).numero)[0], p1001 = withMarker(P(1001).numero)[0]
    const foreign = sql(`select "Id" from "PatientLegacyHistoryEntries" where "PatientId"='${p1001}' limit 1`)
    const before = linesOf(p1001).length
    const r = await api('admin', 'POST', `/patients/${p1009}/legacy-history/move`, { json: { toPatientId: p1010, entryIds: [foreign] } })
    r.status === 400 && r.data?.code === 'legacy-history-move-foreign-lines' && linesOf(p1001).length === before
      ? ok('D6', 'move with a third patient\'s line → 400 legacy-history-move-foreign-lines, nothing moved')
      : bad('D6', 'move refusal', `${r.status} ${JSON.stringify(r.data)}`)
  })
} catch (e) {
  bad('WALK', 'threw', e.stack ?? e.message)
} finally {
  if (pageErrors.length) console.log(`\n  page errors (${pageErrors.length}):\n   ${[...new Set(pageErrors)].slice(0, 10).join('\n   ')}`)
  await browser.close()
}

writeFileSync(join(SHOTS, 'findings.json'), JSON.stringify({ findings, pageErrors: [...new Set(pageErrors)] }, null, 2))
console.log(findings.length ? `\n${findings.length} finding(s):` : '\nALL CLEAR')
for (const f of findings) console.log(' ', JSON.stringify(f))
