// Browser rows of plan.md, one launch. Usage: PW_DIR=<dir holding node_modules/playwright-core> node walk.mjs
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(process.env.PW_DIR, 'package.json'))
const { chromium } = require('playwright-core')

const WEB = process.env.WEB ?? 'http://localhost:3099'
const API = process.env.API ?? 'http://localhost:5099'
const SHOTS = join(HERE, 'shots')
mkdirSync(SHOTS, { recursive: true })

const ADMIN = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', totp: '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO' }
const DOCTOR = { email: 'qa.doctor@ibnkhaldoun.test', password: 'QaAudit2026!y' }
const SECRETARY = { email: 'qa.secretary@ibnkhaldoun.test', password: 'QaAudit2026!y' }

const P = { id: '704a1e3e-72ad-492d-a22b-9133d2cd7bb1', name: 'Youssef Mrad', last: 'Mrad', number: 8, national: '98112003' }
const W = { name: 'Mehdi Bouazizi', number: 6 }
const ACC = { query: 'belhadj-mtsp3hfe', shown: 'Bélhadj-mtsp3hfe' }
const DRAFT = { patient: 'Brouillon-muh0hq750' }
const P_PLAN = '30e91358-8f3a-4848-b299-80031c8dfad6'
const ROLE = 'Assistant(e) / Secrétaire'

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }

function totp(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of secret.replace(/[\s=]/g, '').toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, '0')
  const bytes = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)))
  const counter = Math.floor(Date.now() / 1000 / 30)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0); buf.writeUInt32BE(counter >>> 0, 4)
  const h = crypto.createHmac('sha1', bytes).update(buf).digest()
  const o = h[h.length - 1] & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1000000).toString().padStart(6, '0')
}

async function shot(page, name) {
  try {
    await page.bringToFront()
    await page.mouse.move(2, 2)
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(SHOTS, `${name}.png`), timeout: 15000 })
  } catch (e) { console.log(`     (screenshot ${name} failed: ${e.message.split('\n')[0]})`) }
}

async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', ...opts })
  await ctx.route('**/notifications/pending-reviews**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  return ctx
}

async function signIn(ctx, who) {
  const page = await ctx.newPage()
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' })
  await page.fill('input[type=email]', who.email)
  await page.fill('input[type=password]', who.password)
  await page.locator('button[type=submit]:visible').first().click()
  if (who.totp) {
    await page.waitForSelector('input[inputmode=numeric]', { timeout: 30000 })
    await page.waitForTimeout((30 - (Math.floor(Date.now() / 1000) % 30) + 1) * 1000)
    await page.fill('input[inputmode=numeric]', totp(who.totp))
  }
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 })
  await page.waitForTimeout(1500)
  if (/\/login|\/change-password/.test(page.url())) throw new Error(`sign-in for ${who.email} ended on ${page.url()}`)
  return page
}

async function goto(page, path) {
  await page.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('main', { timeout: 45000 })
}

const popover = (page) => page.locator('[data-slot="popover-content"]:visible').last()

/** Open a PatientPicker by its trigger id and type a query; returns the rows (or the empty/failed text). */
async function pickerSearch(page, triggerId, query) {
  const trigger = page.locator(`#${triggerId}:visible`).first()
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  const pop = popover(page)
  const input = pop.locator('[cmdk-input]')
  await input.waitFor({ timeout: 10000 })
  // The list keeps the previous answer until the new one lands, so wait for THIS term's response.
  const answered = page.waitForResponse((r) => { try { return new URL(r.url()).searchParams.get('searchTerm') === query.trim() } catch { return false } }, { timeout: 15000 }).catch(() => null)
  await input.fill(query)
  await answered
  await page.waitForTimeout(300)
  await page.waitForFunction(
    (q) => {
      const pops = [...document.querySelectorAll('[data-slot="popover-content"]')]
      const p = pops[pops.length - 1]
      if (!p) return false
      const input = p.querySelector('[cmdk-input]')
      if (!input || input.value !== q) return false
      const t = p.innerText
      return p.querySelectorAll('[cmdk-item]').length > 0 || /Aucun patient pour|Réessayer/.test(t)
    },
    query,
    { timeout: 15000 },
  )
  return readPicker(page)
}

async function readPicker(page) {
  return popover(page).evaluate((p) => ({
    text: p.innerText,
    rows: [...p.querySelectorAll('[cmdk-item]')].map((e) => ({ id: e.getAttribute('data-value'), text: e.innerText.replace(/\s+/g, ' ').trim(), h: e.getBoundingClientRect().height })),
  }))
}

async function closeOverlays(page) {
  for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(150) }
}

async function openBookingDialog(page) {
  await goto(page, '/appointments?newAppointment=1')
  await page.locator('[role="dialog"] #patient:visible').first().waitFor({ timeout: 30000 })
}

async function ensureBooking(page) {
  if (!(await page.locator('[role="dialog"] #patient:visible').count())) await openBookingDialog(page)
}

async function overflow(page) {
  return page.evaluate(() => {
    const m = document.querySelector('main')
    return { main: m ? m.scrollWidth - m.clientWidth : null, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth }
  })
}

const S = []
const scenario = (id, page, run) => S.push({ id, page, run })

// ─────────────────────────── admin context (1440) ───────────────────────────

scenario('A1', 'admin', async (page) => {
  await openBookingDialog(page)
  const ph = await page.locator('[role="dialog"] #patient').first().innerText()
  await page.locator('[role="dialog"] #patient').first().click()
  const placeholder = await popover(page).locator('[cmdk-input]').getAttribute('placeholder')
  const r = await pickerSearch(page, 'patient', P.national)
  const row = r.rows.find((x) => x.id === P.id)
  console.log(`     trigger « ${ph} » · placeholder « ${placeholder} » · ${r.rows.length} rows · P row « ${row?.text} »`)
  await shot(page, 'A1-rdv-phone')
  if (placeholder !== 'Nom, téléphone ou N°') bad('A1', 'picker placeholder', placeholder)
  if (row && /N°\s?8/.test(row.text) && /98\s?112\s?003|98112003/.test(row.text.replace(/ | /g, ' '))) ok('A1', `P found by phone, row « ${row.text} »`)
  else bad('A1', 'P not found by phone with N° · phone detail', JSON.stringify(r.rows.slice(0, 3)))
})

scenario('A2', 'admin', async (page) => {
  await ensureBooking(page)
  const r = await pickerSearch(page, 'patient', `N° ${P.number}`)
  console.log(`     rows: ${r.rows.map((x) => x.text).slice(0, 3).join(' | ')}`)
  if (r.rows[0]?.id !== P.id) return bad('A2', 'P not first for « N° 8 »', r.rows[0]?.text)
  await popover(page).locator(`[cmdk-item][data-value="${P.id}"]`).click()
  await page.waitForTimeout(400)
  const trig = await page.locator('[role="dialog"] #patient').first().innerText()
  await shot(page, 'A2-rdv-picked')
  if (trig.includes(P.name)) ok('A2', `P first for « N° 8 », trigger reads « ${trig.trim()} »`)
  else bad('A2', 'trigger does not read P after pick', trig)
})

scenario('B2', 'admin', async (page) => {
  await openBookingDialog(page)
  const reqs = []
  const onReq = (req) => { if (/\/api\/patients\?/.test(req.url()) && /searchTerm=/.test(req.url())) reqs.push(req.url()) }
  page.on('request', onReq)
  await page.locator('[role="dialog"] #patient').first().click()
  const input = popover(page).locator('[cmdk-input]')
  await input.fill('a')
  await page.waitForTimeout(900)
  const rowsA = await popover(page).locator('[cmdk-item]').count()
  const afterA = reqs.length
  await input.fill('7')
  await page.waitForTimeout(1200)
  page.off('request', onReq)
  console.log(`     « a » → ${afterA} requests, ${rowsA} rows · « 7 » → ${reqs.length - afterA} requests`)
  if (afterA === 0 && rowsA === 0 && reqs.length - afterA >= 1) ok('B2', '« a » sends nothing and lists nothing; « 7 » sends a search')
  else bad('B2', 'one-letter / one-digit gating wrong', `a:${afterA} req ${rowsA} rows, 7:${reqs.length - afterA} req`)
})

scenario('B3', 'admin', async (page) => {
  await ensureBooking(page)
  const r = await pickerSearch(page, 'patient', 'zzqxw')
  console.log(`     text « ${r.text.replace(/\s+/g, ' ').trim()} »`)
  await shot(page, 'B3-empty')
  if (/Aucun patient pour «\s?zzqxw\s?»\./.test(r.text.replace(/[  ]/g, ' '))) ok('B3', 'empty state names the query')
  else bad('B3', 'empty state wording', r.text)
})

scenario('B9', 'admin', async (page) => {
  await openBookingDialog(page)
  await pickerSearch(page, 'patient', 'zzqxw')
  const slow = (url) => url.searchParams.get('searchTerm') === P.last
  const hold = async (route) => { await new Promise((res) => setTimeout(res, 2500)); await route.continue().catch(() => {}) }
  await page.route(slow, hold)
  await popover(page).locator('[cmdk-input]').fill(P.last)
  await page.waitForTimeout(800)
  const during = (await readPicker(page)).text.replace(/\s+/g, ' ').trim()
  await shot(page, 'B9-while-searching')
  await page.waitForTimeout(2600)
  await page.unroute(slow, hold)
  const after = await readPicker(page)
  console.log(`     800 ms after typing « ${P.last} » (answer held 2.5 s): « ${during} » · then ${after.rows.length} rows`)
  if (/Aucun patient pour «\s?Mrad/.test(during.replace(/[\u202f\u00a0]/g, ' '))) bad('B9', `while « ${P.last} » is still being searched, the list says « Aucun patient pour « ${P.last} » »`, during)
  else ok('B9', 'no « Aucun patient » claimed for a term still being searched')
  await closeOverlays(page)
})

scenario('C3', 'admin', async (page) => {
  await ensureBooking(page)
  const r = await pickerSearch(page, 'patient', ACC.query)
  const row = r.rows.find((x) => x.text.includes(ACC.shown))
  console.log(`     ${r.rows.length} rows · « ${row?.text} »`)
  if (row) ok('C3', `accented name found without its accent: « ${row.text} »`)
  else bad('C3', 'accented patient not found', JSON.stringify(r.rows.slice(0, 3)))
})

scenario('B1', 'admin', async (page) => {
  await openBookingDialog(page)
  const pattern = (url) => /\/api\/patients\?/.test(url.href) && /searchTerm=/.test(url.href)
  const abort = (route) => route.abort()
  await page.route(pattern, abort)
  await page.locator('[role="dialog"] #patient').first().click()
  await popover(page).locator('[cmdk-input]').fill(P.last)
  await page.waitForFunction(() => /Réessayer|Aucun patient/.test([...document.querySelectorAll('[data-slot="popover-content"]')].pop()?.innerText ?? ''), null, { timeout: 15000 }).catch(() => {})
  const failed = await readPicker(page)
  await shot(page, 'B1-failed')
  await page.unroute(pattern, abort)
  const hasRetry = /Réessayer/.test(failed.text)
  const saysEmpty = /Aucun patient/.test(failed.text)
  console.log(`     failed text « ${failed.text.replace(/\s+/g, ' ').trim()} »`)
  if (!hasRetry || saysEmpty) return bad('B1', 'failed search not shown as retryable failure', failed.text)
  await popover(page).getByRole('button', { name: /Réessayer/ }).click()
  await page.waitForFunction((id) => !![...document.querySelectorAll('[data-slot="popover-content"]')].pop()?.querySelector(`[cmdk-item][data-value="${id}"]`), P.id, { timeout: 15000 }).catch(() => {})
  const after = await readPicker(page)
  if (after.rows.some((x) => x.id === P.id)) ok('B1', '« Réessayer » shown on failure (no « Aucun patient »), retry lists P')
  else bad('B1', 'retry did not list P', after.text)
})

scenario('C5', 'admin', async (page) => {
  await page.setViewportSize({ width: 1536, height: 730 })
  await openBookingDialog(page)
  const r = await pickerSearch(page, 'patient', '12')
  const geo = await page.evaluate(() => {
    const p = [...document.querySelectorAll('[data-slot="popover-content"]')].pop()
    const list = p?.querySelector('[cmdk-list]')
    const b = p.getBoundingClientRect()
    return { top: b.top, bottom: b.bottom, vh: innerHeight, listScroll: list ? list.scrollHeight - list.clientHeight : null, listOverflow: list ? getComputedStyle(list).overflowY : null }
  })
  await shot(page, 'C5-1536x730-popover')
  await closeOverlays(page)
  await page.waitForTimeout(300)
  await openBookingDialog(page)
  const footer = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]')
    const btns = [...d.querySelectorAll('button')].filter((b) => /Créer|Enregistrer|Annuler/.test(b.innerText))
    const sc = [...d.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY))
    return { buttons: btns.map((b) => b.innerText.trim()), scroller: !!sc || d.scrollHeight <= d.clientHeight + 4 }
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log(`     ${r.rows.length} rows · popover ${Math.round(geo.top)}→${Math.round(geo.bottom)} of ${geo.vh} · list scroll ${geo.listScroll} (${geo.listOverflow}) · footer ${JSON.stringify(footer)}`)
  const fits = geo.top >= 0 && geo.bottom <= geo.vh + 1
  if (r.rows.length >= 8 && fits && (geo.listScroll === 0 || /auto|scroll/.test(geo.listOverflow)) && footer.buttons.length && footer.scroller) ok('C5', `8+ rows fit on screen at 1536×730, list scrolls inside, footer reachable`)
  else bad('C5', 'popover/footer at 1536×730', JSON.stringify({ rows: r.rows.length, geo, footer }))
})

scenario('A3', 'admin', async (page) => {
  await goto(page, '/factures')
  await page.locator('button:visible', { hasText: 'Nouvelle facture' }).first().click()
  await page.locator('[role="dialog"] #patient').first().waitFor({ timeout: 15000 })
  const r = await pickerSearch(page, 'patient', String(P.number))
  const row = r.rows.find((x) => x.id === P.id)
  console.log(`     ${r.rows.length} rows, first « ${r.rows[0]?.text} »`)
  await shot(page, 'A3-facture-picker')
  if (row && r.rows[0].id === P.id && /N°\s?8/.test(row.text)) ok('A3', `facture picker: « 8 » → P first « ${row.text} »`)
  else bad('A3', 'facture picker did not list P first for « 8 »', JSON.stringify(r.rows.slice(0, 3)))
  await closeOverlays(page)
})

scenario('A10', 'admin', async (page) => {
  await goto(page, '/factures')
  const box = page.locator('main input[placeholder*="N° de facture"]:visible').first()
  await box.waitFor({ timeout: 15000 })
  await page.locator('main table tbody tr:visible').first().waitFor({ timeout: 20000 }).catch(() => {})
  const placeholder = await box.getAttribute('placeholder')
  await box.fill(`N° ${P.number}`)
  await page.waitForTimeout(1500)
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 15000 }).catch(() => {})
  const rows = await page.locator('main table tbody tr:visible').allInnerTexts()
  console.log(`     placeholder « ${placeholder} » · value « ${await box.inputValue()} » · ${rows.length} rows: ${rows.slice(0, 3).map((t) => t.replace(/\s+/g, ' ').slice(0, 60)).join(' | ')}`)
  await shot(page, 'A10-factures-search')
  const allP = rows.length > 0 && rows.every((t) => t.includes(P.last))
  if (placeholder === 'N° de facture, nom, téléphone ou N° du patient…' && allP) ok('A10', `${rows.length} invoice rows, all P's`)
  else bad('A10', 'factures list search by N°', JSON.stringify({ placeholder, rows: rows.length, allP }))
})

scenario('B4', 'admin', async (page) => {
  const box = page.locator('main input[placeholder*="N° de facture"]:visible').first()
  await box.fill(DRAFT.patient)
  await page.waitForTimeout(1500)
  const trigger = page.locator('main button[aria-label="Actions pour le brouillon"]:visible').first()
  await trigger.waitFor({ timeout: 15000 })
  await trigger.click()
  await page.getByRole('menuitem', { name: 'Modifier' }).click()
  await page.locator('[role="dialog"] #patient').first().waitFor({ timeout: 15000 })
  await page.waitForTimeout(800)
  const trig = await page.locator('[role="dialog"] #patient').first().innerText()
  await shot(page, 'B4-facture-edit')
  console.log(`     trigger « ${trig.trim()} »`)
  if (trig.includes(DRAFT.patient)) ok('B4', `edit form names the invoice's patient « ${trig.trim()} »`)
  else bad('B4', 'edit form trigger', trig)
  await closeOverlays(page)
})

scenario('A4', 'admin', async (page) => {
  await goto(page, '/treatment-plans')
  await page.locator('button:visible', { hasText: 'Nouveau devis' }).first().click()
  await page.locator('[role="dialog"] #patient').first().waitFor({ timeout: 15000 })
  const r = await pickerSearch(page, 'patient', `${P.last} Youssef`)
  const row = r.rows.find((x) => x.id === P.id)
  await shot(page, 'A4-devis-picker')
  if (row) ok('A4', `devis picker: « Mrad Youssef » → « ${row.text} »`)
  else bad('A4', 'devis picker reversed-name search', JSON.stringify(r.rows.slice(0, 3)))
  await closeOverlays(page)
})

scenario('D4', 'admin', async (page) => {
  await goto(page, '/treatment-plans')
  const box = page.locator('main input[placeholder*="N° de devis"]:visible').first()
  await box.waitFor({ timeout: 15000 })
  await page.waitForTimeout(1500)
  const placeholder = await box.getAttribute('placeholder')
  await box.fill(`N° ${P.number}`)
  await page.waitForTimeout(2000)
  const rows = await page.locator('main table tbody tr:visible').allInnerTexts()
  console.log(`     placeholder « ${placeholder} » · value « ${await box.inputValue()} » · ${rows.length} rows: ${rows.map((t) => t.replace(/\s+/g, ' ').slice(0, 50)).slice(0, 4).join(' | ')}`)
  await shot(page, 'D4-treatment-plans-search')
  const devisRows = rows.filter((t) => /20\d\d-\d{4}/.test(t))
  if (placeholder === 'N° de devis, nom, téléphone ou N° du patient…' && devisRows.length > 0 && devisRows.every((t) => t.includes(P.last))) ok('D4', `${devisRows.length} rows across both sections, all P's (group headers ignored)`)
  else bad('D4', 'treatment-plans search by N°', JSON.stringify({ placeholder, rows }))
})

scenario('A5', 'admin', async (page) => {
  await goto(page, '/lab-orders')
  await page.locator('button:visible', { hasText: 'Nouveau bon' }).first().click()
  await page.locator('[role="dialog"] #patient').first().waitFor({ timeout: 15000 })
  const r = await pickerSearch(page, 'patient', P.national)
  const row = r.rows.find((x) => x.id === P.id)
  await shot(page, 'A5-lab-picker')
  if (row) ok('A5', `bon de prothèse picker: phone → « ${row.text} »`)
  else bad('A5', 'lab picker phone search', JSON.stringify(r.rows.slice(0, 3)))
  await closeOverlays(page)
})

scenario('A6', 'admin', async (page) => {
  await goto(page, '/waiting-list')
  await page.locator('button:visible', { hasText: 'Ajouter à la liste' }).first().click()
  await page.locator('[role="dialog"] #patient').first().waitFor({ timeout: 15000 })
  const r = await pickerSearch(page, 'patient', `N° ${P.number}`)
  await shot(page, 'A6-waiting-picker')
  if (r.rows[0]?.id === P.id) ok('A6', `liste d'attente picker: « N° 8 » → P first « ${r.rows[0].text} »`)
  else bad('A6', 'waiting-list picker N° search', JSON.stringify(r.rows.slice(0, 3)))
  await closeOverlays(page)
})

scenario('B7', 'admin', async (page) => {
  await goto(page, '/waiting-list')
  const edit = page.locator(`button[aria-label="Modifier l'entrée de ${W.name}"]:visible`).first()
  await edit.waitFor({ timeout: 20000 })
  await edit.click()
  const trig = page.locator('[role="dialog"] #patient').first()
  await trig.waitFor({ timeout: 15000 })
  const text = await trig.innerText()
  const disabled = await trig.isDisabled()
  await shot(page, 'B7-waiting-edit')
  console.log(`     trigger « ${text.trim()} » disabled=${disabled}`)
  if (disabled && text.includes(W.name)) ok('B7', 'edit form: picker disabled, names the entry\'s patient')
  else bad('B7', 'waiting-list edit picker', JSON.stringify({ text, disabled }))
  await closeOverlays(page)
})

scenario('A7', 'admin', async (page) => {
  await goto(page, '/documents/prescription')
  const trig = page.locator('#document-patient:visible').first()
  await trig.waitFor({ timeout: 30000 })
  const r = await pickerSearch(page, 'document-patient', P.national)
  if (!r.rows.some((x) => x.id === P.id)) return bad('A7', 'document picker phone search', JSON.stringify(r.rows.slice(0, 3)))
  await popover(page).locator(`[cmdk-item][data-value="${P.id}"]`).click()
  await page.waitForTimeout(1500)
  const triggerText = await trig.innerText()
  const carried = await page.evaluate((last) => {
    const inputs = [...document.querySelectorAll('main input, main textarea')].filter((i) => i.value.includes(last)).map((i) => i.id || i.name || i.placeholder)
    const outside = [...document.querySelectorAll('main *')].filter((e) => e.children.length === 0 && e.textContent.includes(last) && !e.closest('#document-patient')).length
    return { inputs, outside }
  }, P.last)
  await shot(page, 'A7-document-picked')
  console.log(`     trigger « ${triggerText.trim()} » · carried ${JSON.stringify(carried)}`)
  if (triggerText.includes(P.name) && (carried.inputs.length || carried.outside)) ok('A7', 'document editor: picked by phone, name carried into the document')
  else bad('A7', 'document editor pick', JSON.stringify({ triggerText, carried }))
})

scenario('B6', 'admin', async (page) => {
  await goto(page, `/documents/prescription?patientId=${P.id}`)
  const trig = page.locator('#document-patient:visible').first()
  await trig.waitFor({ timeout: 30000 })
  await page.waitForFunction((n) => document.querySelector('#document-patient')?.innerText.includes(n), P.name, { timeout: 15000 }).catch(() => {})
  const text = await trig.innerText()
  const alerts = await page.locator('main [role="alert"]:visible').allInnerTexts()
  await shot(page, 'B6-document-deeplink')
  console.log(`     trigger « ${text.trim()} » · alerts ${JSON.stringify(alerts)}`)
  if (text.includes(P.name) && !alerts.some((a) => /Réessayer|abouti|charger/.test(a))) ok('B6', 'deep-linked patient named on the trigger, no failure notice')
  else bad('B6', 'document deep link', JSON.stringify({ text, alerts }))
})

scenario('B5', 'admin', async (page) => {
  await goto(page, `/appointments?patientId=${P.id}`)
  const trig = page.locator('[role="dialog"] #patient').first()
  await trig.waitFor({ timeout: 30000 })
  await page.waitForFunction((n) => document.querySelector('[role="dialog"] #patient')?.innerText.includes(n), P.name, { timeout: 15000 }).catch(() => {})
  const text = await trig.innerText()
  await shot(page, 'B5-rdv-deeplink')
  console.log(`     trigger « ${text.trim()} »`)
  if (text.includes(P.name)) ok('B5', 'RDV deep link presets P by name')
  else bad('B5', 'RDV deep link trigger', text)
  await closeOverlays(page)
})

scenario('D1', 'admin', async (page) => {
  await goto(page, '/patients')
  const box = page.locator('main input[aria-label="Rechercher un patient"]:visible').first()
  await box.waitFor({ timeout: 20000 })
  await page.locator('main table tbody tr:visible').first().waitFor({ timeout: 20000 }).catch(() => {})
  const placeholder = await box.getAttribute('placeholder')
  const read = async () => { await page.waitForTimeout(1800); return page.locator('main table tbody tr:visible').allInnerTexts() }
  await box.fill(P.national)
  const byPhone = await read()
  await box.fill(`N° ${P.number}`)
  const byNo = await read()
  await shot(page, 'D1-patients-search')
  console.log(`     placeholder « ${placeholder} » · phone → ${byPhone.length} rows (${byPhone[0]?.replace(/\s+/g, ' ').slice(0, 40)}) · N° → first « ${byNo[0]?.replace(/\s+/g, ' ').slice(0, 40)} »`)
  if (placeholder === 'Nom, téléphone ou N°' && byPhone.some((t) => t.includes(P.last)) && byNo[0]?.includes(P.last)) ok('D1', '/patients finds P by phone and by N° (first)')
  else bad('D1', '/patients search', JSON.stringify({ placeholder, byPhone: byPhone.length, byNo0: byNo[0] }))
})

scenario('D2', 'admin', async (page) => {
  await goto(page, '/fichiers')
  const box = page.locator('main input[aria-label="Rechercher un patient dans les fichiers"]:visible').first()
  await box.waitFor({ timeout: 20000 })
  await page.waitForTimeout(1500)
  await box.fill(P.last)
  await page.waitForTimeout(2000)
  const text = await page.locator('main').innerText()
  await shot(page, 'D2-fichiers-search')
  if (text.includes(P.name) || text.includes(`${P.last} Youssef`)) ok('D2', '/fichiers finds P by name')
  else bad('D2', '/fichiers search', text.slice(0, 300))
})

scenario('D6', 'admin', async (page) => {
  await goto(page, '/patients')
  const box = page.locator('header input[aria-label="Rechercher un patient"]:visible, input[aria-controls="patient-search-results"]:visible').first()
  await box.waitFor({ timeout: 15000 })
  await box.click()
  await box.fill(String(P.number))
  await page.waitForFunction(() => document.querySelectorAll('#patient-search-results [role="option"]').length > 0 || /Aucun patient/.test(document.querySelector('#patient-search-results')?.innerText ?? ''), null, { timeout: 15000 })
  const opts = await page.locator('#patient-search-results [role="option"]').allInnerTexts()
  await shot(page, 'D6-header-search')
  console.log(`     first « ${opts[0]?.replace(/\s+/g, ' ')} » of ${opts.length}`)
  if (opts[0]?.includes(P.name) && /N°\s?8/.test(opts[0])) ok('D6', 'header search: « 8 » → P first with N° · phone')
  else bad('D6', 'header search', JSON.stringify(opts.slice(0, 3)))
  await box.fill('')
  await page.keyboard.press('Escape')
})

scenario('D7', 'admin', async (page) => {
  await goto(page, '/salle-attente')
  const box = page.locator('main input[placeholder="Qui arrive ? Nom, téléphone ou N°"]:visible').first()
  await box.waitFor({ timeout: 20000 })
  await page.waitForTimeout(1200)
  await box.fill(P.national)
  await page.waitForTimeout(2000)
  const region = page.locator('main [role="region"][aria-label="Résultats"]').first()
  const text = (await region.count()) ? await region.innerText() : ''
  await shot(page, 'D7-qui-arrive')
  console.log(`     « ${text.replace(/\s+/g, ' ').slice(0, 160)} »`)
  if (text.includes(P.last) && (/N°\s?8/.test(text) || /98\s?112\s?003/.test(text.replace(/[  ]/g, ' ')))) ok('D7', '« Qui arrive ? » finds P by phone with N° / phone')
  else bad('D7', '« Qui arrive ? » search', text.slice(0, 300))
  await box.fill('')
})

/** Type an empty term, then hold the « Mrad » answer 2.5 s and read the box 800 ms in: no « Aucun patient » may name a pending term. */
async function staleEmptyProbe(page, id, box, readText) {
  const empty = page.waitForResponse((r) => { try { return new URL(r.url()).searchParams.get('searchTerm') === 'zzqxw' } catch { return false } }, { timeout: 15000 }).catch(() => null)
  await box.fill('zzqxw')
  await empty
  await page.waitForTimeout(500)
  const slow = (url) => url.searchParams.get('searchTerm') === P.last
  const hold = async (route) => { await new Promise((res) => setTimeout(res, 2500)); await route.continue().catch(() => {}) }
  await page.route(slow, hold)
  await box.fill(P.last)
  await page.waitForTimeout(800)
  const during = (await readText()).replace(/\s+/g, ' ').replace(/[\u202f\u00a0]/g, ' ').trim()
  await shot(page, `${id}-while-searching`)
  await page.waitForTimeout(2600)
  await page.unroute(slow, hold)
  const after = (await readText()).replace(/\s+/g, ' ').trim()
  console.log(`     800 ms after « ${P.last} » (held): « ${during.slice(0, 120)} » · then « ${after.slice(0, 120)} »`)
  if (/Aucun patient/.test(during)) bad(id, `« Aucun patient » shown while « ${P.last} » is still being searched`, during)
  else if (!after.includes(P.last)) bad(id, `P never listed once « ${P.last} » answered`, after)
  else ok(id, 'no « Aucun patient » for a pending term, and P listed once it answered')
  await box.fill('')
}

scenario('B10', 'admin', async (page) => {
  await goto(page, '/patients')
  const box = page.locator('input[aria-controls="patient-search-results"]:visible').first()
  await box.waitFor({ timeout: 15000 })
  await box.click()
  await staleEmptyProbe(page, 'B10', box, async () => (await page.locator('#patient-search-results').count()) ? page.locator('#patient-search-results').innerText() : '')
  await page.keyboard.press('Escape')
})

scenario('B11', 'admin', async (page) => {
  await goto(page, '/salle-attente')
  const box = page.locator('main input[placeholder="Qui arrive ? Nom, téléphone ou N°"]:visible').first()
  await box.waitFor({ timeout: 20000 })
  await page.waitForTimeout(1200)
  const region = page.locator('main [role="region"][aria-label="Résultats"]').first()
  await staleEmptyProbe(page, 'B11', box, async () => (await region.count()) ? region.innerText() : '')
})

scenario('D8', 'admin', async (page) => {
  await goto(page, '/patients')
  const launcher = page.locator('button[aria-label^="Messages"]:visible').first()
  if (!(await launcher.count())) return skip('D8', 'no « Messages » launcher on screen')
  await launcher.click()
  const list = page.locator('ul[aria-label="Conversations"]')
  await list.waitFor({ timeout: 15000 }).catch(() => {})
  const conv = list.locator('button:visible').first()
  if (!(await conv.count())) { await shot(page, 'D8-no-conversation'); await closeOverlays(page); return skip('D8', 'no conversation in the panel to open a composer on') }
  await conv.click()
  await page.locator('button[aria-label="Joindre un patient"]:visible').first().click()
  const input = page.locator('[role="group"] input:visible').last()
  await input.waitFor({ timeout: 10000 })
  const placeholder = await input.getAttribute('placeholder')
  await input.fill(`N° ${P.number}`)
  await page.waitForTimeout(1800)
  const found = page.locator('ul[aria-label="Patients trouvés"]')
  const text = (await found.count()) ? await found.innerText() : ''
  await shot(page, 'D8-chat-link-patient')
  console.log(`     placeholder « ${placeholder} » · « ${text.replace(/\s+/g, ' ').slice(0, 120)} »`)
  if (text.includes(P.name) && /N°\s?8/.test(text)) ok('D8', 'staff chat « Joindre un patient » finds P by N° with detail')
  else bad('D8', 'staff chat patient link search', JSON.stringify({ placeholder, text }))
  const close = page.locator('button[aria-label="Fermer la recherche de patient"]:visible').first()
  if (await close.count()) await close.click()
  const closePanel = page.locator('button[aria-label="Fermer les messages"]:visible').first()
  if (await closePanel.count()) await closePanel.click()
})

scenario('D9', 'admin', async (page) => {
  await goto(page, `/treatment-plans/${P_PLAN}`)
  const menu = page.locator('button[aria-label="Autres actions sur ce traitement"]:visible').first()
  await menu.waitFor({ timeout: 30000 })
  await menu.click()
  await page.getByRole('menuitem', { name: /Changer de patient/ }).click()
  const input = page.locator('#plan-reassign-search')
  await input.waitFor({ timeout: 10000 })
  await input.fill(`N° ${W.number}`)
  await page.waitForTimeout(1800)
  const text = await page.locator('[role="dialog"]').last().innerText()
  await shot(page, 'D9-changer-de-patient')
  const line = text.split('\n').filter((l) => l.includes(W.name) || /N°\s?6/.test(l)).join(' | ')
  console.log(`     « ${line} »`)
  if (text.includes(W.name) && /N°\s?6/.test(text)) ok('D9', '« Changer de patient » finds W by N° with detail')
  else bad('D9', '« Changer de patient » search', text.slice(0, 300))
  await closeOverlays(page)
})

scenario('A11', 'admin', async (page) => {
  await goto(page, '/users')
  await page.waitForFunction(() => /@/.test(document.querySelector('main')?.innerText ?? ''), null, { timeout: 30000 })
  const labels = await page.evaluate((role) => {
    const leaves = [...document.querySelectorAll('main *')].filter((e) => e.children.length === 0 && e.offsetParent)
    return {
      full: leaves.filter((e) => e.textContent.trim() === role).map((e) => ({ tag: e.tagName, truncated: e.scrollWidth > e.clientWidth + 1, w: e.clientWidth, sw: e.scrollWidth })),
      bare: leaves.filter((e) => e.textContent.trim() === 'Secrétaire').length,
    }
  }, ROLE)
  await shot(page, 'A11-users-1440')
  const create = page.locator('main button:visible', { hasText: /Créer un compte|Inviter un collègue/ }).first()
  let options = []
  if (await create.count()) {
    await create.click()
    const sel = page.locator('#create-user-role')
    await sel.waitFor({ timeout: 10000 })
    await sel.click()
    options = await page.locator('[role="option"]:visible').allInnerTexts()
    await shot(page, 'A11-create-role-select')
    await closeOverlays(page)
  }
  console.log(`     table labels ${JSON.stringify(labels)} · create options ${JSON.stringify(options)}`)
  if (labels.full.length && labels.bare === 0 && options.some((o) => o.trim() === ROLE)) ok('A11', `« ${ROLE} » in the list and in « Rôle » options; no bare « Secrétaire »`)
  else bad('A11', 'role label on /users', JSON.stringify({ labels, options }))
  const truncated = labels.full.filter((x) => x.truncated)
  if (truncated.length) bad('A11-width', `role label truncated at 1440 in ${truncated.length} place(s)`, JSON.stringify(truncated))
})

scenario('D10', 'admin', async (page) => {
  for (const width of [320, 820]) {
    await page.setViewportSize({ width, height: 800 })
    await goto(page, '/users')
    await page.waitForFunction(() => /@/.test(document.querySelector('main')?.innerText ?? ''), null, { timeout: 30000 })
    await page.waitForTimeout(800)
    const o = await overflow(page)
    const labels = await page.evaluate((role) => [...document.querySelectorAll('main *')]
      .filter((e) => e.children.length === 0 && e.offsetParent && e.textContent.trim() === role)
      .map((e) => { const r = e.getBoundingClientRect(); const t = e.closest('[data-slot="select-trigger"]'); return { truncated: e.scrollWidth > e.clientWidth + 1, clipped: t ? t.scrollHeight > t.clientHeight + 1 : false, right: Math.round(r.right), w: Math.round(r.width), h: t ? Math.round(t.getBoundingClientRect().height) : null } }), ROLE)
    await shot(page, `D10-users-${width}`)
    await page.evaluate((role) => [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && e.offsetParent && e.textContent.trim() === role)?.scrollIntoView({ block: 'center' }), ROLE)
    await page.waitForTimeout(300)
    await shot(page, `D10-users-${width}-role`)
    console.log(`     ${width}px: overflow ${JSON.stringify(o)} · labels ${JSON.stringify(labels)}`)
    if (o.main > 0 || o.doc > 0) bad('D10', `/users scrolls sideways at ${width}`, JSON.stringify(o))
    else if (!labels.length) bad('D10', `no « ${ROLE} » visible at ${width}`)
    else if (labels.some((l) => l.truncated || l.clipped || l.right > width)) bad('D10', `role label cut at ${width}`, JSON.stringify(labels))
    else ok('D10', `/users at ${width}: no sideways scroll, role label whole (${labels.length})`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
})

scenario('C1', 'admin', async (page) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await openBookingDialog(page)
  const r = await pickerSearch(page, 'patient', P.name)
  const geo = await page.evaluate(() => {
    const p = [...document.querySelectorAll('[data-slot="popover-content"]')].pop()
    const d = document.querySelector('[role="dialog"]')
    const items = [...p.querySelectorAll('[cmdk-item]')].map((e) => { const b = e.getBoundingClientRect(); return { right: Math.round(b.right), sw: e.scrollWidth - e.clientWidth } })
    const m = document.querySelector('main')
    return { pop: { right: Math.round(p.getBoundingClientRect().right), sw: p.scrollWidth - p.clientWidth }, dialog: d ? d.scrollWidth - d.clientWidth : null, main: m ? m.scrollWidth - m.clientWidth : null, items }
  })
  await shot(page, 'C1-320-picker')
  await closeOverlays(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log(`     ${r.rows.length} rows · ${JSON.stringify({ pop: geo.pop, dialog: geo.dialog, main: geo.main, items: geo.items.slice(0, 3) })}`)
  if (r.rows.length && geo.pop.right <= 320 && geo.pop.sw <= 0 && geo.dialog <= 0 && geo.main <= 0 && geo.items.every((i) => i.right <= 320 && i.sw <= 0)) ok('C1', 'picker rows wrap inside the popover at 320; no sideways scroll')
  else bad('C1', 'overflow at 320', JSON.stringify(geo))
})

// ─────────────────────────── doctor context (390, touch) ───────────────────────────

scenario('C2', 'touch', async (page) => {
  await openBookingDialog(page)
  const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches)
  const r = await pickerSearch(page, 'patient', 'Mrad')
  await shot(page, 'C2-390-coarse-picker')
  const heights = r.rows.map((x) => Math.round(x.h))
  console.log(`     coarse=${coarse} · ${r.rows.length} rows · heights ${heights.join(',')}`)
  if (!coarse) skip('C2', 'context did not report pointer: coarse')
  else if (r.rows.length && heights.every((h) => h >= 44)) ok('C2', `every result row ≥ 44 px on a coarse pointer (${Math.min(...heights)} min)`)
  else bad('C2', 'result rows under 44 px on coarse pointer', heights.join(','))
})

// ─────────────────────────── secretary context ───────────────────────────

scenario('D11', 'secretary', async (page) => {
  await goto(page, '/appointments')
  await page.waitForTimeout(1500)
  const foot = await page.evaluate((role) => [...document.querySelectorAll('aside *, nav *, [data-slot="sidebar"] *')]
    .filter((e) => e.children.length === 0 && e.offsetParent && e.textContent.trim() === role)
    .map((e) => ({ truncated: e.scrollWidth > e.clientWidth + 1, w: e.clientWidth, sw: e.scrollWidth })), ROLE)
  await shot(page, 'D11-secretary-rail')
  console.log(`     ${JSON.stringify(foot)}`)
  if (foot.length && foot.every((f) => !f.truncated)) ok('D11', `rail foot reads « ${ROLE} », whole`)
  else if (foot.length) bad('D11', 'rail foot role label truncated', JSON.stringify(foot))
  else bad('D11', `rail foot does not show « ${ROLE} »`)
})

// ─────────────────────────── run ───────────────────────────

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const pages = {}
try {
  const adminCtx = await newContext(browser)
  pages.admin = await signIn(adminCtx, ADMIN)
  console.log(`signed in as admin → ${pages.admin.url()}`)
} catch (e) { console.log(`admin sign-in failed: ${e.message}`) }
try {
  const touchCtx = await newContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  pages.touch = await signIn(touchCtx, DOCTOR)
  console.log(`signed in as doctor (touch) → ${pages.touch.url()}`)
} catch (e) { console.log(`doctor sign-in failed: ${e.message}`) }
try {
  const secCtx = await newContext(browser)
  pages.secretary = await signIn(secCtx, SECRETARY)
  console.log(`signed in as secretary → ${pages.secretary.url()}`)
} catch (e) { console.log(`secretary sign-in failed: ${e.message}`) }

const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null
for (const s of S) {
  if (only && !only.has(s.id)) continue
  const page = pages[s.page]
  if (!page) { skip(s.id, `no signed-in ${s.page} context`); continue }
  try { await s.run(page) } catch (e) {
    bad(s.id, 'threw', e.message.split('\n')[0])
    await shot(page, `${s.id}-threw`)
    await closeOverlays(page).catch(() => {})
  }
}
await browser.close()
console.log('\n──────── summary ────────')
findings.length ? findings.forEach((f) => console.log(JSON.stringify(f))) : console.log('ALL CLEAR')
console.log(`API ${API} · WEB ${WEB}`)
