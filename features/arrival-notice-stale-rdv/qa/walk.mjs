/**
 * QA walk — « Signaler l'arrivée » leaves the RDV window stale (plan.md beside this file).
 *
 * One launch, every scenario; a scenario that throws is a finding, never the end of the run.
 * Runs against an ISOLATED stack (a DB copy), never the shared one:
 *
 *   QA_SECRETARY_PASSWORD=… node features/arrival-notice-stale-rdv/qa/walk.mjs
 *
 * Env: QA_ORIGIN (default http://localhost:3096) · QA_API (default http://localhost:5096/api) ·
 * QA_SECRETARY_EMAIL (default qa.secretary@ibnkhaldoun.test) · QA_SECRETARY_PASSWORD (required).
 * The admin comes from e2e/credentials.local.json (git-ignored).
 */
import { createRequire } from "node:module"
import { mkdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import crypto from "node:crypto"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..", "..", "..")
const require = createRequire(join(ROOT, "e2e", "package.json"))
const { chromium } = require("@playwright/test")

const ORIGIN = process.env.QA_ORIGIN ?? "http://localhost:3096"
const API = process.env.QA_API ?? "http://localhost:5096/api"
const SHOTS = join(HERE, "shots")
mkdirSync(SHOTS, { recursive: true })
const ADMIN = JSON.parse(readFileSync(join(ROOT, "e2e", "credentials.local.json"), "utf8"))
const SECRETARY = {
  email: process.env.QA_SECRETARY_EMAIL ?? "qa.secretary@ibnkhaldoun.test",
  password: process.env.QA_SECRETARY_PASSWORD,
}
if (!SECRETARY.password) throw new Error("QA_SECRETARY_PASSWORD is required")

// ── outcomes ─────────────────────────────────────────────────────────────────────────────────────────────
const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = "") => {
  console.log(`  ❌ [${id}] ${m} ${d}`)
  findings.push({ id, m, d })
}
const skip = (id, why) => {
  console.log(`  ⏭  [${id}] not exercised — ${why}`)
  findings.push({ id, why })
}
const check = (id, cond, m, d = "") => (cond ? ok(id, m) : bad(id, m, d))

// ── auth ─────────────────────────────────────────────────────────────────────────────────────────────────
function totp(secret) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const c of secret.replace(/[\s=]/g, "").toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, "0")
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)))
  const counter = Math.floor(Date.now() / 1000 / 30)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0)
  buf.writeUInt32BE(counter >>> 0, 4)
  const h = crypto.createHmac("sha1", key).update(buf).digest()
  const o = h[h.length - 1] & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1000000).toString().padStart(6, "0")
}
const nextWindow = () => new Promise((r) => setTimeout(r, (30 - (Math.floor(Date.now() / 1000) % 30) + 2) * 1000))
const body = (a) => ({ email: a.email, password: a.password, ...(a.totpSecret ? { totpCode: totp(a.totpSecret) } : {}) })

async function apiToken(account) {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body(account)) })
  const j = await r.json().catch(() => ({}))
  const t = j?.value?.accessToken
  if (!t) throw new Error(`API sign-in failed for ${account.email}: ${r.status}`)
  return t
}

async function browserCookies(account) {
  const r = await fetch(`${ORIGIN}/bff/auth/local-login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body(account)) })
  if (!r.ok) throw new Error(`BFF sign-in failed for ${account.email}: ${r.status} ${(await r.text()).slice(0, 200)}`)
  const host = new URL(ORIGIN).hostname
  return (r.headers.getSetCookie?.() ?? [])
    .map((raw) => {
      const [pair, ...attrs] = raw.split(";").map((s) => s.trim())
      const eq = pair.indexOf("=")
      const flags = new Map(attrs.map((a) => { const i = a.indexOf("="); return i === -1 ? [a.toLowerCase(), ""] : [a.slice(0, i).toLowerCase(), a.slice(i + 1)] }))
      return {
        name: pair.slice(0, eq), value: pair.slice(eq + 1), domain: host, path: flags.get("path") || "/",
        expires: flags.has("expires") ? Math.floor(new Date(flags.get("expires")).getTime() / 1000) : -1,
        httpOnly: flags.has("httponly"), secure: flags.has("secure"),
        sameSite: ({ lax: "Lax", strict: "Strict", none: "None" })[(flags.get("samesite") || "lax").toLowerCase()] ?? "Lax",
      }
    })
    .filter((c) => c.name && c.value)
}

function client(token) {
  const call = async (method, path, b) => {
    const r = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(b === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(b === undefined ? {} : { body: JSON.stringify(b) }),
    })
    const raw = await r.text()
    let json = null
    try { json = raw ? JSON.parse(raw) : null } catch { /* not json */ }
    return { status: r.status, json, raw }
  }
  const okCall = async (m, p, b) => {
    const r = await call(m, p, b)
    if (r.status >= 300) throw new Error(`${m} ${p} → ${r.status} ${r.raw.slice(0, 300)}`)
    return r.json?.value ?? r.json // some endpoints wrap their body in { value } (e2e/lib/api.ts does the same)
  }
  return { call, ok: okCall }
}

// ── arrange ──────────────────────────────────────────────────────────────────────────────────────────────
const stamp = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
let admin, act, dentist

async function arrangeShared() {
  const types = await admin.ok("GET", "/procedure-types?includeInactive=false&pageSize=200")
  act = (types.items ?? types).find((a) => (a.defaultSteps ?? []).length === 0 && Number(a.defaultCost) > 0)
  if (!act) throw new Error("no single-séance act in the catalogue")
  const s = stamp()
  const lastName = `Arrivee-${s}`
  const created = await admin.ok("POST", "/users", {
    email: `qa.arrivee.${s}@example.com`, fullName: `QA ${lastName}`, role: "doctor",
    doctorInfo: { firstName: "QA", lastName, specialty: "Dentist" },
  })
  const status = await admin.ok("GET", "/clinics/user-status")
  const doc = status.doctors?.find((d) => d.userId === created.userId)
  if (!doc) throw new Error("the new dentist has no Doctor row")
  dentist = { doctorId: doc.id, userId: created.userId, lastName }
}

/** A visit today for the QA dentist. `startMin` is minutes from now; `inProgress` forces « En cours ». */
async function visit(tag, { startMin = -10, minutes = 60, inProgress = true } = {}) {
  const s = stamp()
  const p = await admin.ok("POST", "/patients", { firstName: "QA", lastName: `${tag}-${s}`, phone: null })
  const at = new Date(Date.now() + startMin * 60_000)
  at.setSeconds(0, 0)
  const a = await admin.ok("POST", "/appointments", {
    patientId: p.id, doctorId: dentist.doctorId, appointmentDateTime: at.toISOString(), durationMinutes: minutes,
    procedureTypeId: act.id, allowOutsideWorkingHours: true, allowOverlap: true,
  })
  if (inProgress) {
    const cur = await admin.ok("GET", `/appointments/${a.id}`)
    if (cur.status !== "InProgress") await admin.ok("PUT", `/appointments/${a.id}`, { status: "inprogress", version: cur.version })
  }
  const fresh = await admin.ok("GET", `/appointments/${a.id}`)
  return { id: a.id, patientName: fresh.patientName, status: fresh.status }
}
const read = (id) => admin.ok("GET", `/appointments/${id}`)

// ── the window ───────────────────────────────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 10_000, step = 200) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last } catch { /* retry */ }
    await sleep(step)
  }
  return last
}

const dialogOf = (page) => page.getByRole("dialog").filter({ hasText: /Rendez-vous/ }).first()

async function openVisit(page, v) {
  await page.goto(`${ORIGIN}/appointments?appointmentId=${v.id}&doctorId=${dentist.doctorId}&view=day`)
  const d = dialogOf(page)
  await d.waitFor({ state: "visible", timeout: 30_000 })
  await d.getByText(v.patientName, { exact: false }).first().waitFor({ timeout: 20_000 })
  return d
}

const arrivalButton = (d) => d.getByRole("button", { name: /^Signaler l'arrivée$/ })
const announcedButton = (d) => d.getByRole("button", { name: /^Signalé à \d\d:\d\d par / })
const takeOverBanner = (d) => d.getByText(/Modifié entre-temps par quelqu'un d'autre/)
const conflictBanner = (d) => d.getByText(/modifié par quelqu'un d'autre pendant votre saisie/)
const notSaved = (d) => d.getByText("non enregistré", { exact: true })
const checkedStatus = async (d) =>
  (await d.locator('[role=radiogroup][aria-label="Statut du rendez-vous"] [role=radio][aria-checked="true"]').first().textContent())?.trim()

async function typeNote(d, text) {
  const box = d.getByPlaceholder(/Ajouter des notes/)
  if (!(await box.isVisible())) await d.getByRole("button", { name: /Notes et options/ }).click()
  await box.fill(text)
}
const noteOnScreen = (d) => d.getByPlaceholder(/Ajouter des notes/).inputValue()

async function pressArrival(d) {
  const b = arrivalButton(d)
  await b.waitFor({ state: "visible", timeout: 15_000 })
  await b.click()
}

/** Toast seen, and the button back to rest (« Signalé à … », enabled) — the re-read is done once it is. */
async function arrivalSettled(page, d) {
  const toast = await until(async () => (await page.getByText(/Arrivée signalée/).count()) > 0, 10_000)
  const rest = await until(async () => (await announcedButton(d).count()) > 0 && (await announcedButton(d).first().isEnabled()), 10_000)
  return { toast: Boolean(toast), rest: Boolean(rest) }
}

/** Presses « Enregistrer » and says what happened: closed · conflict · prompt:<title> · open. */
async function save(page, d) {
  await d.getByRole("button", { name: /^Enregistrer$/ }).click()
  const prompts = []
  const outcome = await until(async () => {
    // A confirm marks the window aria-hidden, so it must be looked for BEFORE « is the window gone? ».
    const confirm = page.getByRole("alertdialog")
    if ((await confirm.count()) > 0 && (await confirm.first().isVisible())) {
      const title = (await confirm.first().getByRole("heading").first().textContent())?.trim() ?? "?"
      if (/en dehors des disponibilités|créneau déjà pris|dans le passé/.test(title) && prompts.length < 3) {
        prompts.push(title)
        await confirm.first().getByRole("button").filter({ hasNotText: /^Annuler$/ }).last().click()
      }
      return null
    }
    if ((await conflictBanner(d).count()) > 0) return "conflict"
    if (!(await d.isVisible())) {
      await sleep(300)
      return (await d.isVisible()) ? null : "closed"
    }
    return null
  }, 15_000)
  return { outcome: outcome ?? "open", prompts }
}

async function shot(page, name) {
  await page.mouse.move(5, 5)
  await sleep(400)
  await page.screenshot({ path: join(SHOTS, `${name}.png`), timeout: 15_000 })
}

// ── scenarios ────────────────────────────────────────────────────────────────────────────────────────────
const S = {}
let adminPage, secPage, ctxSec

async function happyPath(id, page, v, label) {
  const d = await openVisit(page, v)
  const before = await checkedStatus(d)
  check(`${id}`, before === "En cours", `${label}: window opens on « En cours »`, `saw « ${before} »`)
  const note = `QA ${id} ${stamp()}`
  await typeNote(d, note)
  await pressArrival(d)
  const settled = await arrivalSettled(page, d)
  check(id, settled.toast, `${label}: toast « Arrivée signalée … »`)
  check(id, settled.rest, `${label}: button reads « Signalé à … » and is enabled again`)
  const after = await until(async () => ((await checkedStatus(d)) === "Planifié" ? "Planifié" : null), 8_000)
  check(id, after === "Planifié", `${label}: statut follows the arrival → « Planifié »`, `saw « ${await checkedStatus(d)} »`)
  check(id, (await notSaved(d).count()) === 0, `${label}: no « non enregistré » beside the statut`)
  check(id, (await noteOnScreen(d)) === note, `${label}: the typed note is still in the box`)
  check(id, (await takeOverBanner(d).count()) === 0, `${label}: no « Modifié entre-temps par quelqu'un d'autre » banner`)
  await shot(page, `${id}-after-arrival-1536x730`)
  return { d, note }
}

S.A1A2 = async () => {
  const v = await visit("A1")
  const { d, note } = await happyPath("A1", adminPage, v, "admin")
  const r = await save(adminPage, d)
  check("A2", r.outcome === "closed", "admin: « Enregistrer » closes the window", `outcome=${r.outcome} prompts=${r.prompts.join(" | ")}`)
  if (r.prompts.length) console.log(`     (prompts answered: ${r.prompts.join(" | ")})`)
  const saved = await read(v.id)
  check("A2", saved.notes === note, "admin: the note is stored", `notes=${JSON.stringify(saved.notes)}`)
  check("A2", saved.status === "Scheduled", "admin: status stays Scheduled (the save did not undo the arrival)", `status=${saved.status}`)
  check("A2", saved.waitingRoom?.lane === "Waiting", "admin: still in the salle d'attente", `lane=${saved.waitingRoom?.lane}`)
  S.a1Visit = v
  return v
}

S.A3 = async () => {
  const v = await visit("A3")
  const { d, note } = await happyPath("A3", secPage, v, "secretary")
  const r = await save(secPage, d)
  check("A3", r.outcome === "closed", "secretary: « Enregistrer » closes the window", `outcome=${r.outcome}`)
  const saved = await read(v.id)
  check("A3", saved.notes === note, "secretary: the note is stored", `notes=${JSON.stringify(saved.notes)}`)
  check("A3", saved.status === "Scheduled" && saved.waitingRoom?.lane === "Waiting", "secretary: Scheduled + Waiting", `status=${saved.status} lane=${saved.waitingRoom?.lane}`)
}

S.B1 = async () => {
  const v = await visit("B1")
  const d = await openVisit(adminPage, v)
  const radios = d.locator('[role=radiogroup][aria-label="Statut du rendez-vous"] [role=radio]')
  const labels = (await radios.allTextContents()).map((t) => t.trim())
  const pick = labels.find((l) => l === "Confirmé") ?? labels.find((l) => l === "Absent")
  if (!pick) return skip("B1", `no other statut offered from « En cours » (offered: ${labels.join(", ")})`)
  await radios.filter({ hasText: pick }).first().click()
  check("B1", (await notSaved(d).count()) > 0, `picked « ${pick} »: « non enregistré » shows`)
  await pressArrival(d)
  await arrivalSettled(adminPage, d)
  const after = await until(async () => ((await checkedStatus(d)) === "Planifié" ? "Planifié" : null), 8_000)
  check("B1", after === "Planifié", "statut shows the arrival's « Planifié »", `saw « ${await checkedStatus(d)} »`)
  const banner = (await takeOverBanner(d).count()) > 0 ? await takeOverBanner(d).first().textContent() : ""
  check("B1", !/Statut/.test(banner ?? ""), "the arrival's statut is not named « quelqu'un d'autre »", `banner=${JSON.stringify(banner)}`)
  await shot(adminPage, "B1-after-arrival-1536x730")
  const r = await save(adminPage, d)
  check("B1", r.outcome === "closed", "« Enregistrer » saves", `outcome=${r.outcome}`)
  const saved = await read(v.id)
  check("B1", saved.status === "Scheduled", "stored status Scheduled", `status=${saved.status}`)
}

S.B2 = async () => {
  const v = await visit("B2")
  await admin.ok("POST", "/staff-chat/arrivals", { appointmentId: v.id, resend: false })
  const d = await openVisit(adminPage, v)
  const note = `QA B2 ${stamp()}`
  await typeNote(d, note)
  const announced = announcedButton(d)
  await announced.first().waitFor({ timeout: 15_000 })
  ok("B2", "window opens on « Signalé à … »")
  await announced.first().click()
  const confirm = adminPage.getByRole("alertdialog")
  await confirm.first().waitFor({ timeout: 10_000 })
  check("B2", /Signaler à nouveau/.test((await confirm.first().textContent()) ?? ""), "the resend confirm opens")
  await confirm.first().getByRole("button", { name: /Signaler à nouveau/ }).click()
  const settled = await arrivalSettled(adminPage, d)
  check("B2", settled.toast && settled.rest, "resend: toast, button back to rest")
  const r = await save(adminPage, d)
  check("B2", r.outcome === "closed", "« Enregistrer » after a resend saves", `outcome=${r.outcome}`)
  check("B2", (await read(v.id)).notes === note, "the note is stored")
}

S.B3 = async () => {
  const v = await visit("B3")
  const d = await openVisit(adminPage, v)
  const note = `QA B3 ${stamp()}`
  await typeNote(d, note)
  await arrivalButton(d).waitFor({ timeout: 15_000 })
  await admin.ok("POST", "/staff-chat/arrivals", { appointmentId: v.id, resend: false }) // the other PC
  const lane = (await read(v.id)).waitingRoom?.lane
  check("B3", lane === "Waiting", "the other door's arrival wrote the visit", `lane=${lane}`)
  await sleep(1500)
  const button = d.getByRole("button", { name: /^(Signaler l'arrivée|Signalé à \d\d:\d\d par .*)$/ }).first()
  await button.click()
  const confirm = adminPage.getByRole("alertdialog")
  await confirm.first().waitFor({ timeout: 10_000 })
  const text = (await confirm.first().textContent()) ?? ""
  check("B3", /Signal[ée]/.test(text), "the « déjà signalé » confirm opens and says who", JSON.stringify(text.slice(0, 160)))
  await confirm.first().getByRole("button", { name: /Signaler à nouveau/ }).click()
  const settled = await arrivalSettled(adminPage, d)
  check("B3", settled.toast && settled.rest, "resend: toast, button back to rest")
  const r = await save(adminPage, d)
  check("B3", r.outcome === "closed", "« Enregistrer » saves after the other door wrote the visit", `outcome=${r.outcome}`)
  check("B3", (await read(v.id)).notes === note, "the note is stored")
}

S.B4 = async () => {
  const v = await visit("B4")
  const d = await openVisit(adminPage, v)
  await typeNote(d, `QA B4 mine ${stamp()}`)
  const cur = await read(v.id)
  const theirs = `QA B4 colleague ${stamp()}`
  await admin.ok("PUT", `/appointments/${v.id}`, { notes: theirs, version: cur.version })
  await pressArrival(d)
  await arrivalSettled(adminPage, d)
  const bannerSeen = await until(async () => (await takeOverBanner(d).count()) > 0, 8_000)
  const banner = bannerSeen ? (await takeOverBanner(d).first().textContent()) ?? "" : ""
  check("B4", /«\s*Notes\s*»/.test(banner), "banner names the colleague's « Notes »", JSON.stringify(banner))
  check("B4", !/Statut/.test(banner), "banner does not name « Statut »", JSON.stringify(banner))
  check("B4", (await noteOnScreen(d)) === theirs, "the colleague's note is shown")
  await shot(adminPage, "B4-banner-1536x730")
  const r = await save(adminPage, d)
  check("B4", r.outcome === "closed", "« Enregistrer » saves without a refusal", `outcome=${r.outcome}`)
  check("B4", (await read(v.id)).notes === theirs, "the stored note is the colleague's one shown on screen")
}

S.B5 = async () => {
  const v = await visit("B5")
  const d = await openVisit(adminPage, v)
  const note = `QA B5 ${stamp()}`
  await typeNote(d, note)
  await arrivalButton(d).waitFor({ timeout: 15_000 })
  await arrivalButton(d).click()
  const r = await save(adminPage, d) // immediately
  await shot(adminPage, "B5-after-fast-save-1536x730")
  check("B5", r.outcome === "closed", "an immediate « Enregistrer » after the arrival saves", `outcome=${r.outcome}`)
  const saved = await read(v.id)
  check("B5", saved.notes === note, "the note is stored", `notes=${JSON.stringify(saved.notes)}`)
  check("B5", saved.waitingRoom?.lane === "Waiting", "the arrival is kept", `lane=${saved.waitingRoom?.lane}`)
}

S.B5b = async () => {
  const v = await visit("B5b")
  const d = await openVisit(adminPage, v)
  const note = `QA B5b ${stamp()}`
  await typeNote(d, note)
  await arrivalButton(d).waitFor({ timeout: 15_000 })
  const priceInput = d.locator('input[inputmode="decimal"]').first() // « Prix pour ce rendez-vous »
  await arrivalButton(d).click()
  await priceInput.press("Enter") // immediately
  await arrivalSettled(adminPage, d)
  await sleep(800)
  check("B5b", (await conflictBanner(d).count()) === 0, "Enter right after the arrival: no « modifié par quelqu'un d'autre »")
  const r = await save(adminPage, d)
  check("B5b", r.outcome === "closed", "the following « Enregistrer » saves", `outcome=${r.outcome}`)
  check("B5b", (await read(v.id)).notes === note, "the note is stored")
}

S.B6 = async () => {
  const v1 = await visit("B6a")
  const v2 = await visit("B6b", { startMin: -5 })
  const d = await openVisit(adminPage, v1)
  await arrivalButton(d).waitFor({ timeout: 15_000 })
  await arrivalButton(d).click()
  await d.getByRole("button", { name: /^Fermer$/ }).last().click()
  await d.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {})
  // Open visit 2 from the agenda behind, without reloading the page.
  const full = adminPage.getByRole("button", { name: /Afficher les 24 heures/ }).first()
  if (await full.isVisible().catch(() => false)) await full.click()
  const block = adminPage.locator("main").getByText(v2.patientName, { exact: false }).locator("visible=true").first()
  const found = await until(async () => (await block.count()) > 0, 10_000)
  if (!found) return skip("B6", `visit 2's block (${v2.patientName}) not found in the day view`)
  await block.click()
  const d2 = dialogOf(adminPage)
  await d2.waitFor({ state: "visible", timeout: 15_000 })
  const shows2 = await until(async () => (await d2.getByText(v2.patientName).count()) > 0, 10_000)
  check("B6", Boolean(shows2), "the window shows visit 2's patient")
  await sleep(2500)
  check("B6", (await d2.getByText(v2.patientName).count()) > 0 && (await d2.getByText(v1.patientName).count()) === 0,
    "still visit 2 after 2.5 s — visit 1's late re-read did not land here")
  const note = `QA B6 ${stamp()}`
  await typeNote(d2, note)
  const r = await save(adminPage, d2)
  check("B6", r.outcome === "closed", "visit 2 saves", `outcome=${r.outcome}`)
  check("B6", (await read(v2.id)).notes === note, "visit 2's note stored")
  check("B6", !(await read(v1.id)).notes, "visit 1's notes untouched")
  check("B6", (await read(v1.id)).waitingRoom?.lane === "Waiting", "visit 1's arrival recorded")
}

S.C1 = async () => {
  const v = await visit("C1")
  const page = await ctxSec.newPage()
  await page.setViewportSize({ width: 320, height: 700 })
  try {
    const d = await openVisit(page, v)
    await pressArrival(d)
    const settled = await arrivalSettled(page, d)
    check("C1", settled.rest, "320: button settles on « Signalé à … »")
    const overflow = await d.evaluate((el) => {
      const out = []
      for (const n of el.querySelectorAll("*")) {
        const ox = getComputedStyle(n).overflowX
        if ((ox === "auto" || ox === "scroll") && n.scrollWidth > n.clientWidth + 1) out.push(`${n.tagName}.${(n.className || "").toString().slice(0, 40)} ${n.scrollWidth}>${n.clientWidth}`)
      }
      if (el.scrollWidth > el.clientWidth + 1) out.push(`dialog ${el.scrollWidth}>${el.clientWidth}`)
      const r = el.getBoundingClientRect()
      return { out: out.slice(0, 5), width: r.width }
    })
    const btn = await announcedButton(d).first().boundingBox()
    check("C1", btn && btn.x >= 0 && btn.x + btn.width <= 321, "320: « Signalé à … » inside the panel", JSON.stringify(btn))
    check("C1", overflow.out.length === 0, "320: no sideways scroll inside the window", JSON.stringify(overflow.out))
    await shot(page, "C1-after-arrival-320")
  } finally {
    await page.close()
  }
}

S.C2 = async () => {
  const v = S.a1Visit
  if (!v) return skip("C2", "A1 did not leave a visit")
  const d = await openVisit(adminPage, v)
  const note = `QA C2 ${stamp()}`
  await typeNote(d, note)
  const r = await save(adminPage, d)
  check("C2", r.outcome === "closed", "reopen + save again closes", `outcome=${r.outcome}`)
  const saved = await read(v.id)
  check("C2", saved.notes === note, "second note stored")
  check("C2", saved.status === "Scheduled" && saved.waitingRoom?.lane === "Waiting", "still Scheduled + Waiting", `status=${saved.status} lane=${saved.waitingRoom?.lane}`)
}

S.C3 = async () => {
  const v = await visit("C3")
  const d = await openVisit(adminPage, v)
  await pressArrival(d)
  await arrivalSettled(adminPage, d)
  await d.getByRole("button", { name: "Autres actions sur le rendez-vous" }).click()
  await adminPage.getByRole("menuitem", { name: /Annuler le rendez-vous/ }).click()
  const confirm = adminPage.getByRole("alertdialog")
  await confirm.first().waitFor({ timeout: 10_000 })
  await confirm.first().getByRole("button", { name: /Oui, annuler le rendez-vous/ }).click()
  await confirm.first().waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {})
  const outcome = await until(async () => {
    if ((await conflictBanner(d).count()) > 0) return "conflict"
    if (!(await d.isVisible())) return "closed"
    return null
  }, 10_000)
  check("C3", outcome === "closed", "« Annuler le RDV » after an arrival goes through", `outcome=${outcome}`)
  const status = await until(async () => ((await read(v.id)).status === "Cancelled" ? "Cancelled" : null), 8_000)
  check("C3", status === "Cancelled", "stored status Cancelled", `status=${(await read(v.id)).status}`)
  await shot(adminPage, "C3-after-cancel-1536x730")
}

S.D1D2 = async () => {
  const vBell = await visit("D1", { startMin: -8 })
  const vMenu = await visit("D2", { startMin: -6 })
  const page = secPage
  await page.goto(`${ORIGIN}/appointments?doctorId=${dentist.doctorId}&view=day`)
  await page.locator("main").waitFor()
  const full = page.getByRole("button", { name: /Afficher les 24 heures/ }).first()
  if (await full.isVisible().catch(() => false)) await full.click()

  // D1 — the bell on the block.
  const bell = page.getByRole("button", { name: `Signaler l'arrivée de ${vBell.patientName}` }).locator("visible=true").first()
  if (!(await until(async () => (await bell.count()) > 0, 15_000))) {
    skip("D1", `no bell for ${vBell.patientName} in the day view`)
  } else {
    await bell.click()
    const toast = await until(async () => (await page.getByText(/Arrivée signalée/).count()) > 0, 10_000)
    check("D1", Boolean(toast), "bell: toast")
    const green = await until(async () => (await page.getByRole("button", { name: /— signaler à nouveau$/ }).count()) > 0, 10_000)
    check("D1", Boolean(green), "bell: turns into « Signalé à … — signaler à nouveau »")
    check("D1", (await read(vBell.id)).waitingRoom?.lane === "Waiting", "bell: visit is waiting")
    await shot(page, "D1-bell-1536x730")
  }

  // D2 — the « ⋯ » menu on the block.
  const trigger = page.getByRole("button", { name: `Actions du rendez-vous de ${vMenu.patientName}` }).locator("visible=true").first()
  if (!(await until(async () => (await trigger.count()) > 0, 10_000))) {
    skip("D2", `no « ⋯ » for ${vMenu.patientName} in the day view`)
  } else {
    await trigger.click()
    const item = page.getByRole("button", { name: /^Signaler l'arrivée$/ }).locator("visible=true").first()
    await item.waitFor({ timeout: 10_000 })
    await item.click()
    const toast = await until(async () => (await page.getByText(/Arrivée signalée/).count()) > 0, 10_000)
    check("D2", Boolean(toast), "menu: toast")
    const closed = await until(async () => (await page.getByRole("button", { name: /^Signaler l'arrivée$/ }).locator("visible=true").count()) === 0, 5_000)
    check("D2", Boolean(closed), "menu: closes after the press")
    check("D2", (await read(vMenu.id)).waitingRoom?.lane === "Waiting", "menu: visit is waiting")
  }
}

S.D3 = async () => {
  const v = S.a1Visit
  if (!v) return skip("D3", "A1 did not leave a visit")
  await adminPage.goto(`${ORIGIN}/salle-attente`)
  const seen = await until(async () => (await adminPage.getByText(v.patientName).locator("visible=true").count()) > 0, 20_000)
  check("D3", Boolean(seen), "salle d'attente lists A1's patient")
  await shot(adminPage, "D3-salle-attente-1536x730")
}

// ── run ──────────────────────────────────────────────────────────────────────────────────────────────────
const t0 = Date.now()
const adminToken = await apiToken(ADMIN)
admin = client(adminToken)
await arrangeShared()
console.log(`  dentist ${dentist.lastName} (${dentist.doctorId}) · act ${act.name}`)
if (ADMIN.totpSecret) await nextWindow() // the API sign-in spent this window's code
const adminCookies = await browserCookies(ADMIN)
const secCookies = await browserCookies(SECRETARY)

const browser = await chromium.launch({ channel: "chrome", headless: true })
const newCtx = async (cookies) => {
  const ctx = await browser.newContext({ viewport: { width: 1536, height: 730 }, locale: "fr-FR", timezoneId: "Africa/Tunis" })
  await ctx.addCookies(cookies)
  await ctx.route("**/notifications/pending-reviews**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }))
  return ctx
}
const ctxAdmin = await newCtx(adminCookies)
ctxSec = await newCtx(secCookies)
adminPage = await ctxAdmin.newPage()
secPage = await ctxSec.newPage()

const order = ["A1A2", "A3", "B1", "B2", "B3", "B4", "B5", "B5b", "B6", "C1", "C2", "C3", "D1D2", "D3"]
for (const id of order) {
  console.log(`\n▶ ${id}`)
  try {
    await S[id]()
  } catch (e) {
    bad(id, "threw", e.message.split("\n")[0])
    for (const [name, p] of [["admin", adminPage], ["secretary", secPage]]) {
      await p.screenshot({ path: join(SHOTS, `${id}-threw-${name}.png`), timeout: 10_000 }).catch(() => {})
    }
  }
}
await browser.close()
console.log(`\n${findings.length ? `${findings.length} finding(s):` : "ALL CLEAR"} (${Math.round((Date.now() - t0) / 1000)} s)`)
for (const f of findings) console.log(JSON.stringify(f))
