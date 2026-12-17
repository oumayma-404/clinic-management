// The HTTP half of the PC de secours opt-out check (optout-relay-plan.md). Runs INSIDE the harness's driver container,
// which sits on both networks and is never cut. optout-relay.sh owns the containers, the cut and the SQL.
//
//   node optout-relay.mjs enrol                       turn the code on (cloud): secret kept in the state file
//   node optout-relay.mjs login <cloud|pc> <code|nocode>   sign in; asserts whether a code is asked, and that it works
//   node optout-relay.mjs disable <cloud|pc> <status>       « Désactiver » on that side; asserts the HTTP status
//   node optout-relay.mjs stepup <cloud|pc>                 a step-up with the PASSWORD; asserts it is accepted
//   node optout-relay.mjs seed <secret>                     adopt an authenticator secret enrolled elsewhere
//   node optout-relay.mjs recovery <cloud|pc> <status>      sign in with a recovery code; asserts the HTTP status
//
// Env: CLOUD_API, PC_API, CLINIC_EMAIL, CLINIC_PASSWORD, OPTOUT_STATE, NODE_TLS_REJECT_UNAUTHORIZED=0 (the PC's cert).
// Prints `OK <what>` or `FAIL <what>` lines and exits 1 on the first FAIL, so the shell can count.
import crypto from 'node:crypto'
import fs from 'node:fs'

const [cmd, ...args] = process.argv.slice(2)
const API = { cloud: process.env.CLOUD_API, pc: process.env.PC_API }
const EMAIL = process.env.CLINIC_EMAIL
const PASSWORD = process.env.CLINIC_PASSWORD
const STATE = process.env.OPTOUT_STATE ?? '/tmp/optout-state.json'
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {}
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2))
const ok = (m) => console.log(`OK   ${m}`)
const fail = (m) => { console.log(`FAIL ${m}`); process.exit(1) }

async function call(side, method, path, body, token) {
  const res = await fetch(API[side] + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch {}
  return { status: res.status, json: json?.value ?? json, raw: json, text }
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function totp(secret, step = Math.floor(Date.now() / 30000)) {
  let bits = ''
  for (const c of secret.replace(/[\s=]/g, '').toUpperCase()) bits += B32.indexOf(c).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step))
  const h = crypto.createHmac('sha1', key).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
/** A code from a 30 s window not used yet by this state file (the server refuses a replayed code). */
async function freshCode() {
  for (;;) {
    const step = Math.floor(Date.now() / 30000)
    const left = 30000 - (Date.now() % 30000)
    if (state.lastStep !== step && left > 4000) { state.lastStep = step; save(); return totp(state.secret, step) }
    await new Promise((r) => setTimeout(r, left + 500))
  }
}

async function signIn(side, expect) {
  const first = await call(side, 'POST', '/auth/login', { email: EMAIL, password: PASSWORD })
  const asked = first.status === 401 && first.raw?.code === 'totp_required'
  if (expect === 'nocode') {
    if (first.status !== 200 || !first.json?.accessToken) fail(`${side}: e-mail + password should open a session, got ${first.status} ${first.text.slice(0, 160)}`)
    ok(`${side}: e-mail + password → session, no code asked`)
    return first.json.accessToken
  }
  if (!asked) fail(`${side}: the code should be asked, got ${first.status} ${first.text.slice(0, 160)}`)
  ok(`${side}: the code is asked (totp_required)`)
  if (!state.secret) fail(`${side}: no secret in the state file to answer with`)
  const second = await call(side, 'POST', '/auth/login', { email: EMAIL, password: PASSWORD, totpCode: await freshCode() })
  if (second.status !== 200 || !second.json?.accessToken) fail(`${side}: the right code should open a session, got ${second.status} ${second.text.slice(0, 160)}`)
  ok(`${side}: the authenticator's code opens the session`)
  return second.json.accessToken
}

if (cmd === 'enrol') {
  const start = await call('cloud', 'POST', '/auth/totp/enrol', { email: EMAIL, password: PASSWORD })
  const secret = start.json?.secret ?? (start.json?.secretUri ? new URL(start.json.secretUri).searchParams.get('secret') : null)
  if (start.status !== 200 || !secret) fail(`enrol (start) → ${start.status} ${start.text.slice(0, 200)}`)
  state.secret = secret; state.lastStep = null; save()
  const done = await call('cloud', 'POST', '/auth/totp/enrol', { email: EMAIL, password: PASSWORD, totpCode: await freshCode() })
  const codes = done.json?.recoveryCodes ?? []
  if (done.status !== 200 || codes.length === 0) fail(`enrol (confirm) → ${done.status} ${done.text.slice(0, 200)}`)
  state.recovery = codes; save()
  ok(`cloud: second factor turned on (${codes.length} recovery codes)`)
} else if (cmd === 'login') {
  await signIn(args[0], args[1])
} else if (cmd === 'disable') {
  const [side, want] = args
  // A session on that side first: with a code if the account still holds one there, without otherwise.
  const probe = await call(side, 'POST', '/auth/login', { email: EMAIL, password: PASSWORD })
  const token = probe.status === 200 ? probe.json.accessToken
    : (await call(side, 'POST', '/auth/login', { email: EMAIL, password: PASSWORD, totpCode: await freshCode() })).json?.accessToken
  if (!token) fail(`${side}: could not open a session to press « Désactiver »`)
  const r = await call(side, 'POST', '/auth/totp/disable', {}, token)
  if (String(r.status) !== want) fail(`${side}: « Désactiver » should answer ${want}, got ${r.status} ${r.text.slice(0, 200)}`)
  ok(`${side}: « Désactiver » answered ${r.status}${r.raw?.error ? ` — « ${r.raw.error} »` : ''}`)
  if (r.status === 200) {
    const again = await call(side, 'GET', '/auth/totp', null, token)
    if (again.status !== 200) fail(`${side}: the session that turned it off stopped working (${again.status})`)
    ok(`${side}: the session that turned it off still works`)
  }
} else if (cmd === 'stepup') {
  const side = args[0]
  const token = await signIn(side, 'nocode')
  const r = await call(side, 'POST', '/auth/step-up', { action: 'export-patient-list', password: PASSWORD }, token)
  if (r.status !== 200 || !r.json?.confirmationToken) fail(`${side}: a step-up with the password → ${r.status} ${r.text.slice(0, 200)}`)
  ok(`${side}: a step-up is confirmed with the password alone`)
} else if (cmd === 'seed') {
  // An account enrolled by somebody else (the old harness's bootstrap): its secret becomes this state's.
  // Its owner may have just spent the current window (the harness signs in at the end of its setup): skip it.
  state.secret = args[0]; state.lastStep = Math.floor(Date.now() / 30000); state.recovery = []; save()
  ok(`state seeded with the bootstrap's authenticator secret`)
} else if (cmd === 'recovery') {
  // Sign in with one of the recovery codes the last `enrol` returned; asserts the HTTP status.
  const [side, want] = args
  const code = (state.recovery ?? [])[0]
  if (!code) fail(`${side}: no recovery code left in the state file`)
  const r = await call(side, 'POST', '/auth/recovery', { email: EMAIL, password: PASSWORD, recoveryCode: code })
  if (String(r.status) !== want) fail(`${side}: a recovery code should answer ${want}, got ${r.status} ${r.text.slice(0, 200)}`)
  if (r.status === 200) {
    if (!r.json?.accessToken) fail(`${side}: the recovery code answered 200 with no session ${r.text.slice(0, 160)}`)
    state.recovery = state.recovery.slice(1); save()
  }
  ok(`${side}: a recovery code answered ${r.status}${r.raw?.error ? ` — « ${r.raw.error} »` : ''}`)
} else {
  fail(`unknown command ${cmd}`)
}
