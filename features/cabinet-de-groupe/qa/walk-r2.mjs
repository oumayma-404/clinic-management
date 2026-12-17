// QA walk — cabinet de groupe ROUND 2. One launch, every browser row of qa/plan-r2.md. Reads r2-arrange.json.
import { chromium } from 'playwright-core'
import { execSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { totp } from './totp.mjs'

const QA = process.env.QA_DIR ?? '.'
const WEB = 'http://localhost:3099', API = 'http://localhost:5099/api'
const SHOTS = `${QA}/shots-r2`; mkdirSync(SHOTS, { recursive: true })
const A = JSON.parse(readFileSync(`${QA}/r2-arrange.json`, 'utf8'))
const DB = 'clinic_cdg2_qa'
const SALMA_DOC = '9ed3d280-e3a1-4f11-ad19-8c993dd0da93', NADIA_DOC = '9ed3d280-e3a1-4f11-ad19-8c993dd0da94'
const PATIENT = 'ceafa5f9-0218-4e20-b7b7-a7d47cef8aa6'
const results = []
const ok = (id, m) => { console.log(`  ✅ [${id}] ${m}`); results.push({ id, r: 'pass', m }) }
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); results.push({ id, r: 'fail', m: `${m} ${d}` }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); results.push({ id, r: 'skip', m: why }) }
const sql = q => execSync(`docker exec clinic-postgres psql -U clinic_user -d ${DB} -At -F"|" -c "${q.replace(/"/g, '\\"')}"`).toString().trim()
const settle = ms => new Promise(r => setTimeout(r, ms))
const rgb = hex => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})` }
const shot = async (page, name) => { try { await page.bringToFront(); await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 15000 }) } catch (e) { console.log('   (shot failed', name, e.message.slice(0, 60), ')') } }

const browser = await chromium.launch({ channel: 'chrome', headless: true })
async function newPage(w = 1440, h = 900) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, locale: 'fr-FR' })
  await c.route('**/notifications/pending-reviews**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  return c.newPage()
}
async function loginSalma(page) {
  await page.goto(`${WEB}/appointments`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[type=email]', { timeout: 90000 })
  await page.fill('input[type=email]', 'salma.benyoussef@cabinet-ibnkhaldoun.tn')
  await page.fill('input[type=password]', 'QaAudit2026!y')
  await page.click('button:has-text("Se connecter")')
  await page.waitForSelector('input[inputmode=numeric]', { timeout: 30000 })
  await settle((30 - (Math.floor(Date.now() / 1000) % 30) + 1) * 1000)
  await page.fill('input[inputmode=numeric]', totp('4YRLT22RBPRP3RRKUKLFQERU4H62BRBO'))
  await page.waitForURL(u => !u.toString().includes('/login'), { timeout: 60000 })
}
async function loginSecretary(page) {
  await page.goto(`${WEB}/appointments`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[type=email]', { timeout: 90000 })
  await page.fill('input[type=email]', 'qa.secretary@ibnkhaldoun.test')
  await page.fill('input[type=password]', 'QaAudit2026!y')
  await page.click('button:has-text("Se connecter")')
  await page.waitForURL(u => !u.toString().includes('/login'), { timeout: 60000 })
}
const step = async (id, fn) => { try { await fn() } catch (e) { bad(id, 'threw', e.message.split('\n')[0].slice(0, 220)) } }
/** Picks an option of a Radix select by its trigger id. */
async function pick(page, triggerSel, optionText) {
  await page.locator(triggerSel).click()
  await page.getByRole('option', { name: optionText }).first().click()
  await settle(300)
}
/** Polls the sonner region for a text. */
async function toastText(page, re, ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const t = await page.locator('[data-sonner-toaster]').innerText().catch(() => '')
    if (re.test(t)) return t
    await settle(250)
  }
  return await page.locator('[data-sonner-toaster]').innerText().catch(() => '')
}
const borderOf = async loc => loc.evaluate(el => getComputedStyle(el).borderLeftColor)
const mainOverflow = page => page.evaluate(() => { const m = document.querySelector('#contenu-principal') ?? document.querySelector('main'); return m ? m.scrollWidth - m.clientWidth : -1 })

// ───────────── secretary ─────────────
let sec = await newPage()
await loginSecretary(sec)
let a1DocId = null
await step('A1', async () => {
  await sec.goto(`${WEB}/documents/prescription?patientId=${PATIENT}`, { waitUntil: 'domcontentloaded' })
  await sec.waitForSelector('#issuing-doctor', { timeout: 60000 })
  const before = (await sec.locator('#issuing-doctor').innerText()).trim()
  await sec.getByRole('button', { name: /Enregistrer le document/ }).first().click()
  const refusal = await sec.locator('#issuing-doctor-error').innerText().catch(() => '')
  await shot(sec, 'A1-refused')
  await pick(sec, '#issuing-doctor', /Nadia Trabelsi/)
  const startMax = sql(`select coalesce(max("CreatedAt")::text,'') from "MedicalDocuments" where "PatientId"='${PATIENT}'`)
  await sec.getByRole('button', { name: /Enregistrer le document/ }).first().click()
  const t = await toastText(sec, /Document enregistré|Échec|Erreur/)
  await settle(1500)
  const row = sql(`select "Id","IssuingDoctorId","DoctorName" from "MedicalDocuments" where "PatientId"='${PATIENT}' and "CreatedAt" > '${startMax || '1900-01-01'}' order by "CreatedAt" desc limit 1`)
  const [id, issuer, name] = row.split('|'); a1DocId = id
  await shot(sec, 'A1-saved')
  if (/Choisissez le praticien/.test(refusal) && issuer === NADIA_DOC && /Nadia/.test(name ?? '')) ok('A1', `empty « ${before} » refused « ${refusal} »; saved issuer=Nadia name=« ${name} »`)
  else bad('A1', 'refusal/issuer', `before=« ${before} » refusal=« ${refusal} » toast=« ${t.slice(0, 80)} » row=${row}`)
})
// C3 at 390 — the secretary's editor
await step('C3', async () => {
  await sec.setViewportSize({ width: 390, height: 844 })
  await sec.goto(`${WEB}/documents/prescription?patientId=${PATIENT}`, { waitUntil: 'domcontentloaded' })
  await sec.waitForSelector('#issuing-doctor', { timeout: 60000 })
  const box = await sec.locator('#issuing-doctor').boundingBox()
  const ov = await mainOverflow(sec)
  await shot(sec, 'C3-editor-390')
  await sec.setViewportSize({ width: 1536, height: 730 })
  await sec.reload({ waitUntil: 'domcontentloaded' }); await sec.waitForSelector('#issuing-doctor', { timeout: 60000 })
  const box2 = await sec.locator('#issuing-doctor').boundingBox()
  await shot(sec, 'C3-editor-1536x730')
  if (box && box.width >= 150 && box.x + box.width <= 390 && box2 && box2.height >= 30) ok('C3', `390: ${Math.round(box.width)}px wide, main overflow ${ov}; 1536×730: visible at y=${Math.round(box2.y)}`)
  else bad('C3', 'field size', JSON.stringify({ box, box2, ov }))
  await sec.setViewportSize({ width: 1440, height: 900 })
})

// ───────────── Salma ─────────────
const page = await newPage()
await loginSalma(page)

await step('A2', async () => {
  if (!a1DocId) return skip('A2', 'A1 saved no document')
  await page.goto(`${WEB}/documents/prescription?id=${a1DocId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#issuing-doctor', { timeout: 60000 })
  await settle(2500)
  const shown = (await page.locator('#issuing-doctor').innerText()).trim()
  await page.getByRole('button', { name: /Mettre à jour|Enregistrer le document/ }).first().click()
  const t = await toastText(page, /mis à jour|enregistré|Échec|Erreur/)
  await settle(1500)
  const issuer = sql(`select "IssuingDoctorId" from "MedicalDocuments" where "Id"='${a1DocId}'`)
  await shot(page, 'A2-reopened')
  if (/Nadia/.test(shown) && issuer === NADIA_DOC) ok('A2', `reopened on « ${shown} », after save issuer still Nadia (toast « ${t.slice(0, 40)} »)`)
  else bad('A2', 'reopen', `shown=« ${shown} » issuer=${issuer} toast=« ${t.slice(0, 80)} »`)
})
await step('A3', async () => {
  await page.goto(`${WEB}/documents/prescription?appointmentId=${A.nadiaRdv}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#issuing-doctor', { timeout: 60000 })
  await settle(2500)
  const shown = (await page.locator('#issuing-doctor').innerText()).trim()
  if (/Nadia/.test(shown)) ok('A3', `from Nadia's RDV: « ${shown} »`); else bad('A3', 'RDV dentist not pre-picked', `shown=« ${shown} »`)
})

// A5 / A6 / B2 / B3-legend — agenda week of the arranged day
await step('A5', async () => {
  await page.goto(`${WEB}/appointments?date=${A.day}&view=week&doctorId=all`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label*="avec Salma Ben Youssef"]', { timeout: 60000 })
  await settle(1500)
  const sBlock = page.locator(`[aria-label*="09:00"][aria-label*="avec Salma Ben Youssef"]`).first()
  const nBlock = page.locator(`[aria-label*="10:00"][aria-label*="avec Nadia Trabelsi"]`).first()
  const sb = await borderOf(sBlock), nb = await borderOf(nBlock)
  const blk = page.locator(`[aria-label*="12:00"]`).filter({ hasNotText: 'Amine' }).first()
  const blkBorder = await borderOf(blk).catch(() => 'n/a')
  const chips = await sBlock.innerText()
  await shot(page, 'A5-week-1440')
  if (sb === rgb(A.colours.salma) && nb === rgb(A.colours.nadia)) ok('A5', `Salma ${sb} · Nadia ${nb} · block ${blkBorder} · text « ${chips.replace(/\s+/g, ' ').slice(0, 50)} »`)
  else bad('A5', 'block colours', `salma=${sb} (want ${rgb(A.colours.salma)}) nadia=${nb} (want ${rgb(A.colours.nadia)})`)
})
await step('B2', async () => {
  const none = page.locator(`[aria-label*="14:00"]`).filter({ hasText: /Amine/ }).first()
  const c = await borderOf(none)
  const label = await none.getAttribute('aria-label')
  if (c === rgb('#6C757D') && !/avec /.test(label ?? '')) ok('B2', `no-dentist RDV painted ${c}`)
  else bad('B2', 'no-dentist colour', `${c} label=« ${label} »`)
})
await step('A6', async () => {
  await page.getByRole('button', { name: /Filtres/ }).first().click()
  await settle(800)
  const pop = await page.locator('[data-slot="popover-content"], [role="dialog"]').last().innerText()
  await shot(page, 'A6-legend')
  const hasPrat = /Praticiens — couleur du rendez-vous/i.test(pop) && /Salma Ben Youssef/.test(pop) && /Nadia Trabelsi/.test(pop)
  const hasSans = /Sans praticien/i.test(pop)
  if (hasPrat && hasSans) ok('A6', `legend: Praticiens + both names + « Sans praticien »`)
  else bad('A6', 'legend', `« ${pop.replace(/\s+/g, ' ').slice(0, 260)} »`)
  await page.keyboard.press('Escape')
})
await step('D1', async () => {
  await page.goto(`${WEB}/appointments?date=${A.day}&view=month&doctorId=all`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label*="avec Nadia Trabelsi"]', { timeout: 60000 })
  const chip = page.locator('[aria-label*="avec Nadia Trabelsi"]').first()
  const html = await chip.evaluate(el => el.outerHTML.slice(0, 600))
  const paints = html.includes(A.colours.nadia) || html.toLowerCase().includes(A.colours.nadia.toLowerCase()) || (await chip.evaluate(el => getComputedStyle(el).backgroundColor + getComputedStyle(el).borderLeftColor)).includes(rgb(A.colours.nadia).slice(4, -1))
  await shot(page, 'D1-month-1440')
  if (paints) ok('D1', 'month chip carries Nadia\'s colour'); else bad('D1', 'month chip colour', html.slice(0, 300))
})
await step('C1', async () => {
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 844 })
    await page.goto(`${WEB}/appointments?date=${A.day}&view=week&doctorId=all`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('main', { timeout: 60000 }); await settle(3000)
    const ov = await mainOverflow(page)
    await shot(page, `C1-week-${w}`)
    const painted = await page.locator('[aria-label*="avec Nadia Trabelsi"]').first().evaluate(el => getComputedStyle(el).borderLeftColor + '|' + getComputedStyle(el).backgroundColor).catch(() => 'absent')
    if (ov <= 1) ok(`C1-${w}`, `main overflow ${ov}; Nadia block ${painted}`); else bad(`C1-${w}`, 'sideways scroll', `overflow ${ov}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
})

// B3 — booking dialog overlapping the cabinet-wide block
await step('B3', async () => {
  await page.goto(`${WEB}/appointments?date=${A.day}&view=week&doctorId=all`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label*="avec Salma Ben Youssef"]', { timeout: 60000 })
  await page.locator('button[data-size="sm"]:has-text("Nouveau")').first().click()
  const dlg = page.getByRole('dialog').last()
  await dlg.waitFor({ timeout: 20000 }); await settle(1500)
  const praticien = await dlg.innerText()
  if (/Salma Ben Youssef/.test(praticien)) ok('D3', 'plain booking pre-picks Salma'); else bad('D3', 'booking pre-pick', praticien.replace(/\s+/g, ' ').slice(0, 200))
  // Move the date/time onto the block (12:00 of the arranged day)
  const date = dlg.locator('input[type="date"]').first()
  if (await date.count()) await date.fill(A.day)
  const time = dlg.getByLabel(/Heure|Début/).first()
  if (await time.count()) { await time.fill('12:15'); await time.press('Tab') }
  await settle(2500)
  const txt = (await dlg.innerText()).replace(/\s+/g, ' ')
  await shot(page, 'B3-overlap')
  const warn = (await dlg.locator('text=/déjà occupé|chevauche|réservé/').allInnerTexts()).join(' | ')
  if (/réservé pour ce praticien/.test(txt)) bad('B3', 'wording says « réservé pour ce praticien » for a cabinet-wide block', txt.slice(0, 300))
  else if (warn) ok('B3', `warning: « ${warn.slice(0, 160)} »`)
  else skip('B3', `no overlap warning surfaced (time field not reached?) — « ${txt.slice(0, 160)} »`)
  await page.keyboard.press('Escape'); await settle(500)
  const confirm = page.getByRole('alertdialog'); if (await confirm.count()) await confirm.getByRole('button', { name: /Quitter|Abandonner|Fermer/ }).first().click().catch(() => {})
})

// A8 + D2 — dashboard day board
await step('A8', async () => {
  await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Au fauteuil', { timeout: 90000 }); await settle(2500)
  const cards = await page.locator('text=/Au fauteuil ·/').allInnerTexts()
  await shot(page, 'A8-dashboard')
  if (cards.length >= 2 && cards.some(c => /Salma/i.test(c)) && cards.some(c => /Nadia/i.test(c))) ok('A8', cards.join(' | '))
  else bad('A8', 'chairs', `found ${cards.length}: ${cards.join(' | ')} — statuses: ${sql(`select "Status" from "Appointments" where "Id" in ('${A.todaySalma}','${A.todayNadia}')`).replace(/\n/g, ',')}`)
})
await step('D2', async () => {
  const sel = page.getByRole('combobox', { name: /Praticien/ }).first()
  if (!(await sel.count())) return skip('D2', 'no Praticien select on the dashboard')
  await sel.click(); await page.getByRole('option', { name: /Nadia Trabelsi/ }).first().click(); await settle(2500)
  const cards = await page.locator('text=/Au fauteuil/').allInnerTexts()
  const err = await page.locator('[role="alert"]').allInnerTexts()
  await shot(page, 'D2-dashboard-nadia')
  if (!cards.some(c => /Salma/i.test(c)) && err.filter(e => e.trim()).length === 0) ok('D2', `filtered: ${cards.join(' | ').slice(0, 120)}`)
  else bad('D2', 'filtered day board', `cards=${cards.join(' | ')} alerts=${err.join(' | ').slice(0, 120)}`)
  await sel.click(); await page.getByRole('option', { name: /Tous/ }).first().click().catch(() => {})
})

// A9 — /factures
await step('A9', async () => {
  await page.goto(`${WEB}/factures`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Total encaissé', { timeout: 60000 }); await settle(2000)
  const sel = page.getByRole('combobox', { name: /Praticien/ }).first()
  await sel.click(); await page.getByRole('option', { name: /Nadia Trabelsi/ }).first().click(); await settle(2500)
  const strip = await page.locator('text=Total encaissé').locator('xpath=ancestor::*[3]').innerText()
  await shot(page, 'A9-factures-nadia')
  if (/hors échéances de devis/.test(strip)) ok('A9', strip.replace(/\s+/g, ' ').slice(0, 160))
  else bad('A9', 'hint', strip.replace(/\s+/g, ' ').slice(0, 200))
})
await step('A11', async () => {
  await page.getByRole('button', { name: /Nouvelle facture/ }).first().click()
  const f = await page.waitForSelector('#invoice-doctor', { timeout: 20000 }).then(() => true).catch(() => false)
  await shot(page, 'A11-note-form'); await page.keyboard.press('Escape'); await settle(600)
  await page.goto(`${WEB}/treatment-plans`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /Nouveau devis/ }).first().click({ timeout: 30000 })
  const d = await page.waitForSelector('#plan-doctor', { timeout: 20000 }).then(() => true).catch(() => false)
  await shot(page, 'A11-devis-form'); await page.keyboard.press('Escape'); await settle(600)
  if (f && d) ok('A11', 'Praticien on the note and devis forms'); else bad('A11', 'Praticien field', `note=${f} devis=${d}`)
})

// A10 — « Planifier » from « Traitements suivis »
await step('A10', async () => {
  await page.goto(`${WEB}/treatment-plans`, { waitUntil: 'domcontentloaded' })
  const search = page.locator('main input[type="search"], main input[placeholder*="Rechercher"]').first()
  await search.waitFor({ timeout: 60000 }); await search.fill(A.patientName); await settle(3000)
  const btn = page.locator(`button[aria-label*="Préparation ${A.stamp}"]:visible`).first()
  await btn.waitFor({ timeout: 60000 })
  await btn.click()
  const dlg = page.getByRole('dialog').last(); await dlg.waitFor({ timeout: 20000 }); await settle(2000)
  const txt = (await dlg.innerText()).replace(/\s+/g, ' ')
  await shot(page, 'A10-planifier')
  if (/Nadia Trabelsi/.test(txt)) ok('A10', 'booking opens on Nadia'); else bad('A10', 'booking dentist', txt.slice(0, 240))
  await page.keyboard.press('Escape'); await settle(500)
})

// A7 / C2 — Paramètres colour picker
await step('A7', async () => {
  await page.goto(`${WEB}/settings`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Couleur d\'agenda', { timeout: 60000 }); await settle(1500)
  const triggers = page.locator('button[aria-labelledby$="-color-label"]')
  const n = await triggers.count()
  // Nadia's trigger: the one whose field id carries her doctor id
  const nadiaTrigger = page.locator(`button[aria-labelledby="clinic-doctor-${NADIA_DOC}-color-label"]`)
  const target = (await nadiaTrigger.count()) ? nadiaTrigger : triggers.nth(1)
  await target.click(); await settle(600)
  const group = page.getByRole('group', { name: /Couleur d'agenda de Nadia/ })
  const salmaSwatch = group.locator('button[aria-label*="prise par Salma"]').first()
  const salmaDisabled = (await salmaSwatch.count()) ? await salmaSwatch.isDisabled() : 'absent'
  const free = group.locator('button:not([disabled]):not([aria-label*="prise par"])')
  const pickedName = await free.nth(2).getAttribute('aria-label')
  await free.nth(2).click()
  const t = await toastText(page, /Couleur|couleur|enregistr/)
  await settle(1500)
  const stored = sql(`select "AgendaColorHex" from "Doctors" where "Id"='${NADIA_DOC}'`)
  await shot(page, 'A7-settings-colour')
  if (n >= 2 && salmaDisabled === true && stored && stored !== A.colours.salma) ok('A7', `${n} colour fields; Salma's swatch disabled; picked « ${pickedName} » → stored ${stored}; toast « ${t.slice(0, 50)} »`)
  else bad('A7', 'colour picker', `fields=${n} salmaDisabled=${salmaDisabled} stored=${stored} toast=« ${t.slice(0, 60)} »`)
  A.nadiaPicked = stored
})
await step('A7b', async () => {
  if (!A.nadiaPicked) return skip('A7b', 'no colour picked')
  await page.goto(`${WEB}/appointments?date=${A.day}&view=week&doctorId=all`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label*="avec Nadia Trabelsi"]', { timeout: 60000 }); await settle(1200)
  const c = await borderOf(page.locator(`[aria-label*="10:00"][aria-label*="avec Nadia Trabelsi"]`).first())
  if (c === rgb(A.nadiaPicked)) ok('A7b', `agenda repainted Nadia ${c}`); else bad('A7b', 'agenda after picking', `${c} want ${rgb(A.nadiaPicked)}`)
})
await step('C2', async () => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto(`${WEB}/settings`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Couleur d\'agenda', { timeout: 60000 }); await settle(1500)
  const trig = page.locator(`button[aria-labelledby="clinic-doctor-${SALMA_DOC}-color-label"]`)
  await trig.scrollIntoViewIfNeeded(); await trig.click(); await settle(700)
  const box = await page.locator('[data-slot="popover-content"]').last().boundingBox()
  await shot(page, 'C2-popover-320')
  if (box && box.x >= 0 && box.x + box.width <= 320) ok('C2', `popover ${Math.round(box.x)}–${Math.round(box.x + box.width)} px`)
  else bad('C2', 'popover off screen', JSON.stringify(box))
  await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1440, height: 900 })
})

// A12 — roster save from a stale page keeps a practitioner added meanwhile
await step('A12', async () => {
  await page.goto(`${WEB}/settings`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Couleur d\'agenda', { timeout: 60000 }); await settle(1500)
  // A colleague adds Z2 in another tab (API, as Salma)
  // Its own API sign-in (next TOTP window) — never the page's /bff/auth/token, which rotates the page's credential.
  await settle((30 - (Math.floor(Date.now() / 1000) % 30) + 1) * 1000)
  const lr = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', totpCode: totp('4YRLT22RBPRP3RRKUKLFQERU4H62BRBO') }) })
  const lj = JSON.parse((await lr.text()) || '{}')
  const token = lj.value?.accessToken ?? lj.accessToken ?? null
  if (!token) return skip('A12', `could not sign in for the side-effect (${lr.status})`)
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const status = await (await fetch(`${API}/clinics/user-status?_t=${Date.now()}`, { headers: H })).json()
  const roster = (status.value?.doctors ?? status.doctors ?? []).filter(d => d.isActive !== false)
  const name = `QA Zed2 ${A.stamp}`
  const add = await fetch(`${API}/clinics/doctors`, { method: 'PUT', headers: H, body: JSON.stringify({ doctors: [...roster, { name, specialty: 'GeneralDentistry', phone: '', email: '' }], retiredDoctorIds: [] }) })
  const z2 = sql(`select "Id" from "Doctors" where "FirstName"||' '||"LastName" like '%Zed2 ${A.stamp}%' or "LastName" like '%${A.stamp}%' order by "CreatedAt" desc limit 1`)
  // The stale page: Praticiens card → Modifier → Salma's phone → Enregistrer les modifications
  const card = page.locator('[data-slot="card"]').filter({ has: page.locator('text=Couleur d\'agenda') }).first()
  await card.getByRole('button', { name: /^Modifier$/ }).first().click(); await settle(800)
  const phone = page.locator(`#clinic-doctor-${SALMA_DOC}-phone`)
  await phone.fill(`+216 71 ${String(A.stamp).padStart(6, '0').slice(0, 3)} ${String(A.stamp).padStart(6, '0').slice(3)}`)
  await page.getByRole('button', { name: /Enregistrer les modifications/ }).first().click()
  const t = await toastText(page, /enregistr|Erreur|Échec/)
  await settle(1500)
  const z2Active = z2 ? sql(`select "IsActive" from "Doctors" where "Id"='${z2}'`) : 'none'
  await shot(page, 'A12-roster-saved')
  if (add.status === 200 && z2Active === 't') ok('A12', `Z2 still active after the stale save (toast « ${t.slice(0, 50)} »)`)
  else bad('A12', 'stale roster save', `add=${add.status} z2=${z2} active=${z2Active} toast=« ${t.slice(0, 80)} »`)
  if (z2) { // clean our own practitioner
    const st2 = await (await fetch(`${API}/clinics/user-status?_t=${Date.now()}`, { headers: H })).json()
    const keep = (st2.value?.doctors ?? st2.doctors ?? []).filter(d => d.isActive !== false && d.id !== z2)
    await fetch(`${API}/clinics/doctors`, { method: 'PUT', headers: H, body: JSON.stringify({ doctors: keep, retiredDoctorIds: [z2] }) })
  }
})

// A4 / B1 / C4 — the fiche's dentist
let ficheId = null
await step('A4', async () => {
  await page.goto(`${WEB}/patients/${PATIENT}?addRecord=1&appointmentId=${A.ficheRdv}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#record-doctor', { timeout: 90000 }); await settle(2500)
  const shown = (await page.locator('#record-doctor').innerText()).trim()
  await pick(page, '#record-doctor', /Salma Ben Youssef/)
  await page.getByRole('dialog').last().getByText('Contrôle / suivi', { exact: true }).first().click(); await settle(800)
  const before = sql(`select coalesce(max("CreatedAt")::text,'1900-01-01') from "DentalRecords" where "PatientId"='${PATIENT}'`)
  await page.getByRole('dialog').last().getByRole('button', { name: /^Enregistrer/ }).last().click()
  const t = await toastText(page, /enregistr|Erreur|Échec|requis/i, 10000)
  await settle(2500)
  const row = sql(`select "Id","DoctorId" from "DentalRecords" where "PatientId"='${PATIENT}' and "CreatedAt" > '${before}' order by "CreatedAt" desc limit 1`)
  const [id, doctor] = row.split('|'); ficheId = id
  await shot(page, 'A4-fiche-saved')
  if (/Nadia/.test(shown) && doctor === SALMA_DOC) ok('A4', `opened on « ${shown} », saved with Salma`)
  else bad('A4', 'fiche dentist', `shown=« ${shown} » row=${row} toast=« ${t.slice(0, 120)} »`)
})
await step('B1', async () => {
  if (!ficheId) return skip('B1', 'A4 saved no fiche')
  await page.goto(`${WEB}/patients/${PATIENT}?editRecord=${ficheId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#record-doctor', { timeout: 90000 }); await settle(2500)
  const shown = (await page.locator('#record-doctor').innerText()).trim()
  await page.getByRole('dialog').last().getByRole('button', { name: /^Enregistrer/ }).last().click()
  const t = await toastText(page, /enregistr|Erreur|Échec/i, 10000); await settle(2000)
  const doctor = sql(`select "DoctorId" from "DentalRecords" where "Id"='${ficheId}'`)
  if (/Salma/.test(shown) && doctor === SALMA_DOC) ok('B1', `re-opened on « ${shown} », re-saved untouched → still Salma (RDV is Nadia's)`)
  else bad('B1', 'fiche re-save', `shown=« ${shown} » doctor=${doctor} toast=« ${t.slice(0, 100)} »`)
})
await step('C4', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${WEB}/patients/${PATIENT}?addRecord=1&appointmentId=${A.nadiaRdv}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#record-doctor', { timeout: 90000 }); await settle(1500)
  await page.locator('#record-doctor').scrollIntoViewIfNeeded()
  const box = await page.locator('#record-doctor').boundingBox()
  await shot(page, 'C4-fiche-390')
  if (box && box.x >= 0 && box.x + box.width <= 390 && box.width > 120) ok('C4', `Praticien ${Math.round(box.width)}px at 390`); else bad('C4', 'field box', JSON.stringify(box))
  await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1440, height: 900 })
})

await step('D4', async () => {
  await page.goto(`${WEB}/salle-attente`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=/Au fauteuil|En salle d.attente/', { timeout: 60000 }); await settle(1500)
  const alerts = (await page.locator('[role="alert"]').allInnerTexts()).filter(x => x.trim())
  await shot(page, 'D4-salle-attente')
  if (alerts.length === 0) ok('D4', 'board renders'); else bad('D4', 'alert on board', alerts.join(' | ').slice(0, 160))
})
await step('D5', async () => {
  await page.goto(`${WEB}/patients/${PATIENT}?tab=appointments`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Amine Trabelsi', { timeout: 90000 }); await settle(2500)
  const alerts = (await page.locator('[role="alert"]').allInnerTexts()).filter(x => x.trim())
  await shot(page, 'D5-patient-rdv')
  if (alerts.length === 0) ok('D5', 'patient RDV tab renders'); else bad('D5', 'alert', alerts.join(' | ').slice(0, 160))
})

// ───────────── one-dentist regression ─────────────
sql(`update "Doctors" set "IsActive"=false where "Id"='${NADIA_DOC}'`)
try {
  await step('O1', async () => {
    await page.goto(`${WEB}/appointments?date=${A.day}&view=week&doctorId=all`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[aria-label*="09:00"]', { timeout: 60000 }); await settle(2000)
    const blockLabel = await page.locator('[aria-label*="09:00"]').first().getAttribute('aria-label')
    const actHex = sql(`select pt."ColorHex" from "Appointments" a join "ProcedureTypes" pt on pt."Id"=a."ProcedureTypeId" where a."Id"='${A.salmaRdv}'`)
    const c = await borderOf(page.locator('[aria-label*="09:00"]').first())
    await page.getByRole('button', { name: /Filtres/ }).first().click(); await settle(700)
    const pop = await page.locator('[data-slot="popover-content"], [role="dialog"]').last().innerText()
    await page.keyboard.press('Escape')
    await shot(page, 'O1-one-dentist-week')
    const legendOk = !/Praticiens — couleur/i.test(pop)
    const colourOk = actHex ? c === rgb(actHex) : c !== rgb(A.colours.salma)
    if (legendOk && colourOk && !/avec /.test(blockLabel ?? '')) ok('O1', `act colour ${c} (act ${actHex || 'none'}); legend has no « Praticiens »`)
    else bad('O1', 'one-dentist agenda', `border=${c} act=${actHex} label=« ${blockLabel} » legend=« ${pop.replace(/\s+/g, ' ').slice(0, 160)} »`)
  })
  await step('O2', async () => {
    await page.goto(`${WEB}/documents/prescription?patientId=${PATIENT}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('text=/ORDONNANCE|Ordonnance/', { timeout: 60000 }); await settle(2500)
    const has = await page.locator('#issuing-doctor').count()
    const txt = await page.locator('main').innerText()
    await shot(page, 'O2-one-dentist-editor')
    if (has === 0 && /Salma Ben Youssef/.test(txt)) ok('O2', 'no « Émis par », paper names Salma'); else bad('O2', 'one-dentist editor', `issuer field=${has} salmaNamed=${/Salma Ben Youssef/.test(txt)}`)
  })
  await step('O3', async () => {
    await page.goto(`${WEB}/settings`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('text=Praticiens', { timeout: 60000 }); await settle(2500)
    const n = await page.locator('text=Couleur d\'agenda').count()
    if (n === 0) ok('O3', 'no colour field at one dentist'); else bad('O3', 'colour field shown', `${n}`)
  })
  await step('O4', async () => {
    await page.goto(`${WEB}/patients/${PATIENT}?addRecord=1&appointmentId=${A.salmaRdv}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('dialog').last().waitFor({ timeout: 90000 }); await settle(3000)
    const n = await page.locator('#record-doctor').count()
    await shot(page, 'O4-one-dentist-fiche')
    if (n === 0) ok('O4', 'no Praticien on the fiche'); else bad('O4', 'Praticien shown at one dentist', `${n}`)
    await page.keyboard.press('Escape')
  })
} finally {
  sql(`update "Doctors" set "IsActive"=true where "Id"='${NADIA_DOC}'`)
}

await browser.close()
writeFileSync(`${QA}/r2-walk-results.json`, JSON.stringify(results, null, 2))
const fails = results.filter(r => r.r === 'fail'), skips = results.filter(r => r.r === 'skip')
console.log(`\n${results.length} rows · ${results.length - fails.length - skips.length} pass · ${fails.length} fail · ${skips.length} skip`)
fails.forEach(f => console.log('FAIL', f.id, f.m))
