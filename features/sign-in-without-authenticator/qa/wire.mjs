// Wire-level rows of the QA plan (B15, A14, B12-Salma), run before the browser.
import { freshCode } from './totp.mjs'

const OLD = 'http://localhost:5098/api', NEW = 'http://localhost:5094/api'
const SALMA = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', secret: process.env.SALMA_SECRET ?? '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO' }
const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }
const post = async (url, body, headers = {}) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  let j = null; try { j = await r.json() } catch {}
  return { status: r.status, body: j }
}

try {
  // B15
  const mode = await (await fetch(`${NEW}/auth/mode`)).json()
  mode.requiresSecondFactor === false && 'vendorResetsSecondFactor' in mode
    ? ok('B15', `mode: requiresSecondFactor=${mode.requiresSecondFactor}, vendorResetsSecondFactor=${mode.vendorResetsSecondFactor}`)
    : bad('B15', 'mode fields', JSON.stringify(mode))
  const oldMode = await (await fetch(`${OLD}/auth/mode`)).json()
  console.log(`     (old build answers requiresSecondFactor=${oldMode.requiresSecondFactor})`)

  // A14 — a session minted by the OLD build keeps working on the NEW one
  const first = await post(`${OLD}/auth/login`, { email: SALMA.email, password: SALMA.password, trustDevice: true })
  console.log(`     old login without code → ${first.status} ${first.body?.code ?? ''}`)
  const code = await freshCode(SALMA.secret)
  const login = await post(`${OLD}/auth/login`, { email: SALMA.email, password: SALMA.password, totpCode: code, trustDevice: true, deviceLabel: 'QA upgrade wire' })
  if (login.status !== 200 || !login.body?.value?.refreshToken) {
    bad('A14', 'old login with code failed', `${login.status} ${JSON.stringify(login.body)}`)
  } else {
    const { accessToken, refreshToken } = login.body.value
    const me = await fetch(`${NEW}/auth/sessions`, { headers: { Authorization: `Bearer ${accessToken}` } })
    me.status === 200 ? ok('A14', 'old access token accepted by the NEW API (GET /auth/sessions → 200)') : bad('A14', 'old access token refused by NEW API', String(me.status))
    const refreshed = await post(`${NEW}/auth/refresh`, { refreshToken })
    refreshed.status === 200 && refreshed.body?.value?.accessToken
      ? ok('A14', 'old refresh token exchanged by the NEW API → 200 with a new access token')
      : bad('A14', 'refresh on NEW API failed', `${refreshed.status} ${JSON.stringify(refreshed.body)}`)
    const again = await fetch(`${NEW}/auth/sessions`, { headers: { Authorization: `Bearer ${refreshed.body?.value?.accessToken}` } })
    again.status === 200 ? ok('A14', 'the renewed token works (200)') : bad('A14', 'renewed token refused', String(again.status))
  }

  // B12 (Salma half) — the pairing door asks the code only when the account has one
  const pair = await post(`${NEW}/auth/relay-pairing-code`, { email: SALMA.email, password: SALMA.password, label: 'PC-QA' })
  pair.status === 401 && pair.body?.code === 'totp_required'
    ? ok('B12', `Salma (2FA) without code → 401 totp_required`)
    : bad('B12', 'Salma without code', `${pair.status} ${JSON.stringify(pair.body)}`)
} catch (e) { bad('wire', 'threw', e.stack) }

console.log(findings.length ? `\n${findings.length} finding(s)` : '\nALL CLEAR (wire)')
