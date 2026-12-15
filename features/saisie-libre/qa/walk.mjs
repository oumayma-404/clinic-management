// QA walk — Saisie libre (features/saisie-libre/qa/plan.md). One launch, every scenario, fixes nothing.
//
//   node features/saisie-libre/qa/walk.mjs            (QA_RUN=2 for the re-run; shots are suffixed with it)
//
// Isolated stack only: web :3099, API :5099 (database copy clinic_saisielibre_qa). Its own headless Chrome —
// never the Playwright-MCP profile. Signs in once through the BFF and once on the API, as e2e/global-setup does.
import { pathToFileURL, fileURLToPath } from "node:url"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "../../..")
const E2E = path.join(ROOT, "e2e")
const SHOTS = path.join(HERE, "shots")
fs.mkdirSync(SHOTS, { recursive: true })
const RUN = process.env.QA_RUN ?? "1"
const ORIGIN = process.env.QA_ORIGIN ?? "http://localhost:3099"
const API = process.env.QA_API ?? "http://localhost:5099/api"
if (/:3000|:5000/.test(ORIGIN + API)) throw new Error("this walk never runs against the shared :3000/:5000 stack")

const pw = await import(pathToFileURL(path.join(E2E, "node_modules", "playwright-core", "index.js")).href)
const chromium = pw.chromium ?? pw.default?.chromium
const creds = JSON.parse(fs.readFileSync(path.join(E2E, "credentials.local.json"), "utf8"))

// ── outcomes ───────────────────────────────────────────────────────────────────────────────────────────────
const findings = []
const results = []
const ok = (id, m) => { console.log(`  ✅ [${id}] ${m}`); results.push({ id, outcome: "pass", m }) }
const bad = (id, m, d = "") => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }); results.push({ id, outcome: "fail", m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ id, why }); results.push({ id, outcome: "skip", m: why }) }
const check = (id, cond, m, d = "") => (cond ? ok(id, m) : bad(id, m, d))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── auth ───────────────────────────────────────────────────────────────────────────────────────────────────
function totp(secret) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const c of secret.replace(/[\s=]/g, "").toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, "0")
  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
  const counter = Math.floor(Date.now() / 1000 / 30)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0)
  buf.writeUInt32BE(counter >>> 0, 4)
  const h = crypto.createHmac("sha1", bytes).update(buf).digest()
  const o = h[h.length - 1] & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1000000).toString().padStart(6, "0")
}
const signInBody = () => ({ email: creds.email, password: creds.password, ...(creds.totpSecret ? { totpCode: totp(creds.totpSecret) } : {}) })
const nextWindow = () => sleep((30 - (Math.floor(Date.now() / 1000) % 30) + 2) * 1000)

async function bffCookies() {
  const res = await fetch(`${ORIGIN}/bff/auth/local-login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signInBody()) })
  if (!res.ok) throw new Error(`BFF sign-in HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
  const host = new URL(ORIGIN).hostname
  return (res.headers.getSetCookie?.() ?? [])
    .map((raw) => {
      const [pair, ...attrs] = raw.split(";").map((s) => s.trim())
      const eq = pair.indexOf("=")
      const flags = new Map(attrs.map((a) => { const i = a.indexOf("="); return i === -1 ? [a.toLowerCase(), ""] : [a.slice(0, i).toLowerCase(), a.slice(i + 1)] }))
      return {
        name: pair.slice(0, eq), value: pair.slice(eq + 1), domain: host, path: flags.get("path") || "/",
        expires: flags.has("expires") ? Math.floor(new Date(flags.get("expires")).getTime() / 1000) : -1,
        httpOnly: flags.has("httponly"), secure: flags.has("secure"), sameSite: "Lax",
      }
    })
    .filter((c) => c.name && c.value)
}
let TOKEN = ""
async function apiLogin() {
  if (creds.totpSecret) await nextWindow()
  const res = await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signInBody()) })
  const raw = await res.text()
  if (!res.ok) throw new Error(`API sign-in HTTP ${res.status} ${raw.slice(0, 200)}`)
  TOKEN = JSON.parse(raw)?.value?.accessToken
  if (!TOKEN) throw new Error("API sign-in returned no token")
}

// ── API (arrange + reads) ──────────────────────────────────────────────────────────────────────────────────
async function call(method, p, body) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`${API}${p}`, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (res.status === 429) { await sleep((Number(res.headers.get("retry-after")) || 20) * 1000); continue }
    if (res.status === 401 && i === 0) { await apiLogin(); continue }
    const raw = await res.text()
    let json = null
    try { json = raw ? JSON.parse(raw) : null } catch { /* html */ }
    return { status: res.status, body: json, raw }
  }
  throw new Error(`${method} ${p}: still refused after retries`)
}
async function get(p) {
  const r = await call("GET", p)
  if (r.status >= 300) throw new Error(`GET ${p} → ${r.status} ${r.raw.slice(0, 200)}`)
  return r.body?.value ?? r.body
}
async function post(p, b) {
  const r = await call("POST", p, b)
  if (r.status >= 300) throw new Error(`POST ${p} → ${r.status} ${r.raw.slice(0, 300)}`)
  return r.body?.value ?? r.body
}
const records = async (pid) => { const r = await get(`/patients/${pid}/dental-records`); return r.items ?? r }
const notes = async (pid) => (await get(`/invoices?patientId=${pid}&pageSize=50`)).items ?? []
const toClose = async (pid) => ((await get(`/appointments/to-close?patientId=${pid}&page=1&pageSize=50`)).visits?.items ?? [])
const mil = (n) => Math.round(Number(n ?? 0) * 1000)

// ── dates ──────────────────────────────────────────────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, "0")
const daysAgo = (n, h = 10) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 0, 0, 0); return d }
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const dmy = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
const dmyhm = (d) => `${dmy(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`

// ── browser helpers ────────────────────────────────────────────────────────────────────────────────────────
const consoleErrors = []
const sheetOf = (page) => page.locator('[role="dialog"]').filter({ has: page.locator("#saisie-libre-form") })
const ficheOf = (page) => page.locator('[role="dialog"]').filter({ hasText: "Actes de la séance" })
const alertOf = (page) => page.locator('[role="alertdialog"]')
const bandOf = (page) => page.locator("section").filter({ has: page.locator("h2", { hasText: /^Historique$/ }) }).first()
const visible = (loc) => loc.locator("visible=true").first()

async function shot(page, name, loc) {
  const file = path.join(SHOTS, `${name}-run${RUN}.png`)
  try {
    await page.bringToFront()
    await page.mouse.move(0, 0)
    await sleep(400)
    if (loc) await loc.screenshot({ path: file, timeout: 15_000 })
    else await page.screenshot({ path: file, timeout: 15_000 })
  } catch (e) { console.log(`     (screenshot ${name} failed: ${e.message.split("\n")[0]})`) }
  return path.relative(ROOT, file)
}
async function snoozeReviews(page) {
  try {
    if (!page.url().startsWith(ORIGIN)) return
    const reviews = (await get("/notifications/pending-reviews")) ?? []
    const map = Object.fromEntries(reviews.map((r) => [r.id, Date.now() + 86_400_000]))
    await page.evaluate(([k, m]) => {
      const cur = JSON.parse(localStorage.getItem(k) || "{}")
      localStorage.setItem(k, JSON.stringify({ ...cur, ...m }))
    }, ["clinic:pvr-snooze", map])
  } catch { /* best effort */ }
}
async function dismissPrompt(page) {
  const later = page.getByRole("button", { name: /^Plus tard$/ })
  for (let g = 0; g < 3; g++) {
    if ((await later.count()) === 0) return
    await later.first().click({ timeout: 3_000 }).catch(() => {})
    await sleep(300)
  }
}
async function go(page, route) {
  await snoozeReviews(page)
  await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: 60_000 })
  if (page.url().includes("/login")) throw new Error(`landed on /login for ${route}`)
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {})
  await dismissPrompt(page)
}
/** The patient page, with the band's data in (a skeleton is not a screen). */
async function patientPage(page, pid, waitFor) {
  await go(page, `/patients/${pid}`)
  await bandOf(page).waitFor({ timeout: 30_000 })
  if (waitFor) await waitFor.waitFor({ timeout: 30_000 })
  else await sleep(800)
}
async function closeDialogs(page) {
  for (let g = 0; g < 4; g++) {
    if (await alertOf(page).isVisible().catch(() => false)) {
      const discard = alertOf(page).getByRole("button", { name: /^Abandonner$/ })
      if (await discard.isVisible().catch(() => false)) await discard.click()
      else await page.keyboard.press("Escape")
      await sleep(300)
      continue
    }
    if (await page.locator('[role="dialog"]').first().isVisible().catch(() => false)) {
      await page.keyboard.press("Escape")
      await sleep(400)
      continue
    }
    return
  }
}
async function toastSeen(page, ms = 6_000) {
  try { await page.locator("[data-sonner-toast]").first().waitFor({ timeout: ms }); return true } catch { return false }
}
const mainOverflow = (page) =>
  page.evaluate(() => { const m = document.querySelector("main"); return m ? m.scrollWidth - m.clientWidth : -1 })

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
console.log(`\n  QA walk — saisie libre · run ${RUN} · ${ORIGIN} · ${API}\n`)
const cookies = await bffCookies()
await apiLogin()

// ── arrange ────────────────────────────────────────────────────────────────────────────────────────────────
const S = {}
{
  const pts = await get("/procedure-types")
  const all = Array.isArray(pts) ? pts : (pts.items ?? [])
  S.act = all.find((a) => (a.defaultSteps ?? []).length === 0 && Number(a.defaultCost) > 0 && a.isActive !== false)
  const status = await get("/clinics/user-status")
  S.dentistId = (status?.doctors ?? []).find((d) => d?.id && d.isActive !== false)?.id
  const stamp = Date.now().toString(36)
  const P = await post("/patients", { firstName: "QA", lastName: `Libre-${stamp}`, phone: null })
  S.P = { id: P.id, name: `QA Libre-${stamp}` }
  const Q = await post("/patients", { firstName: "QA", lastName: `Vide-${stamp}`, phone: null })
  S.Q = { id: Q.id, name: `QA Vide-${stamp}` }
  const visit = (when) => post("/appointments", {
    patientId: S.P.id, appointmentDateTime: when.toISOString(), durationMinutes: 30, doctorId: S.dentistId,
    procedures: [{ procedureTypeId: S.act.id, agreedCost: null }], allowOutsideWorkingHours: true, allowOverlap: true,
  })
  S.V1at = daysAgo(1, 10); S.V2at = daysAgo(2, 11); S.Fat = daysAgo(5)
  S.V1 = await visit(S.V1at)
  S.V2 = await visit(S.V2at)
  const f = await call("POST", `/patients/${S.P.id}/dental-records`, {
    patientId: S.P.id, interventionDate: `${isoDay(S.Fat)}T00:00:00`, amountPaid: 60, paymentMethod: "Cash",
    isAdultTeeth: true, notes: ["Sensibilité 16 au froid"], importantNotes: [],
    acts: [{ procedureTypeId: S.act.id, procedureName: S.act.name, cost: 100, unitCost: null, isPerTooth: false, toothNumbers: [16], ponticToothNumbers: [], resultingCondition: null, surfaces: null, note: null }],
  })
  if (f.status !== 200) throw new Error(`arrange fiche: ${f.status} ${f.raw.slice(0, 300)}`)
  S.F = f.body?.value ?? f.body
  S.today = new Date()
  console.log(`  arranged: patient ${S.P.name} (${S.P.id}) · empty ${S.Q.name} · act « ${S.act.name} » ${S.act.defaultCost} DT`)
  console.log(`  V1 ${dmyhm(S.V1at)} (${S.V1.id}) · V2 ${dmyhm(S.V2at)} (${S.V2.id}) · fiche ${dmy(S.Fat)} 100/60 (${S.F.id})\n`)
}

const browser = await chromium.launch({ channel: "chrome", headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "fr-FR", timezoneId: "Africa/Tunis" })
await ctx.addCookies(cookies)
const page = await ctx.newPage()
page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message.split("\n")[0]}`))
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)) })
const navs = []
page.on("framenavigated", (f) => { if (f === page.mainFrame()) navs.push(f.url()) })
await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded" })

const today = () => dmy(S.today)
const SCENARIOS = []
const scenario = (id, run) => SCENARIOS.push({ id, run })

// ── B7 · a failed records read is said, never « Aucune séance » ─────────────────────────────────────────────
scenario("B7", async () => {
  const pattern = `**/patients/${S.P.id}/dental-records**`
  await page.route(pattern, (r) => (r.request().method() === "GET" ? r.abort() : r.continue()))
  await go(page, `/patients/${S.P.id}`)
  const band = bandOf(page)
  await band.waitFor({ timeout: 30_000 })
  const alert = band.getByText("Les séances n'ont pas pu être lues.")
  const shown = await alert.waitFor({ timeout: 20_000 }).then(() => true, () => false)
  const text = (await band.innerText()).replace(/\s+/g, " ")
  check("B7", shown && !/Aucune séance enregistrée/.test(text), "a failed read says so, with no « Aucune séance »", text.slice(0, 200))
  await shot(page, "B7-failed-read", band)
  await page.unroute(pattern)
  const retry = band.getByRole("button", { name: "Réessayer" })
  if (await retry.isVisible().catch(() => false)) {
    await retry.click()
    const back = await band.getByRole("button", { name: `Ouvrir la fiche de soins du ${dmy(S.Fat)}` }).waitFor({ timeout: 20_000 }).then(() => true, () => false)
    check("B7", back, "« Réessayer » loads the rows")
  } else bad("B7", "no « Réessayer » in the band")
})

// ── A1 · the band lists fiche + undocumented visits, newest first, with money ──────────────────────────────
scenario("A1", async () => {
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la fiche de soins du ${dmy(S.Fat)}` }))
  const band = bandOf(page)
  const head = (await band.innerText()).replace(/\s+/g, " ")
  check("A1", /2 à compléter/.test(head), "« 2 à compléter » in the band", head.slice(0, 160))
  const fiche = (await band.getByRole("button", { name: `Ouvrir la fiche de soins du ${dmy(S.Fat)}` }).innerText()).replace(/\s+/g, " ")
  check("A1", /60,000/.test(fiche) && /reste 40,000/.test(fiche), "the fiche row shows 60,000 paid and « reste 40,000 »", fiche)
  const rows = await band.locator("ul > li").evaluateAll((lis) => lis.map((li) => li.innerText.replace(/\s+/g, " ").trim()))
  console.log(`     rows: ${JSON.stringify(rows)}`)
  const order = [dmy(S.V1at), dmy(S.V2at), dmy(S.Fat)].map((d) => rows.findIndex((r) => r.includes(d)))
  check("A1", order.every((i, k) => i === k), "newest first: V1, V2, fiche", JSON.stringify(order))
  await shot(page, "A1-band-1440", band)
  await page.setViewportSize({ width: 390, height: 844 })
  await sleep(600)
  await shot(page, "A1-band-390", bandOf(page))
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── D6 · every fiche-modal opener still opens the FICHE modal for a fiche ─────────────────────────────────────
scenario("D6", async () => {
  const opened = async (label) => {
    const isFiche = await ficheOf(page).waitFor({ timeout: 15_000 }).then(() => true, () => false)
    const isSheet = await sheetOf(page).isVisible().catch(() => false)
    check("D6", isFiche && !isSheet, `${label} → « Fiche de soins » modal`)
    await closeDialogs(page)
  }
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la fiche de soins du ${dmy(S.Fat)}` }))
  await bandOf(page).getByRole("button", { name: `Ouvrir la fiche de soins du ${dmy(S.Fat)}` }).click()
  await opened("Historique row")
  const tabPencil = visible(page.getByRole("button", { name: `Modifier la fiche du ${dmy(S.Fat)}` }))
  if (await tabPencil.isVisible().catch(() => false)) { await tabPencil.click(); await opened("Fiches tab pencil") }
  else bad("D6", "Fiches tab pencil « Modifier la fiche du … » not found")
  const notePencil = visible(page.getByRole("button", { name: `Modifier la note de la fiche du ${dmy(S.Fat)}` }))
  if (await notePencil.isVisible().catch(() => false)) { await notePencil.click(); await opened("notes-strip pencil") }
  else bad("D6", "notes-strip pencil for the fiche's note not found")
  await go(page, `/patients/${S.P.id}?editRecord=${S.F.id}`)
  await opened("?editRecord=<fiche>")
  await go(page, `/patients/${S.P.id}?addRecord=1`)
  const isFiche = await ficheOf(page).waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check("D6", isFiche && !(await sheetOf(page).isVisible().catch(() => false)), "?addRecord=1 → an empty fiche modal")
  await closeDialogs(page)
})

// ── B1 / B2 / B3 · refusals and the discard guard on a new saisie ────────────────────────────────────────────
scenario("B1-B3", async () => {
  await patientPage(page, S.P.id)
  const before = (await records(S.P.id)).length
  await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const title = await sheet.getByRole("heading").first().innerText().catch(() => "")
  check("A2", title.trim() === "Saisie libre", "the header button opens « Saisie libre »", title)
  const visitText = (await sheet.locator("#libre-visit").innerText()).trim()
  check("A2", /^Aucun$/.test(visitText), "a new saisie defaults to « Aucun » rendez-vous", visitText)
  const dateVal = await sheet.locator("#libre-date").inputValue()
  check("A2", dateVal === isoDay(S.today), "the date defaults to today", dateVal)

  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  const b1 = await sheet.getByText("Écrivez une note ou un montant.").waitFor({ timeout: 4_000 }).then(() => true, () => false)
  check("B1", b1 && (await sheet.isVisible()), "empty save is refused in the sheet: « Écrivez une note ou un montant. »")

  await sheet.locator("#libre-amount").fill("abc")
  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  const b2 = await sheet.getByText("Montant invalide.").waitFor({ timeout: 4_000 }).then(() => true, () => false)
  check("B2", b2, "« abc » is refused: « Montant invalide. »")
  await sheet.locator("#libre-amount").fill("")

  await sheet.locator("#libre-note").fill("Brouillon à jeter")
  await sheet.getByRole("button", { name: /^Annuler$/ }).click()
  const asked = await alertOf(page).getByText("Abandonner les modifications ?").waitFor({ timeout: 4_000 }).then(() => true, () => false)
  check("B3", asked, "Annuler after typing asks « Abandonner les modifications ? »")
  if (asked) {
    await alertOf(page).getByRole("button", { name: "Continuer la saisie" }).click()
    await sleep(300)
    const kept = await sheet.locator("#libre-note").inputValue().catch(() => "")
    check("B3", kept === "Brouillon à jeter", "« Continuer la saisie » keeps the typed note", kept)
    await sheet.getByRole("button", { name: /^Annuler$/ }).click()
    await alertOf(page).getByRole("button", { name: /^Abandonner$/ }).click()
  }
  const closed = await sheet.waitFor({ state: "hidden", timeout: 5_000 }).then(() => true, () => false)
  const after = (await records(S.P.id)).length
  check("B1-B3", closed && after === before, "discarded: sheet closed, nothing written", `records ${before} → ${after}`)
})

// ── A2 / A3 / D1 / D2 · a saisie libre of 50 DT from the band ───────────────────────────────────────────────
scenario("A2", async () => {
  await patientPage(page, S.P.id)
  await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sheet.locator("#libre-note").fill("Acompte couronne")
  await sheet.locator("#libre-amount").fill("50")
  const method = (await sheet.locator("#libre-method").innerText().catch(() => "")).trim()
  check("A2", /Esp[eè]ces/i.test(method), "the mode defaults to Espèces", method)
  await shot(page, "A2-sheet-filled-1440", sheet)
  await sheet.getByRole("button", { name: /^Enregistrer — 50,000/ }).click()
  const closed = await sheet.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false)
  const toast = await toastSeen(page)
  check("A2", closed && toast, "saved: sheet closed with a toast", `closed=${closed} toast=${toast}`)
  const row = bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` })
  const seen = await row.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  const t = seen ? (await row.innerText()).replace(/\s+/g, " ") : ""
  check("A2", /Saisie libre/.test(t) && /Acompte couronne/.test(t) && /50,000/.test(t), "the band row reads « Saisie libre · Acompte couronne · 50,000 DT »", t)
  await shot(page, "A2-band-after", bandOf(page))
})
scenario("A3", async () => {
  const recs = await records(S.P.id)
  const l1 = recs.find((r) => r.kind === "Libre" && (r.notes ?? []).join(" ").includes("Acompte couronne"))
  S.L1 = l1
  if (!l1) return bad("A3", "no Libre record found", JSON.stringify(recs.map((r) => [r.kind, r.notes])))
  check("A3", mil(l1.cost) === mil(50) && mil(l1.amountPaid) === mil(50) && !l1.appointmentId && (l1.acts ?? []).length === 0,
    "Kind Libre · cost 50 · paid 50 · no visit · no act", JSON.stringify({ cost: l1.cost, paid: l1.amountPaid, appt: l1.appointmentId, acts: (l1.acts ?? []).length }))
  const ns = (await notes(S.P.id)).filter((n) => n.status !== "Cancelled" && mil(n.totalTtc) === mil(50))
  S.L1note = ns[0]
  check("A3", ns.length === 1 && mil(ns[0].amountCollected) === mil(50), "one note of 50, collected 50", JSON.stringify(ns.map((n) => [n.number, n.totalTtc, n.amountCollected, n.status])))
})
scenario("D1", async () => {
  const sum = await get(`/patients/${S.P.id}/billing-summary`)
  check("D1", mil(sum.totalOutstanding) === mil(40), "billing summary: the patient still owes 40 (the fiche's), not more", JSON.stringify({ totalOutstanding: sum.totalOutstanding }))
  const btn = page.getByRole("button", { name: /^Reste à payer .* — voir le détail et encaisser$/ })
  const label = await btn.first().getAttribute("aria-label").catch(() => null)
  check("D1", label != null && /40,000/.test(label), "identity strip « Reste à payer » reads 40,000 DT", String(label))
})
scenario("D2", async () => {
  const d = isoDay(S.today)
  const l = await get(`/billing/caisse/ledger?fromDay=${d}&toDay=${d}&page=1&pageSize=200`)
  const mine = (l.movements ?? []).filter((m) => m.patientId === S.P.id && !m.isVoided)
  check("D2", mine.length === 1 && mil(mine[0].amount) === mil(50), "la caisse today: one 50 DT movement for this patient", JSON.stringify(mine.map((m) => [m.amount, m.kind, m.method ?? m.paymentMethod])))
})

// ── C4 · reopen, save unchanged: nothing moves ──────────────────────────────────────────────────────────────
scenario("C4", async () => {
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }))
  await bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const title = (await sheet.getByRole("heading").first().innerText()).trim()
  const note = await sheet.locator("#libre-note").inputValue()
  const amount = await sheet.locator("#libre-amount").inputValue()
  check("C4", title === "Modifier la saisie libre" && note === "Acompte couronne" && /^50/.test(amount), "reopens on its own sheet with note and amount", JSON.stringify({ title, note, amount }))
  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  const corrected = await alertOf(page).getByText(/Corriger la note/).waitFor({ timeout: 3_000 }).then(() => true, () => false)
  const closed = await sheet.waitFor({ state: "hidden", timeout: 10_000 }).then(() => true, () => false)
  if (corrected) await closeDialogs(page)
  const live = (await notes(S.P.id)).filter((n) => n.status !== "Cancelled" && mil(n.totalTtc) === mil(50))
  check("C4", !corrected && closed && live.length === 1 && live[0].id === S.L1note?.id, "unchanged save: no correction, same single note", JSON.stringify({ corrected, closed, live: live.map((n) => n.number) }))
})

// ── A7 · Fiches tab rows (table + cards) ──────────────────────────────────────────────────────────────────────
scenario("A7", async () => {
  await patientPage(page, S.P.id)
  const tab = page.getByRole("tab", { name: /Fiches de soins/ })
  if (await tab.isVisible().catch(() => false)) await tab.click()
  const row = visible(page.locator("tr", { hasText: "Acompte couronne" }))
  const has = await row.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  const t = has ? (await row.innerText()).replace(/\s+/g, " ") : ""
  check("A7", /Saisie libre/.test(t) && !/Soins dentaires/.test(t), "table row titled « Saisie libre » with its note", t.slice(0, 200))
  await shot(page, "A7-fiches-table-1440", visible(page.locator("table").filter({ hasText: "Acompte couronne" })))
  const pencil = visible(page.getByRole("button", { name: `Modifier la saisie libre du ${today()}` }))
  if (await pencil.isVisible().catch(() => false)) {
    await pencil.click()
    const isSheet = await sheetOf(page).waitFor({ timeout: 10_000 }).then(() => true, () => false)
    check("A7", isSheet && !(await ficheOf(page).isVisible().catch(() => false)), "its pencil opens the sheet, not the fiche modal")
    await closeDialogs(page)
  } else bad("A7", "pencil « Modifier la saisie libre du … » not found")
  await page.setViewportSize({ width: 390, height: 844 })
  await sleep(800)
  const card = visible(page.locator("li, article, [role='listitem']", { hasText: "Acompte couronne" }).filter({ hasNotText: "Historique" }))
  const ct = (await card.innerText().catch(() => "")).replace(/\s+/g, " ")
  check("A7", /Saisie libre/.test(ct) && !/Soins dentaires/.test(ct), "card form (390) titled « Saisie libre »", ct.slice(0, 200))
  await card.scrollIntoViewIfNeeded().catch(() => {})
  await shot(page, "A7-fiches-cards-390", card)
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── D10 / D7 · the notes strip names the libre, and every libre door opens the sheet ──────────────────────────
scenario("D10-D7", async () => {
  await patientPage(page, S.P.id)
  const pencil = visible(page.getByRole("button", { name: `Modifier la note de la saisie libre du ${today()}` }))
  const has = await pencil.isVisible().catch(() => false)
  if (!has) return bad("D10", "no notes-strip line/pencil for the libre's note")
  const line = (await pencil.locator("xpath=ancestor::li[1]").innerText().catch(async () => await pencil.locator("xpath=..").innerText())).replace(/\s+/g, " ")
  check("D10", /Acompte couronne/.test(line) && !/Soins dentaires/.test(line), "the notes strip names the libre's note without « Soins dentaires »", line)
  await shot(page, "D10-notes-strip", visible(page.locator("li", { hasText: "Acompte couronne" }).filter({ has: page.getByRole("button", { name: /Modifier la note/ }) })))
  await pencil.click()
  const isSheet = await sheetOf(page).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  check("D7", isSheet && !(await ficheOf(page).isVisible().catch(() => false)), "notes-strip pencil on a libre → the sheet")
  await closeDialogs(page)
  await go(page, `/patients/${S.P.id}?editRecord=${S.L1.id}`)
  const viaLink = await sheetOf(page).waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check("D7", viaLink && !(await ficheOf(page).isVisible().catch(() => false)), "?editRecord=<libre> → the sheet")
  await closeDialogs(page)
})

// ── A6 · « Saisie libre » on an amber row fixes the visit and its day ───────────────────────────────────────
scenario("A6", async () => {
  await patientPage(page, S.P.id)
  const btn = bandOf(page).getByRole("button", { name: `Saisie libre pour la séance du ${dmyhm(S.V2at)}` })
  if (!(await btn.isVisible().catch(() => false))) return bad("A6", "amber row « Saisie libre » for V2 not found")
  await btn.click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const v = (await sheet.locator("#libre-visit").innerText()).trim()
  const d = await sheet.locator("#libre-date").inputValue()
  const isSelect = await sheet.locator("#libre-visit[role='combobox'], button#libre-visit").count()
  check("A6", v.includes(dmy(S.V2at)) && isSelect === 0, "the visit is fixed (read-only) and named", v)
  check("A6", d === isoDay(S.V2at), "the date is the visit's day", d)
  await sheet.getByRole("button", { name: /^Annuler$/ }).click()
  const asked = await alertOf(page).isVisible().catch(() => false)
  check("A6", !asked, "an untouched sheet closes without a discard question")
  await closeDialogs(page)
  const recs = await records(S.P.id)
  check("A6", !recs.some((r) => r.appointmentId === S.V2.id), "nothing written for V2")
})

// ── A4 / A5 / D3 · « À clôturer » → « Saisie libre » closes the séance ─────────────────────────────────────────
scenario("A4", async () => {
  await go(page, "/a-cloturer")
  const venu = visible(page.getByRole("button", { name: `${S.P.name} est venu` }))
  const listed = await venu.waitFor({ timeout: 30_000 }).then(() => true, () => false)
  if (!listed) return skip("A4", "the patient's visits are not on « À clôturer » yet (progress job?)")
  await venu.click()
  const libre = visible(page.getByRole("button", { name: `Saisie libre pour la séance de ${S.P.name}` }))
  const offered = await libre.waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check("A4", offered, "the fiche step offers « Saisie libre » beside « Remplir la fiche de soins »")
  if (!offered) return
  await shot(page, "A4-a-cloturer-row", visible(page.locator("li, tr", { has: libre })))
  await libre.click()
  await page.waitForURL(new RegExp(`/patients/${S.P.id}`), { timeout: 30_000 })
  const sheet = sheetOf(page)
  const opened = await sheet.waitFor({ timeout: 30_000 }).then(() => true, () => false)
  if (!opened) return bad("A4", "the sheet did not open on the patient page", page.url())
  // « Rendez-vous lié » is the honest placeholder until the patient's RDVs arrive — poll for the label, don't read once.
  const first = (await sheet.locator("#libre-visit").innerText()).trim()
  let v = first
  for (let i = 0; i < 40 && !v.includes(dmy(S.V1at)); i++) { await sleep(250); v = (await sheet.locator("#libre-visit").innerText()).trim() }
  const d = await sheet.locator("#libre-date").inputValue()
  check("A4", v.includes(dmy(S.V1at)), "the sheet names the visit (V1)", JSON.stringify({ first, settled: v }))
  check("A4", d === isoDay(S.V1at), "the date is the visit's day", d)
  await sheet.locator("#libre-note").fill("Contrôle, rien à signaler")
  await sheet.getByRole("button", { name: /^Enregistrer$/ }).click()
  const closed = await sheet.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false)
  check("A4", closed, "saved and closed")
  await go(page, "/a-cloturer")
  await sleep(1500)
  const remaining = await page.getByText(S.P.name, { exact: false }).locator("visible=true").count()
  const stillV1 = (await toClose(S.P.id)).some((x) => x.appointmentId === S.V1.id)
  check("A4", !stillV1 && remaining >= 1, "V1 left « À clôturer », V2 is still there", `stillV1=${stillV1} visibleRows=${remaining}`)
})
scenario("A5", async () => {
  const l2 = (await records(S.P.id)).find((r) => r.appointmentId === S.V1.id)
  S.L2 = l2
  check("A5", l2?.kind === "Libre" && mil(l2.amountPaid) === 0, "V1's record is a Libre with nothing paid", JSON.stringify(l2 && { kind: l2.kind, paid: l2.amountPaid }))
  const ns = (await notes(S.P.id)).filter((n) => n.dentalRecordId === l2?.id)
  check("A5", ns.length === 0, "no note for a 0 DT saisie", JSON.stringify(ns.map((n) => n.number)))
})
scenario("D3", async () => {
  const rows = (await get("/appointments/to-collect")) ?? []
  const mine = rows.filter((r) => r.patientId === S.P.id)
  check("D3", mine.length === 0, "« À encaisser » lists no séance of this patient", JSON.stringify(mine))
})

// ── D9 · « Remplir la fiche de soins » from « À clôturer » is unchanged ──────────────────────────────────────
scenario("D9", async () => {
  await go(page, "/a-cloturer")
  const venu = visible(page.getByRole("button", { name: `${S.P.name} est venu` }))
  if (!(await venu.waitFor({ timeout: 20_000 }).then(() => true, () => false))) return skip("D9", "V2 not listed on « À clôturer »")
  await venu.click()
  const fiche = visible(page.getByRole("button", { name: `Remplir la fiche de soins de ${S.P.name}` }))
  if (!(await fiche.waitFor({ timeout: 15_000 }).then(() => true, () => false))) return bad("D9", "no « Remplir la fiche de soins » after « est venu »")
  navs.length = 0
  await fiche.click()
  await page.waitForURL(new RegExp(`/patients/${S.P.id}`), { timeout: 30_000 })
  const isFiche = await ficheOf(page).waitFor({ timeout: 30_000 }).then(() => true, () => false)
  const viaVisit = navs.some((u) => u.includes("addRecord=1") && u.includes(S.V2.id))
  check("D9", isFiche && viaVisit && !(await sheetOf(page).isVisible().catch(() => false)), "lands on the fiche modal for V2", JSON.stringify(navs.slice(0, 3)))
  await closeDialogs(page)
  check("D9", !(await records(S.P.id)).some((r) => r.appointmentId === S.V2.id), "closing it wrote nothing")
})

// ── D11 · the patient summary titles a libre ─────────────────────────────────────────────────────────────────
scenario("D11", async () => {
  await go(page, "/patients")
  const search = visible(page.locator("main").getByPlaceholder("Nom ou téléphone…"))
  if (!(await search.isVisible().catch(() => false))) return skip("D11", "patients search box not found")
  await search.fill(S.P.name.replace("QA ", ""))
  const sum = visible(page.getByRole("button", { name: `Voir le résumé de ${S.P.name}` }))
  if (!(await sum.waitFor({ timeout: 20_000 }).then(() => true, () => false))) return skip("D11", "« Voir le résumé » not found for the patient")
  await sum.click()
  const dlg = page.locator('[role="dialog"]').last()
  await dlg.waitFor({ timeout: 10_000 })
  await sleep(1500)
  const t = (await dlg.innerText()).replace(/\s+/g, " ")
  console.log(`     summary text: ${t.slice(0, 400)}`)
  check("D11", /Saisie libre/.test(t) && !/Soins dentaires/.test(t), "the summary titles the libres « Saisie libre », never « Soins dentaires »", t.match(/.{0,60}(Soins dentaires|Saisie libre).{0,60}/)?.[0] ?? "")
  await shot(page, "D11-summary", dlg)
  await closeDialogs(page)
})

// ── C5 · stale version: « Recharger » ────────────────────────────────────────────────────────────────────────
scenario("C5", async () => {
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }))
  await bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const cur = (await records(S.P.id)).find((r) => r.id === S.L1.id)
  const put = await call("PUT", `/patients/${S.P.id}/dental-records/${S.L1.id}`, {
    id: S.L1.id, patientId: S.P.id, interventionDate: cur.interventionDate, amountPaid: 50, paymentMethod: "Cash",
    isAdultTeeth: true, acts: [], notes: ["Acompte couronne (modifié ailleurs)"], importantNotes: [], version: cur.version,
  })
  if (put.status !== 200) return bad("C5", "arrange: the concurrent API edit was refused", `${put.status} ${put.raw.slice(0, 200)}`)
  await sheet.locator("#libre-note").fill("Acompte couronne — vu")
  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  const reload = sheet.getByRole("button", { name: "Recharger" })
  const offered = await reload.waitFor({ timeout: 8_000 }).then(() => true, () => false)
  const banner = (await sheet.innerText()).replace(/\s+/g, " ")
  check("C5", offered, "a stale save is refused with « Recharger »", banner.slice(-200))
  if (!offered) return closeDialogs(page)
  await shot(page, "C5-conflict", sheet)
  await reload.click()
  await sleep(1500)
  const note = await sheet.locator("#libre-note").inputValue()
  const named = (await sheet.locator('[role="status"]').allInnerTexts()).join(" | ")
  check("C5", note === "Acompte couronne (modifié ailleurs)" && named.length > 0, "both changed the note: the colleague's wins and the part is named", JSON.stringify({ note, named }))
  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  const closed = await sheet.waitFor({ state: "hidden", timeout: 10_000 }).then(() => true, () => false)
  if (!closed) await closeDialogs(page)
  check("C5", closed, "the save after « Recharger » goes through")
})

// ── B6 · lowering a billed libre's amount goes through « Corriger la note » ──────────────────────────────────
scenario("B6", async () => {
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }))
  await bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sheet.locator("#libre-amount").fill("45")
  await sheet.getByRole("button", { name: /^Enregistrer — 45,000/ }).click()
  const dlg = alertOf(page)
  const shown = await dlg.getByText(/Corriger la note/).first().waitFor({ timeout: 8_000 }).then(() => true, () => false)
  const txt = shown ? (await dlg.innerText()).replace(/\s+/g, " ") : (await sheet.innerText()).replace(/\s+/g, " ").slice(-200)
  check("B6", shown, "« Corriger la note … » is offered", txt.slice(0, 300))
  if (!shown) return closeDialogs(page)
  await shot(page, "B6-correction", dlg)
  await dlg.getByRole("button", { name: /^Corriger$/ }).click()
  const done = await sheet.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false)
  const ns = await notes(S.P.id)
  const live = ns.filter((n) => n.status !== "Cancelled" && n.dentalRecordId === S.L1.id)
  const old = ns.find((n) => n.id === S.L1note?.id)
  const liveByTotal = ns.filter((n) => n.status !== "Cancelled" && mil(n.totalTtc) === mil(45))
  check("B6", done && old?.status === "Cancelled" && (live.length === 1 ? mil(live[0].amountCollected) === mil(45) : liveByTotal.length === 1 && mil(liveByTotal[0].amountCollected) === mil(45)),
    "corrected: old note Cancelled, one live note collected 45", JSON.stringify(ns.map((n) => [n.number, n.totalTtc, n.amountCollected, n.status])))
})

// ── B4 · « Compléter en fiche » turns the libre into a fiche ─────────────────────────────────────────────────
scenario("B4", async () => {
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }))
  await bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${today()}` }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sheet.getByRole("button", { name: /Compléter en fiche/ }).click()
  const fiche = ficheOf(page)
  const open = await fiche.waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check("B4", open && !(await sheetOf(page).isVisible().catch(() => false)), "« Compléter en fiche » hands over to the fiche modal")
  if (!open) return
  const search = fiche.getByPlaceholder(/Rechercher un acte/)
  if (!(await search.isVisible().catch(() => false))) await fiche.getByRole("button", { name: /Ajouter (un autre )?acte/ }).click()
  await fiche.getByPlaceholder(/Rechercher un acte/).fill(S.act.name)
  await fiche.getByPlaceholder(/Rechercher un acte/).press("Enter")
  await sleep(500)
  await shot(page, "B4-fiche-from-libre", fiche)
  await fiche.getByRole("button", { name: /^Enregistrer la séance|^Enregistrer$/ }).last().click()
  const correction = await alertOf(page).getByText(/Corriger la note/).first().waitFor({ timeout: 8_000 }).then(() => true, () => false)
  if (correction) await alertOf(page).getByRole("button", { name: /^Corriger$/ }).click()
  const closed = await fiche.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false)
  if (!closed) await closeDialogs(page)
  const r = (await records(S.P.id)).find((x) => x.id === S.L1.id)
  check("B4", closed && r?.kind === "Fiche" && (r.acts ?? []).some((a) => a.procedureTypeId === S.act.id), "the same record is now a Fiche with the act", JSON.stringify({ closed, correction, kind: r?.kind, acts: (r?.acts ?? []).map((a) => a.procedureName) }))
  const row = bandOf(page).getByRole("button", { name: `Ouvrir la fiche de soins du ${today()}` })
  const t = await row.innerText().catch(() => "")
  check("B4", t.includes(S.act.name), "the Historique row now names the act", t.replace(/\s+/g, " "))
})

// ── B5 · deleting a libre ──────────────────────────────────────────────────────────────────────────────────
scenario("B5", async () => {
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${dmy(S.V1at)}` }))
  await bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${dmy(S.V1at)}` }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const del = sheet.getByRole("button", { name: /^Supprimer$/ })
  if (!(await del.isVisible().catch(() => false))) return skip("B5", "no « Supprimer » for this account (role gate)")
  await del.click()
  const dlg = alertOf(page)
  await dlg.waitFor({ timeout: 8_000 })
  const title = (await dlg.getByRole("heading").first().innerText()).trim()
  const body = (await dlg.innerText()).replace(/\s+/g, " ")
  await shot(page, "B5-delete-confirm", dlg)
  check("B5", body.includes(`Saisie libre du ${dmy(S.V1at)}`), "the confirm names « Saisie libre du … »", body.slice(0, 200))
  check("B5", /saisie libre/i.test(title), "the confirm's TITLE names what it destroys (a saisie libre)", title)
  await dlg.getByRole("button", { name: /^Supprimer/ }).last().click()
  await dlg.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {})
  const gone = await bandOf(page).getByRole("button", { name: `Ouvrir la saisie libre du ${dmy(S.V1at)}` }).waitFor({ state: "detached", timeout: 10_000 }).then(() => true, () => false)
  const back = await bandOf(page).getByRole("button", { name: `Saisie libre pour la séance du ${dmyhm(S.V1at)}` }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  check("B5", gone && back, "the row leaves Historique and V1 is « à compléter » again", JSON.stringify({ gone, back }))
})

// ── D4 · a billed FICHE still offers « Corriger la note » ──────────────────────────────────────────────────────
scenario("D4", async () => {
  await patientPage(page, S.P.id, bandOf(page).getByRole("button", { name: `Ouvrir la fiche de soins du ${dmy(S.Fat)}` }))
  await bandOf(page).getByRole("button", { name: `Ouvrir la fiche de soins du ${dmy(S.Fat)}` }).click()
  const fiche = ficheOf(page)
  await fiche.waitFor({ timeout: 15_000 })
  const paid = fiche.locator("#paid")
  if (!(await paid.isVisible().catch(() => false))) return bad("D4", "« Payé » (#paid) not found on the fiche")
  await paid.fill("50")
  await sleep(400)
  const footer = (await fiche.getByRole("button").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean)
  const offered = footer.some((t) => /^Corriger la note/.test(t))
  check("D4", offered, "lowering « Payé » under what the note collected turns the save into « Corriger la note »", JSON.stringify(footer.slice(-4)))
  await shot(page, "D4-fiche-correction", fiche)
  await closeDialogs(page)
  const n = (await notes(S.P.id)).filter((x) => x.status !== "Cancelled" && mil(x.totalTtc) === mil(100))
  check("D4", n.length === 1 && mil(n[0].amountCollected) === mil(60), "cancelled: the fiche's note still 100 / 60", JSON.stringify(n.map((x) => [x.number, x.amountCollected])))
})

// ── C1 / C2 / D8 · widths and the 730 px laptop ───────────────────────────────────────────────────────────────
scenario("C1", async () => {
  await page.setViewportSize({ width: 320, height: 640 })
  await patientPage(page, S.P.id)
  await sleep(800)
  const ov = await mainOverflow(page)
  check("C1", ov <= 1, "no sideways overflow of the page at 320", `main overflow ${ov}px`)
  await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sleep(500)
  const b = await sheet.getByRole("button", { name: /^Enregistrer/ }).boundingBox()
  const vw = 320, vh = 640
  check("C1", b && b.x >= 0 && b.x + b.width <= vw + 0.5 && b.y + b.height <= vh + 0.5, "the sheet's Enregistrer is inside the 320×640 viewport", JSON.stringify(b))
  const sheetOv = await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)
  check("C1", sheetOv <= 1, "the sheet does not scroll sideways", `${sheetOv}px`)
  await shot(page, "C1-sheet-320")
  await closeDialogs(page)
})
scenario("C2", async () => {
  await page.setViewportSize({ width: 1536, height: 730 })
  await patientPage(page, S.P.id)
  await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sheet.locator("#libre-amount").fill("12")
  await sleep(500)
  const save = await sheet.getByRole("button", { name: /^Enregistrer/ }).boundingBox()
  const cancel = await sheet.getByRole("button", { name: /^Annuler$/ }).boundingBox()
  check("C2", save && cancel && save.y + save.height <= 730 && cancel.y + cancel.height <= 730, "footer visible at 1536×730 with the Mode field shown", JSON.stringify({ save, cancel }))
  await shot(page, "C2-sheet-1536x730")
  await closeDialogs(page)
})
scenario("D8", async () => {
  for (const [w, h] of [[320, 640], [390, 844], [820, 1180], [1180, 820], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h })
    await patientPage(page, S.P.id)
    await sleep(700)
    const band = bandOf(page)
    const bandOv = await band.evaluate((el) => el.scrollWidth - el.clientWidth)
    const ov = await mainOverflow(page)
    const clipped = await band.locator("button").evaluateAll((bs) => bs.filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => b.getAttribute("aria-label") || b.innerText))
    check("D8", bandOv <= 1 && ov <= 1 && clipped.length === 0, `Historique at ${w}: no overflow, no clipped control`, JSON.stringify({ bandOv, ov, clipped }))
    await shot(page, `D8-band-${w}`, band)
  }
})
scenario("C3", async () => {
  const cdp = await ctx.newCDPSession(page)
  await page.setViewportSize({ width: 820, height: 1180 })
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })
  await patientPage(page, S.P.id)
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches)
  if (!coarse) { await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false }); return skip("C3", "pointer: coarse did not match under CDP touch emulation") }
  const targets = [
    page.getByRole("button", { name: "Fiche de soins", exact: true }),
    page.getByRole("button", { name: "Saisie libre", exact: true }),
    bandOf(page).getByRole("button", { name: /^Saisie libre pour la séance du / }).first(),
    bandOf(page).getByRole("button", { name: /^Remplir la fiche de la séance du / }).first(),
  ]
  for (const t of targets) {
    const name = (await t.getAttribute("aria-label").catch(() => null)) ?? (await t.innerText().catch(() => "?"))
    const b = await t.boundingBox().catch(() => null)
    if (!b) { bad("C3", `control not found: ${name}`); continue }
    const hit = await t.evaluate((el) => {
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
      const at = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && (e === el || el.contains(e)) }
      return { up: at(cx, cy - 21), down: at(cx, cy + 21), left: r.width >= 44 || at(cx - 21, cy), right: r.width >= 44 || at(cx + 21, cy), h: r.height, w: r.width }
    })
    check("C3", hit.up && hit.down && hit.left && hit.right, `« ${name.trim()} » answers a 44 px touch`, JSON.stringify(hit))
  }
  await shot(page, "C3-band-coarse-820", bandOf(page))
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false })
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── C6 · a patient with nothing ─────────────────────────────────────────────────────────────────────────────
scenario("C6", async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await patientPage(page, S.Q.id, bandOf(page).getByText("Aucune séance enregistrée."))
  const both = (await page.getByRole("button", { name: "Fiche de soins", exact: true }).isVisible()) && (await page.getByRole("button", { name: "Saisie libre", exact: true }).isVisible())
  check("C6", both, "an empty band says « Aucune séance enregistrée. » and still offers both buttons")
  await shot(page, "C6-empty-390", bandOf(page))
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
for (const s of SCENARIOS) {
  console.log(`\n▶ ${s.id}`)
  try { await s.run() } catch (e) { bad(s.id, "threw", e.message.split("\n")[0]); await closeDialogs(page).catch(() => {}) }
}
await browser.close()

console.log("\n──────── summary ────────")
const n = (o) => results.filter((r) => r.outcome === o).length
console.log(`pass ${n("pass")} · fail ${n("fail")} · not exercised ${n("skip")}`)
if (consoleErrors.length) console.log(`console errors (${consoleErrors.length}):\n  ${[...new Set(consoleErrors)].slice(0, 15).join("\n  ")}`)
findings.length ? findings.forEach((f) => console.log(JSON.stringify(f))) : console.log("ALL CLEAR")
fs.writeFileSync(path.join(HERE, `run-${RUN}.results.json`), JSON.stringify({ arranged: { patient: S.P, empty: S.Q, V1: S.V1?.id, V2: S.V2?.id, fiche: S.F?.id, L1: S.L1?.id, L2: S.L2?.id }, results, consoleErrors: [...new Set(consoleErrors)] }, null, 2))
