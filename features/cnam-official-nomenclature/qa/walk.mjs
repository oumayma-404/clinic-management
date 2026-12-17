// QA walk — CNAM rallumée. Run: node walk.mjs <shotsDir>   (cwd = a folder with playwright-core installed)
// Isolated stack only: web :3096 → API :5096 → DB clinic_cnam_qa. Never point this at :3000/:5000.
import { pathToFileURL } from 'node:url'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const PW = process.env.PW_DIR ?? path.resolve('node_modules/playwright-core/index.js')
const pw = await import(pathToFileURL(PW).href)
const chromium = pw.chromium ?? pw.default?.chromium

// Ports overridable: a peer session may hold :3096/:5096 (run 4 used :3091/:5091).
const WEB = process.env.QA_WEB ?? 'http://localhost:3096'
const API = process.env.QA_API ?? 'http://localhost:5096/api'
const SHOTS = process.argv[2] ?? 'shots'
fs.mkdirSync(SHOTS, { recursive: true })
const PASS = process.env.QA_PASSWORD ?? ''
const ADMIN = 'salma.benyoussef@cabinet-ibnkhaldoun.tn'
const TOTP = process.env.QA_ADMIN_TOTP ?? ''
const KARIM = 'd48ed6b4-6e1e-40b5-b14a-224b33c6f512'
const EMNA = 'd3220000-0000-4000-8000-000000000003'
const FIXTURE = '500b3906-2f53-4037-93d9-c28128a55c00'
const QA_DOCTOR_ID = '9ed3d280-e3a1-4f11-ad19-8c993dd0da94'
const DOCTOR_CODE = '12345678'
// run 6 (doctor code typed on the CNAM form): Salma starts with no code; OTHER_CLINIC_DOCTOR_ID is another cabinet's.
const SALMA_DOCTOR_ID = '9ed3d280-e3a1-4f11-ad19-8c993dd0da93'
const OTHER_CLINIC_DOCTOR_ID = '88cbce80-06b3-41fe-bc6e-745a8c05bf62'
const TYPED_CODE = 'QA778899'
const QA_DB = process.env.QA_DB ?? 'clinic_cnam_qa'
// Read-only SQL (and the reset of this walk's own artefacts, said where it happens).
const sql = (q) => execFileSync('docker', ['exec', 'clinic-postgres', 'psql', '-U', 'clinic_user', '-d', QA_DB, '-At', '-c', q]).toString().trim()
// Undoes this walk's own write on Salma's code (SQL, said so), so the next row starts from « no code ».
const clearSalmaCode = () => sql(`update "Doctors" set "CodeProfessionnelSante" = null where "Id" = '${SALMA_DOCTOR_ID}'`)
const storedCode = (id) => sql(`select coalesce("CodeProfessionnelSante", '') from "Doctors" where "Id" = '${id}'`)

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, skip: why }) }

const totp = () => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of TOTP) bits += A.indexOf(c).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const counter = Math.floor(Date.now() / 1000 / 30)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0); buf.writeUInt32BE(counter >>> 0, 4)
  const h = crypto.createHmac('sha1', key).update(buf).digest()
  const o = h[h.length - 1] & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1000000).toString().padStart(6, '0')
}

// The print stub: `printPdfBlob`'s frame is aria-hidden and titled *.pdf. A real print() crashes a headless tab.
const PRINT_STUB = () => {
  window.__qaPrints = 0
  const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    configurable: true,
    get() {
      if (this.getAttribute('aria-hidden') === 'true' && /\.pdf$/i.test(this.title || '')) {
        const src = this.src
        return { location: { href: src }, focus() {}, print() { window.__qaPrints++ } }
      }
      return desc.get.call(this)
    },
  })
}

async function newCtx(browser, viewport) {
  const ctx = await browser.newContext({ viewport, locale: 'fr-FR' })
  await ctx.route('**/notifications/pending-reviews**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await ctx.addInitScript(PRINT_STUB)
  return ctx
}

async function login(page, email, withTotp) {
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(PASS)
  if (withTotp) {
    const wait = (30 - (Math.floor(Date.now() / 1000) % 30) + 1) * 1000
    await page.waitForTimeout(wait)
  }
  await page.locator('button:has-text("Se connecter")').click()
  if (withTotp) {
    const code = page.locator('input[inputmode=numeric]')
    await code.waitFor({ timeout: 30000 })
    await code.fill(totp())
  }
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 45000 })
  await page.waitForTimeout(1500)
  if (/\/login/.test(page.url())) throw new Error('still on /login after sign-in')
}

const mainOverflow = (page) =>
  page.evaluate(() => {
    const m = document.querySelector('main')
    return m ? m.scrollWidth - m.clientWidth : -1
  })

const shot = async (page, name) => {
  await page.bringToFront()
  await page.mouse.move(1, 1)
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), timeout: 15000 })
}

const visible = (loc) => loc.locator('visible=true')

async function searchCodes(page, term) {
  const box = page.locator('#dental-acts-search')
  await box.fill('')
  await box.fill(term)
  await page.waitForTimeout(1200)
}

async function openBulletin(page, patientId) {
  await page.goto(`${WEB}/documents/bulletin-cnam?patientId=${patientId}`, { waitUntil: 'domcontentloaded' })
  await page.getByText('Praticien traitant', { exact: true }).waitFor({ timeout: 60000 })
  await page.waitForTimeout(1500)
}

// run 4: the « Code acte » field IS the search (a combobox); the 🔍 popover is gone.
const CODE_INPUT = 'input[role="combobox"][aria-label^="Code de l"]'

async function addActAndPick(page, code) {
  const before = await page.locator(CODE_INPUT).count()
  await visible(page.locator('button:has-text("Ajouter un acte")')).last().click()
  const input = page.locator(CODE_INPUT).nth(before)
  await input.waitFor()
  await input.fill(code)
  await page.locator('[role="listbox"] [role="option"]').first().click() // an exact code ranks first
  await page.waitForTimeout(600)
  return before
}

const S = []
const scen = (id, run) => S.push({ id, run })

// ───────────────────────── admin, 1440 ─────────────────────────
scen('A1', async (p) => {
  const links = await p.locator('a[href="/dental-acts"]').count()
  const navText = await p.locator('nav').allInnerTexts().then((t) => t.join(' '))
  links > 0 && /Codes CNAM/.test(navText) && !/Actes dentaires/.test(navText)
    ? ok('A1', `nav links=${links}, « Codes CNAM » present, « Actes dentaires » absent`)
    : bad('A1', 'nav entry', `links=${links} hasCodes=${/Codes CNAM/.test(navText)} hasOld=${/Actes dentaires/.test(navText)}`)
})
scen('A2', async (p) => {
  await p.goto(`${WEB}/dental-acts`, { waitUntil: 'domcontentloaded' })
  await visible(p.getByText(/[0-9]+ actes/)).first().waitFor({ timeout: 60000 }) // probe fix (run 1): the list is sorted by category, DCH020010 is not in the first rows
  const h1 = (await p.locator('h1').first().innerText()).trim()
  const rows = await visible(p.locator('tbody tr')).count()
  const body = await p.locator('main').innerText()
  const total = body.match(/(\d+)\s*(?:codes?|actes?)\b/i)?.[0] ?? '(no count text)'
  // run 3: the STMDLP's 144 DCH acts + Cd + Cds (was 105 + 2 on the CNAM-list transcription)
  h1 === 'Codes CNAM' && /146 actes/.test(total) ? ok('A2', `h1 « ${h1} », visible rows ${rows}, count text ${total}`) : bad('A2', 'title', `h1=« ${h1} »`)
  await shot(p, 'A2-1440')
  // F-1 (run 1): the AP banner states the CNAM list as the source; no « n'a pas pu être vérifiée » claim
  ;/repris de la liste des actes CNAM/.test(body) && /prothèse adjointe/.test(body) && !/n'a pas pu être vérifiée/.test(body)
    ? ok('A2-F1', 'AP banner names the CNAM list and the prothèse adjointe exception')
    : bad('A2-F1', 'AP banner', `« ${(body.match(/Accord préalable.{0,220}/)?.[0] ?? '(none)').slice(0, 220)} »`)
})
scen('A3', async (p) => {
  await searchCodes(p, 'DCH020080')
  const t = (await visible(p.locator('tbody tr')).allInnerTexts()).join(' | ')
  // run 3: STMDLP DCH020080 = « Extraction d'une dent en malposition » (CNAM's own list numbers it DCH020120)
  ;/Extraction d.une dent en malposition/i.test(t) && !/Groupe molaire/i.test(t)
    ? ok('A3', `« ${t.slice(0, 160)} »`)
    : bad('A3', 'DCH020080 label', `« ${t.slice(0, 200)} »`)
})
scen('A4', async (p) => {
  await searchCodes(p, 'DCH020340')
  const t = (await visible(p.locator('tbody tr')).allInnerTexts()).join(' | ')
  // run 3: STMDLP DCH020340 = « désépaicissement d'une crête flotante… », D 30 — no KC, cotation filled
  ;/crête flotante/i.test(t) && /\bD\b/.test(t) && /\b30\b/.test(t) && !/\bKC\b/.test(t) && !/Cotation manquante/.test(t)
    ? ok('A4', `« ${t.slice(0, 160)} »`) : bad('A4', 'D 30, no « Cotation manquante »', `« ${t.slice(0, 200)} »`)
  await shot(p, 'A4-1440')
})
scen('A5', async (p) => {
  // run 8 (owner, 2026-12-10): no estimate, so no « Valeurs de la lettre clé » card; the list is validated, so no
  // « À vérifier » banner, badge or « Confirmer les données », and no « à confirmer avec votre caisse » hedge.
  await searchCodes(p, '')
  const body = (await p.locator('main').innerText()).replace(/\s+/g, ' ')
  const vlc = await p.getByText('Valeurs de la lettre clé').count()
  const confirm = await p.getByRole('button', { name: /Confirmer les données/ }).count()
  const hits = ['À vérifier', 'à vérifier', 'provisoire', 'à confirmer avec votre caisse', 'estimation'].filter((w) => body.includes(w))
  const rows = await visible(p.locator('tbody tr')).count()
  vlc === 0 && confirm === 0 && hits.length === 0 && rows > 0
    ? ok('A5', `${rows} rows, no VLC card, no « À vérifier », no « Confirmer les données », no hedge`)
    : bad('A5', 'validated list', `vlc=${vlc} confirm=${confirm} rows=${rows} words=${JSON.stringify(hits)}`)
  await shot(p, 'A5-1440')
})
scen('B6', async (p) => {
  await searchCodes(p, 'DCH020010')
  await visible(p.locator('tbody tr button:has-text("Modifier")')).first().click()
  const dlg = p.locator('[role=dialog]')
  await dlg.waitFor()
  const title = await dlg.locator('h2').first().innerText()
  const des = dlg.locator('#designationFr')
  // F-2 (run 1): the désignation is a textarea showing the whole official label, no clipping
  const box = await des.evaluate((el) => ({ tag: el.tagName, sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth }))
  box.tag === 'TEXTAREA' && box.sh <= box.ch + 1 && box.sw <= box.cw + 1
    ? ok('B6-F2', `désignation ${box.tag} ${box.cw}×${box.ch}, content ${box.sw}×${box.sh}`)
    : bad('B6-F2', 'désignation clipped', JSON.stringify(box))
  const old = await des.inputValue()
  await des.fill(old + ' (QA)')
  await dlg.locator('button:has-text("Enregistrer")').click()
  await dlg.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {})
  await p.waitForTimeout(1500)
  const t = (await visible(p.locator('tbody tr')).allInnerTexts()).join(' | ')
  ;/Modifier (le|un) code CNAM/.test(title) && /\(QA\)/.test(t)
    ? ok('B6', `title « ${title} », row now « ${t.slice(0, 120)} »`)
    : bad('B6', 'edit code', `title « ${title} » row « ${t.slice(0, 160)} »`)
})
scen('A6', async (p) => {
  await p.goto(`${WEB}/documents`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Documents médicaux').first().waitFor({ timeout: 60000 })
  const main = await p.locator('main').innerText()
  const n = Number(main.match(/(\d+) modèles/)?.[1] ?? -1)
  const hasBs = /Bulletin de soins CNAM/.test(main), hasAt = /Arrêt de travail/.test(main)
  const sub = main.match(/\d+ modèles[^\n]*/)?.[0] ?? ''
  // F-3 (run 1): only the first letter is lowered — the acronym keeps its case
  hasBs && hasAt && /bulletin de soins CNAM/.test(sub) && !/cnam/.test(sub) && /arrêt de travail/.test(sub)
    ? ok('A6', `subtitle « ${sub} »`) : bad('A6', 'gallery', `bs=${hasBs} at=${hasAt} sub=« ${sub} » n=${n}`)
  await shot(p, 'A6-1440')
})
scen('A7', async (p) => {
  await p.goto(`${WEB}/patients/${KARIM}?tab=documents`, { waitUntil: 'domcontentloaded' })
  const trig = visible(p.locator('button:has-text("Autre document")')).first()
  await trig.waitFor({ timeout: 60000 })
  await trig.click()
  const items = await p.locator('[role=menuitem]').allInnerTexts()
  items.some((t) => /Bulletin de soins CNAM/.test(t)) && items.some((t) => /Arrêt de travail/.test(t))
    ? ok('A7', `menu: ${items.join(' · ')}`) : bad('A7', 'patient menu', items.join(' · '))
  await p.keyboard.press('Escape')
})
scen('B4', async (p) => {
  // run 5 (quick-fix 2): the patient fills his CNAM identity by hand — Karim has none, and nothing blocks.
  await openBulletin(p, KARIM)
  const banner = await p.locator('[role=status]', { hasText: /incomplet/i }).count()
  const opener = await p.getByText('Ouvrir la fiche du patient').count()
  const missing = await p.getByText(/identifiant unique CNAM|régime est absent|lien de parenté est absent/i).count()
  const doctorHint = await p.getByText(/Aucun code conventionnel sur le profil/).count()
  console.log(`     (B4 observation: doctor-code hint under « Praticien traitant » shown=${doctorHint})`)
  const save = visible(p.locator('button:has-text("Enregistrer le document")')).first()
  const enabled = await save.isEnabled()
  banner === 0 && opener === 0 && missing === 0 && enabled
    ? ok('B4', 'Karim (no CNAM identity): no banner, no « Ouvrir la fiche du patient », Enregistrer enabled')
    : bad('B4', 'banner still there', `banner=${banner} opener=${opener} missing=${missing} saveEnabled=${enabled}`)
  await shot(p, 'B4-no-banner')
})
const FR_MONTHS = { 'janv.': 1, 'févr.': 2, mars: 3, 'avr.': 4, mai: 5, juin: 6, 'juil.': 7, 'août': 8, 'sept.': 9, 'oct.': 10, 'nov.': 11, 'déc.': 12 }
const frDay = (t) => {
  const m = t.trim().match(/^(\d{1,2}) (\S+) (\d{4})$/)
  return m && FR_MONTHS[m[2]] ? `${m[3]}-${String(FR_MONTHS[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}
const actDates = (p) => p.locator('div.p-3.border.rounded-lg input[type="date"]').evaluateAll((els) => els.map((e) => e.value))
scen('B5', async (p) => {
  // run 5 (quick-fix 2): no « Du … Au … » — the button opens the séances, oldest first; « Ajouter » keeps the list oldest first.
  await openBulletin(p, KARIM)
  const label = p.getByText('Actes (depuis les soins dentaires)', { exact: true })
  const block = label.locator('xpath=..')
  const dateInputs = await block.locator('input[type="date"]').count()
  const blockText = (await block.innerText()).replace(/\s+/g, ' ')
  dateInputs === 0 && !/\bDu\b|\bAu\b/.test(blockText.split('Pré-remplir')[0] + (blockText.match(/Pré-remplir[^)]*\)/)?.[0] ?? ''))
    ? ok('B5', 'no Du/Au date fields before any act')
    : bad('B5', 'Du/Au still asked', `dateInputs=${dateInputs} « ${blockText.slice(0, 160)} »`)
  // a line added by hand first, dated later than every séance — it must end up last
  await visible(p.locator('button:has-text("Ajouter un acte")')).last().click()
  await p.locator('div.p-3.border.rounded-lg input[type="date"]').first().fill('2026-12-09')
  const btn = p.locator('button:has-text("Pré-remplir depuis les soins")')
  const btnLabel = await btn.innerText()
  if (await btn.isDisabled()) return skip('B5', `prefill disabled (« ${btnLabel} »)`)
  await btn.click()
  const dlg = p.locator('[role=dialog]', { hasText: 'Choisir les séances' })
  await dlg.waitFor({ timeout: 15000 })
  const rows = dlg.locator('li label')
  const n = await rows.count()
  const days = (await dlg.locator('li label span.block.text-sm.font-medium').allInnerTexts()).map(frDay)
  const sorted = days.every((d, i) => d && (i === 0 || days[i - 1] <= d))
  const save = dlg.locator('button:has-text("Ajouter")')
  const disabledAtStart = await save.isDisabled()
  n > 0 && sorted && disabledAtStart
    ? ok('B5', `picker « Choisir les séances »: ${n} séances, oldest first (${days[0]} → ${days[days.length - 1]}), « Ajouter » disabled until a tick`)
    : bad('B5', 'picker order', `n=${n} sorted=${sorted} disabled=${disabledAtStart} days=${JSON.stringify(days)}`)
  await shot(p, 'B5-picker')
  // tick the 3rd, then the 1st — the order of the ticks must not matter
  await rows.nth(2).click()
  await rows.nth(0).click()
  const status = (await dlg.locator('[role=status]').innerText()).trim()
  const btnText = (await save.innerText()).trim()
  ;/^2 séances · 2 lignes$/.test(status) && /Ajouter \(2\)/.test(btnText)
    ? ok('B5', `footer « ${status} », button « ${btnText} »`)
    : bad('B5', 'footer', `« ${status} » « ${btnText} »`)
  await save.click()
  await dlg.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
  await p.waitForTimeout(500)
  const dates = await actDates(p)
  const codes = await p.locator(CODE_INPUT).evaluateAll((els) => els.map((e) => e.value))
  const expect = [days[0], days[2], '2026-12-09']
  JSON.stringify(dates) === JSON.stringify(expect) && codes.every((c) => c === '')
    ? ok('B5', `after « Ajouter »: ${dates.join(' · ')} (the hand-typed line last), every Code acte empty`)
    : bad('B5', 'order after Ajouter', `dates=${JSON.stringify(dates)} expected=${JSON.stringify(expect)} codes=${JSON.stringify(codes)}`)
  await shot(p, 'B5-after-ajouter')
})
scen('B7', async (p) => {
  // run 5: an empty bulletin is refused at the press, in the toast — no banner, nothing saved.
  await openBulletin(p, KARIM)
  await p.locator('#bulletinDoctor').click()
  await p.locator('[role=option]', { hasText: DOCTOR_CODE }).first().click()
  const before = p.url()
  await visible(p.locator('button:has-text("Enregistrer le document")')).first().click()
  let toast = ''
  for (let i = 0; i < 20 && !toast; i++) {
    toast = (await p.locator('[data-sonner-toast]').allInnerTexts()).find((t) => /Bulletin de soins incomplet/.test(t)) ?? ''
    if (!toast) await p.waitForTimeout(250)
  }
  await p.waitForTimeout(800)
  const after = p.url()
  ;/Le bulletin ne porte aucun acte\./.test(toast) && after === before && !/[?&]id=/.test(after)
    ? ok('B7', `toast « ${toast.replace(/\s+/g, ' ')} », nothing saved (url unchanged)`)
    : bad('B7', 'empty bulletin', `toast « ${toast.replace(/\s+/g, ' ')} » url ${after.replace(WEB, '')}`)
})
scen('A8', async (p) => {
  await openBulletin(p, KARIM)
  const i = await addActAndPick(p, 'DCH020080')
  const code = await p.locator('input[role="combobox"][aria-label^="Code de l"]').nth(i).inputValue()
  const cot = await p.locator('input[placeholder="Cotation"]').nth(i).inputValue()
  const note = await p.locator('div.p-3.border.rounded-lg').nth(i).getByText('Cotation à compléter').count()
  // run 3: every STMDLP act carries its cotation, so the pick fills « D 20 » and asks nothing more.
  code === 'DCH020080' && /^D\s*20$/.test(cot.trim()) && note === 0
    ? ok('A8', `code ${code}, cotation « ${cot} », no « Cotation à compléter »`)
    : bad('A8', 'pick', `code=${code} cot=« ${cot} » notes=${note}`)
  await shot(p, 'A8-1440')
})
scen('A9', async (p) => {
  const i = await addActAndPick(p, 'DCH050010')
  const card = p.locator('div.p-3.border.rounded-lg').nth(i)
  const t = await card.innerText()
  ;/Accord préalable requis/.test(t) ? ok('A9', 'AP warning under DCH050010') : bad('A9', 'AP warning', `« ${t.replace(/\s+/g, ' ').slice(0, 200)} »`)
})
scen('A10', async (p) => {
  // run 8 (owner, 2026-12-10): « all or nothing » — a coted act with honoraires shows no reimbursement figure.
  await p.locator('input[placeholder="Cotation"]').nth(0).fill('D 10')
  await p.locator('input[placeholder="Honoraires (DT)"]').nth(0).fill('50')
  await p.waitForTimeout(2500) // longer than the old estimate debounce, so a figure would have landed
  const t = (await p.locator('div.p-3.border.rounded-lg').nth(0).innerText()).replace(/\s+/g, ' ')
  const total = await p.getByText(/Remboursement indicatif/).count()
  !/Remb\.|estimation|rembours/i.test(t) && total === 0
    ? ok('A10', `row 1 « ${t.slice(0, 140)} », no estimate, no total block`)
    : bad('A10', 'estimate still shown', `« ${t.slice(0, 220)} » total=${total}`)
  await shot(p, 'A10-1440')
})
scen('A16', async (p) => {
  // run 8: an act off CNAM's own list (implant) reads like any other — no « pas d'estimation » line.
  const i = await addActAndPick(p, 'DCH090010')
  const card = p.locator('div.p-3.border.rounded-lg').nth(i)
  const cot = await p.locator('input[placeholder="Cotation"]').nth(i).inputValue()
  await p.locator('input[placeholder="Honoraires (DT)"]').nth(i).fill('900')
  await p.waitForTimeout(2500)
  const t = (await card.innerText()).replace(/\s+/g, ' ')
  const page = (await p.locator('main').innerText()).replace(/\s+/g, ' ')
  ;/^D\s*200$/.test(cot.trim()) && !/estimation|Remb\.|rembours|absent de la/i.test(t) && !/estimation|indicatif|rembours/i.test(page)
    ? ok('A16', `DCH090010 « ${cot} », no estimate wording on the row or the page`)
    : bad('A16', 'off-list act', `cot=« ${cot} » card « ${t.slice(0, 260)} »`)
  await card.scrollIntoViewIfNeeded()
  await shot(p, 'A16-1440')
})
scen('D6', async (p) => {
  await p.goto(`${WEB}/settings`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Médecins', { exact: true }).first().waitFor({ timeout: 60000 })
  const input = p.locator(`#clinic-doctor-${QA_DOCTOR_ID}-cnam`)
  if ((await input.count()) === 0) {
    await p.getByText('Médecins', { exact: true }).first().click()
    await p.waitForTimeout(600)
  }
  const card = p.locator('div[data-slot="card"]', { has: p.getByText('Médecins', { exact: true }) }).first()
  const label = await p.getByText('Code prof. santé (CNAM)').count()
  if (label === 0) return bad('D6', '« Code prof. santé (CNAM) » label absent')
  await card.locator('button:has-text("Modifier")').first().click()
  await input.fill(DOCTOR_CODE)
  await p.locator('button:has-text("Enregistrer les modifications")').first().click()
  await p.waitForTimeout(2500)
  ok('D6', `label present (${label}); code ${DOCTOR_CODE} typed and saved (checked in SQL)`)
})
scen('A12', async (p) => {
  await openBulletin(p, FIXTURE)
  await p.locator('#bulletinDoctor').click()
  await p.locator('[role=option]', { hasText: DOCTOR_CODE }).first().click()
  await addActAndPick(p, 'DCH020050')
  await p.locator('input[placeholder="Cotation"]').nth(0).fill('D 15')
  await p.locator('input[placeholder="Honoraires (DT)"]').nth(0).fill('60')
  await p.waitForTimeout(800)
  await visible(p.locator('button:has-text("Enregistrer le document")')).first().click()
  try {
    await visible(p.locator('button:has-text("Mettre à jour")')).first().waitFor({ timeout: 20000 })
    ok('A12', `saved — button now « Mettre à jour », url ${p.url().replace(WEB, '')}`)
  } catch {
    const toasts = await p.locator('[data-sonner-toast]').allInnerTexts()
    bad('A12', 'save', `toasts: ${toasts.join(' | ')}`)
  }
  await shot(p, 'A12-1440')
})
scen('A11', async (p) => {
  await p.evaluate(() => { window.__qaPrints = 0 })
  await p.waitForTimeout(3000) // the BS1 preview regenerates after an edit
  await visible(p.locator('button:has-text("Imprimer")')).first().click()
  let n = 0
  for (let i = 0; i < 30 && n === 0; i++) { await p.waitForTimeout(500); n = await p.evaluate(() => window.__qaPrints) }
  const errs = (await p.locator('[data-sonner-toast]').allInnerTexts()).filter((t) => /Impossible|Erreur|échou/i.test(t))
  n === 1 && errs.length === 0 ? ok('A11', 'print() called once, no error toast') : bad('A11', 'print', `prints=${n} errors=${errs.join(' | ')}`)
})
scen('D5', async (p) => {
  await p.goto(`${WEB}/patients/${FIXTURE}?tab=documents`, { waitUntil: 'domcontentloaded' })
  const row = visible(p.getByText('Bulletin de soins CNAM')).first()
  await row.waitFor({ timeout: 60000 })
  const tab = await p.locator('main').innerText()
  const opener = visible(p.locator('button:has-text("Ouvrir"), a:has-text("Ouvrir")')).first()
  if ((await opener.count()) === 0) return bad('D5', 'no « Ouvrir » on the saved bulletin', tab.slice(0, 200))
  await opener.click()
  try {
    await p.waitForURL(/\/documents\/bulletin-cnam\?id=/, { timeout: 20000 })
    await p.getByText('Praticien traitant', { exact: true }).waitFor({ timeout: 60000 })
    ok('D5', `saved BS1 reopens in the BS1 editor (${p.url().replace(WEB, '')})`)
  } catch {
    const dlg = await p.locator('[role=dialog]').allInnerTexts()
    bad('D5', 'reopen', `url ${p.url().replace(WEB, '')} dialog « ${dlg.join(' ').slice(0, 200)} »`)
  }
})
scen('A13', async (p) => {
  await p.goto(`${WEB}/documents/arret-travail?patientId=${FIXTURE}`, { waitUntil: 'domcontentloaded' })
  try {
    await p.getByText(/formulaire CNAM P 061/i).first().waitFor({ timeout: 60000 }) // probe fix (run 1)
    const t = await p.locator('main').innerText()
    ok('A13', `arrêt editor: « ${t.replace(/\s+/g, ' ').match(/Aperçu[^.]{0,60}/)?.[0] ?? t.slice(0, 80)} »`)
  } catch { bad('A13', 'arrêt editor did not render', (await p.locator('main').innerText()).slice(0, 200)) }
  await shot(p, 'A13-1440')
})
scen('A17', async (p) => {
  // run 5: the arrêt de travail keeps its banner and its disabled Enregistrer (only the bulletin's went).
  await p.goto(`${WEB}/documents/arret-travail?patientId=${FIXTURE}`, { waitUntil: 'domcontentloaded' })
  await p.getByText(/formulaire CNAM P 061/i).first().waitFor({ timeout: 60000 })
  await p.waitForTimeout(1200)
  const banner = p.locator('[role=status]', { hasText: 'Arrêt de travail incomplet — la caisse le refuserait' })
  const t = (await banner.innerText().catch(() => '')).replace(/\s+/g, ' ')
  const save = visible(p.locator('button:has-text("Enregistrer le document")')).first()
  const disabled = await save.isDisabled()
  ;/durée de l.arrêt \(en jours\) est absente/.test(t) && disabled
    ? ok('A17', `arrêt: banner « ${t.slice(0, 160)} », Enregistrer disabled`)
    : bad('A17', 'arrêt banner', `disabled=${disabled} « ${t.slice(0, 200)} »`)
  await shot(p, 'A17-arret-banner')
})
const openEditPatient = async (p, id) => {
  await p.goto(`${WEB}/patients/${id}`, { waitUntil: 'domcontentloaded' })
  const b = visible(p.locator('button[aria-label="Modifier le patient"], button:has-text("Modifier le patient")')).first()
  await b.waitFor({ timeout: 60000 })
  await b.click()
  const dlg = p.locator('[role=dialog]')
  await dlg.getByText('Informations médicales').first().waitFor({ timeout: 20000 })
  return dlg
}
scen('A14', async (p) => {
  // run 5 (quick-fix 2): « Identité CNAM » left the patient form — the patient writes it on the paper.
  const dlg = await openEditPatient(p, EMNA)
  const t = await dlg.innerText()
  const fields = await dlg.locator('#cnamIdentifiant, #cnamRegime, #cnamMaladeLien').count()
  !/Identité CNAM/.test(t) && fields === 0 && !/plafond/i.test(t)
    ? ok('A14', 'patient form: no « Identité CNAM » section, no CNAM field')
    : bad('A14', 'CNAM still on the form', `section=${/Identité CNAM/.test(t)} fields=${fields}`)
  await shot(p, 'A14-1440')
  await dlg.locator('button:has-text("Annuler")').last().click().catch(() => p.keyboard.press('Escape'))
  await p.waitForTimeout(400)
})
scen('C4', async (p) => {
  const dlg = await openEditPatient(p, FIXTURE)
  const save = dlg.locator('button:has-text("Enregistrer")').last()
  if (await save.isDisabled()) return skip('C4', 'Enregistrer disabled with no change')
  await save.click()
  try { await dlg.waitFor({ state: 'detached', timeout: 15000 }); ok('C4', 'saved unchanged (values checked in SQL)') }
  catch { bad('C4', 'save', (await dlg.innerText()).replace(/\s+/g, ' ').slice(-300)) }
})
scen('D2', async (p) => {
  await p.goto(`${WEB}/documents/prescription?patientId=${KARIM}`, { waitUntil: 'domcontentloaded' })
  try { await p.getByText(/ordonnance/i).first().waitFor({ timeout: 60000 }); await p.locator('button:has-text("Enregistrer le document")').first().waitFor({ timeout: 30000 }); ok('D2', 'ordonnance editor renders') }
  catch { bad('D2', 'ordonnance editor', (await p.locator('main').innerText()).slice(0, 200)) }
})
scen('D3', async (p) => {
  await p.goto(`${WEB}/documents/certificat?patientId=${KARIM}`, { waitUntil: 'domcontentloaded' })
  try { await p.getByText(/certificat/i).first().waitFor({ timeout: 60000 }); await p.locator('button:has-text("Enregistrer le document")').first().waitFor({ timeout: 30000 }); ok('D3', 'certificat editor renders') }
  catch { bad('D3', 'certificat editor', (await p.locator('main').innerText()).slice(0, 200)) }
})

// ───────────────────────── viewports ─────────────────────────
const W = []
const wscen = (id, viewport, run) => W.push({ id, viewport, run })
// ── quick-fix 2026-12-09: no patient · search-as-you-type · no APCI · preview as images ──
const previewImages = (p) =>
  p.evaluate(() => [...document.querySelectorAll('main img[alt^="Aperçu"]')].map((i) => ({
    w: i.naturalWidth, h: i.naturalHeight, alt: i.alt, box: Math.round(i.getBoundingClientRect().width),
  })))
const settlePreview = async (p) => {
  for (let i = 0; i < 60; i++) {
    if ((await p.getByText("Génération de l'aperçu").count()) === 0) return
    await p.waitForTimeout(500)
  }
}
const waitImages = async (p) => {
  await settlePreview(p)
  for (let i = 0; i < 40; i++) {
    const imgs = await previewImages(p)
    if (imgs.length && imgs.every((x) => x.w > 0)) return imgs
    await p.waitForTimeout(500)
  }
  return previewImages(p)
}
scen('Q1', async (p) => {
  await p.goto(`${WEB}/documents/bulletin-cnam`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Praticien traitant', { exact: true }).waitFor({ timeout: 60000 })
  await p.waitForTimeout(1500)
  const main = await p.locator('main').innerText()
  ;/Patient \*/.test(main) ? bad('Q1', 'label still « Patient * »') : ok('Q1', 'label « Patient », no asterisk')
  await p.locator('#bulletinDoctor').click()
  await p.locator('[role=option]', { hasText: DOCTOR_CODE }).first().click()
  const pr = visible(p.locator('button:has-text("Imprimer")')).first()
  const dl = visible(p.locator('button:has-text("Télécharger PDF")')).first()
  const sv = visible(p.locator('button:has-text("Enregistrer le document")')).first()
  ;(await pr.isEnabled()) && (await dl.isEnabled()) && (await sv.isDisabled())
    ? ok('Q1', 'no patient: Imprimer + Télécharger PDF enabled, Enregistrer disabled')
    : bad('Q1', 'buttons', `print=${await pr.isEnabled()} dl=${await dl.isEnabled()} save=${await sv.isEnabled()}`)
})
scen('Q2', async (p) => {
  // continues Q1's page (no patient): typing filters, the list starts at the top, the first match is named.
  await visible(p.locator('button:has-text("Ajouter un acte")')).last().click()
  const q = p.locator(CODE_INPUT).first()
  await q.waitFor()
  await q.pressSequentially('extrac', { delay: 60 })
  await p.waitForTimeout(400)
  const opts = await p.locator('[role="listbox"] [role="option"]').allInnerTexts()
  const top = await p.locator('[role="listbox"]').evaluate((l) => l.scrollTop)
  const allMatch = opts.length > 0 && opts.every((t) => /extrac/i.test(t.normalize('NFD').replace(/\p{Diacritic}/gu, '')))
  allMatch && top === 0
    ? ok('Q2', `${opts.length} options all « extrac… », list scrollTop 0, first « ${opts[0].split('\n')[0]} »`)
    : bad('Q2', 'filter', `n=${opts.length} top=${top} first=${JSON.stringify(opts.slice(0, 3))}`)
  await shot(p, 'Q2-typing')
  await q.press('ArrowDown'); await q.press('ArrowDown')
  const picked = (await p.locator('[role="listbox"] [role="option"]').nth(2).innerText()).split('\n')
  await q.press('Enter')
  await p.waitForTimeout(500)
  const code = await q.inputValue()
  const cot = await p.locator('input[placeholder="Cotation"]').first().inputValue()
  const name = await p.locator('div.p-3.border.rounded-lg').first().innerText()
  picked[1]?.startsWith(code) && cot && name.includes(picked[0])
    ? ok('Q2', `↓↓ Enter picked the 3rd: ${code} « ${picked[0]} », cotation « ${cot} », name shown under the row`)
    : bad('Q2', 'keyboard pick', `code=${code} cot=${cot} picked=${JSON.stringify(picked)}`)
  const listOpen = await p.locator('[role="listbox"]').count()
  listOpen === 0 ? ok('Q2', 'list closed after the pick') : bad('Q2', 'list still open after Enter')
  // a typed code the list does not know is kept as typed
  await q.fill('XYZ123')
  await q.press('Escape')
  ;(await q.inputValue()) === 'XYZ123' ? ok('Q2', 'free text kept') : bad('Q2', 'free text', await q.inputValue())
  await q.fill('')
  await q.pressSequentially('DCH020050', { delay: 20 })
  await q.press('Enter')
  await p.waitForTimeout(300)
})
scen('Q3', async (p) => {
  // still no patient: the preview is page images, zoomed on the soins dentaires half, and printing still prints.
  const imgs = await waitImages(p)
  const iframes = await p.locator('main iframe:not([aria-hidden="true"])').count()
  imgs.length >= 1 && imgs[0].w > 0 && imgs[0].h > imgs[0].w && iframes === 0
    ? ok('Q3', `${imgs.length} image(s), first ${imgs[0].w}×${imgs[0].h} (portrait crop), shown ${imgs[0].box}px, no PDF frame`)
    : bad('Q3', 'preview images', `${JSON.stringify(imgs)} iframes=${iframes}`)
  await shot(p, 'Q3-preview-no-patient')
  await p.evaluate(() => { window.__qaPrints = 0 })
  await visible(p.locator('button:has-text("Imprimer")')).first().click()
  let n = 0
  for (let i = 0; i < 30 && n === 0; i++) { await p.waitForTimeout(500); n = await p.evaluate(() => window.__qaPrints) }
  const src = await p.evaluate(() => document.querySelector('iframe[aria-hidden="true"]')?.src ?? '')
  n === 1 ? ok('Q3', `print() once with no patient (frame ${src.slice(0, 20)}…)`) : bad('Q3', 'print', `prints=${n}`)
  const dlP = p.waitForEvent('download', { timeout: 20000 }).catch(() => null)
  await visible(p.locator('button:has-text("Télécharger PDF")')).first().click()
  const d = await dlP
  if (!d) return bad('Q3', 'no download')
  const file = await d.path()
  const head = fs.readFileSync(file).subarray(0, 5).toString()
  head === '%PDF-' ? ok('Q3', `Télécharger PDF with no patient → a PDF (${fs.statSync(file).size} bytes)`) : bad('Q3', 'download', head)
})
scen('Q4', async (p) => {
  // run 6 (owner, 2026-12-09): no « Type de prise en charge » at all — the box is ticked by hand on the paper.
  await p.goto(`${WEB}/documents/bulletin-cnam`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Praticien traitant', { exact: true }).waitFor({ timeout: 60000 })
  await p.waitForTimeout(1000)
  const main = await p.locator('main').innerText()
  const saved = sql(`select "ContentJson" from "MedicalDocuments" where "DocumentType" = 'bulletin-cnam' order by "UpdatedAt" desc nulls last, "CreatedAt" desc limit 1`)
  !/Type de prise en charge|Maladie ordinaire|Code APCI/.test(main) && saved && !/careType|apciCode/.test(saved)
    ? ok('Q4', 'no « Type de prise en charge », no MO/APCI on the form; the bulletin saved in A12 carries no careType')
    : bad('Q4', 'care type still there', `form=${/Type de prise en charge|Maladie ordinaire|Code APCI/.test(main)} saved=« ${saved.slice(0, 160)} »`)
})
scen('Q5', async (p) => {
  // the arrêt de travail preview is a whole-page image too
  await p.goto(`${WEB}/documents/arret-travail?patientId=${FIXTURE}`, { waitUntil: 'domcontentloaded' })
  await p.getByText(/formulaire CNAM P 061/i).first().waitFor({ timeout: 60000 })
  const imgs = await waitImages(p)
  imgs.length === 1 && imgs[0].w > imgs[0].h
    ? ok('Q5', `arrêt: one landscape page image ${imgs[0].w}×${imgs[0].h}`)
    : bad('Q5', 'arrêt preview', JSON.stringify(imgs))
  await shot(p, 'Q5-arret')
})
// ───────── run 6: the doctor's CNAM code typed on the form, saved to his settings ─────────
const pickDoctor = async (p, triggerId, name) => {
  await p.locator(`#${triggerId}`).click()
  await p.locator('[role=option]', { hasText: name }).first().click()
  await p.waitForTimeout(500)
}
scen('Q8', async (p) => {
  // arrêt: Salma has no code → the field is under « Praticien traitant »; typing clears the banner's code line.
  await p.goto(`${WEB}/documents/arret-travail?patientId=${FIXTURE}`, { waitUntil: 'domcontentloaded' })
  await p.getByText(/formulaire CNAM P 061/i).first().waitFor({ timeout: 60000 })
  await pickDoctor(p, 'arretDoctor', 'Salma Ben Youssef')
  const field = p.locator('#arretDoctorCode')
  if ((await field.count()) === 0) return bad('Q8', 'arrêt: no « Code professionnel de santé » field for Salma (no code)')
  const banner = p.locator('[role=status]', { hasText: 'Arrêt de travail incomplet' })
  const codeLine = /Ni code conventionnel ni n° au Conseil/
  const before = (await banner.innerText().catch(() => '')).replace(/\s+/g, ' ')
  await field.fill('QA1')
  await p.waitForTimeout(400)
  const during = (await banner.innerText().catch(() => '')).replace(/\s+/g, ' ')
  await shot(p, 'Q8-arret-field')
  await field.fill('')
  await field.blur()
  await p.waitForTimeout(800)
  const status = await p.locator('#arretDoctorCode-status').innerText().catch(() => '')
  const after = storedCode(SALMA_DOCTOR_ID)
  codeLine.test(before) && !codeLine.test(during) && after === '' && !/Enregistr/.test(status)
    ? ok('Q8', 'arrêt: field shown for Salma; typing removes « Ni code conventionnel… » from the banner; emptied → nothing saved')
    : bad('Q8', 'arrêt field', `before=« ${before.slice(0, 160)} » during=« ${during.slice(0, 160)} » stored=« ${after} » status=« ${status} »`)
})
scen('Q9', async (p) => {
  // bulletin: no « Mon profil » hint; type + Enter → saved to Salma's settings, the option names the code.
  await openBulletin(p, KARIM)
  await pickDoctor(p, 'bulletinDoctor', 'Salma Ben Youssef')
  const field = p.locator('#bulletinDoctorCode')
  const hint = await p.getByText(/Aucun code conventionnel sur le profil|Mon profil/).count()
  if ((await field.count()) === 0) return bad('Q9', 'bulletin: no field for Salma (no code)', `hint=${hint}`)
  const label = await p.locator('label[for="bulletinDoctorCode"]').innerText()
  const url = p.url()
  await field.fill(TYPED_CODE)
  await field.press('Enter')
  let status = ''
  for (let i = 0; i < 20 && !/Enregistré dans/.test(status); i++) {
    await p.waitForTimeout(300)
    status = (await p.locator('#bulletinDoctorCode-status').innerText().catch(() => '')).trim()
  }
  await p.waitForTimeout(1500) // the doctors re-read
  const stored = storedCode(SALMA_DOCTOR_ID)
  const stillShown = await field.isVisible()
  await shot(p, 'Q9-bulletin-saved')
  await p.locator('#bulletinDoctor').click()
  const opts = await p.locator('[role=option]').allInnerTexts()
  await p.keyboard.press('Escape')
  const salmaOpt = opts.find((o) => /Salma Ben Youssef/.test(o)) ?? ''
  hint === 0 && /Code professionnel de santé/.test(label) && status === 'Enregistré dans les paramètres de Salma Ben Youssef.'
    && stored === TYPED_CODE && stillShown && salmaOpt.includes(`— ${TYPED_CODE}`) && p.url() === url
    ? ok('Q9', `bulletin: « ${label} » → Enter → « ${status} »; stored ${stored}; option « ${salmaOpt} »; field kept with its confirmation`)
    : bad('Q9', 'bulletin save', `hint=${hint} label=« ${label} » status=« ${status} » stored=« ${stored} » shown=${stillShown} option=« ${salmaOpt} » url=${p.url() === url}`)
})
scen('Q10', async (p) => {
  // a fresh bulletin: Salma now has a code → no field, the plain line; same for Nadia (code from the start).
  await openBulletin(p, KARIM)
  await pickDoctor(p, 'bulletinDoctor', 'Salma Ben Youssef')
  const salmaField = await p.locator('#bulletinDoctorCode').count()
  const salmaLine = await p.getByText('Son code conventionnel est imprimé sur chaque ligne').count()
  await pickDoctor(p, 'bulletinDoctor', DOCTOR_CODE)
  const nadiaField = await p.locator('#bulletinDoctorCode').count()
  const nadiaLine = await p.getByText('Son code conventionnel est imprimé sur chaque ligne').count()
  await shot(p, 'Q10-nadia-no-field')
  salmaField === 0 && salmaLine === 1 && nadiaField === 0 && nadiaLine === 1
    ? ok('Q10', 'code on file (Salma after Q9, Nadia): no field, « Son code conventionnel est imprimé… »')
    : bad('Q10', 'field for a doctor with a code', `salma field=${salmaField} line=${salmaLine} · nadia field=${nadiaField} line=${nadiaLine}`)
})
wscen('Q6', { width: 320, height: 700 }, async (p) => {
  await p.goto(`${WEB}/documents/bulletin-cnam`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Praticien traitant', { exact: true }).waitFor({ timeout: 60000 })
  await addActAndPick(p, 'DCH020050')
  const imgs = await waitImages(p)
  const o = await mainOverflow(p)
  imgs.length && imgs[0].box <= 320 && o <= 0
    ? ok('Q6', `320: preview image ${imgs[0].box}px wide, main overflow ${o}`)
    : bad('Q6', '320', `${JSON.stringify(imgs)} overflow=${o}`)
  await p.locator('img[alt^="Aperçu"]').first().scrollIntoViewIfNeeded()
  await shot(p, 'Q6-320-preview')
})
wscen('Q7', { width: 1536, height: 730 }, async (p) => {
  await p.goto(`${WEB}/documents/bulletin-cnam?patientId=${KARIM}`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Praticien traitant', { exact: true }).waitFor({ timeout: 60000 })
  await addActAndPick(p, 'DCH020050')
  const imgs = await waitImages(p)
  imgs.length ? ok('Q7', `1536×730 with a patient: image ${imgs[0].box}px wide`) : bad('Q7', 'no image')
  await shot(p, 'Q7-1536-patient')
})
wscen('Q11', { width: 320, height: 700 }, async (p) => {
  // 320: the field for a doctor with no code fits (probe fix run 6: the « khaireddine » rows are other cabinets').
  clearSalmaCode()
  await openBulletin(p, KARIM)
  await pickDoctor(p, 'bulletinDoctor', 'Salma Ben Youssef')
  const field = p.locator('#bulletinDoctorCode')
  if ((await field.count()) === 0) return bad('Q11', '320: no field for Salma (no code)')
  await field.scrollIntoViewIfNeeded()
  const b = await field.boundingBox()
  const o = await mainOverflow(p)
  await shot(p, 'Q11-320-field')
  b && b.x >= 0 && b.x + b.width <= 320 && b.height >= 40 && o <= 0
    ? ok('Q11', `320: field x=${Math.round(b.x)} w=${Math.round(b.width)} h=${Math.round(b.height)}, main overflow ${o}`)
    : bad('Q11', '320 field', `box=${JSON.stringify(b)} overflow=${o}`)
})
wscen('R2', { width: 390, height: 844 }, async (p) => {
  await p.goto(`${WEB}/dental-acts`, { waitUntil: 'domcontentloaded' })
  await visible(p.locator('section[aria-label] ul')).first().waitFor({ timeout: 60000 })
  const secs = await visible(p.locator('section[aria-label]')).evaluateAll((ss) => ss.map((s) => s.querySelector('p')?.innerText.replace(/\s+/g, ' ').trim()))
  const cards = await visible(p.locator('section[aria-label] ul')).first().innerText()
  const over = await mainOverflow(p)
  secs[0] === 'Consultations · BS1 : Actes dentaires' && !/Catégorie/.test(cards) && over <= 0
    ? ok('R2', `390 px cards: ${secs.length} section headings, first « ${secs[0]} », no « Catégorie », overflow ${over}`)
    : bad('R2', 'cards by section', `secs=${JSON.stringify(secs)} overflow=${over}`)
  await shot(p, 'R2-codes-390')
})
wscen('C1', { width: 320, height: 700 }, async (p) => {
  await p.goto(`${WEB}/dental-acts`, { waitUntil: 'domcontentloaded' })
  await visible(p.getByText(/[0-9]+ actes/)).first().waitFor({ timeout: 60000 }) // probe fix (run 1): the list is sorted by category, DCH020010 is not in the first rows
  await searchCodes(p, 'DCH020080')
  const o = await mainOverflow(p)
  const doc = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  o <= 0 && doc <= 0 ? ok('C1', `main overflow ${o}, document ${doc}`) : bad('C1', '320 overflow', `main ${o} document ${doc}`)
  await shot(p, 'C1-320')
})
wscen('A6-390', { width: 390, height: 844 }, async (p) => {
  await p.goto(`${WEB}/documents`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Bulletin de soins CNAM').first().waitFor({ timeout: 60000 })
  const o = await mainOverflow(p)
  o <= 0 ? ok('A6-390', `gallery at 390, main overflow ${o}`) : bad('A6-390', 'overflow', `${o}`)
  await shot(p, 'A6-390')
})
wscen('C2', { width: 320, height: 700 }, async (p) => {
  await openBulletin(p, KARIM)
  const before = await p.locator(CODE_INPUT).count()
  await visible(p.locator('button:has-text("Ajouter un acte")')).last().click()
  const q = p.locator(CODE_INPUT).nth(before)
  await q.waitFor()
  await q.fill('Extraction')
  await p.waitForTimeout(600)
  const box = await p.locator('[role="listbox"]').first().boundingBox()
  const o = await mainOverflow(p)
  await shot(p, 'C2-320-picker')
  box && box.x >= 0 && box.x + box.width <= 320 && o <= 0
    ? ok('C2', `popover x=${Math.round(box.x)} w=${Math.round(box.width)}, main overflow ${o}`)
    : bad('C2', 'picker at 320', `box=${JSON.stringify(box)} overflow=${o}`)
})
wscen('C3', { width: 1536, height: 730 }, async (p) => {
  await p.goto(`${WEB}/dental-acts`, { waitUntil: 'domcontentloaded' })
  await visible(p.getByText(/[0-9]+ actes/)).first().waitFor({ timeout: 60000 }) // probe fix (run 1): the list is sorted by category, DCH020010 is not in the first rows
  await searchCodes(p, 'DCH020080')
  await visible(p.locator('tbody tr button:has-text("Modifier")')).first().click()
  const dlg = p.locator('[role=dialog]')
  await dlg.waitFor()
  await p.waitForTimeout(500)
  const b = await dlg.locator('button:has-text("Enregistrer")').boundingBox()
  await shot(p, 'C3-1536x730')
  b && b.y + b.height <= 730 ? ok('C3', `Enregistrer bottom at ${Math.round(b.y + b.height)} px`) : bad('C3', 'footer below the fold', JSON.stringify(b))
  await dlg.locator('button:has-text("Annuler")').click()
})

// ───────────────────────── other roles ─────────────────────────
// run 6 (owner, 2026-12-09): picking an act fills « Honoraires » with the STMDLP fee; the dentist can change it.
const feeInputs = (p) => p.locator('input[placeholder="Honoraires (DT)"]')
const fees = (p) => feeInputs(p).evaluateAll((els) => els.map((e) => e.value))
const pickOnRow = async (p, i, text, option) => {
  await p.locator(CODE_INPUT).nth(i).fill(text)
  await p.locator('[role="listbox"] [role="option"]', option ? { hasText: option } : {}).first().click()
  await p.waitForTimeout(500)
}
scen('Q14', async (p) => {
  await openBulletin(p, FIXTURE)
  const i = await addActAndPick(p, 'DCH020030')
  let h = (await fees(p))[i]
  h === '45.000' ? ok('Q14', `DCH020030 picked → Honoraires « ${h} »`) : bad('Q14', 'fee not filled', `« ${h} »`)
  await pickOnRow(p, i, 'germectomie', /Germectomie d.une dent de sagesse/)
  h = (await fees(p))[i]
  h === '150.000' ? ok('Q14', `searched again, picked DCH020170 → « ${h} » (the untouched fee follows the act)`) : bad('Q14', 'fee did not follow the act', `« ${h} »`)
  await feeInputs(p).nth(i).fill('70')
  await pickOnRow(p, i, 'DCH020030')
  h = (await fees(p))[i]
  h === '70' ? ok('Q14', `typed « 70 », picked DCH020030 again → kept « ${h} »`) : bad('Q14', 'typed fee overwritten', `« ${h} »`)
  const j = await addActAndPick(p, 'DCH020010')
  const relabelled = (await fees(p))[j]
  relabelled === '' ? ok('Q14', 'DCH020010 (relabelled « (QA) » by B6) → no fee, field left blank') : bad('Q14', 'relabelled act got a fee', `« ${relabelled} »`)
  await shot(p, 'Q14-picked-fee')
  // the saved line keeps the typed fee, and the editor's pick memory is not stored
  await p.locator('#bulletinDoctor').click()
  await p.locator('[role=option]', { hasText: DOCTOR_CODE }).first().click()
  await visible(p.locator('button:has-text("Enregistrer le document")')).first().click()
  try {
    await visible(p.locator('button:has-text("Mettre à jour")')).first().waitFor({ timeout: 20000 })
    const saved = sql(`select "ContentJson" from "MedicalDocuments" where "DocumentType" = 'bulletin-cnam' order by "CreatedAt" desc limit 1`)
    // probe fix (run 6): `acts` is a JSON string inside ContentJson, stored with " escapes — parse, don't regex.
    const acts = JSON.parse(JSON.parse(saved).acts)
    const keys = [...new Set(acts.flatMap((a) => Object.keys(a)))].sort().join(',')
    acts[0]?.honoraires === '70' && keys === 'codeActe,cotation,date,honoraires,teeth'
      ? ok('Q16', `saved bulletin: line 1 Honoraires « 70 », keys ${keys} (no pick memory stored)`)
      : bad('Q16', 'saved content', `line1=${JSON.stringify(acts[0])} keys=${keys}`)
  } catch (e) { bad('Q16', 'save', e.message.split('\n')[0]) }
})
scen('Q15', async (p) => {
  // a séance's own amount is what was charged: picking the code never replaces it
  await openBulletin(p, KARIM)
  const btn = p.locator('button:has-text("Pré-remplir depuis les soins")')
  if (await btn.isDisabled()) return skip('Q15', 'no séance to prefill')
  await btn.click()
  const dlg = p.locator('[role=dialog]', { hasText: 'Choisir les séances' })
  await dlg.waitFor({ timeout: 15000 })
  const rows = dlg.locator('li label')
  const n = await rows.count()
  for (let k = 0; k < n; k++) await rows.nth(k).click()
  await dlg.locator('button:has-text("Ajouter")').click()
  await dlg.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
  await p.waitForTimeout(500)
  const before = await fees(p)
  const i = before.findIndex((v) => v !== '')
  if (i < 0) return skip('Q15', `none of ${n} séances carries an amount`)
  await pickOnRow(p, i, 'DCH020030')
  const after = (await fees(p))[i]
  after === before[i]
    ? ok('Q15', `séance line « ${before[i]} » kept after picking DCH020030`)
    : bad('Q15', 'séance amount replaced by the fee', `before « ${before[i]} » after « ${after} »`)
})
scen('Q17', async (p) => {
  // « Codes CNAM » shows the fee each act now suggests
  await p.goto(`${WEB}/dental-acts`, { waitUntil: 'domcontentloaded' })
  await p.locator('#dental-acts-search').waitFor({ timeout: 60000 })
  await searchCodes(p, 'DCH020030')
  const t = (await visible(p.locator('tbody tr')).allInnerTexts()).join(' | ')
  ;/45,000\s*DT/.test(t)
    ? ok('Q17', `Codes CNAM row: « ${t.replace(/\s+/g, ' ').slice(0, 140)} »`)
    : bad('Q17', 'Tarif not shown', `« ${t.replace(/\s+/g, ' ').slice(0, 200)} »`)
  await shot(p, 'Q17-codes-tarif')
})

// ───────────── run 7: the STMDLP's sections, and the BS1's « Prothèses dentaires » table ─────────────
const SECTION_TITLES = ['Consultations', 'Actes isolés', 'I · Soins conservateurs', 'II · Soins chirurgicaux',
  'III · Parodontologie', 'IV · Pédodontie', 'V · Orthopédie dento-faciale', 'VI · Prothèse', 'VII · Occlusodontie',
  'VIII · Blanchiment', 'IX · Implantologie']
const inOrder = (titles) => titles.every((t, k) => k === 0 || SECTION_TITLES.indexOf(t) >= SECTION_TITLES.indexOf(titles[k - 1]))
const bs1Tables = (file) => JSON.parse(execFileSync('python', [path.resolve('bs1-tables.py'), file]).toString())

scen('R1', async (p) => {
  // the server sorts every code by section — read the whole catalogue over the wire, token fetched ONCE
  const cats = await p.evaluate(async (api) => {
    const tok = (await (await fetch('/bff/auth/token')).json()).accessToken
    const out = []
    for (let page = 1; page < 20; page++) {
      const r = await (await fetch(`${api}/dental-acts?page=${page}&pageSize=50&includeInactive=true`, { headers: { Authorization: `Bearer ${tok}` } })).json()
      out.push(...r.items.map((x) => x.category))
      if (out.length >= r.totalCount || r.items.length === 0) break
    }
    return out
  }, API)
  const titles = cats.map((c) => (c === 'Consultation' ? 'Consultations' : SECTION_TITLES.find((t) => t.endsWith(c)) ?? c))
  const distinct = [...new Set(titles)]
  inOrder(titles) && distinct.length === 11 && cats.length === 146
    ? ok('R1', `API: ${cats.length} codes in section order, ${distinct.length} sections, first « ${distinct[0]} », last « ${distinct.at(-1)} »`)
    : bad('R1', 'API order', `n=${cats.length} distinct=${JSON.stringify(distinct)}`)
  // the page: headings, no « Catégorie » column
  await p.goto(`${WEB}/dental-acts`, { waitUntil: 'domcontentloaded' })
  await p.locator('#dental-acts-search').waitFor({ timeout: 60000 })
  await visible(p.locator('th[scope="rowgroup"]')).first().waitFor({ timeout: 60000 })
  const heads = (await visible(p.locator('th[scope="rowgroup"]')).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
  const cols = (await visible(p.locator('thead th')).allInnerTexts()).join(' | ')
  heads[0] === 'Consultations · BS1 : Actes dentaires' && inOrder(heads.map((h) => h.split(' · BS1')[0])) && !/Catégorie/i.test(cols)
    ? ok('R1', `page 1 headings ${JSON.stringify(heads)}; columns « ${cols} »`)
    : bad('R1', 'page headings', `heads=${JSON.stringify(heads)} cols=« ${cols} »`)
  await shot(p, 'R1-codes-headings')
  await searchCodes(p, 'DCH0602')
  const proth = (await visible(p.locator('th[scope="rowgroup"]')).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
  JSON.stringify(proth) === JSON.stringify(['VI · Prothèse · BS1 : Prothèses dentaires'])
    ? ok('R1', `search DCH0602 → « ${proth[0]} »`) : bad('R1', 'prothèse heading', JSON.stringify(proth))
  await shot(p, 'R1-prothese-section')
  await searchCodes(p, 'DCH090030')
  const impl = (await visible(p.locator('th[scope="rowgroup"]')).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
  JSON.stringify(impl) === JSON.stringify(['IX · Implantologie · BS1 : Actes dentaires'])
    ? ok('R1', `search DCH090030 → « ${impl[0]} » (stays in the top table, as her list says)`) : bad('R1', 'DCH090030 heading', JSON.stringify(impl))
})
scen('R6', async (p) => {
  // the code form's section list is the same eleven, titled as the PDF numbers them
  await searchCodes(p, '')
  await visible(p.locator('button:has-text("Ajouter un code")')).first().click()
  const dlg = p.locator('[role=dialog]').first()
  await dlg.waitFor()
  await dlg.locator('#category').click()
  const opts = (await p.locator('[role=option]').allInnerTexts()).map((t) => t.trim())
  JSON.stringify(opts) === JSON.stringify(SECTION_TITLES)
    ? ok('R6', `section select: ${opts.length} options in PDF order`) : bad('R6', 'section select', JSON.stringify(opts))
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  await p.keyboard.press('Escape')
  await dlg.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
})
scen('R3', async (p) => {
  // the bulletin's « Code acte » list, nothing typed: the same headings; typing drops them for a flat ranked list
  await openBulletin(p, FIXTURE)
  await visible(p.locator('button:has-text("Ajouter un acte")')).last().click()
  const input = p.locator(CODE_INPUT).last()
  await input.waitFor()
  await input.click()
  await p.locator('[role="listbox"] [role="group"]').first().waitFor({ timeout: 15000 })
  const groups = await p.locator('[role="listbox"] [role="group"]').evaluateAll((gs) => gs.map((g) => g.getAttribute('aria-label')))
  const prothHead = await p.locator('[role="listbox"] [role="group"][aria-label="VI · Prothèse"] > div').innerText()
  const n = await p.locator('[role="listbox"] [role="option"]').count()
  JSON.stringify(groups) === JSON.stringify(SECTION_TITLES) && /Prothèses dentaires/.test(prothHead) && n >= 140
    ? ok('R3', `empty field: ${groups.length} headings in order, ${n} codes, VI reads « ${prothHead.replace(/\s+/g, ' ')} »`)
    : bad('R3', 'picker headings', `groups=${JSON.stringify(groups)} vi=« ${prothHead} » n=${n}`)
  await shot(p, 'R3-picker-headings')
  // ↓↓ Enter across the headings picks the 3rd code in the list
  const third = (await p.locator('[role="listbox"] [role="option"]').nth(2).innerText()).split('\n')
  await input.press('ArrowDown'); await input.press('ArrowDown'); await input.press('Enter')
  await p.waitForTimeout(400)
  const code = await input.inputValue()
  third[1]?.startsWith(code) && code
    ? ok('R3', `↓↓ Enter in the headed list picked the 3rd code: ${code} « ${third[0]} »`)
    : bad('R3', 'keyboard pick across headings', `code=${code} third=${JSON.stringify(third)}`)
  await input.fill('')
  await input.pressSequentially('couronne', { delay: 30 })
  await p.waitForTimeout(400)
  const flatGroups = await p.locator('[role="listbox"] [role="group"]').count()
  const line = await p.locator('[role="listbox"] [role="option"]', { hasText: 'DCH060200' }).first().innerText()
  flatGroups === 0 && /VI · Prothèse/.test(line)
    ? ok('R3', `typing « couronne »: no headings, DCH060200's line « ${line.replace(/\s+/g, ' ')} »`)
    : bad('R3', 'search mode', `groups=${flatGroups} line=« ${line} »`)
  await shot(p, 'R3-picker-search')
})
scen('R4', async (p) => {
  // a prothèse code goes in the « Prothèses dentaires » table: on the row, in the saved line, on the paper
  await openBulletin(p, FIXTURE)
  const i = await addActAndPick(p, 'DCH020030')
  const j = await addActAndPick(p, 'DCH060200')
  const labels = await p.locator('div.p-3.border.rounded-lg > div:first-child > span').allInnerTexts()
  labels[i] === `Acte ${i + 1}` && labels[j] === `Acte ${j + 1} · Prothèses dentaires`
    ? ok('R4', `row labels « ${labels[i]} » / « ${labels[j]} »`) : bad('R4', 'row labels', JSON.stringify(labels))
  await p.locator('#bulletinDoctor').click()
  await p.locator('[role=option]', { hasText: DOCTOR_CODE }).first().click()
  await shot(p, 'R4-rows')
  const imgs = await waitImages(p)
  imgs.length >= 1 ? ok('R5', `preview ${imgs.length} image(s), first ${imgs[0].w}×${imgs[0].h}`) : bad('R5', 'no preview image')
  await shot(p, 'R5-preview-prothese')
  await visible(p.locator('button:has-text("Enregistrer le document")')).first().click()
  try {
    await visible(p.locator('button:has-text("Mettre à jour")')).first().waitFor({ timeout: 20000 })
    const saved = sql(`select "ContentJson" from "MedicalDocuments" where "DocumentType" = 'bulletin-cnam' order by "CreatedAt" desc limit 1`)
    const acts = JSON.parse(JSON.parse(saved).acts)
    const soin = acts.find((a) => a.codeActe === 'DCH020030')
    const proth = acts.find((a) => a.codeActe === 'DCH060200')
    Object.keys(soin ?? {}).sort().join(',') === 'codeActe,cotation,date,honoraires,teeth' && proth?.prothese === true
      ? ok('R4', `saved: DCH020030 keys ${Object.keys(soin).sort().join(',')}; DCH060200 prothese=${proth.prothese}`)
      : bad('R4', 'saved lines', `soin=${JSON.stringify(soin)} proth=${JSON.stringify(proth)}`)
  } catch (e) { return bad('R4', 'save', e.message.split('\n')[0]) }
  const dlP = p.waitForEvent('download', { timeout: 30000 }).catch(() => null)
  await visible(p.locator('button:has-text("Télécharger PDF")')).first().click()
  const d = await dlP
  if (!d) return bad('R4', 'no PDF download')
  const tables = bs1Tables(await d.path())
  const first = tables[0] ?? {}
  JSON.stringify(first.soins) === '["DCH020030"]' && JSON.stringify(first.protheses) === '["DCH060200"]' && tables.length === 2
    ? ok('R4', `printed BS1 page 1: soins ${JSON.stringify(first.soins)}, prothèses ${JSON.stringify(first.protheses)}, ${tables.length} pages`)
    : bad('R4', 'printed tables', JSON.stringify(tables))
})

async function roleCheck(browser, id, email) {
  const ctx = await newCtx(browser, { width: 1440, height: 900 })
  const p = await ctx.newPage()
  try {
    await login(p, email, false)
    await p.waitForTimeout(1500)
    const links = await p.locator('a[href="/dental-acts"]').count()
    links === 0 ? ok(id, `${email}: no « Codes CNAM » link`) : bad(id, `${email} sees the link`, `links=${links}`)
    if (id === 'B1') {
      await p.goto(`${WEB}/dental-acts`, { waitUntil: 'domcontentloaded' })
      try {
        await p.getByText(/Réservé aux administrateurs|Codes CNAM/).first().waitFor({ timeout: 60000 })
        const t = await p.locator('main').innerText()
        ok('D4', `doctor by URL: « ${t.replace(/\s+/g, ' ').slice(0, 120)} »`)
      } catch { bad('D4', 'doctor by URL', (await p.locator('body').innerText()).slice(0, 200)) }
      // B3 (added run 2): a doctor's write is accepted server-side — every catalogue write is AnyClinicRole
      // (owner, 2026-11-28). Same-value PUT on DCH020340, on the throwaway copy. Token fetched ONCE.
      try {
        const r = await p.evaluate(async (api) => {
          const tok = (await (await fetch('/bff/auth/token')).json()).accessToken
          const h = { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }
          const list = await (await fetch(`${api}/dental-acts?q=DCH020340`, { headers: h })).json()
          const row = (list.items ?? list).find((x) => x.codeActe === 'DCH020340')
          if (!row) return { status: -1 }
          const body = { codeActe: row.codeActe, designationFr: row.designationFr, lettreCle: row.lettreCle,
            coefficient: row.coefficient, category: row.category, defaultFee: row.defaultFee,
            requiresAccordPrealable: row.requiresAccordPrealable }
          const res = await fetch(`${api}/dental-acts/${row.id}`, { method: 'PUT', headers: h, body: JSON.stringify(body) })
          return { status: res.status }
        }, API)
        r.status === 200 ? ok('B3', 'doctor PUT /dental-acts → 200 (AnyClinicRole, by decision)') : bad('B3', 'doctor PUT', JSON.stringify(r))
      } catch (e) { bad('B3', 'threw', e.message) }
    }
  } catch (e) { bad(id, 'threw', e.message) }
  await ctx.close()
}

// run 6: who may write a doctor's code (wire half — the browser half is Q8–Q11). Token fetched ONCE.
async function codeRuleCheck(browser, id, email, cases) {
  const ctx = await newCtx(browser, { width: 1440, height: 900 })
  const p = await ctx.newPage()
  try {
    await login(p, email, false)
    await p.evaluate(async () => { window.__qaTok = (await (await fetch('/bff/auth/token')).json()).accessToken })
    // probe fix (run 6): one case at a time, so each « stored » is read before the next write.
    for (const c of cases) {
      const r = await p.evaluate(async ({ api, c }) => {
        const res = await fetch(`${api}/doctors/${c.doctorId}/code-professionnel-sante`, {
          method: 'PUT', headers: { Authorization: `Bearer ${window.__qaTok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: c.code }),
        })
        return { status: res.status, body: (await res.text()).slice(0, 200) }
      }, { api: API, c })
      const stored = storedCode(c.doctorId)
      const codeOk = !c.errorCode || r.body.includes(c.errorCode)
      r.status === c.status && codeOk && stored === c.storedAfter
        ? ok(id, `${email}: ${c.what} → ${r.status}${c.errorCode ? ` ${c.errorCode}` : ''}, stored « ${stored} »`)
        : bad(id, `${email}: ${c.what}`, `status=${r.status} body=${r.body} stored=« ${stored} » expected ${c.status}/« ${c.storedAfter} »`)
    }
  } catch (e) { bad(id, 'threw', e.message) }
  await ctx.close()
}

// ───────────────────────── run ─────────────────────────
clearSalmaCode() // Q8/Q9 start from « no code on file »
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await newCtx(browser, { width: 1440, height: 900 })
const page = await ctx.newPage()
page.setDefaultTimeout(30000)
try {
  await login(page, ADMIN, true)
  console.log('signed in as admin at', page.url())
  for (const s of S) {
    try { await s.run(page) } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]); await shot(page, `${s.id}-threw`).catch(() => {}) }
  }
  for (const s of W) {
    try { await page.setViewportSize(s.viewport); await s.run(page) } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]); await shot(page, `${s.id}-threw`).catch(() => {}) }
  }
} catch (e) { bad('LOGIN', 'admin sign-in failed', e.message) }
await ctx.close()
await roleCheck(browser, 'B1', 'qa.doctor@ibnkhaldoun.test')
await roleCheck(browser, 'B2', 'qa.secretary@ibnkhaldoun.test')
clearSalmaCode()
await codeRuleCheck(browser, 'Q13', 'qa.doctor@ibnkhaldoun.test', [
  { what: "fills Salma's blank code", doctorId: SALMA_DOCTOR_ID, code: 'QA990011', status: 200, storedAfter: 'QA990011' },
  { what: "replaces Salma's code now on file", doctorId: SALMA_DOCTOR_ID, code: '11112222', status: 403, errorCode: 'doctor_code_locked', storedAfter: 'QA990011' },
  { what: 'replaces his own code (same value)', doctorId: QA_DOCTOR_ID, code: DOCTOR_CODE, status: 200, storedAfter: DOCTOR_CODE },
])
clearSalmaCode()
await codeRuleCheck(browser, 'Q12', 'qa.secretary@ibnkhaldoun.test', [
  { what: 'a 51-character code on a blank doctor', doctorId: SALMA_DOCTOR_ID, code: 'X'.repeat(51), status: 400, errorCode: 'doctor_code_too_long', storedAfter: '' },
  { what: 'fills a blank doctor', doctorId: SALMA_DOCTOR_ID, code: 'QA445566', status: 200, storedAfter: 'QA445566' },
  { what: "replaces Nadia's code on file", doctorId: QA_DOCTOR_ID, code: '99999999', status: 403, errorCode: 'doctor_code_locked', storedAfter: DOCTOR_CODE },
  { what: "another cabinet's doctor", doctorId: OTHER_CLINIC_DOCTOR_ID, code: 'QA000000', status: 404, errorCode: 'doctor_not_found', storedAfter: '' },
])
clearSalmaCode()
await browser.close()

console.log('\n──── summary ────')
findings.length ? findings.forEach((f) => console.log(JSON.stringify(f))) : console.log('ALL CLEAR')
