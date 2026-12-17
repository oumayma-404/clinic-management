// QA walk — agenda overlap readability. One launch, every scenario, fixes nothing.
//   PW_DIR=<dir holding node_modules/playwright-core> node walk.mjs [webBase] [apiBase]
// Runs against the ISOLATED stack only (refuses any port outside 509x / 309x).
import { createRequire } from "node:module"
import { mkdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const WEB = process.argv[2] ?? "http://localhost:3096"
const API = process.argv[3] ?? "http://localhost:5096/api"
if (!/localhost:309\d/.test(WEB) || !/localhost:509\d/.test(API)) throw new Error("refusing a non-QA stack")
const { chromium } = createRequire(`${process.env.PW_DIR}/package.json`)("playwright-core")
const SHOTS = new URL("./shots/", import.meta.url)
mkdirSync(SHOTS, { recursive: true })
const arranged = JSON.parse(readFileSync(new URL("./arranged.json", import.meta.url), "utf8"))
const EMAIL = "qa.doctor@ibnkhaldoun.test"
const PASSWORD = "QaAudit2026!y"
const SIZE_KEY = `apexa.agenda.taille.${EMAIL}`

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = "") => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }) }

// ── API (reads only, its own session) ────────────────────────────────────────────────────────────────────────
const apiToken = await fetch(`${API}/auth/login`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
}).then((r) => r.json()).then((j) => j?.value?.accessToken)
const apiGet = (path) => fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${apiToken}` } }).then((r) => r.json())
const startsOn = async (day) => {
  const ids = arranged[day].map((a) => a.id)
  const rows = await Promise.all(ids.map((id) => apiGet(`/appointments/${id}`)))
  const out = Object.fromEntries(rows.map((r) => [r.id, r.appointmentDateTime]))
  if (Object.keys(out).length !== ids.length || Object.values(out).some((v) => !Date.parse(v))) throw new Error(`API read of day ${day} incomplete`)
  return out
}

// ── browser ──────────────────────────────────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({ channel: "chrome", headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "fr-FR", timezoneId: "Africa/Tunis" })
await context.route("**/notifications/pending-reviews**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }))
await context.addInitScript(([email]) => {
  try {
    localStorage.setItem(`apexa.agenda.praticien.${email}`, "all")
    if (!sessionStorage.getItem("qa-init")) { sessionStorage.setItem("qa-init", "1") }
  } catch {}
}, [EMAIL])
let page = await context.newPage()
const cdp = await context.newCDPSession(page)

const shot = async (name) => {
  await page.mouse.move(2, 2).catch(() => {})
  await page.waitForTimeout(400)
  await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, SHOTS)), timeout: 15000 }).catch((e) => console.log(`    (shot ${name} failed: ${e.message})`))
}
const setSize = async (w, h) => { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(500) }
const BLOCK = '[aria-label*=" min · "]'
const CHIP = 'button[aria-label*="autre rendez-vous à"], button[aria-label*="autres rendez-vous à"]'
const CLUSTER = 'button[aria-label*=" rendez-vous de "]'
const waitBlocks = async (min = 1) => {
  await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length >= n, [BLOCK, min], { timeout: 30000 })
  await page.waitForTimeout(600)
}
const open = async (qs, minBlocks = 1) => {
  await page.goto(`${WEB}/appointments?${qs}`, { waitUntil: "domcontentloaded" })
  if (minBlocks > 0) await waitBlocks(minBlocks)
  else await page.waitForTimeout(2500)
}
const closeDialogs = async () => {
  for (let i = 0; i < 3; i++) {
    if (!(await page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').count())) return
    await page.keyboard.press("Escape")
    await page.waitForTimeout(400)
    const discard = page.locator('[role="alertdialog"] button:has-text("Quitter"), [role="alertdialog"] button:has-text("Abandonner")')
    if (await discard.count()) await discard.first().click().catch(() => {})
  }
}

/** Every painted block, its rect and the day column it sits in (from the cells' x ranges). */
const blocksByDay = () => page.evaluate((sel) => {
  const cols = {}
  for (const c of document.querySelectorAll("[data-agenda-day]")) {
    const r = c.getBoundingClientRect()
    if (!r.width) continue
    const d = c.getAttribute("data-agenda-day")
    cols[d] = cols[d] ?? { left: r.left, right: r.right }
  }
  const out = []
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const cx = r.left + r.width / 2
    const day = Object.entries(cols).find(([, c]) => cx >= c.left && cx <= c.right)?.[0] ?? "?"
    out.push({ day, left: r.left, right: r.right, width: r.width, top: r.top, label: el.getAttribute("aria-label"),
      text: el.innerText.trim(), cascaded: el.className.includes("outline-card"), title: el.getAttribute("title"),
      colWidth: cols[day] ? cols[day].right - cols[day].left : 0 })
  }
  return out
}, BLOCK)
const chips = () => page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().width)
  .map((e) => ({ label: e.getAttribute("aria-label"), n: Number(e.getAttribute("aria-label").match(/^(\d+)/)?.[1] ?? 0) })), CHIP)
const mainOverflow = () => page.evaluate(() => { const m = document.querySelector("main"); return m ? m.scrollWidth - m.clientWidth : -1 })
const hourMetrics = () => page.evaluate(() => {
  const cells = [...document.querySelectorAll("[data-agenda-hour]")].filter((c) => c.getBoundingClientRect().height)
  const first = cells[0]
  if (!first) return null
  const scroller = first.closest(".overflow-auto")
  const h = first.getBoundingClientRect().height
  const fromHour = Math.min(...cells.map((c) => Number(c.getAttribute("data-agenda-hour"))))
  return { h, fromHour, scrollTop: scroller?.scrollTop ?? 0, topHour: fromHour + (scroller?.scrollTop ?? 0) / h }
})
const scrollGridTo = (px) => page.evaluate((px) => {
  const s = document.querySelector("[data-agenda-hour]")?.closest(".overflow-auto"); if (s) s.scrollTop = px
}, px)
const openFilters = async () => {
  await page.locator('button[aria-label="Filtres de l\'agenda"]:visible').first().click()
  await page.waitForTimeout(400)
}
const pickSize = async (label) => {
  await page.locator(`[role="radiogroup"][aria-label="Taille des créneaux"] [role="radio"]:has-text("${label}")`).first().click()
  await page.waitForTimeout(900)
}
const hoverCardVisible = () => page.locator('[data-slot="hover-card-content"]:visible').count()
/**
 * A point on a block that the block itself receives — overlapped blocks cover each other's centres, and the
 * block's own controls (« ⋯ », the statut chevron) carry `data-agenda-no-drag`. Probe fix from run 1.
 */
const hitPoint = ({ day = null, cascaded = null, last = false } = {}) => page.evaluate(([sel, day, cascaded, last]) => {
  const cols = {}
  for (const c of document.querySelectorAll("[data-agenda-day]")) {
    const r = c.getBoundingClientRect()
    if (r.width) cols[c.getAttribute("data-agenda-day")] ??= { left: r.left, right: r.right }
  }
  const hits = []
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || r.top < 0 || r.bottom > innerHeight) continue
    const cx = r.left + r.width / 2
    const d = Object.entries(cols).find(([, c]) => cx >= c.left && cx <= c.right)?.[0]
    if (day && d !== day) continue
    if (cascaded !== null && el.className.includes("outline-card") !== cascaded) continue
    for (const [dx, dy] of [[8, 8], [8, 14], [r.width / 3, 8]]) {
      const x = r.left + Math.min(dx, r.width - 2), y = r.top + Math.min(dy, r.height - 2)
      const at = document.elementFromPoint(x, y)
      if (at?.closest(sel) === el && !at.closest("[data-agenda-no-drag]")) { hits.push({ x, y, label: el.getAttribute("aria-label"), day: d }); break }
    }
  }
  return last ? hits.at(-1) ?? null : hits[0] ?? null
}, [BLOCK, day, cascaded, last])
const allStarts = async () => ({ ...(await startsOn("16")), ...(await startsOn("17")), ...(await startsOn("18")), ...(await startsOn("19")) })

const SCENARIOS = []
const S = (id, run) => SCENARIOS.push({ id, run })

// ── sign in once (one context for the whole walk — refresh rotation forbids a second) ─────────────────────────
S("login", async () => {
  await page.goto(`${WEB}/login`, { waitUntil: "domcontentloaded" })
  await page.fill("input[type=email]", EMAIL)
  await page.fill("input[type=password]", PASSWORD)
  await page.click('button:has-text("Se connecter")')
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 })
  ok("login", `signed in → ${new URL(page.url()).pathname}`)
})

// ── Tier A ──────────────────────────────────────────────────────────────────────────────────────────────────
const weekInvariants = async (id, w) => {
  const all = await blocksByDay()
  const dense = all.filter((b) => ["2027-02-16", "2027-02-17", "2027-02-18"].includes(b.day))
  const narrow = dense.filter((b) => b.width < 47)
  const nameless = dense.filter((b) => !b.text)
  const c = await chips()
  const overflow = await mainOverflow()
  const painted = dense.length
  const hidden = c.reduce((s, x) => s + x.n, 0)
  console.log(`    [${id}@${w}] painted ${painted} · chips ${c.map((x) => x.label).join(" | ")} · min width ${Math.min(...dense.map((b) => b.width)).toFixed(1)} · main overflow ${overflow}`)
  if (narrow.length) bad(id, `${narrow.length} block(s) under 47 px at ${w}`, narrow.slice(0, 3).map((b) => `${b.width.toFixed(1)} ${b.label}`).join(" ; "))
  else if (nameless.length) bad(id, `${nameless.length} block(s) with no text at ${w}`)
  else if (!c.length) bad(id, `no « +N » chip at ${w}`)
  else if (painted + hidden !== 36) bad(id, `painted ${painted} + hidden ${hidden} ≠ 36 (Tue+Wed+Thu) at ${w}`)
  else if (overflow > 0) bad(id, `main scrolls sideways by ${overflow}px at ${w}`)
  else ok(id, `${w}: ${painted} painted ≥ 47 px, ${hidden} behind ${c.length} chip(s), no sideways scroll`)
}
S("A1", async () => {
  await setSize(1440, 900)
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  await weekInvariants("A1", 1440)
  await shot("A1-week-1440")
})
S("A2", async () => {
  for (const w of [1180, 820]) {
    await setSize(w, 900)
    await page.waitForTimeout(800)
    await weekInvariants("A2", w)
    await shot(`A2-week-${w}`)
  }
  await setSize(1440, 900)
})
S("A3", async () => {
  await open("date=2027-02-16&view=day&doctorId=all", 10)
  const b = (await blocksByDay()).filter((x) => x.day === "2027-02-16")
  const c = await chips()
  if (b.length !== 10) bad("A3", `Jour Tue shows ${b.length} blocks, expected 10`)
  else if (b.some((x) => x.cascaded)) bad("A3", "a block is cascaded on a 1440 Jour", b.filter((x) => x.cascaded).map((x) => x.label).join(" ; "))
  else if (c.length) bad("A3", `a chip on a 1440 Jour: ${c[0].label}`)
  else ok("A3", `10 blocks side by side, none cascaded, no chip (narrowest ${Math.min(...b.map((x) => x.width)).toFixed(0)} px)`)
  await shot("A3-day-tue-1440")
})
S("A4", async () => {
  await open("date=2027-02-17&view=day&doctorId=all", 2)
  const b = (await blocksByDay()).filter((x) => x.day === "2027-02-17")
  const c = await chips()
  const hidden = c.reduce((s, x) => s + x.n, 0)
  // Plan correction: at 1440 the Jour band (~1100 px) fits 22 cards at minLanePx, so 16 paint with no chip.
  const col = b[0]?.colWidth ?? 0
  const expectChip = Math.floor(col / 48) < 16
  const narrow = b.filter((x) => x.width < 47)
  console.log(`    [A4] column ${col.toFixed(0)} px · painted ${b.length} · chips ${c.map((x) => x.label).join(" | ") || "none"} · min ${Math.min(...b.map((x) => x.width)).toFixed(1)}`)
  if (b.length + hidden !== 16) bad("A4", `painted ${b.length} + hidden ${hidden} ≠ 16`)
  else if (narrow.length) bad("A4", `${narrow.length} block(s) under 47 px`)
  else if (expectChip !== (c.length === 1)) bad("A4", `chip ${c.length ? "shown" : "absent"} on a ${col.toFixed(0)} px column`)
  else ok("A4", `${b.length} painted ≥ 47 px${c.length ? ` + « ${c[0].label} »` : ", no chip needed"} = 16`)
  await shot("A4-day-wed-1440")
})
S("A5", async () => {
  await setSize(390, 844)
  await open("date=2027-02-16&view=day&doctorId=all", 2)
  const b = (await blocksByDay()).filter((x) => x.day === "2027-02-16")
  const c = await chips()
  const hidden = c.reduce((s, x) => s + x.n, 0)
  const narrow = b.filter((x) => x.width < 39)
  if (narrow.length) bad("A5", `${narrow.length} phone block(s) under 39 px`, narrow.map((x) => x.width.toFixed(1)).join(","))
  else if (b.length + hidden !== 10) bad("A5", `painted ${b.length} + hidden ${hidden} ≠ 10`)
  else ok("A5", `phone Jour: ${b.length} painted (min ${Math.min(...b.map((x) => x.width)).toFixed(0)} px) + ${hidden} hidden`)
  await shot("A5-phone-day-390")
})
S("A6", async () => {
  for (const w of [390, 320]) {
    await setSize(w, 844)
    await open("date=2027-02-16&view=week&doctorId=all", 0)
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length >= 1, CLUSTER, { timeout: 30000 }).catch(() => {})
    const clusters = await page.locator(`${CLUSTER}:visible`).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))
    const fri = (await blocksByDay()).filter((x) => x.day === "2027-02-19")
    console.log(`    [A6@${w}] clusters: ${clusters.map((l) => l.slice(0, 40)).join(" | ")}`)
    const counts = clusters.map((l) => Number(l.match(/^(\d+)/)?.[1]))
    const total = counts.reduce((s, n) => s + n, 0)
    if (clusters.length < 3) bad("A6", `${clusters.length} « N RDV » block(s) at ${w}, expected ≥ 3 (Tue, Wed×1, Thu×2)`)
    else if (total !== 35) bad("A6", `clusters hold ${total} visits at ${w}, expected 35 (all but the two lone visits)`)
    else if (fri.length !== 1) bad("A6", `Fri lone visit drawn as ${fri.length} block(s) at ${w}`)
    else ok("A6", `${w}: ${clusters.length} « N RDV » blocks holding ${total}; Fri's lone visit is a block`)
    await shot(`A6-phone-week-${w}`)
  }
})
S("A7", async () => {
  await setSize(390, 844)
  const tue = page.locator(`${CLUSTER}:visible`).first()
  const label = await tue.getAttribute("aria-label")
  await tue.click()
  await page.waitForTimeout(1500)
  const url = new URL(page.url())
  const view = url.searchParams.get("view")
  if (view === "day" && url.searchParams.get("date")) ok("A7", `« ${label.slice(0, 30)}… » → Jour ${url.searchParams.get("date")}`)
  else bad("A7", "tapping « N RDV » did not open Jour", page.url())
})
S("A8", async () => {
  await setSize(1440, 900)
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const chip = page.locator(`${CHIP}`).first()
  const label = await chip.getAttribute("aria-label")
  const n = Number(label.match(/^(\d+)/)[1])
  await chip.click()
  await page.waitForTimeout(600)
  const rows = page.locator('[data-slot="popover-content"] li button, [role="dialog"] li button').filter({ visible: true })
  const count = await rows.count()
  await shot("A8-chip-popover")
  if (count !== n) { bad("A8", `popover lists ${count} rows, chip says ${n}`); await page.keyboard.press("Escape"); return }
  const name = (await rows.first().innerText()).trim().split("\n")[0]
  await rows.first().click()
  await page.waitForTimeout(1500)
  const dialog = page.locator('[role="dialog"]:visible')
  const dtext = (await dialog.count()) ? await dialog.first().innerText() : ""
  const surname = name.split(/\s+/).pop()
  if (dtext && surname && dtext.includes(surname)) ok("A8", `${count} rows; « ${name} » opens its dialog`)
  else bad("A8", `row « ${name} » did not open its visit`, dtext.slice(0, 80))
  await closeDialogs()
})
S("A9", async () => {
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  await scrollGridTo(0)
  const hp = await hitPoint({ cascaded: true })
  if (!hp) { bad("A9", "no hittable cascaded block on screen"); return }
  const label = hp.label
  await page.mouse.move(hp.x, hp.y, { steps: 3 })
  await page.waitForTimeout(800)
  const card = page.locator('[data-slot="hover-card-content"]:visible')
  const text = (await card.count()) ? await card.first().innerText() : ""
  const patient = label.split(" · ")[0]
  const hasTime = /\d\d:\d\d\s*[–-]\s*\d\d:\d\d/.test(text)
  await shot("A9-hover-card")
  await page.mouse.move(5, 5)
  await page.waitForTimeout(600)
  const closed = (await hoverCardVisible()) === 0
  if (!text) bad("A9", "no hover card after 800 ms")
  else if (!text.includes(patient.split(" ").pop()) || !hasTime) bad("A9", "card lacks the name or « HH:MM – HH:MM »", text.slice(0, 120))
  else if (!closed) bad("A9", "card stayed open after the mouse left")
  else ok("A9", `card « ${text.split("\n").slice(0, 2).join(" / ")} », closes on leave`)
})
let compactH = 0
S("A10", async () => {
  await page.evaluate((k) => localStorage.removeItem(k), SIZE_KEY)
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const m0 = await hourMetrics()
  compactH = m0.h
  await scrollGridTo(Math.round(2 * m0.h))
  await page.waitForTimeout(300)
  const before = await hourMetrics()
  await openFilters()
  await pickSize("Normale")
  const m1 = await hourMetrics()
  await pickSize("Grande")
  const m2 = await hourMetrics()
  await shot("A10-grande")
  await page.keyboard.press("Escape")
  console.log(`    [A10] h ${m0.h.toFixed(1)} → ${m1.h.toFixed(1)} → ${m2.h.toFixed(1)} · top hour ${before.topHour.toFixed(2)} → ${m1.topHour.toFixed(2)} → ${m2.topHour.toFixed(2)}`)
  const r1 = Math.abs(m1.h - Math.round(m0.h * 1.5)) <= 2
  const r2 = Math.abs(m2.h - Math.round(m0.h * 2)) <= 2
  const kept = Math.abs(m1.topHour - before.topHour) <= 0.5 && Math.abs(m2.topHour - before.topHour) <= 0.5
  if (!r1 || !r2) bad("A10", `hour height ${m0.h} → ${m1.h} → ${m2.h}, expected ×1.5 / ×2`)
  else if (!kept) bad("A10", `top hour moved ${before.topHour.toFixed(2)} → ${m1.topHour.toFixed(2)} → ${m2.topHour.toFixed(2)}`)
  else ok("A10", `×1.5 and ×2 (${m0.h.toFixed(0)}/${m1.h.toFixed(0)}/${m2.h.toFixed(0)} px), top hour kept`)
})
S("A11", async () => {
  await page.reload({ waitUntil: "domcontentloaded" })
  await waitBlocks(8)
  const m = await hourMetrics()
  const stored = await page.evaluate((k) => localStorage.getItem(k), SIZE_KEY)
  if (stored !== "large") bad("A11", `stored size is ${stored}`)
  // ±5 %: the filled base is re-measured on load and wobbles by a couple of px (70 live vs 72 reloaded, run 1).
  else if (Math.abs(m.h / (compactH * 2) - 1) > 0.05) bad("A11", `after reload h=${m.h}, expected ≈ ${Math.round(compactH * 2)}`)
  else ok("A11", `reload keeps Grande (${m.h.toFixed(0)} px), key = large`)
})

S("A12", async () => {
  const edges = () => page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().width).map((e) => {
    const c = getComputedStyle(e)
    return { top: c.borderTopWidth, right: c.borderRightWidth, left: c.borderLeftWidth, topColor: c.borderTopColor, bg: c.backgroundColor }
  }), BLOCK)
  const results = []
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => localStorage.setItem("theme", t), theme)
    await open("date=2027-02-16&view=week&doctorId=all", 8)
    const e = await edges()
    const missing = e.filter((x) => x.top !== "1px" || x.right !== "1px" || x.left !== "4px" || x.topColor === x.bg)
    results.push(`${theme}: ${e.length - missing.length}/${e.length}`)
    if (missing.length) bad("A12", `${missing.length} block(s) without a contour (${theme})`, JSON.stringify(missing[0]))
    await shot(`A12-contour-${theme}`)
  }
  await page.evaluate(() => localStorage.setItem("theme", "light"))
  await open("date=2027-02-16&view=month&doctorId=all", 0)
  await page.waitForTimeout(1500)
  const chip = await page.evaluate(() => {
    const e = [...document.querySelectorAll('button[aria-label*=" · "]')].find((b) => b.getBoundingClientRect().width)
    return e ? getComputedStyle(e).borderTopWidth : null
  })
  if (chip !== "0px") bad("A12", `month chip border-top is ${chip}`)
  else if (!findings.some((f) => f.id === "A12")) ok("A12", `every grid block has its contour (${results.join(" · ")}); month chips unchanged`)
})

// ── Tier B ──────────────────────────────────────────────────────────────────────────────────────────────────
S("B1", async () => {
  await open("date=2027-02-16&view=month&doctorId=all", 0)
  await openFilters()
  const n = await page.locator('[role="radiogroup"][aria-label="Taille des créneaux"]:visible').count()
  const legend = await page.locator('text=Légende').filter({ visible: true }).count()
  await page.keyboard.press("Escape")
  if (n) bad("B1", "« Taille des créneaux » shown in Mois")
  else if (!legend) bad("B1", "Filtres popover did not open in Mois (no « Légende »)")
  else ok("B1", "Mois: Filtres has the legend and no size control")
})
S("B2", async () => {
  await page.evaluate((k) => { localStorage.removeItem(k); localStorage.setItem("apexa.agenda.taille.someone.else@cabinet.tn", "large") }, SIZE_KEY)
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const m = await hourMetrics()
  if (Math.abs(m.h - compactH) > 2) bad("B2", `another account's « large » leaked: h=${m.h}, compact=${compactH}`)
  else ok("B2", `own key absent → Compacte (${m.h.toFixed(0)} px) despite another account's « large »`)
  await page.evaluate(() => localStorage.removeItem("apexa.agenda.taille.someone.else@cabinet.tn"))
})
S("B3", async () => {
  const mainPage = page
  const touch = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, locale: "fr-FR", timezoneId: "Africa/Tunis" })
  await touch.route("**/notifications/pending-reviews**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }))
  await touch.addInitScript((email) => { try { localStorage.setItem(`apexa.agenda.praticien.${email}`, "all") } catch {} }, EMAIL)
  page = await touch.newPage()
  try {
  await page.goto(`${WEB}/login`, { waitUntil: "domcontentloaded" })
  await page.fill("input[type=email]", EMAIL)
  await page.fill("input[type=password]", PASSWORD)
  await page.click('button:has-text("Se connecter")')
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 })
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches)
  if (!coarse) { skip("B3", "hasTouch context still reports a fine pointer"); return }
  const hp = await hitPoint({})
  const title = await page.evaluate(([sel, l]) => [...document.querySelectorAll(sel)].find((e) => e.getAttribute("aria-label") === l)?.getAttribute("title"), [BLOCK, hp.label])
  await page.mouse.move(hp.x, hp.y)
  await page.waitForTimeout(900)
  const card = await hoverCardVisible()
  await page.touchscreen.tap(hp.x, hp.y)
  await page.waitForTimeout(1500)
  const dialog = await page.locator('[role="dialog"]:visible').count()
  await shot("B3-coarse-tap")
  await closeDialogs()
  if (card) bad("B3", "hover card shown on a coarse pointer")
  else if (!title) bad("B3", "coarse block lost its title")
  else if (!dialog) bad("B3", "tap did not open the dialog on coarse")
  else ok("B3", "coarse: no card, title kept, tap opens the dialog")
  } finally { await touch.close(); page = mainPage }
})
S("B4", async () => {
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const chip = page.locator(CHIP).first()
  await chip.focus()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(600)
  const opened = await page.locator('[data-slot="popover-content"]:visible li button').count()
  await page.keyboard.press("Tab")
  await page.waitForTimeout(200)
  const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-slot="popover-content"]'))
  await page.keyboard.press("Escape")
  if (!opened) bad("B4", "Enter on the focused chip did not open its list")
  else if (!inside) bad("B4", "Tab did not move focus into the chip's list")
  else ok("B4", `Enter opens ${opened} rows; Tab lands inside the list`)
})
S("B5", async () => {
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const fri = (await blocksByDay()).filter((x) => x.day === "2027-02-19")
  if (fri.length !== 1) bad("B5", `Fri shows ${fri.length} blocks`)
  else if (fri[0].width < fri[0].colWidth - 12) bad("B5", `lone visit ${fri[0].width.toFixed(1)} px in a ${fri[0].colWidth.toFixed(1)} px column`)
  else ok("B5", `lone visit ${fri[0].width.toFixed(0)} / ${fri[0].colWidth.toFixed(0)} px`)
})
S("B6", async () => {
  const before = await allStarts()
  await scrollGridTo(0)
  const hp = await hitPoint({ day: "2027-02-16" })
  await page.mouse.move(hp.x, hp.y, { steps: 2 })
  await page.mouse.down()
  await page.mouse.move(hp.x, hp.y + 40, { steps: 8 })
  await page.waitForTimeout(700)
  const card = await hoverCardVisible()
  const ghost = await page.evaluate(() => document.querySelectorAll(".pointer-events-none[aria-label*=' min · ']").length)
  await page.mouse.move(hp.x, 5, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(1500)
  await closeDialogs()
  console.log(`    [B6] pressed « ${hp.label.slice(0, 40)} » · blocks inert while dragging: ${ghost}`)
  const after = await allStarts()
  const moved = Object.keys(before).filter((k) => before[k] !== after[k])
  if (card) bad("B6", "hover card opened during a drag")
  else if (moved.length) bad("B6", `a cancelled drag moved ${moved.length} visit(s)`)
  else ok("B6", "no card while pressed; release over the header moved nothing")
})

// ── Tier C ──────────────────────────────────────────────────────────────────────────────────────────────────
S("C1", async () => {
  await setSize(320, 640)
  await open("date=2027-02-16&view=day&doctorId=all", 2)
  const overflow = await mainOverflow()
  const out = await page.evaluate((sel) => {
    const s = document.querySelector("[data-agenda-hour]")?.closest(".overflow-auto")?.getBoundingClientRect()
    return [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.width && (r.left < (s?.left ?? 0) - 1 || r.right > (s?.right ?? 320) + 1)).length
  }, BLOCK)
  await shot("C1-phone-day-320")
  if (overflow > 0) bad("C1", `main scrolls sideways by ${overflow}px at 320`)
  else if (out) bad("C1", `${out} block(s) outside the grid at 320`)
  else ok("C1", "320: no sideways scroll, every block inside the grid")
  await setSize(1440, 900)
})
S("C2", async () => {
  await setSize(1536, 730)
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  await openFilters()
  const res = await page.evaluate(() => {
    const pop = document.querySelector('[data-slot="popover-content"]')
    if (!pop) return null
    const r = pop.getBoundingClientRect()
    const size = document.querySelector('[role="radiogroup"][aria-label="Taille des créneaux"]')
    size?.scrollIntoView({ block: "nearest" })
    const sr = size?.getBoundingClientRect()
    const legend = [...pop.querySelectorAll("*")].find((e) => e.textContent?.trim() === "Légende")
    legend?.scrollIntoView({ block: "nearest" })
    const lr = legend?.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, vh: innerHeight, scrollable: pop.scrollHeight > pop.clientHeight + 1,
      sizeIn: sr ? sr.top >= 0 && sr.bottom <= innerHeight : false, legendIn: lr ? lr.top >= 0 && lr.bottom <= innerHeight : false }
  })
  await shot("C2-filters-1536x730")
  await page.keyboard.press("Escape")
  console.log(`    [C2] ${JSON.stringify(res)}`)
  if (!res) bad("C2", "Filtres popover not found")
  else if (!res.sizeIn || !res.legendIn) bad("C2", "size control or legend unreachable at 730 px", JSON.stringify(res))
  else ok("C2", `popover ${res.top.toFixed(0)}–${res.bottom.toFixed(0)} in ${res.vh}; both sections reachable${res.scrollable ? " (scrolls)" : ""}`)
  await setSize(1440, 900)
})
S("C3", async () => {
  await setSize(820, 1000)
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const res = await page.evaluate((sel) => {
    const out = []
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect()
      if (!r.width || r.width >= 96 || !el.className.includes("outline-card")) continue
      const badges = [...el.querySelectorAll("*")].filter((e) => /^\d+ actes$|^\+\d+$/.test(e.textContent.trim()))
      out.push({ width: r.width, label: el.getAttribute("aria-label"), visibleBadges: badges.filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.textContent.trim()) })
    }
    return out
  }, BLOCK)
  await shot("C3-week-820")
  const withActs = res.filter((r) => r.label.split(" · ").length >= 5)
  if (!res.length) skip("C3", "no cascaded block under 96 px at 820 on this data")
  else if (res.some((r) => r.visibleBadges.length)) bad("C3", "a narrow cascaded block still paints a badge", JSON.stringify(res.filter((r) => r.visibleBadges.length)[0]))
  else if (!withActs.length) bad("C3", "narrow cascaded blocks' labels name no acts")
  else ok("C3", `${res.length} narrow cascaded block(s): no badge painted, label still names the acts`)
  await setSize(1440, 900)
})
S("C4", async () => {
  await page.evaluate(() => localStorage.setItem("theme", "dark"))
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  await shot("C4-dark-week-1440")
  await page.evaluate(() => localStorage.setItem("theme", "light"))
  ok("C4", "dark screenshot taken — judged by eye in the report")
})

// ── Tier D ──────────────────────────────────────────────────────────────────────────────────────────────────
S("D1", async () => {
  await page.evaluate((k) => localStorage.setItem(k, "large"), SIZE_KEY)
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const before = await allStarts()
  const m = await hourMetrics()
  await scrollGridTo(Math.round(1.5 * m.h))
  await page.waitForTimeout(300)
  const drag = async (hp, dy) => {
    await page.mouse.move(hp.x, hp.y, { steps: 2 })
    await page.mouse.down()
    await page.mouse.move(hp.x, hp.y + Math.sign(dy) * 12, { steps: 3 })
    await page.mouse.move(hp.x, hp.y + dy, { steps: 12 })
    await page.waitForTimeout(250)
    await page.mouse.up()
    await page.waitForTimeout(1200)
    const dlg = page.locator('[role="alertdialog"]:visible, [role="dialog"]:visible')
    const txt = (await dlg.count()) ? (await dlg.first().innerText()).slice(0, 160).replace(/\s+/g, " ") : ""
    const confirm = dlg.locator("button").filter({ hasText: /quand même|Déplacer|Confirmer|Oui/ })
    if (await confirm.count()) { await confirm.first().click(); await page.waitForTimeout(1800) }
    await closeDialogs()
    return txt
  }
  const hp = await hitPoint({ day: "2027-02-16", cascaded: true, last: true })
  if (!hp) { skip("D1", "no hittable cascaded block on Tue"); return }
  const said = await drag(hp, m.h)
  const after = await allStarts()
  const moved = Object.keys(before).filter((k) => before[k] !== after[k])
  const delta = moved.length === 1 ? (Date.parse(after[moved[0]]) - Date.parse(before[moved[0]])) / 60000 : null
  console.log(`    [D1] dragged « ${hp.label.slice(0, 50)} » · dialog: ${said || "none"}`)
  await shot("D1-after-drag")
  if (delta === 60) ok("D1", `cascaded block dragged 1 h → start +60 min (${before[moved[0]]} → ${after[moved[0]]})`)
  else bad("D1", `drag of a cascaded block moved ${moved.length} visit(s), delta ${delta}`)
  if (moved.length === 1) {
    // Put my own test visit back through the product (same gesture, −1 h), so the next run starts identical.
    const [name, hhmm] = hp.label.split(" · ")
    const [h, mi] = hhmm.split(":").map(Number)
    const newPrefix = `${name} · ${String(h + 1).padStart(2, "0")}:${String(mi).padStart(2, "0")}`
    const back = await page.evaluate(([sel, p]) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.getAttribute("aria-label")?.startsWith(p))
      if (!el) return null
      el.scrollIntoView({ block: "center" })
      const r = el.getBoundingClientRect()
      for (const [dx, dy] of [[8, 8], [8, 14], [r.width / 3, 8]]) {
        const x = r.left + dx, y = r.top + dy, at = document.elementFromPoint(x, y)
        if (at?.closest(sel) === el && !at.closest("[data-agenda-no-drag]")) return { x, y }
      }
      return null
    }, [BLOCK, newPrefix])
    if (back) await drag(back, -m.h)
    const restored = await allStarts()
    if (restored[moved[0]] !== before[moved[0]]) console.log(`    ⚠ D1 restore failed: ${restored[moved[0]]} (was ${before[moved[0]]})`)
    else console.log("    [D1] moved back through the product")
  }
})
S("D2", async () => {
  await open("date=2027-02-16&view=week&doctorId=all", 8)
  const cell = page.locator('[data-agenda-day="2027-02-16"][data-agenda-hour="15"]').first()
  await cell.scrollIntoViewIfNeeded()
  const box = await cell.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + 4)
  await page.waitForTimeout(1500)
  const dialog = page.locator('[role="dialog"]:visible').first()
  const has = await dialog.count()
  const values = has ? await dialog.locator("input").evaluateAll((els) => els.map((e) => e.value)) : []
  await shot("D2-create-15h")
  await closeDialogs()
  if (!has) bad("D2", "clicking an empty 15:00 cell opened no dialog")
  else if (!values.some((v) => /^15:00$/.test(v))) bad("D2", "create dialog not on 15:00", values.join(" | "))
  else ok("D2", "empty 15:00 cell (Grande) opens the create dialog on 15:00")
})
S("D3", async () => {
  await page.evaluate((k) => localStorage.removeItem(k), SIZE_KEY)
  await open("doctorId=all", 0)
  await page.waitForTimeout(2000)
  const z = await page.evaluate(() => {
    const line = [...document.querySelectorAll(".absolute.z-40.pointer-events-none")].find((e) => e.getBoundingClientRect().width > 50)
    return line ? getComputedStyle(line).zIndex : null
  })
  if (!z) bad("D3", "no « maintenant » line on today's week")
  else if (Number(z) <= 20) bad("D3", `line z-index ${z} not above the blocks' 20`)
  else ok("D3", `« maintenant » line present, z-index ${z} > 20`)
})
S("D4", async () => {
  await open("date=2027-02-16&view=day&doctorId=all", 10)
  const trigger = page.locator('button[aria-label^="Actions du rendez-vous de"]').filter({ visible: true }).first()
  if (!(await trigger.count())) { bad("D4", "no « ⋯ » on any Jour block"); return }
  await trigger.click()
  await page.waitForTimeout(600)
  const item = await page.locator('text=Reporter').filter({ visible: true }).count()
  await shot("D4-quick-actions")
  await page.keyboard.press("Escape")
  if (item) ok("D4", "« ⋯ » opens with « Reporter… »")
  else bad("D4", "« ⋯ » menu has no « Reporter »")
})
S("D5", async () => {
  for (const w of [820, 1180]) {
    await setSize(w, 900)
    await open("date=2027-02-16&view=week&doctorId=all", 8)
    const tops = await page.evaluate(() => {
      const f = document.querySelector('button[aria-label="Filtres de l\'agenda"]')
      const today = [...document.querySelectorAll("button")].find((b) => /aujourd/i.test(b.getAttribute("aria-label") ?? b.textContent ?? "") && b.getBoundingClientRect().width > 0)
      return [f, today].map((e) => e && e.getBoundingClientRect().width ? e.getBoundingClientRect().top : null)
    })
    await shot(`D5-bar-${w}`)
    if (tops.some((t) => t === null)) bad("D5", `bar controls not found at ${w}`, JSON.stringify(tops))
    else if (Math.abs(tops[0] - tops[1]) > 10) bad("D5", `Filtres and Aujourd'hui on different rows at ${w}`, JSON.stringify(tops))
    else ok("D5", `${w}: Filtres and Aujourd'hui on one row`)
  }
  await setSize(1440, 900)
})
S("D6", async () => {
  await open("date=2027-02-16&view=month&doctorId=all", 0)
  await page.waitForTimeout(1500)
  const plus = await page.locator("text=/\\+\\d+ autres/").filter({ visible: true }).count()
  const monthChips = await page.locator('button[aria-label*=" · "]').filter({ visible: true }).count()
  await shot("D6-month")
  if (!monthChips) bad("D6", "no month chips in February")
  else if (!plus) bad("D6", "no « +N autres » on the busy Wednesday")
  else ok("D6", `${monthChips} month chips, « +N autres » shown`)
})

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────
const consoleErrors = []
page.on("pageerror", (e) => consoleErrors.push(e.message))
for (const s of SCENARIOS) {
  try { await s.run() } catch (e) { bad(s.id, "threw", e.message.split("\n")[0]); await closeDialogs().catch(() => {}) }
}
await page.evaluate((k) => localStorage.removeItem(k), SIZE_KEY).catch(() => {})
await browser.close()
console.log("\n  page errors:", consoleErrors.length ? consoleErrors.slice(0, 5) : "none")
console.log(findings.length ? `\n  ${findings.length} finding(s):` : "\n  ALL CLEAR")
for (const f of findings) console.log("  ", JSON.stringify(f))
