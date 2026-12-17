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
  // A code is single-use: a sign-in run just before (e2e) may have spent this window's.
  if (creds.totpSecret) await nextWindow()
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
  // Rows first: « Tout afficher » only exists once the séances are read, and clicking it early hides rows.
  await bandOf(page).locator("li").or(bandOf(page).getByText("Aucune séance enregistrée.")).first()
    .waitFor({ timeout: 30_000 }).catch(() => {})
  await sleep(300)
  const all = bandOf(page).getByRole("button", { name: /^Tout afficher/ })
  if (await all.isVisible().catch(() => false)) await all.click()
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

// ── helpers for the reworked band (review round) ─────────────────────────────────────────────────────────────
const modifierFor = (page, kind, day) =>
  bandOf(page).getByRole("button", { name: `Modifier ${kind === "libre" ? "la saisie libre" : "la fiche de soins"} du ${day}` })
// `has:` is resolved INSIDE the li, so it must be a bare role locator — a band-rooted one matches nothing.
const entryOf = (page, kind, day) => bandOf(page).locator("li", {
  has: page.getByRole("button", { name: `Modifier ${kind === "libre" ? "la saisie libre" : "la fiche de soins"} du ${day}` }),
})
const completerFor = (page, when) => bandOf(page).getByRole("button", { name: `Compléter la séance du ${when}` })
async function pickFromCompleter(page, when, item) {
  await completerFor(page, when).click()
  const entry = page.getByRole("menuitem", { name: item })
  await entry.first().waitFor({ timeout: 5_000 })
  await entry.first().click()
}
async function sheetMenu(page, item) {
  await sheetOf(page).getByRole("button", { name: "Autres actions" }).click()
  await page.getByRole("menuitem", { name: item }).first().click()
}

// ── B7 · a failed records read is said, never « Aucune séance » ─────────────────────────────────────────────
scenario("B7", async () => {
  const pattern = `**/patients/${S.P.id}/dental-records**`
  await page.route(pattern, (r) => (r.request().method() === "GET" ? r.abort() : r.continue()))
  await go(page, `/patients/${S.P.id}`)
  const band = bandOf(page)
  await band.waitFor({ timeout: 30_000 })
  const shown = await band.getByText("Les séances n'ont pas pu être lues.").waitFor({ timeout: 20_000 }).then(() => true, () => false)
  const text = (await band.innerText()).replace(/\s+/g, " ")
  check("B7", shown && !/Aucune séance enregistrée\./.test(text), "a failed read says so, with no « Aucune séance »", text.slice(0, 200))
  await shot(page, "B7-failed-read", band)
  await page.unroute(pattern)
  const retry = band.getByRole("button", { name: "Réessayer" }).first()
  if (await retry.isVisible().catch(() => false)) {
    await retry.click()
    const back = await modifierFor(page, "fiche", dmy(S.Fat)).waitFor({ timeout: 20_000 }).then(() => true, () => false)
    check("B7", back, "« Réessayer » loads the séances")
  } else bad("B7", "no « Réessayer » in the band")
})

// ── A1 · the band: header, visits without a fiche, a month timeline with money and « Modifier » ─────────────
scenario("A1", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "fiche", dmy(S.Fat)))
  const band = bandOf(page)
  const text = (await band.innerText()).replace(/\s+/g, " ")
  // The count badge hides in a narrow column (under 24rem) — the rows carry the facts.
  check("A1", /HISTORIQUE/i.test(text) && (text.match(/sans fiche/g) ?? []).length === 2, "the header, and each visit marked « sans fiche »", text.slice(0, 200))
  const v1 = await completerFor(page, dmyhm(S.V1at)).isVisible().catch(() => false)
  const v2 = await completerFor(page, dmyhm(S.V2at)).isVisible().catch(() => false)
  check("A1", v1 && v2, "each visit without a fiche has one « Compléter » menu")
  const f = (await entryOf(page, "fiche", dmy(S.Fat)).innerText().catch(() => "")).replace(/\s+/g, " ")
  check("A1", /reste 40,000/.test(f) && (await modifierFor(page, "fiche", dmy(S.Fat)).isVisible()), "the fiche row: « reste 40,000 » and a visible « Modifier » (✎)", f)
  await shot(page, "A1-band-1440", band)
  await page.setViewportSize({ width: 390, height: 844 })
  await sleep(600)
  await shot(page, "A1-band-390", bandOf(page))
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── D6 · every fiche door still opens the FICHE modal for a fiche ─────────────────────────────────────────────
scenario("D6", async () => {
  const opened = async (label) => {
    const isFiche = await ficheOf(page).waitFor({ timeout: 15_000 }).then(() => true, () => false)
    const isSheet = await sheetOf(page).isVisible().catch(() => false)
    check("D6", isFiche && !isSheet, `${label} → « Fiche de soins » modal`)
    await closeDialogs(page)
  }
  await patientPage(page, S.P.id, modifierFor(page, "fiche", dmy(S.Fat)))
  await modifierFor(page, "fiche", dmy(S.Fat)).click()
  await opened("Historique « Modifier »")
  const tabPencil = visible(page.locator('[role="tabpanel"]').getByRole("button", { name: `Modifier la fiche du ${dmy(S.Fat)}` }))
  if (await tabPencil.isVisible().catch(() => false)) { await tabPencil.click(); await opened("Fiches tab pencil") }
  else bad("D6", "Fiches tab pencil « Modifier la fiche du … » not found")
  await pickFromCompleter(page, dmyhm(S.V2at), "Remplir la fiche de soins")
  await opened("« Compléter » → « Remplir la fiche de soins »")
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
  const title = (await sheet.getByRole("heading").first().innerText().catch(() => "")).trim()
  const header = (await sheet.locator("[data-slot='dialog-header']").innerText().catch(() => "")).replace(/\s+/g, " ")
  check("A2", title === "Saisie libre" && header.includes(S.P.name), "the window is « Saisie libre » and names the patient", header)
  const visitText = (await sheet.locator("#libre-visit").innerText()).trim()
  check("A2", /^Aucun$/.test(visitText), "no visit today: « Rendez-vous » starts on « Aucun »", visitText)
  check("A2", (await sheet.locator("#libre-date").inputValue()) === isoDay(S.today), "the date defaults to today")
  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  check("B1", await sheet.getByText("Écrivez une note ou un montant.").waitFor({ timeout: 4_000 }).then(() => true, () => false), "empty save refused: « Écrivez une note ou un montant. »")
  await sheet.locator("#libre-amount").fill("abc")
  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  check("B2", await sheet.getByText("Montant invalide.").waitFor({ timeout: 4_000 }).then(() => true, () => false), "« abc » refused: « Montant invalide. »")
  await sheet.locator("#libre-amount").fill("")
  await sheet.locator("#libre-note").fill("Brouillon à jeter")
  await sheet.getByRole("button", { name: /^Annuler$/ }).click()
  const asked = await alertOf(page).getByText("Abandonner les modifications ?").waitFor({ timeout: 4_000 }).then(() => true, () => false)
  check("B3", asked, "Annuler after typing asks « Abandonner les modifications ? »")
  if (asked) {
    await alertOf(page).getByRole("button", { name: "Continuer la saisie" }).click()
    await sleep(300)
    check("B3", (await sheet.locator("#libre-note").inputValue().catch(() => "")) === "Brouillon à jeter", "« Continuer la saisie » keeps the typed note")
    await sheet.getByRole("button", { name: /^Annuler$/ }).click()
    await alertOf(page).getByRole("button", { name: /^Abandonner$/ }).click()
  }
  const closed = await sheet.waitFor({ state: "hidden", timeout: 5_000 }).then(() => true, () => false)
  check("B1-B3", closed && (await records(S.P.id)).length === before, "discarded: closed, nothing written")
})

// ── H1 · « Agrandir l'historique » opens the whole history in a window ──────────────────────────────────────
scenario("H1", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "fiche", dmy(S.Fat)))
  await bandOf(page).getByRole("button", { name: "Agrandir l'historique" }).click()
  const win = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: `Historique · ${S.P.name}` }) })
  const open = await win.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  if (!open) return bad("H1", "« Agrandir l'historique » opened no window")
  const t = (await win.innerText()).replace(/\s+/g, " ")
  check("H1", /2 séances sans fiche/.test(t) && /reste 40,000/.test(t), "the window lists « 2 séances sans fiche » and the fiche's « reste 40,000 »", t.slice(0, 240))
  const both = (await win.getByRole("button", { name: `Compléter la séance du ${dmyhm(S.V1at)}` }).isVisible())
    && (await win.getByRole("button", { name: `Compléter la séance du ${dmyhm(S.V2at)}` }).isVisible())
  check("H1", both, "each visit without a fiche has its « Compléter » in the window")
  await shot(page, "H1-window-1440")
  await win.getByRole("button", { name: `Modifier la fiche de soins du ${dmy(S.Fat)}` }).click()
  const fiche = await ficheOf(page).waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check("H1", fiche && !(await win.isVisible().catch(() => false)), "« Modifier » closes the window and opens the fiche")
  await closeDialogs(page)
  for (const [w, h] of [[1536, 730], [320, 640]]) {
    await page.setViewportSize({ width: w, height: h })
    await sleep(400)
    await bandOf(page).getByRole("button", { name: "Agrandir l'historique" }).click()
    await win.waitFor({ timeout: 10_000 })
    await sleep(500)
    const box = await win.boundingBox()
    const side = await win.locator('[data-slot="dialog-body"]').evaluate((el) => el.scrollWidth - el.clientWidth)
    check("H1", box && box.y >= 0 && box.y + box.height <= h + 0.5 && side <= 1, `the window fits ${w}×${h} with no sideways scroll`, JSON.stringify({ box, side }))
    await shot(page, `H1-window-${w}`)
    await page.keyboard.press("Escape")
    await sleep(300)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── A2 / A3 / D1 / D2 · a saisie libre of 50 DT, paid by card ────────────────────────────────────────────────
scenario("A2", async () => {
  await patientPage(page, S.P.id)
  await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sheet.locator("#libre-note").fill("Acompte couronne")
  await sheet.locator("#libre-amount").fill("50")
  const pressed = (await sheet.locator('#libre-method [aria-pressed="true"]').innerText().catch(() => "")).trim()
  check("A2", pressed === "Espèces", "the mode chips start on « Espèces »", pressed)
  await sheet.locator("#libre-method").getByRole("button", { name: "Carte" }).click()
  check("A2", (await sheet.locator('#libre-method [aria-pressed="true"]').innerText()).trim() === "Carte", "a tap on « Carte » selects it")
  await shot(page, "A2-sheet-filled-1440", sheet)
  await sheet.getByRole("button", { name: /Enregistrer — 50,000/ }).click()
  const closed = await sheet.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false)
  check("A2", closed && (await toastSeen(page)), "saved: sheet closed with a toast")
  const entry = entryOf(page, "libre", today())
  const t = (await entry.innerText({ timeout: 10_000 }).catch(() => "")).replace(/\s+/g, " ")
  check("A2", /Acompte couronne/.test(t) && /payé 50,000/.test(t) && (await modifierFor(page, "libre", today()).isVisible()), "the row: « Acompte couronne · payé 50,000 DT » with its ✎", t)
  await shot(page, "A2-band-after", bandOf(page))
})
scenario("A3", async () => {
  const l1 = (await records(S.P.id)).find((r) => r.kind === "Libre" && (r.notes ?? []).join(" ").includes("Acompte couronne"))
  S.L1 = l1
  if (!l1) return bad("A3", "no Libre record found")
  check("A3", mil(l1.cost) === mil(50) && mil(l1.amountPaid) === mil(50) && !l1.appointmentId && l1.paymentMethod === "Card",
    "Kind Libre · cost 50 · paid 50 · no visit · paid by card", JSON.stringify({ cost: l1.cost, paid: l1.amountPaid, appt: l1.appointmentId, method: l1.paymentMethod }))
  const ns = (await notes(S.P.id)).filter((n) => n.status !== "Cancelled" && mil(n.totalTtc) === mil(50))
  S.L1note = ns[0]
  check("A3", ns.length === 1 && mil(ns[0].amountCollected) === mil(50), "one note of 50, collected 50")
})
scenario("D1", async () => {
  const sum = await get(`/patients/${S.P.id}/billing-summary`)
  check("D1", mil(sum.totalOutstanding) === mil(40), "the patient still owes 40 (the fiche's)", String(sum.totalOutstanding))
})
scenario("D2", async () => {
  const d = isoDay(S.today)
  const l = await get(`/billing/caisse/ledger?fromDay=${d}&toDay=${d}&page=1&pageSize=200`)
  const mine = (l.movements ?? []).filter((m) => m.patientId === S.P.id && !m.isVoided)
  check("D2", mine.length === 1 && mil(mine[0].amount) === mil(50), "la caisse today: one 50 DT movement")
})

// ── C4 / F13 / F6 · reopen a billed libre: locked amount, its visit offered, save unchanged moves nothing ────
scenario("C4", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "libre", today()))
  await modifierFor(page, "libre", today()).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const title = (await sheet.getByRole("heading").first().innerText()).trim()
  const header = (await sheet.locator("[data-slot='dialog-header']").innerText()).replace(/\s+/g, " ")
  check("C4", title === `Saisie libre du ${today()}` && /Note payée/.test(header), "title « Saisie libre du … » and « Note payée »", header)
  const amount = (await sheet.locator("#libre-amount").innerText().catch(() => "")).replace(/\s+/g, " ")
  const unlock = await sheet.getByRole("button", { name: "Corriger le montant" }).isVisible().catch(() => false)
  check("C4", /50,000/.test(amount) && unlock, "the billed amount is read-only with « Corriger le montant »", amount)
  const visitIsSelect = (await sheet.locator("button#libre-visit").count()) === 1
  check("C4", visitIsSelect, "saved with « Aucun »: the visit can still be chosen")
  const submit = (await sheet.getByRole("button", { name: /^Enregistrer/ }).innerText()).trim()
  check("C4", submit === "Enregistrer", "unchanged: the button carries no amount", submit)
  await shot(page, "C4-edit-1440", page)
  const footerFits = await sheet.evaluate((el) => {
    const d = el.getBoundingClientRect()
    return [...el.querySelectorAll("[data-slot='dialog-footer'] button")].every((b) => { const r = b.getBoundingClientRect(); return r.left >= d.left - 0.5 && r.right <= d.right + 0.5 })
  })
  check("C4", footerFits, "every footer button sits inside the window")
  await sheet.getByRole("button", { name: /^Enregistrer$/ }).click()
  const corrected = await alertOf(page).getByText(/Corriger la note/).waitFor({ timeout: 3_000 }).then(() => true, () => false)
  const closed = await sheet.waitFor({ state: "hidden", timeout: 10_000 }).then(() => true, () => false)
  if (corrected) await closeDialogs(page)
  const live = (await notes(S.P.id)).filter((n) => n.status !== "Cancelled" && mil(n.totalTtc) === mil(50))
  check("C4", !corrected && closed && live.length === 1 && live[0].id === S.L1note?.id, "unchanged save: no correction, same note")
})

// ── A7 · Fiches tab rows (table + cards) ──────────────────────────────────────────────────────────────────────
scenario("A7", async () => {
  await patientPage(page, S.P.id)
  const tab = page.getByRole("tab", { name: /Fiches de soins/ })
  if (await tab.isVisible().catch(() => false)) await tab.click()
  const row = visible(page.locator("tr", { hasText: "Acompte couronne" }))
  const t = (await row.innerText({ timeout: 10_000 }).catch(() => "")).replace(/\s+/g, " ")
  check("A7", /Saisie libre/.test(t) && !/Soins dentaires/.test(t), "table row titled « Saisie libre »", t.slice(0, 160))
  const pencil = visible(page.locator('[role="tabpanel"]').getByRole("button", { name: `Modifier la saisie libre du ${today()}` }))
  if (await pencil.isVisible().catch(() => false)) {
    await pencil.click()
    const isSheet = await sheetOf(page).waitFor({ timeout: 10_000 }).then(() => true, () => false)
    check("A7", isSheet && !(await ficheOf(page).isVisible().catch(() => false)), "its pencil opens the sheet")
    await closeDialogs(page)
  } else bad("A7", "Fiches tab pencil « Modifier la saisie libre du … » not found")
})

// ── D10 / D7 · the libre's note is not repeated in « Notes », and its deep link opens the sheet ───────────────
scenario("D10-D7", async () => {
  await patientPage(page, S.P.id)
  const repeated = await page.getByRole("button", { name: /^Modifier la note de la saisie libre du/ }).count()
  const notesText = (await page.locator("main").innerText()).split("Acompte couronne").length - 1
  check("D10", repeated === 0, "the libre's note is not repeated in « Notes »", `pencils=${repeated} mentions=${notesText}`)
  await go(page, `/patients/${S.P.id}?editRecord=${S.L1.id}`)
  const viaLink = await sheetOf(page).waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check("D7", viaLink && !(await ficheOf(page).isVisible().catch(() => false)), "?editRecord=<libre> → the sheet")
  await closeDialogs(page)
})

// ── A6 · « Compléter » → « Saisie libre » on a visit fixes the visit ─────────────────────────────────────────
scenario("A6", async () => {
  await patientPage(page, S.P.id, completerFor(page, dmyhm(S.V2at)))
  await pickFromCompleter(page, dmyhm(S.V2at), "Saisie libre")
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const v = (await sheet.locator("#libre-visit").innerText()).replace(/\s+/g, " ")
  check("A6", v.includes(dmy(S.V2at)) && (await sheet.locator("button#libre-visit").count()) === 0, "the visit is a card under the title, not a field", v)
  check("A6", (await sheet.locator("#libre-date").count()) === 0, "no date field: the date is the visit's")
  await shot(page, "A6-sheet-visit", sheet)
  await sheet.getByRole("button", { name: /^Annuler$/ }).click()
  check("A6", !(await alertOf(page).isVisible().catch(() => false)), "an untouched sheet closes without a question")
  await closeDialogs(page)
  check("A6", !(await records(S.P.id)).some((r) => r.appointmentId === S.V2.id), "nothing written for V2")
})

// ── A4 / A5 / D3 · « À clôturer » → « Saisie libre » opens ON the list and closes the séance ────────────────
scenario("A4", async () => {
  await go(page, "/a-cloturer")
  const venu = visible(page.getByRole("button", { name: `${S.P.name} est venu` }))
  if (!(await venu.waitFor({ timeout: 30_000 }).then(() => true, () => false))) return skip("A4", "the patient's visits are not on « À clôturer »")
  await venu.click()
  const libre = visible(page.getByRole("button", { name: `Saisie libre pour la séance de ${S.P.name}` }))
  if (!(await libre.waitFor({ timeout: 15_000 }).then(() => true, () => false))) return bad("A4", "no « Saisie libre » after « est venu »")
  await libre.click()
  const sheet = sheetOf(page)
  const opened = await sheet.waitFor({ timeout: 30_000 }).then(() => true, () => false)
  if (!opened) return bad("A4", "the sheet did not open")
  check("A4", page.url().includes("/a-cloturer"), "the sheet opens on « À clôturer » (the list keeps its place)", page.url())
  const v = (await sheet.locator("#libre-visit").innerText()).replace(/\s+/g, " ")
  check("A4", v.includes(dmy(S.V1at)), "the sheet names the visit (V1)", v)
  await shot(page, "A4-sheet-on-list", page)
  await sheet.locator("#libre-note").fill("Contrôle, rien à signaler")
  await sheet.getByRole("button", { name: /^Enregistrer$/ }).click()
  check("A4", await sheet.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false), "saved and closed")
  await sleep(1500)
  check("A4", !(await toClose(S.P.id)).some((x) => x.appointmentId === S.V1.id), "V1 left « À clôturer »")
})
scenario("A5", async () => {
  const l2 = (await records(S.P.id)).find((r) => r.appointmentId === S.V1.id)
  S.L2 = l2
  check("A5", l2?.kind === "Libre" && mil(l2.amountPaid) === 0, "V1's record is a Libre with nothing paid")
  check("A5", (await notes(S.P.id)).filter((n) => n.dentalRecordId === l2?.id).length === 0, "no note for a 0 DT saisie")
})
scenario("D3", async () => {
  const rows = (await get("/appointments/to-collect")) ?? []
  check("D3", rows.filter((r) => r.patientId === S.P.id).length === 0, "« À encaisser » lists no séance of this patient")
})

// ── D9 · « Remplir la fiche de soins » from « À clôturer » is unchanged ──────────────────────────────────────
scenario("D9", async () => {
  await go(page, "/a-cloturer")
  const venu = visible(page.getByRole("button", { name: `${S.P.name} est venu` }))
  if (await venu.waitFor({ timeout: 15_000 }).then(() => true, () => false)) await venu.click()
  const fiche = visible(page.getByRole("button", { name: `Remplir la fiche de soins de ${S.P.name}` }))
  if (!(await fiche.waitFor({ timeout: 15_000 }).then(() => true, () => false))) return bad("D9", "no « Remplir la fiche de soins »")
  navs.length = 0
  await fiche.click()
  await page.waitForURL(new RegExp(`/patients/${S.P.id}`), { timeout: 30_000 })
  const isFiche = await ficheOf(page).waitFor({ timeout: 30_000 }).then(() => true, () => false)
  check("D9", isFiche && navs.some((u) => u.includes("addRecord=1") && u.includes(S.V2.id)), "lands on the fiche modal for V2")
  await closeDialogs(page)
  check("D9", !(await records(S.P.id)).some((r) => r.appointmentId === S.V2.id), "closing it wrote nothing")
})

// ── D11 · the patient summary titles a libre ─────────────────────────────────────────────────────────────────
scenario("D11", async () => {
  await go(page, "/patients")
  const search = visible(page.locator("main").getByPlaceholder(/Nom/))
  if (!(await search.isVisible().catch(() => false))) return skip("D11", "patients search box not found")
  await search.fill(S.P.name.replace("QA ", ""))
  const sum = visible(page.getByRole("button", { name: `Voir le résumé de ${S.P.name}` }))
  if (!(await sum.waitFor({ timeout: 20_000 }).then(() => true, () => false))) return skip("D11", "« Voir le résumé » not found")
  await sum.click()
  const dlg = page.locator('[role="dialog"]').last()
  await dlg.waitFor({ timeout: 10_000 })
  await sleep(1500)
  const t = (await dlg.innerText()).replace(/\s+/g, " ")
  check("D11", /Saisie libre/.test(t) && !/Soins dentaires/.test(t), "the summary titles the libres « Saisie libre »")
  await closeDialogs(page)
})

// ── C5 · stale version: « Recharger » ────────────────────────────────────────────────────────────────────────
scenario("C5", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "libre", today()))
  await modifierFor(page, "libre", today()).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  const cur = (await records(S.P.id)).find((r) => r.id === S.L1.id)
  const put = await call("PUT", `/patients/${S.P.id}/dental-records/${S.L1.id}`, {
    id: S.L1.id, patientId: S.P.id, interventionDate: cur.interventionDate, amountPaid: 50, paymentMethod: "Card",
    isAdultTeeth: true, acts: [], notes: ["Acompte couronne (modifié ailleurs)"], importantNotes: [], version: cur.version,
  })
  if (put.status !== 200) return bad("C5", "arrange: the concurrent edit was refused", `${put.status} ${put.raw.slice(0, 200)}`)
  await sheet.locator("#libre-note").fill("Acompte couronne — vu")
  await sheet.getByRole("button", { name: /^Enregistrer/ }).click()
  const reload = sheet.getByRole("button", { name: "Recharger" })
  if (!(await reload.waitFor({ timeout: 8_000 }).then(() => true, () => false))) { bad("C5", "a stale save is refused with « Recharger »"); return closeDialogs(page) }
  ok("C5", "a stale save is refused with « Recharger »")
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

// ── B6 · « Corriger le montant » 50 → 45 goes through « Corriger la note » ───────────────────────────────────
scenario("B6", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "libre", today()))
  await modifierFor(page, "libre", today()).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sheet.getByRole("button", { name: "Corriger le montant" }).click()
  await sheet.locator("#libre-amount").fill("45")
  const puts = []
  const onReq = (r) => { if (r.method() === "PUT" && r.url().includes("/dental-records/")) puts.push(r.url()) }
  page.on("request", onReq)
  await sheet.getByRole("button", { name: /Enregistrer — 45,000/ }).click()
  const dlg = alertOf(page)
  const shown = await dlg.getByText(/Corriger la note/).first().waitFor({ timeout: 12_000 }).then(() => true, () => false)
  page.off("request", onReq)
  const seen = shown ? "" : JSON.stringify({ puts: puts.length, sheet: (await sheet.innerText().catch(() => "gone")).replace(/\s+/g, " ").slice(0, 300) })
  if (!shown) await shot(page, "B6-not-shown")
  check("B6", shown, "« Corriger la note … » is offered", seen)
  if (!shown) return closeDialogs(page)
  await shot(page, "B6-correction", dlg)
  await dlg.getByRole("button", { name: /^Corriger$/ }).click()
  const done = await sheet.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false)
  const ns = await notes(S.P.id)
  const old = ns.find((n) => n.id === S.L1note?.id)
  const live = ns.filter((n) => n.status !== "Cancelled" && mil(n.totalTtc) === mil(45))
  check("B6", done && old?.status === "Cancelled" && live.length === 1 && mil(live[0].amountCollected) === mil(45), "corrected: old note Cancelled, one live note collected 45")
})

// ── B4 / F14 · « ⋯ » → « Compléter en fiche de soins » ───────────────────────────────────────────────────────
scenario("B4", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "libre", today()))
  await modifierFor(page, "libre", today()).click()
  await sheetOf(page).waitFor({ timeout: 10_000 })
  await sheetMenu(page, /Compléter en fiche/)
  const fiche = ficheOf(page)
  if (!(await fiche.waitFor({ timeout: 15_000 }).then(() => true, () => false))) return bad("B4", "the fiche modal did not open")
  const ftext = (await fiche.innerText()).replace(/\s+/g, " ")
  check("B4", /Vient de la saisie libre du/.test(ftext) && /45,000 DT déjà payés/.test(ftext), "the fiche says where it comes from and what is already paid", ftext.match(/Vient de.{0,80}/)?.[0] ?? "")
  check("B4", !/dépasse le total/.test(ftext), "no red « dépasse » before the first act")
  const search = fiche.getByPlaceholder(/Rechercher un acte/)
  if (!(await search.isVisible().catch(() => false))) await fiche.getByRole("button", { name: /Ajouter (un autre )?acte/ }).click()
  await fiche.getByPlaceholder(/Rechercher un acte/).fill(S.act.name)
  await fiche.getByPlaceholder(/Rechercher un acte/).press("Enter")
  await sleep(500)
  await shot(page, "B4-fiche-from-libre", fiche)
  await fiche.getByRole("button", { name: /^Enregistrer la séance|^Enregistrer$|^Corriger la note/ }).last().click()
  if (await alertOf(page).getByText(/Corriger la note/).first().waitFor({ timeout: 6_000 }).then(() => true, () => false)) {
    await alertOf(page).getByRole("button", { name: /^Corriger$/ }).click()
  }
  const closed = await fiche.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false)
  if (!closed) await closeDialogs(page)
  const r = (await records(S.P.id)).find((x) => x.id === S.L1.id)
  check("B4", closed && r?.kind === "Fiche" && (r.acts ?? []).some((a) => a.procedureTypeId === S.act.id), "the same record is now a Fiche with the act", JSON.stringify({ closed, kind: r?.kind }))
})

// ── B5 / F23 · delete from the sheet: the confirm quotes the note, « Retour » goes back to the sheet ─────────
scenario("B5", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "libre", dmy(S.V1at)))
  await modifierFor(page, "libre", dmy(S.V1at)).click()
  await sheetOf(page).waitFor({ timeout: 10_000 })
  await sheetMenu(page, /Supprimer la saisie libre/)
  const dlg = alertOf(page)
  await dlg.waitFor({ timeout: 8_000 })
  await sleep(800)
  const title = (await dlg.getByRole("heading").first().innerText()).trim()
  const body = (await dlg.innerText()).replace(/\s+/g, " ")
  await shot(page, "B5-delete-confirm", dlg)
  check("B5", title === "Supprimer cette saisie libre ?" && body.includes(`Saisie libre du ${dmy(S.V1at)}`) && body.includes("Contrôle, rien à signaler"), "the confirm names the saisie and quotes its note", body.slice(0, 160))
  await dlg.getByRole("button", { name: /^Retour$/ }).click()
  const back = await sheetOf(page).waitFor({ timeout: 8_000 }).then(() => true, () => false)
  check("B5", back, "« Retour » goes back to the saisie libre")
  if (!back) return
  await sheetMenu(page, /Supprimer la saisie libre/)
  await dlg.waitFor({ timeout: 8_000 })
  await sleep(800)
  await dlg.getByRole("button", { name: /^Supprimer/ }).last().click()
  await dlg.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {})
  const gone = await modifierFor(page, "libre", dmy(S.V1at)).waitFor({ state: "detached", timeout: 10_000 }).then(() => true, () => false)
  const again = await completerFor(page, dmyhm(S.V1at)).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  check("B5", gone && again, "the entry leaves Historique and V1 is « sans fiche » again", JSON.stringify({ gone, again }))
})

// ── D4 · a billed FICHE still offers « Corriger la note » ─────────────────────────────────────────────────────
scenario("D4", async () => {
  await patientPage(page, S.P.id, modifierFor(page, "fiche", dmy(S.Fat)))
  await modifierFor(page, "fiche", dmy(S.Fat)).click()
  const fiche = ficheOf(page)
  await fiche.waitFor({ timeout: 15_000 })
  await fiche.locator("#paid").fill("50")
  await sleep(400)
  const footer = (await fiche.getByRole("button").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean)
  check("D4", footer.some((t) => /^Corriger la note/.test(t)), "lowering « Payé » turns the save into « Corriger la note »")
  await closeDialogs(page)
  const n = (await notes(S.P.id)).filter((x) => x.status !== "Cancelled" && mil(x.totalTtc) === mil(100))
  check("D4", n.length === 1 && mil(n[0].amountCollected) === mil(60), "cancelled: the fiche's note still 100 / 60")
})

// ── C1 / C2 / D8 / C3 · widths, the 730 px laptop, the 44 px touch ───────────────────────────────────────────
scenario("C1", async () => {
  await page.setViewportSize({ width: 320, height: 640 })
  await patientPage(page, S.P.id)
  await sleep(800)
  check("C1", (await mainOverflow(page)) <= 1, "no sideways overflow at 320")
  await page.getByRole("button", { name: "Saisie libre", exact: true }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor({ timeout: 10_000 })
  await sleep(500)
  const b = await sheet.getByRole("button", { name: /^Enregistrer/ }).boundingBox()
  check("C1", b && b.x >= 0 && b.x + b.width <= 320.5 && b.y + b.height <= 640.5, "Enregistrer inside the 320×640 viewport", JSON.stringify(b))
  check("C1", (await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 1, "the sheet does not scroll sideways")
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
  check("C2", save && save.y + save.height <= 730, "footer visible at 1536×730", JSON.stringify(save))
  await shot(page, "C2-sheet-1536x730")
  await closeDialogs(page)
})
scenario("D8", async () => {
  for (const [w, h] of [[320, 640], [390, 844], [768, 1024], [820, 1180], [1180, 820], [1440, 900]]) {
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
  if (!(await page.evaluate(() => matchMedia("(pointer: coarse)").matches))) {
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false })
    return skip("C3", "pointer: coarse did not match under CDP touch emulation")
  }
  const targets = [
    page.getByRole("button", { name: "Fiche de soins", exact: true }),
    page.getByRole("button", { name: "Saisie libre", exact: true }),
    bandOf(page).getByRole("button", { name: /^Compléter la séance du / }).first(),
    bandOf(page).getByRole("button", { name: /^Modifier la fiche de soins du / }).first(),
  ]
  for (const t of targets) {
    const name = (await t.getAttribute("aria-label").catch(() => null)) ?? (await t.innerText().catch(() => "?"))
    const box = await t.boundingBox().catch(() => null)
    if (!box) { bad("C3", `control not found: ${name}`); continue }
    check("C3", box.height >= 43.5, `« ${name.trim()} » is 44 px tall on a finger`, JSON.stringify(box))
  }
  await shot(page, "C3-band-coarse-820", bandOf(page))
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false })
  await page.setViewportSize({ width: 1440, height: 900 })
})

// ── C6 · a patient with nothing ─────────────────────────────────────────────────────────────────────────────
scenario("C6", async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await patientPage(page, S.Q.id, bandOf(page).getByText("Aucune séance enregistrée.").first())
  const both = (await page.getByRole("button", { name: "Fiche de soins", exact: true }).isVisible()) && (await page.getByRole("button", { name: "Saisie libre", exact: true }).isVisible())
  check("C6", both, "an empty band says « Aucune séance enregistrée. » and still offers both buttons")
  const alerts = await page.getByText("Aucune alerte pour ce patient.").isVisible().catch(() => false)
  const notesShown = await page.getByText("Aucune note pour ce patient.").isVisible().catch(() => false)
  check("C6", alerts && notesShown, "« Alertes » and « Notes » stay open when empty")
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
