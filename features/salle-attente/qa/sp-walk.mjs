// QA walk for PR #143 — see sp-plan.md. One launch, every row, collects findings, fixes nothing.
// Run: PW_CORE=<dir of playwright-core> CLINIC_EMAIL=… CLINIC_PASSWORD=… CLINIC_TOTP_SECRET=… node sp-walk.mjs
import crypto from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const API = process.env.CLINIC_API ?? "http://localhost:5097/api"
const ORIGIN = process.env.CLINIC_ORIGIN ?? "http://localhost:3097"
const EMAIL = process.env.CLINIC_EMAIL
const PASSWORD = process.env.CLINIC_PASSWORD
const SECRET = process.env.CLINIC_TOTP_SECRET
const HERE = dirname(fileURLToPath(import.meta.url))
const SHOTS = join(HERE, "shots")
mkdirSync(SHOTS, { recursive: true })

const findings = []
const results = []
const ok = (id, m) => { console.log(`  ✅ [${id}] ${m}`); results.push({ id, r: "pass", m }) }
const bad = (id, m, d = "") => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }); results.push({ id, r: "fail", m: `${m} ${d}` }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); results.push({ id, r: "skip", m: why }) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log("    ·", ...a)

function totp(secret) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const c of secret.replace(/[\s=]/g, "").toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, "0")
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
  const counter = Math.floor(Date.now() / 1000 / 30)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0)
  buf.writeUInt32BE(counter >>> 0, 4)
  const h = crypto.createHmac("sha1", key).update(buf).digest()
  const o = h[h.length - 1] & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1000000).toString().padStart(6, "0")
}
const nextWindow = () => sleep((30 - (Math.floor(Date.now() / 1000) % 30) + 2) * 1000)

// ── wire ──────────────────────────────────────────────────────────────────────────────────────────────────
let token
async function call(method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const raw = await r.text()
  let json
  try { json = JSON.parse(raw) } catch { json = undefined }
  return { status: r.status, body: json?.value ?? json, raw }
}
async function okCall(method, path, body) {
  const r = await call(method, path, body)
  if (r.status < 200 || r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${r.raw.slice(0, 300)}`)
  return r.body
}
const appt = (id) => okCall("GET", `/appointments/${id}`)
const move = (id, lane) => okCall("POST", `/appointments/${id}/waiting-room`, { lane })
const callNext = (id) => okCall("POST", "/appointments/waiting-room/call-next", { appointmentId: id })
const minute = (d) => { const x = new Date(d); x.setUTCSeconds(0, 0); return x }
const iso = (d) => new Date(d).toISOString()
const durMin = (ts) => { // "01:00:00" | "1.00:00:00"
  const m = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)/.exec(ts ?? "")
  return m ? (+(m[1] ?? 0)) * 1440 + +m[2] * 60 + +m[3] + +m[4] / 60 : NaN
}
const sameMinute = (a, b) => a && b && minute(a).getTime() === minute(b).getTime()
const tunis = (d) => new Date(d).toLocaleTimeString("fr-FR", { timeZone: "Africa/Tunis", hour: "2-digit", minute: "2-digit" })

async function pollStatus(id, want, deadlineMs) {
  let a
  while (Date.now() < deadlineMs) {
    a = await appt(id)
    if (a.status === want) return a
    await sleep(10_000)
  }
  return a
}

// ── main ──────────────────────────────────────────────────────────────────────────────────────────────────
let T = minute(Date.now())
let RUN = Date.now().toString(36).slice(-4).toUpperCase()
const v = {} // id -> { visit, patient, start, minutes }
// REDRIVE=D2,D3 re-drives only those rows on the visits of the last full run (sp-results.json) — a probe fix,
// not a new cycle. Empty = the whole plan.
const ONLY = new Set((process.env.REDRIVE ?? "").split(",").map((s) => s.trim()).filter(Boolean))
const want = (id) => !ONLY.size || ONLY.has(id)

async function main() {
  if (!EMAIL || !PASSWORD || !SECRET) throw new Error("CLINIC_EMAIL / CLINIC_PASSWORD / CLINIC_TOTP_SECRET required")
  const login = await fetch(`${API}/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, totpCode: totp(SECRET) }),
  })
  token = JSON.parse(await login.text())?.value?.accessToken
  if (!token) throw new Error(`API sign-in failed: HTTP ${login.status}`)

  const board0 = await okCall("GET", "/appointments/waiting-room")
  const doctorId = board0.callerDoctorId ?? board0.dentists?.[0]?.doctorId
  log(`T=${iso(T)} run=${RUN} doctor=${doctorId} canCallNext=${board0.canCallNext} dentists=${board0.dentists?.length}`)
  if (!doctorId) throw new Error("no dentist on the board")

  if (ONLY.size) {
    const last = JSON.parse(readFileSync(join(HERE, "sp-results.json"), "utf8"))
    T = new Date(last.T); RUN = last.RUN
    for (const [id, apptId] of Object.entries(last.ids)) {
      const a = await appt(apptId)
      v[id] = { visit: { id: apptId }, start: new Date(a.waitingRoom?.plannedStartUtc ?? a.appointmentDateTime) }
    }
    log(`re-drive ${[...ONLY].join(",")} on run ${RUN}`)
    if (want("D3")) await toCloseRow()
    await browserRows()
    return
  }

  // Every visit of the walk, one patient each.
  const plan = {
    A1: [-28, 30], A2: [-90, 30], A3: [-44, 60], A4: [-57, 60], B1: [30, 30],
    B2: [-90, 30], B3: [-90, 30], B3b: [-10, 60], B4: [-90, 30], B4b: [-10, 60],
  }
  for (const [id, [offset, minutes]] of Object.entries(plan)) {
    const patient = await okCall("POST", "/patients", { firstName: `Qa${id}`, lastName: `Passee${RUN}`, phone: null })
    const start = new Date(T.getTime() + offset * 60_000)
    const visit = await okCall("POST", "/appointments", {
      patientId: patient.id, doctorId, appointmentDateTime: iso(start), durationMinutes: minutes,
      allowOutsideWorkingHours: true, allowOverlap: true,
    })
    v[id] = { visit, patient, start, minutes }
  }
  log("created", Object.keys(v).join(" "))

  const guard = async (id, fn) => { try { await fn() } catch (e) { bad(id, "threw", e.message) } }

  // B2 first: « Pas là » seats the NEXT waiting patient of the chair, so nobody else may be waiting yet.
  await guard("B2", async () => {
    const id = v.B2.visit.id
    await move(id, "Waiting")
    await callNext(id)
    await okCall("POST", `/appointments/${id}/waiting-room/not-here`)
    const a = await appt(id)
    log(`B2 status=${a.status} lane=${a.waitingRoom?.lane}`)
    a.waitingRoom?.lane === "Waiting" && a.status === "AwaitingClosure"
      ? ok("B2", "« Pas là » after the slot → back in the waiting room, « Séance passée »")
      : bad("B2", "« Pas là » after the slot", `status=${a.status} lane=${a.waitingRoom?.lane}`)
  })

  // A1 arrives inside his slot (ends at T+2).
  await guard("A1", async () => {
    await move(v.A1.visit.id, "Waiting")
    const a = await appt(v.A1.visit.id)
    log(`A1 right after arrival: status=${a.status} lane=${a.waitingRoom?.lane}`)
    a.status === "Scheduled" && a.waitingRoom?.lane === "Waiting"
      ? ok("A1a", "« Arrivé » inside the slot → « Prévu », in the waiting room")
      : bad("A1a", "« Arrivé » inside the slot", `status=${a.status} lane=${a.waitingRoom?.lane}`)
  })

  await guard("B1", async () => {
    await move(v.B1.visit.id, "Waiting")
    const a = await appt(v.B1.visit.id)
    a.status === "Scheduled" && a.waitingRoom?.lane === "Waiting"
      ? ok("B1", "« Arrivé » before the slot → « Prévu »")
      : bad("B1", "« Arrivé » before the slot", `status=${a.status} lane=${a.waitingRoom?.lane}`)
  })

  // A3 — her case: 3 s in the chair keeps the booking.
  await guard("A3", async () => {
    const id = v.A3.visit.id
    await move(id, "Waiting")
    await callNext(id)
    await sleep(3000)
    await move(id, "Done")
    const a = await appt(id)
    log(`A3 status=${a.status} start=${a.appointmentDateTime} dur=${a.duration} planned=${a.waitingRoom?.plannedStartUtc}`)
    const keptStart = new Date(a.appointmentDateTime).getTime() === v.A3.start.getTime()
    const keptDur = Math.abs(durMin(a.duration) - 60) < 0.01
    a.status === "Completed" && keptStart && keptDur && a.waitingRoom?.lane === "Done"
      ? ok("A3", `3 s in the chair → « Terminé », booking kept ${tunis(v.A3.start)} for 60 min`)
      : bad("A3", "short chair should keep the booking", `status=${a.status} start=${a.appointmentDateTime} dur=${a.duration}`)
  })

  // B3 — back from « Terminé » after the slot.
  await guard("B3", async () => {
    const id = v.B3.visit.id
    await move(id, "Waiting"); await callNext(id); await move(id, "Done"); await move(id, "Waiting")
    const a = await appt(id)
    a.status === "AwaitingClosure" && a.waitingRoom?.lane === "Waiting"
      ? ok("B3", "back from « Terminé » after the slot → « Séance passée »")
      : bad("B3", "back from « Terminé » after the slot", `status=${a.status} lane=${a.waitingRoom?.lane}`)
  })
  await guard("B3b", async () => {
    const id = v.B3b.visit.id
    await move(id, "Waiting"); await callNext(id); await move(id, "Done"); await move(id, "Waiting")
    const a = await appt(id)
    const kept = new Date(a.appointmentDateTime).getTime() === v.B3b.start.getTime() && Math.abs(durMin(a.duration) - 60) < 0.01
    a.status === "Scheduled" && a.waitingRoom?.lane === "Waiting" && kept
      ? ok("B3b", "back from « Terminé » inside the slot → « Prévu », booking unchanged")
      : bad("B3b", "back from « Terminé » inside the slot", `status=${a.status} start=${a.appointmentDateTime} dur=${a.duration}`)
  })

  // B4 — « Annuler » a call.
  for (const [rowId, want] of [["B4", "AwaitingClosure"], ["B4b", "Scheduled"]]) {
    await guard(rowId, async () => {
      const id = v[rowId].visit.id
      await move(id, "Waiting")
      const change = await callNext(id)
      await okCall("POST", "/appointments/waiting-room/restore", { before: change.before, after: change.after, removeWalkInIds: change.removeWalkInIds })
      const a = await appt(id)
      a.status === want && a.waitingRoom?.lane === "Waiting"
        ? ok(rowId, `« Annuler » the call → ${want}, back in the waiting room`)
        : bad(rowId, `« Annuler » the call should give ${want}`, `status=${a.status} lane=${a.waitingRoom?.lane}`)
    })
  }

  // A4 / B5 — seated now, slot ends at T+3, stays ≥ 5 min.
  let calledAt
  await guard("A4", async () => {
    const id = v.A4.visit.id
    await move(id, "Waiting")
    await callNext(id)
    calledAt = (await appt(id)).waitingRoom?.calledInAtUtc
    log(`A4 seated at ${calledAt}`)
  })

  // A2 — the robot writes « Séance passée » on an ended, un-arrived visit, then « Arrivé » keeps it.
  await guard("A2", async () => {
    const id = v.A2.visit.id
    const before = await pollStatus(id, "AwaitingClosure", Date.now() + 150_000)
    before.status === "AwaitingClosure"
      ? ok("A2a", "robot: ended visit not arrived → « Séance passée »")
      : bad("A2a", "robot did not mark the ended visit", `status=${before.status}`)
    await move(id, "Waiting")
    const a = await appt(id)
    a.status === "AwaitingClosure" && a.waitingRoom?.lane === "Waiting"
      ? ok("A2", "« Arrivé » after the slot keeps « Séance passée » (Rawand's case)")
      : bad("A2", "« Arrivé » after the slot", `status=${a.status} lane=${a.waitingRoom?.lane}`)
  })

  // A1 — the robot after the slot end (T+2).
  await guard("A1", async () => {
    const slotEnd = v.A1.start.getTime() + 30 * 60_000
    const a = await pollStatus(v.A1.visit.id, "AwaitingClosure", slotEnd + 150_000)
    log(`A1 after slot end: status=${a.status} lane=${a.waitingRoom?.lane} arrived=${a.waitingRoom?.arrivedAtUtc}`)
    a.status === "AwaitingClosure" && a.waitingRoom?.lane === "Waiting" && a.waitingRoom?.arrivedAtUtc
      ? ok("A1", "robot: waiting patient → « Séance passée » at slot end, still in the waiting room")
      : bad("A1", "robot did not move the waiting patient", `status=${a.status} lane=${a.waitingRoom?.lane}`)
  })

  // B5 — 90 s after A4's slot end, the robot left the seated patient alone.
  await guard("B5", async () => {
    const slotEnd = v.A4.start.getTime() + 60 * 60_000
    const wait = slotEnd + 90_000 - Date.now()
    if (wait > 0) await sleep(wait)
    const a = await appt(v.A4.visit.id)
    log(`B5 status=${a.status} lane=${a.waitingRoom?.lane}`)
    a.waitingRoom?.lane === "InChair" && a.status !== "AwaitingClosure" && a.status !== "Completed"
      ? ok("B5", `robot leaves a patient in the chair alone after his slot (status ${a.status})`)
      : bad("B5", "robot touched a seated patient", `status=${a.status} lane=${a.waitingRoom?.lane}`)
  })

  // A4 — ≥ 5 min 10 s in the chair, then « Terminé ».
  await guard("A4", async () => {
    if (!calledAt) return skip("A4", "never seated")
    const wait = new Date(calledAt).getTime() + 310_000 - Date.now()
    if (wait > 0) await sleep(wait)
    await move(v.A4.visit.id, "Done")
    const a = await appt(v.A4.visit.id)
    const wr = a.waitingRoom ?? {}
    const d = durMin(a.duration)
    log(`A4 status=${a.status} start=${a.appointmentDateTime} dur=${a.duration} called=${wr.calledInAtUtc} left=${wr.leftChairAtUtc} planned=${wr.plannedStartUtc}/${wr.plannedDurationMinutes}`)
    a.status === "Completed" && sameMinute(a.appointmentDateTime, wr.calledInAtUtc) && d >= 5 && d <= 7
      && new Date(wr.plannedStartUtc).getTime() === v.A4.start.getTime() && wr.plannedDurationMinutes === 60
      ? ok("A4", `≥ 5 min in the chair → real time ${tunis(a.appointmentDateTime)} for ${d} min, « prévu ${tunis(v.A4.start)} » kept`)
      : bad("A4", "≥ 5 min chair should take the real time", `start=${a.appointmentDateTime} dur=${a.duration} planned=${wr.plannedStartUtc}`)
  })

  await toCloseRow()
  await browserRows()
}

// D3 — « À clôturer » lists the ended waiting visit. The list is `{ visits: { items, totalCount }, … }`.
async function toCloseRow() {
  try {
    const r = await okCall("GET", "/appointments/to-close?days=7&pageSize=200")
    const items = r.visits?.items ?? []
    const row = items.find((x) => x.appointmentId === v.A2.visit.id)
    log(`D3 to-close total=${r.visits?.totalCount} items=${items.length} A2=${row ? `${row.patientName} ${row.appointmentDateTime}` : "absent"}`)
    row ? ok("D3", "« À clôturer » lists the waiting patient whose slot ended (A2)")
        : bad("D3", "A2 missing from « À clôturer »", `items=${items.length}`)
  } catch (e) { bad("D3", "threw", e.message) }
}

// ── browser ───────────────────────────────────────────────────────────────────────────────────────────────
async function browserRows() {
  if (!process.env.PW_CORE) { for (const id of ["D1", "D2", "D3b"]) skip(id, "PW_CORE unset"); return }
  const pw = await import(pathToFileURL(join(process.env.PW_CORE, "index.js")).href)
  const chromium = pw.chromium ?? pw.default?.chromium
  const browser = await chromium.launch({ channel: "chrome", headless: true })
  try {
    // Snooze every pending post-visit review (A3/A4 make new ones) before any page script runs.
    const pending = (await call("GET", "/notifications/pending-reviews")).body
    const ids = (Array.isArray(pending) ? pending : pending?.items ?? []).map((x) => x.id ?? x.reviewId).filter(Boolean)
    const snooze = Object.fromEntries(ids.map((id) => [id, Date.now() + 864e5]))
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await ctx.addInitScript((s) => localStorage.setItem("clinic:pvr-snooze", s), JSON.stringify(snooze))
    const page = await ctx.newPage()

    await nextWindow()
    await page.goto(`${ORIGIN}/login`, { waitUntil: "domcontentloaded" })
    await page.fill("input[type=email]", EMAIL)
    await page.fill("input[autocomplete='current-password']", PASSWORD)
    await page.click("button[type=submit]")
    const code = page.locator("input[autocomplete='one-time-code'], input[inputmode='numeric']").first()
    await code.waitFor({ timeout: 15_000 })
    await code.fill(totp(SECRET))
    await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30_000 })
    log(`browser signed in → ${page.url()}`)

    // D1 — the board.
    for (const width of want("D1") ? [1440, 390] : []) {
      const id = `D1-${width}`
      try {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await page.goto(`${ORIGIN}/salle-attente`, { waitUntil: "domcontentloaded" })
        const waiting = page.locator("[data-lane=Waiting]:visible").first()
        await waiting.getByText(`QaA1 Passee${RUN}`, { exact: false }).first().waitFor({ timeout: 30_000 })
        const wText = await waiting.innerText()
        const done = await page.locator("[data-lane=Done]:visible").first().innerText()
        const scroll = await page.evaluate(() => {
          const m = document.querySelector("main")
          return m ? m.scrollWidth - m.clientWidth : -1
        })
        await page.screenshot({ path: join(SHOTS, `sp-${id}.png`) })
        const a1 = wText.includes(`QaA1`) , a2 = wText.includes(`QaA2`), a3 = done.includes(`QaA3`)
        log(`${id} waiting has A1=${a1} A2=${a2}; done has A3=${a3}; main overflow=${scroll}`)
        a1 && a2 && a3 && scroll <= 0
          ? ok(id, "A1/A2 (« Séance passée ») shown in « En salle d'attente », A3 in « Terminé », no sideways scroll")
          : bad(id, "board lanes", `A1=${a1} A2=${a2} A3done=${a3} overflow=${scroll}`)
      } catch (e) { bad(id, "threw", e.message) }
    }

    // D2 — the agenda keeps A3's booking (60 min tall) and draws A4 at its real time (~7 min).
    // Measured in the page, off the block's own box against the hour grid: the week view truncates names to
    // « Q… », so a visibility-based text locator is the wrong probe here.
    if (want("D2")) try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`${ORIGIN}/appointments`, { waitUntil: "domcontentloaded" })
      await page.getByText(`QaA3 Passee${RUN}`, { exact: false }).first().waitFor({ state: "attached", timeout: 30_000 })
      for (let i = 0; i < 6; i++) { // any « Séance terminée » prompt the walk's own visits raised
        const later = page.getByRole("button", { name: "Plus tard" })
        if ((await later.count()) && (await later.first().isVisible())) { await later.first().click(); await page.waitForTimeout(600) } else break
      }
      // The toolbar renders twice (phone + desktop); only the visible « Jour » is clickable.
      const dayTab = page.locator("button").filter({ hasText: /^\s*Jour\s*$/ }).locator("visible=true").first()
      if (await dayTab.count()) { await dayTab.click({ timeout: 5000 }).catch(() => log("D2 « Jour » not clickable — measuring the week view")); await page.waitForTimeout(1500) }
      const measure = (tag) => page.evaluate((tag) => {
        const leaf = [...document.querySelectorAll("body *")].find((el) => el.children.length === 0 && el.textContent.includes(tag) && el.getBoundingClientRect().height > 0)
        if (!leaf) return null
        let n = leaf
        while (n && n !== document.body && getComputedStyle(n).position !== "absolute") n = n.parentElement
        const box = (n && n !== document.body ? n : leaf).getBoundingClientRect()
        const hourTop = (label) => [...document.querySelectorAll("body *")].find((x) => x.children.length === 0 && x.textContent.trim() === label)?.getBoundingClientRect().top
        return {
          h: Math.round(box.height), top: Math.round(box.top),
          text: (n ?? leaf).innerText.replace(/\s+/g, " ").slice(0, 160),
          label: (n ?? leaf).getAttribute("aria-label") ?? (n ?? leaf).getAttribute("title"),
          hourPx: Math.round(hourTop("10:00") - hourTop("09:00")),
        }
      }, tag)
      const m3 = await measure(`QaA3 Passee${RUN}`)
      const m4 = await measure(`QaA4 Passee${RUN}`)
      await page.screenshot({ path: join(SHOTS, "sp-D2-agenda.png") })
      log(`D2 A3 ${JSON.stringify(m3)}`)
      log(`D2 A4 ${JSON.stringify(m4)}`)
      m3 && m3.hourPx > 0 && m3.h >= 0.85 * m3.hourPx
        ? ok("D2", `agenda: A3 block ${m3.h}px for an hour of ${m3.hourPx}px — the 60-min booking, not cut`)
        : bad("D2", "agenda A3 block does not span its hour", JSON.stringify(m3))
      m4 && m4.hourPx > 0 && m4.h < 0.5 * m4.hourPx
        ? ok("D2b", `agenda: A4 drawn at its real time (${m4.h}px)`)
        : bad("D2b", "agenda A4 block not at its real time", JSON.stringify(m4))
    } catch (e) { bad("D2", "threw", e.message) }

    // D3b — « À clôturer » screen lists A2.
    if (want("D3b")) try {
      await page.goto(`${ORIGIN}/a-cloturer`, { waitUntil: "domcontentloaded" })
      await page.getByText(`QaA2`, { exact: false }).locator("visible=true").first().waitFor({ timeout: 30_000 })
      await page.screenshot({ path: join(SHOTS, "sp-D3-a-cloturer.png") })
      ok("D3b", "« À clôturer » screen shows A2")
    } catch (e) { bad("D3b", "A2 not on « À clôturer »", e.message) }
    await ctx.close()
  } finally {
    await browser.close()
  }
}

try { await main() } catch (e) { bad("RUN", "walk aborted", e.stack ?? e.message) }
console.log("\n── summary ──")
console.log(`pass ${results.filter((r) => r.r === "pass").length} · fail ${results.filter((r) => r.r === "fail").length} · skip ${results.filter((r) => r.r === "skip").length}`)
findings.length ? findings.forEach((f) => console.log("FINDING", JSON.stringify(f))) : console.log("ALL CLEAR")
writeFileSync(join(HERE, ONLY.size ? "sp-results-redrive.json" : "sp-results.json"), JSON.stringify({ T: iso(T), RUN, results, findings, ids: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.visit.id])) }, null, 2))
