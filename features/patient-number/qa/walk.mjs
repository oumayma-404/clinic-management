// QA walk — features/patient-number/qa/plan.md (browser rows). One launch, collects every finding, never throws.
// Run from a folder where playwright-core is installed:  node <this file> <shotsDir>
import { chromium } from 'playwright-core'
import { execSync } from 'node:child_process'
import fs from 'node:fs'

const WEB = 'http://localhost:3092'
const CLINIC = 'f64a8a75-94e1-4e08-a743-fa231abe438f'
const SHOTS = process.argv[2]
const sql = q => execSync(`docker exec clinic-postgres psql -U clinic_user -d clinic_patientnumber_qa -tAc "${q.replace(/"/g, '\\"')}"`).toString().trim()

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }
const observations = []
const note = (id, m) => { console.log(`  👁  [${id}] off-plan: ${m}`); observations.push({ id, m }) }

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR' })
const page = await ctx.newPage()
// The post-visit review popup is off-plan; an empty queue keeps it from swallowing clicks.
await page.route('**/notifications/pending-reviews**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))

// Playwright's own screenshot re-applies its viewport, so a CDP-emulated size is captured through CDP.
const cdpShot = async (cdp, name) => {
  await page.waitForTimeout(400)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, 'base64'))
}
const shot = async (name) => { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 15000 }) }
const mainOverflow = () => page.evaluate(() => { const m = document.querySelector('main'); return m ? m.scrollWidth - m.clientWidth : -1 })
const searchBox = () => page.locator('main').getByPlaceholder('Nom ou téléphone…')
const rowNumbers = () => page.locator('main table tbody tr:visible').evaluateAll(trs => trs.map(tr => tr.querySelector('td')?.textContent?.trim() ?? ''))
const waitRows = async () => { await page.locator('main table tbody tr:visible td:visible').first().waitFor({ timeout: 20000 }); await page.waitForTimeout(600) }
const searchList = async term => {
  await searchBox().fill(term)
  await page.waitForTimeout(1500)            // debounce + fetch
  await page.waitForLoadState('networkidle').catch(() => {})
}
const S = []
const scenario = (id, run) => S.push({ id, run })

// ── login (password only) ────────────────────────────────────────────────────────────────────────────────────────
scenario('login', async () => {
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#email').fill('qa.doctor@ibnkhaldoun.test')
  await page.locator('#password').fill('QaAudit2026!y')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 30000 })
  ok('login', `signed in → ${new URL(page.url()).pathname}`)
})

// ── A7 + C3: list table at 1440 ───────────────────────────────────────────────────────────────────────────────────
let page1 = []
scenario('A7', async () => {
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await waitRows()
  const head = page.locator('main table thead th:visible').first()
  const th = (await head.locator('[aria-hidden="true"]').textContent().catch(() => ''))?.trim()
  const thSr = (await head.locator('.sr-only').textContent().catch(() => ''))?.trim()
  const td = page.locator('main table tbody tr:visible td').first()
  const cls = await td.getAttribute('class')
  page1 = await rowNumbers()
  th === 'N°' ? ok('A7', `first header « ${th} »`) : bad('A7', 'first header is not « N° »', `got « ${th} »`)
  thSr === 'Numéro de patient' ? ok('B6', `the « N° » header reads « ${thSr} » to a screen reader`)
    : bad('B6', 'the « N° » header has no spoken label', `« ${thSr} »`)
  ;/^\d+$/.test(page1[0]) && /tabular-nums/.test(cls ?? '') ? ok('A7', `first cell « ${page1[0]} », tabular-nums`)
    : bad('A7', 'first cell not a tabular number', `« ${page1[0]} » class=${cls}`)
  console.log('     page 1 numbers:', page1.slice(0, 8).join(', '), '…')
  await shot('A7-list-1440')
})
scenario('C3', async () => {
  await page.getByRole('button', { name: 'Page suivante' }).first().click()
  await page.waitForTimeout(1500)
  const p2 = await rowNumbers()
  const allNum = p2.length > 0 && p2.every(n => /^\d+$/.test(n))
  const differs = p2[0] !== page1[0]
  allNum && differs ? ok('C3', `page 2: ${p2.length} rows, numbers ${p2.slice(0, 5).join(', ')}…`)
    : bad('C3', 'page 2 numbers missing or same as page 1', `${p2.slice(0, 5).join(', ')}`)
})

// ── A1: create the long-name patient through the product ─────────────────────────────────────────────────────────
let a1 = { id: null, number: null }
scenario('A1', async () => {
  // The counter, not MAX: a deleted patient's number is never given again.
  const before = Number(sql(`select "LastNumber" from "PatientNumberCounters" where "ClinicId"='${CLINIC}'`))
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await waitRows()
  await page.locator('main').getByRole('button', { name: 'Ajouter un patient' }).first().click()
  await page.locator('#firstName').fill('Mohamed-Amine Abderrahmane')
  await page.locator('#lastName').fill('Ben Abdelkader El Kairouani')
  await page.locator('#phone').fill('98 765 432')
  await page.getByRole('button', { name: 'Créer le patient' }).click()
  const landed = await page.waitForURL(/\/patients\/[0-9a-f-]{36}/, { timeout: 15000 }).then(() => true, () => false)
  if (!landed) {
    note('A1', `« Créer le patient » saved but stayed on ${new URL(page.url()).pathname} — opening the new patient by id`)
    await shot('A1-after-create-1440')
    const id = sql(`select "Id" from "Patients" where "ClinicId"='${CLINIC}' and "LastName"='Ben Abdelkader El Kairouani' order by "Number" desc limit 1`)
    await page.goto(`${WEB}/patients/${id}`, { waitUntil: 'domcontentloaded' })
  }
  a1.id = page.url().match(/patients\/([0-9a-f-]{36})/)[1]
  const chip = page.locator('main h1 + span').first()
  await chip.waitFor({ timeout: 20000 })
  const text = (await chip.locator('[aria-hidden="true"]').textContent())?.trim()
  const spoken = (await chip.locator('.sr-only').textContent().catch(() => ''))?.trim()
  a1.number = Number(sql(`select "Number" from "Patients" where "Id"='${a1.id}'`))
  text === `N° ${before + 1}` && a1.number === before + 1
    ? ok('A1', `header « ${text} » (max before ${before}), DB ${a1.number}`)
    : bad('A1', 'header number wrong', `chip « ${text} » db ${a1.number} expected ${before + 1}`)
  spoken === `Numéro de patient ${a1.number}` ? ok('B6', `the chip reads « ${spoken} » to a screen reader`)
    : bad('B6', 'the chip has no spoken label', `« ${spoken} »`)
  await shot('A1-A9-patient-1440')
})

// ── A9: chip beside the name at 1440 and 320 ──────────────────────────────────────────────────────────────────────
scenario('A9', async () => {
  if (!a1.id) return skip('A9', 'A1 did not create the patient')
  const geo = async () => page.evaluate(() => {
    const h1 = document.querySelector('main h1'); const chip = h1?.nextElementSibling; const m = document.querySelector('main')
    const r = h1.getBoundingClientRect(), c = chip.getBoundingClientRect(), mr = m.getBoundingClientRect()
    const lh = parseFloat(getComputedStyle(h1).lineHeight)
    return { h1Lines: Math.round(r.height / lh), chipText: chip.textContent.trim(), chipLeft: c.left, chipRight: c.right, chipTop: c.top,
      h1Right: r.right, h1Top: r.top, mainLeft: mr.left, mainRight: mr.left + m.clientWidth, chipH: c.height, overflow: m.scrollWidth - m.clientWidth }
  })
  const g1 = await geo()
  g1.chipLeft >= g1.h1Right - 1 && Math.abs(g1.chipTop - g1.h1Top) < 40 && g1.overflow === 0
    ? ok('A9', `1440: chip « ${g1.chipText} » right of the name on its row, overflow 0`)
    : bad('A9', '1440: chip not beside the name', JSON.stringify(g1))
  await page.setViewportSize({ width: 320, height: 730 })
  await page.waitForTimeout(800)
  const g2 = await geo()
  const inside = g2.chipLeft >= g2.mainLeft - 0.5 && g2.chipRight <= g2.mainRight + 0.5
  g2.h1Lines >= 2 && inside && g2.overflow === 0 && g2.chipH < 32
    ? ok('A9', `320: name on ${g2.h1Lines} lines, chip inside main (${Math.round(g2.chipLeft)}–${Math.round(g2.chipRight)} of ${Math.round(g2.mainRight)}), one line, overflow 0`)
    : bad('A9', '320: layout', JSON.stringify(g2))
  await shot('A9-patient-320')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(500)
})

// ── A5 + D4: edit dialog has no number; a save keeps it ──────────────────────────────────────────────────────────
scenario('A5', async () => {
  if (!a1.id) return skip('A5', 'A1 did not create the patient')
  await page.getByRole('button', { name: 'Modifier le patient' }).first().click()
  const dlg = page.getByRole('dialog').first()
  await dlg.locator('#firstName').waitFor({ timeout: 15000 })
  const labels = await dlg.locator('label').allTextContents()
  const values = await dlg.locator('input').evaluateAll(xs => xs.map(x => x.value))
  const numLabel = labels.find(l => /\bN°|numéro patient|numéro de dossier/i.test(l))
  const numValue = values.includes(String(a1.number))
  !numLabel && !numValue ? ok('A5', `edit dialog: ${labels.length} labels, none for the number, no input holds ${a1.number}`)
    : bad('A5', 'edit dialog offers the number', `label « ${numLabel} » valueHit=${numValue}`)
  await shot('A5-edit-dialog-1440')
})
scenario('D4', async () => {
  if (!a1.id) return skip('D4', 'A1 did not create the patient')
  const dlg = page.getByRole('dialog').first()
  const notes = dlg.locator('#patientNotes')
  if (!(await notes.isVisible().catch(() => false))) {
    // the notes field may sit in a folded section
    await dlg.getByText(/Notes/).first().click().catch(() => {})
  }
  await notes.fill('Note QA numéro patient')
  await dlg.getByRole('button', { name: 'Enregistrer les modifications' }).click()
  let toast = ''
  for (let i = 0; i < 20 && !toast; i++) { await page.waitForTimeout(300); toast = (await page.locator('[data-sonner-toast]').allTextContents()).join(' | ') }
  const row = sql(`select "Number", "Notes" from "Patients" where "Id"='${a1.id}'`)
  const [n, note] = row.split('|')
  Number(n) === a1.number && /Note QA/.test(note) ? ok('D4', `saved (toast « ${toast.slice(0, 60)} »), Number still ${n}, notes stored`)
    : bad('D4', 'save changed the number or lost the note', `row ${row} toast « ${toast} »`)
})

// ── A10 / A11 / B1 / D1: list search at 1440 ──────────────────────────────────────────────────────────────────────
scenario('A10', async () => {
  if (!a1.number) return skip('A10', 'no A1 number')
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await waitRows()
  for (const term of [`${a1.number}`, `N° ${a1.number}`]) {
    await searchList(term)
    const nums = await rowNumbers()
    nums.includes(String(a1.number)) ? ok('A10', `« ${term} » → N° ${a1.number} listed (${nums.length} rows)`)
      : bad('A10', `« ${term} » did not list N° ${a1.number}`, `rows: ${nums.join(',')}`)
  }
  await shot('A10-search-number-1440')
})
scenario('A11', async () => {
  if (!a1.number) return skip('A11', 'no A1 number')
  const partial = String(a1.number).slice(0, -1)
  await searchList(partial)
  const nums = await rowNumbers()
  !nums.includes(String(a1.number)) ? ok('A11', `« ${partial} » → ${nums.length} rows, N° ${a1.number} not among them`)
    : bad('A11', `« ${partial} » listed N° ${a1.number}`)
})
scenario('B1', async () => {
  await searchList('N° 999999')
  // The list renders its table AND its card form; only the visible one counts.
  const title = page.locator('main').getByText('Aucun résultat pour', { exact: false }).locator('visible=true').first()
  await title.waitFor({ timeout: 10000 })
  const info = await title.evaluate(el => {
    let box = el; while (box && !box.querySelector('button')) box = box.parentElement
    return { text: el.textContent.trim(), buttons: [...(box?.querySelectorAll('button') ?? [])].map(b => b.textContent.trim()) }
  })
  info.buttons.some(b => /Effacer la recherche/.test(b)) && !info.buttons.some(b => /Ajouter un patient/.test(b))
    ? ok('B1', `« ${info.text} » with [${info.buttons.join(' / ')}]`)
    : bad('B1', 'filtered-empty state wrong', JSON.stringify(info))
  await shot('B1-empty-1440')
})
scenario('D1', async () => {
  const strip = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  for (const term of ['ben', 'hédi']) {
    await searchList(term)
    const names = await page.locator('main table tbody tr:visible').evaluateAll(trs => trs.map(tr => tr.querySelectorAll('td')[1]?.textContent?.trim() ?? ''))
    const hits = names.filter(n => strip(n).includes(strip(term)))
    names.length > 0 && hits.length > 0 ? ok('D1', `« ${term} » → ${names.length} rows, ${hits.length} with it in the name (e.g. « ${hits[0]} »)`)
      : bad('D1', `« ${term} » returned nothing usable`, names.slice(0, 5).join(' | '))
  }
})

// ── D2: header global search ──────────────────────────────────────────────────────────────────────────────────────
scenario('D2', async () => {
  const box = page.getByPlaceholder('Rechercher un patient…').first()
  await box.fill('ben')
  let opts = []
  for (let i = 0; i < 20 && !opts.length; i++) {
    await page.waitForTimeout(300)
    opts = (await page.locator('[role="option"]:visible, [role="listbox"] a:visible, [cmdk-item]:visible').allTextContents()).filter(Boolean)
  }
  opts.length ? ok('D2', `header search « ben » → ${opts.length} results (« ${opts[0].slice(0, 40)} »)`)
    : bad('D2', 'header search listed nothing')
  await shot('D2-header-search-1440')
  await box.fill('')
  await page.keyboard.press('Escape')
})

// ── D3: new-appointment patient picker ────────────────────────────────────────────────────────────────────────────
scenario('D3', async () => {
  await page.goto(`${WEB}/appointments?newAppointment=1`, { waitUntil: 'domcontentloaded' })
  const dlg = page.getByRole('dialog').first()
  await dlg.waitFor({ timeout: 20000 })
  await dlg.getByRole('combobox').filter({ hasText: /patient/i }).first().click().catch(async () => {
    await dlg.getByText('Choisir un patient…').first().click()
  })
  const input = page.getByPlaceholder('Rechercher un patient…').last()
  await input.fill('ben')
  let opts = []
  for (let i = 0; i < 20 && !opts.length; i++) { await page.waitForTimeout(300); opts = await page.locator('[cmdk-item]:visible').allTextContents() }
  opts.length ? ok('D3', `picker « ben » → ${opts.length} options (« ${opts[0].slice(0, 40)} »)`) : bad('D3', 'picker listed nothing')
  await shot('D3-picker-1440')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
})

// ── B4 / B5: header search, one digit, and the « N° · téléphone » line ────────────────────────────────────────────
const nb = s => (s ?? '').replace(/ /g, ' ').trim()
scenario('B4', async () => {
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await waitRows()
  const box = page.getByPlaceholder('Rechercher un patient…').first()
  await box.fill('7')
  const list = page.locator('#patient-search-results')
  const shown = await list.waitFor({ timeout: 8000 }).then(() => true, () => false)
  let opts = []
  for (let i = 0; i < 20 && shown && !opts.length; i++) { await page.waitForTimeout(300); opts = await list.locator('[role="option"]').allTextContents() }
  const details = shown ? (await list.locator('[role="option"] span.text-xs').allTextContents()).map(nb) : []
  shown && details[0]?.startsWith('N° 7') ? ok('B4', `« 7 » opens ${opts.length} results, first « ${details[0]} »`)
    : bad('B4', 'one digit lists nothing, or N° 7 is not first', `shown=${shown} first « ${details[0]} »`)
  details.length && details.every(d => /^N° \d+( · .+)?$/.test(d)) ? ok('B5', `every result carries its N° (e.g. « ${details[details.length - 1]} »)`)
    : bad('B5', 'a result has no N° line', details.join(' | '))
  await shot('B4-header-one-digit-1440')
  await box.fill('')
  await page.keyboard.press('Escape')
})

// ── C10: the loading skeleton has the table's columns ────────────────────────────────────────────────────────────
scenario('C10', async () => {
  const slow = /\/api\/patients\?/
  await page.route(slow, async r => { await new Promise(res => setTimeout(res, 4000)); await r.continue() })
  const measure = () => page.locator('[aria-label="Chargement des patients"] > div').first().evaluate(row => {
    const bars = [...row.children].filter(b => getComputedStyle(b).display !== 'none')
    return { visible: bars.length, firstRatio: bars[0].getBoundingClientRect().width / row.getBoundingClientRect().width }
  })
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await page.locator('[aria-label="Chargement des patients"]').waitFor({ timeout: 10000 })
  const wide = await measure()
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.waitForTimeout(300)
  const narrow = await page.locator('[aria-label="Chargement des patients"]').isVisible() ? await measure() : null
  await page.unroute(slow)
  await page.setViewportSize({ width: 1440, height: 900 })
  wide.visible === 7 && wide.firstRatio < 0.1 ? ok('C10', `1440: skeleton shows 7 bars, the first narrow (${Math.round(wide.firstRatio * 100)} %)`)
    : bad('C10', '1440 skeleton', JSON.stringify(wide))
  narrow === null ? skip('C10', '1024: the list had loaded before the resize')
    : narrow.visible === 6 && narrow.firstRatio > 0.15 ? ok('C10', `1024: 6 bars, « Nom » first (${Math.round(narrow.firstRatio * 100)} %)`)
      : bad('C10', '1024 skeleton', JSON.stringify(narrow))
})

// ── C8: tablet landscape on a coarse pointer — the N° rides on the Nom line below xl ─────────────────────────────
scenario('C8', async () => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  for (const [w, h] of [[1024, 768], [1180, 820]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
    await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
    await waitRows()
    const g = await page.evaluate(() => {
      const main = document.querySelector('main')
      const table = main.querySelector('table')
      const th = [...table.querySelectorAll('thead th')].filter(x => getComputedStyle(x).display !== 'none')
      const row = [...table.querySelectorAll('tbody tr')].find(tr => tr.offsetParent)
      const cells = [...row.querySelectorAll('td')].filter(x => getComputedStyle(x).display !== 'none')
      const scroller = table.parentElement
      return { coarse: matchMedia('(pointer: coarse)').matches, firstTh: th[0]?.textContent.trim(), cols: th.length,
        nomLine: cells[0]?.querySelectorAll('p')[1]?.textContent.trim(), main: main.scrollWidth - main.clientWidth,
        table: scroller.scrollWidth - scroller.clientWidth }
    })
    // The feature owns only the N° line: the table's own width at this size is measured without it too.
    const hide = await page.addStyleTag({ content: 'main td p span.tabular-nums { display: none !important }' })
    const bare = await page.evaluate(() => { const s = document.querySelector('main table').parentElement; return s.scrollWidth - s.clientWidth })
    await hide.evaluate(el => el.remove())
    const line = nb(g.nomLine)
    g.coarse && g.firstTh === 'Nom' && /^N° \d+ · (\d+ ans|âge inconnu)$/.test(line) && g.main === 0 && g.table <= Math.max(bare, 0)
      ? ok('C8', `${w} coarse: ${g.cols} columns from « Nom », its 2nd line « ${line} », the N° line adds no width (table scrolls ${Math.max(g.table, 0)} px with it, ${Math.max(bare, 0)} px without)`)
      : bad('C8', `${w} coarse`, JSON.stringify({ ...g, bare }))
    if (bare > 0) note('C8', `${w} coarse: the patients table scrolls sideways by ${bare} px without the N° line too — the table's own width (Actions column), pre-existing`)
    await cdpShot(cdp, `C8-list-${w}-coarse`)
  }
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await waitRows()
  const first = (await page.locator('main table thead th:visible').first().locator('[aria-hidden="true"]').textContent().catch(() => ''))?.trim()
  first === 'N°' ? ok('C8', '1280: the « N° » column is back') : bad('C8', '1280: no « N° » column', `« ${first} »`)
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── C9: 320 on a coarse pointer — the card subtitle keeps the N° whole ───────────────────────────────────────────
scenario('C9', async () => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 730, deviceScaleFactor: 2, mobile: true })
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await page.locator('main').getByText(/^N°\s\d+ · /).first().waitFor({ timeout: 20000 })
  const g = await page.locator('main').getByText(/^N°\s\d+ · /).evaluateAll(xs => ({
    coarse: matchMedia('(pointer: coarse)').matches,
    subs: xs.filter(x => x.offsetParent).map(x => ({ t: x.textContent.trim(), cut: x.scrollHeight > x.clientHeight + 1 || x.scrollWidth > x.clientWidth + 1 })),
    main: document.querySelector('main').scrollWidth - document.querySelector('main').clientWidth,
  }))
  const cut = g.subs.filter(s => s.cut)
  g.coarse && g.subs.length && !cut.length && g.main === 0
    ? ok('C9', `320 coarse: ${g.subs.length} cards, none cut (« ${nb(g.subs[0].t)} »), overflow 0`)
    : bad('C9', '320 coarse cards', JSON.stringify({ coarse: g.coarse, n: g.subs.length, cut: cut.slice(0, 3), main: g.main }))
  await cdpShot(cdp, 'C9-cards-320-coarse')
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── A8 / C4 / C1 / C2: card form ──────────────────────────────────────────────────────────────────────────────────
const cardSubtitles = () => page.locator('main').getByText(/^N° \d+ · /).evaluateAll(xs => xs.filter(x => x.offsetParent).map(x => x.textContent.trim()))
scenario('A8', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await page.locator('main').getByText(/^N° \d+ · /).first().waitFor({ timeout: 20000 })
  const subs = await cardSubtitles()
  const good = subs.filter(s => /^N° \d+ · (\d+ ans|âge inconnu)$/.test(s))
  subs.length && good.length === subs.length ? ok('A8', `390: ${subs.length} cards, e.g. « ${subs[0]} »`)
    : bad('A8', '390: card subtitles', subs.slice(0, 5).join(' | '))
  const ov = await mainOverflow()
  ov === 0 ? ok('A8', '390: main overflow 0') : bad('A8', `390: main overflows by ${ov}px`)
  await shot('A8-cards-390')
})
scenario('C4', async () => {
  if (!a1.number) return skip('C4', 'no A1 number')
  await searchList(`${a1.number}`)
  const subs = await cardSubtitles()
  subs.includes(`N° ${a1.number} · âge inconnu`) ? ok('C4', `390: « N° ${a1.number} · âge inconnu »`)
    : bad('C4', 'no-DOB card subtitle', subs.join(' | '))
  await shot('C4-no-dob-390')
})
scenario('C1', async () => {
  await page.setViewportSize({ width: 320, height: 730 })
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await page.locator('main').getByText(/^N° \d+ · /).first().waitFor({ timeout: 20000 })
  const subs = await cardSubtitles()
  const ov = await mainOverflow()
  const clipped = await page.locator('main').getByText(/^N° \d+ · /).evaluateAll(xs => xs.filter(x => x.offsetParent && x.scrollWidth > x.clientWidth + 1).length)
  subs.length && ov === 0 && clipped === 0 ? ok('C1', `320: ${subs.length} cards, overflow 0, no clipped subtitle`)
    : bad('C1', '320 list', `subs ${subs.length} overflow ${ov} clipped ${clipped}`)
  await shot('C1-cards-320')
})
scenario('C2', async () => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.goto(`${WEB}/patients`, { waitUntil: 'domcontentloaded' })
  await page.locator('main').getByText(/^N° \d+ · /).first().waitFor({ timeout: 20000 })
  const subs = await cardSubtitles()
  const ov = await mainOverflow()
  subs.length && ov === 0 ? ok('C2', `820: card form, ${subs.length} subtitles « ${subs[0]} », overflow 0`)
    : bad('C2', '820 list', `subs ${subs.length} overflow ${ov}`)
  await shot('C2-cards-820')
})

for (const s of S) {
  try { await s.run() } catch (e) { bad(s.id, 'threw', e.message.split('\n')[0]); await shot(`${s.id}-threw`).catch(() => {}) }
}
await browser.close()
console.log('\n' + (findings.length ? findings.map(f => JSON.stringify(f)).join('\n') : 'ALL CLEAR'))
console.log('OBSERVATIONS', JSON.stringify(observations))
console.log('A1', JSON.stringify(a1))
