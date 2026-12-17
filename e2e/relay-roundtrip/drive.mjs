/**
 * The API half of `relay-roundtrip` (clinic-pc-copy D26, FR-10): acts as the cabinet's administrator on the cloud and
 * on the PC de secours. `run.sh` owns the containers, the cut and the database assertions; this file only talks HTTP.
 *
 *   node drive.mjs code <file>                 a pairing code, through the sign-in door (password + code)
 *   node drive.mjs login <cloud|pc>            a session, kept in state.json
 *   node drive.mjs work <cloud|pc> <tag>       a patient, a fiche, a numbered note with a payment
 *   node drive.mjs patient <side> <tag> [gone] a bare patient; « gone » deletes it at once (its N° must never come back)
 *   node drive.mjs probe <seconds> <out.json>  one expense on EACH side every 2 s; prints what each answered
 *   node drive.mjs offered <seconds>           waits until the PC offers « Travailler sur le PC de secours »
 *   node drive.mjs take-over                   presses it (POST /relay/local/take-over) and asserts the PC holds
 *   node drive.mjs save <side> <ok|refused>    one expense; fails unless the side answers as expected
 *   node drive.mjs retire                      « Retirer ce PC » on the cloud: refused without a step-up, done with the password
 *   node drive.mjs erase-refused <code>        « Effacer la copie » on the PC: refused with that code
 *
 * Environment: CLOUD_API, PC_API, CLINIC_EMAIL, CLINIC_PASSWORD, RT_STATE (state.json path).
 * ⚠️ The PC serves HTTPS with its own self-signed certificate: run with NODE_TLS_REJECT_UNAUTHORIZED=0.
 */
import fs from "node:fs"

const [cmd, ...args] = process.argv.slice(2)
const API = { cloud: process.env.CLOUD_API, pc: process.env.PC_API }
const EMAIL = process.env.CLINIC_EMAIL
const PASSWORD = process.env.CLINIC_PASSWORD
const STATE = process.env.RT_STATE ?? "state.json"
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {}
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2))

async function call(side, method, path, body, token = state[side], extra = {}) {
  const res = await fetch(API[side] + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extra,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch {}
  return { status: res.status, json: json?.value ?? json, text }
}
const must = (what, r, ok = [200, 201]) => {
  if (!ok.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${r.text.slice(0, 400)}`)
  return r.json
}

const localDay = () => new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10) // Tunis is UTC+1

if (cmd === "code") {
  const r = await call("cloud", "POST", "/auth/relay-pairing-code",
    { email: EMAIL, password: PASSWORD, label: "PC-CI" }, null)
  const code = must("relay-pairing-code", r).code
  fs.writeFileSync(args[0], code)
  console.log("pairing code issued")
} else if (cmd === "login") {
  const side = args[0]
  const r = await call(side, "POST", "/auth/login", { email: EMAIL, password: PASSWORD }, null)
  state[side] = must(`login on the ${side}`, r).accessToken
  save()
  console.log(`signed in on the ${side}`)
} else if (cmd === "work") {
  const [side, tag] = args
  const patient = must("patient", await call(side, "POST", "/patients",
    { firstName: "Roundtrip", lastName: `${tag}-${Date.now()}`, phone: null }))
  const acts = must("catalogue", await call(side, "GET", "/procedure-types?pageSize=200")).items
  const act = acts.find((a) => Number(a.defaultCost) > 0 && (a.defaultSteps ?? []).length === 0)
  const fiche = must("fiche", await call(side, "POST", `/patients/${patient.id}/dental-records`, {
    patientId: patient.id, interventionDate: localDay(), amountPaid: 0, isAdultTeeth: true, notes: [], importantNotes: [],
    acts: [{ procedureTypeId: act.id, procedureName: act.name, cost: 80, unitCost: null, isPerTooth: false,
      toothNumbers: [], ponticToothNumbers: [], resultingCondition: null, surfaces: null, note: null }],
  }))
  const note = must("note", await call(side, "POST", `/invoices/from-dental-record/${fiche.id}`,
    { amount: 50, method: "Cash" }))
  state.notes = [...(state.notes ?? []), { side, tag, id: note.id, number: note.number, patientId: patient.id,
    patientNumber: patient.number }]
  save()
  console.log(`${side}: patient N° ${patient.number}, fiche and note ${note.number} with 50 DT paid`)
} else if (cmd === "patient") {
  const [side, tag, gone] = args
  const patient = must("patient", await call(side, "POST", "/patients",
    { firstName: "Roundtrip", lastName: `${tag}-${Date.now()}`, phone: null }))
  if (gone === "gone") must("delete patient", await call(side, "DELETE", `/patients/${patient.id}`), [204])
  state.patients = [...(state.patients ?? []), { side, tag, id: patient.id, number: patient.number, gone: gone === "gone" }]
  save()
  console.log(`${side}: bare patient N° ${patient.number}${gone === "gone" ? ", deleted" : ""}`)
} else if (cmd === "probe") {
  // « Never both writable » (FR-1): every 2 s, one save on each side, timed. The run's verdict is in run.sh.
  const until = Date.now() + Number(args[0]) * 1000
  const samples = []
  while (Date.now() < until) {
    for (const side of ["cloud", "pc"]) {
      const t = Date.now()
      let r
      try {
        r = await call(side, "POST", "/expenses", {
          expenseDate: new Date().toISOString(), category: "Fournitures", amount: 1, method: "Cash",
          description: `Roundtrip probe ${side} ${t}`,
        })
      } catch (e) {
        r = { status: 0, json: { code: String(e.cause?.code ?? e.name) } }
      }
      samples.push({ t, side, status: r.status, code: r.json?.code ?? null })
    }
    await new Promise((z) => setTimeout(z, 2000))
  }
  fs.writeFileSync(args[1], JSON.stringify(samples, null, 2))
  const ok = (s) => s.status >= 200 && s.status < 300
  for (const side of ["cloud", "pc"]) {
    const mine = samples.filter((s) => s.side === side)
    const accepted = mine.filter(ok)
    console.log(`${side}: ${accepted.length}/${mine.length} accepted · codes ${[...new Set(mine.map((s) => s.code ?? s.status))].join(", ")}`)
  }
} else if (cmd === "offered") {
  // Manual takeover (owner, 2026-10-12): the button appears once the cloud has been silent ~20 s — never by itself.
  const until = Date.now() + Number(args[0]) * 1000
  for (;;) {
    const r = await call("pc", "GET", "/relay/local/holding", undefined, null).catch(() => ({ status: 0 }))
    if (r.status === 200 && r.json?.holding) throw new Error("the PC took over without anybody pressing the button")
    if (r.status === 200 && r.json?.canTakeOver) break
    if (Date.now() > until) throw new Error(`the PC never offered the button (last answer ${r.status} ${JSON.stringify(r.json)})`)
    await new Promise((z) => setTimeout(z, 2000))
  }
  console.log("pc: « Travailler sur le PC de secours » offered")
} else if (cmd === "take-over") {
  const r = must("take-over", await call("pc", "POST", "/relay/local/take-over", {}, null))
  if (!r?.holding) throw new Error(`pressed, and the PC does not hold: ${JSON.stringify(r)}`)
  console.log("pc: holds the cabinet's saves")
} else if (cmd === "save") {
  const [side, expect] = args
  const r = await call(side, "POST", "/expenses", {
    expenseDate: new Date().toISOString(), category: "Fournitures", amount: 1, method: "Cash",
    description: `Roundtrip save ${side} ${Date.now()}`,
  })
  const ok = r.status >= 200 && r.status < 300
  if (ok !== (expect === "ok")) throw new Error(`${side}: expected ${expect}, got ${r.status} ${r.text.slice(0, 300)}`)
  console.log(`${side}: save ${expect} (${r.status}${r.json?.code ? " " + r.json.code : ""})`)
} else if (cmd === "retire") {
  // Review finding 10: retiring needs a fresh step-up (the password) — a stolen session alone must not do it.
  const bare = await call("cloud", "DELETE", "/relay")
  if (bare.status !== 403) throw new Error(`retire without a step-up: expected 403, got ${bare.status} ${bare.text.slice(0, 300)}`)
  const proof = must("step-up", await call("cloud", "POST", "/auth/step-up", { action: "relay-retire", password: PASSWORD }))
  const r = must("retire", await call("cloud", "DELETE", "/relay", undefined, state.cloud,
    { "X-Step-Up-Confirmation": proof.confirmationToken }))
  console.log(`cloud: retire refused without a step-up (403), done with the password (${JSON.stringify(r?.label ?? r?.status ?? "")})`)
} else if (cmd === "erase-refused") {
  const r = await call("pc", "POST", "/relay/local/erase", {})
  if (r.status !== 409 || r.json?.code !== args[0])
    throw new Error(`erase: expected 409 ${args[0]}, got ${r.status} ${r.text.slice(0, 300)}`)
  console.log(`pc: « Effacer la copie » refused (${args[0]})`)
} else {
  console.error(`unknown command ${cmd}`)
  process.exit(2)
}
