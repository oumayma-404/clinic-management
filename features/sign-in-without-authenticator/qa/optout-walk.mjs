// QA walk — opting out of the second factor asks no code, anywhere, afterwards (plan: optout-plan.md).
// Run from a folder holding lib.mjs + totp.mjs (beside this file) and node_modules/playwright-core:
//   SHOTS=<dir> node <worktree>/features/sign-in-without-authenticator/qa/optout-walk.mjs
// One launch, every scenario; a failing check is recorded and the run continues. Never touches Salma.
import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const HERE = process.cwd()
const pw = await import(pathToFileURL(`${HERE}/node_modules/playwright-core/index.js`).href)
const chromium = pw.chromium ?? pw.default?.chromium
const L = await import(pathToFileURL(`${HERE}/lib.mjs`).href)
const { freshCode } = await import(pathToFileURL(`${HERE}/totp.mjs`).href)
const { WEB, API } = L
const SHOTS = process.env.SHOTS ?? `${HERE}/shots-optout`
mkdirSync(SHOTS, { recursive: true })

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ kind: 'fail', id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ kind: 'skip', id, why }) }
const check = (id, cond, m, d = '') => (cond ? ok(id, m) : bad(id, m, d))
const shot = async (page, name) => { try { await page.bringToFront(); await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 15000 }) } catch {} }
const sql = (q) => execSync(`docker exec clinic-postgres psql -U clinic_user -d clinic_siwa_qa -At -c ${JSON.stringify(q)}`).toString().trim()
const userRow = (email) => {
  const [enrolled, secret, version, codes] = sql(`select ("TotpEnrolledAt" is not null), ("ProtectedTotpSecret" is not null), "TokenVersion", (select count(*) from "UserRecoveryCodes" c where c."UserId" = u."Id") from "Users" u where lower("Email")=lower('${email}')`).split('|')
  return { enrolled: enrolled === 't', secret: secret === 't', version: Number(version), codes: Number(codes) }
}
const bodyText = (page) => page.locator('body').innerText().catch(() => '')
async function waitText(page, re, timeout = 30000) {
  const until = Date.now() + timeout
  while (Date.now() < until) { if (re.test(await bodyText(page))) return true; await page.waitForTimeout(400) }
  return false
}
/** True once the cabinet of `email` has its « dernière archive téléchargée » committed — the archive's last write. */
async function archiveDelivered(email, timeout = 150000) {
  const q = `select coalesce(c."LastArchiveDownloadedAtUtc"::text, '') from "Users" u join "Clinics" c on c."Id" = u."ClinicId" where lower(u."Email") = lower('${email}')`
  const until = Date.now() + timeout
  while (Date.now() < until) { if (sql(q)) return true; await new Promise(r => setTimeout(r, 2000)) }
  return false
}
let cur = null
async function scenario(id, fn) {
  cur = null
  try { await fn() } catch (e) {
    bad(id, 'threw', (e.message ?? String(e)).split('\n')[0])
    if (cur) { await shot(cur, `${id}-FAIL`); try { writeFileSync(`${SHOTS}/${id}-FAIL.aria.txt`, await cur.locator('body').ariaSnapshot()) } catch {} }
  }
}
async function go(page, path) { await page.goto(WEB + path, { waitUntil: 'domcontentloaded', timeout: 120000 }); await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {}) }
const visibleDialog = (page) => page.locator('[role=dialog]:visible, [role=alertdialog]:visible').last()
const leftLogin = (page, timeout = 60000) => L.leftLogin(page, timeout)
const onLogin = (page) => new URL(page.url()).pathname.startsWith('/login')

/** What a step-up dialog offers, read after its own state read has had time to flip it to « code ». */
async function stepUpOffer(page) {
  const dlg = visibleDialog(page)
  await dlg.waitFor({ timeout: 20000 })
  await page.waitForTimeout(2000)
  const text = (await dlg.innerText()).replace(/\s+/g, ' ')
  return {
    dlg,
    text,
    password: await dlg.locator('input[type=password]').count(),
    code: /Code de vérification/.test(text),
    switchToCode: /Utiliser un code de vérification/.test(text),
    switchToPassword: /Utiliser mon mot de passe/.test(text),
  }
}
const passwordOnly = (o) => o.password === 1 && !o.code && !o.switchToCode && !o.switchToPassword

const run = Date.now().toString(36)
const A = { email: `qa.optout.a.${run}@clinic.local`, password: 'OptOut-Admin-2026!', name: `Dr OptOut A ${run}` }
const D = { email: `qa.optout.d.${run}@clinic.local`, password: 'OptOut-Doctor-2026!', name: `Dr OptOut D ${run}` }
console.log(`run ${run} · A=${A.email} · D=${D.email}`)

const browser = await chromium.launch({ channel: 'chrome', headless: true })
async function ctxOf({ width = 1440, height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true })
  await ctx.addInitScript(() => { try { localStorage.setItem('clinic:feedback-prompt-dismissed', '1') } catch {} })
  await ctx.route(/\/notifications\/pending-reviews/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  return ctx
}
const shellStub = () => {
  window.__relayCalls = []
  window.__clinicShell = Object.assign(window.__clinicShell ?? {}, {
    relayHostFacts: async () => ({ machineName: 'PC-QA', hasBattery: false, diskEncrypted: true, freeBytes: 500 * 1024 ** 3 }),
    installRelay: async (req) => { window.__relayCalls.push(req); return { status: 'started', outcome: 'started', sentence: 'Installation lancée.' } },
  })
}

async function uiLogin(page, who) {
  await go(page, '/login')
  await page.getByRole('textbox', { name: 'E-mail' }).fill(who.email)
  await page.getByRole('textbox', { name: 'Mot de passe' }).fill(who.password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  // Whichever comes first: the app, or the code step.
  const until = Date.now() + 45000
  while (Date.now() < until) {
    if (!onLogin(page)) return { codeAsked: false, inApp: true }
    if (await page.getByRole('textbox', { name: 'Code de vérification' }).isVisible().catch(() => false)) break
    await page.waitForTimeout(300)
  }
  const codeAsked = await page.getByRole('textbox', { name: 'Code de vérification' }).isVisible().catch(() => false)
  if (codeAsked && who.secret) {
    await page.getByRole('textbox', { name: 'Code de vérification' }).fill(await freshCode(who.secret))
    const v = page.getByRole('button', { name: 'Vérifier' }); if (await v.isEnabled().catch(() => false)) await v.click().catch(() => {})
  }
  return { codeAsked, inApp: codeAsked && !who.secret ? false : await leftLogin(page) }
}

async function enrol(page, who, tag) {
  await go(page, '/securite')
  await page.getByRole('link', { name: 'Activer maintenant' }).first().click()
  await page.waitForURL(/\/login/, { timeout: 30000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  const pwField = page.locator('input[type=password]').first()
  if (await pwField.isVisible().catch(() => false)) {
    const email = page.getByRole('textbox', { name: 'E-mail' })
    if (await email.isVisible().catch(() => false) && !(await email.inputValue())) await email.fill(who.email)
    await pwField.fill(who.password)
    await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  }
  const uri = await page.locator('a[href^="otpauth://"]').first().getAttribute('href', { timeout: 30000 }).catch(() => null)
  const secret = uri ? new URL(uri).searchParams.get('secret') : null
  if (!secret) throw new Error('no secret on the enrolment screen')
  who.secret = secret
  await page.getByRole('textbox', { name: /Code/ }).first().fill(await freshCode(secret))
  const confirm = page.getByRole('button', { name: /^(Vérifier|Confirmer|Activer|Valider|Terminer)/i }).last()
  if (await confirm.isEnabled().catch(() => false)) await confirm.click().catch(() => {})
  await waitText(page, /codes de récupération|lieu sûr/i, 30000)
  await shot(page, `${tag}-enrol-codes`)
  await page.getByRole('checkbox').first().click()
  await page.getByRole('button', { name: /Continuer vers la connexion/i }).click()
  await page.getByRole('textbox', { name: 'Code de vérification' }).waitFor({ timeout: 30000 })
  await page.getByRole('textbox', { name: 'Code de vérification' }).fill(await freshCode(secret))
  const v = page.getByRole('button', { name: 'Vérifier' }); if (await v.isEnabled().catch(() => false)) await v.click().catch(() => {})
  return leftLogin(page)
}

/** « Désactiver le second facteur » on « Sécurité », with the code field left empty. */
async function optOutInUi(page, id, tag) {
  await go(page, '/securite')
  const off = page.getByRole('button', { name: 'Désactiver le second facteur' })
  await off.waitFor({ timeout: 30000 })
  const codeValue = await page.locator('#manage-totp-code').inputValue().catch(() => '')
  check(id, await off.isEnabled() && codeValue === '', '« Désactiver le second facteur » is enabled with the code field empty', `enabled=${await off.isEnabled()} code="${codeValue}"`)
  await shot(page, `${tag}-before`)
  await off.click()
  const toast = await waitText(page, /Second facteur désactivé/, 15000)
  const state = await waitText(page, /Second facteur non activé/, 15000)
  await shot(page, `${tag}-after`)
  check(id, toast && state, 'toast « Second facteur désactivé. » and the page reads « Second facteur non activé »', `toast=${toast} state=${state}`)
  check(id, !onLogin(page), `still on « Sécurité », signed in (url ${new URL(page.url()).pathname})`)
}

let ctxA, pageA, ctxB, pageB, ctxD, pageD

// ── S1 — cabinet A by sign-up, then A enrols ────────────────────────────────────────────────────────────────
await scenario('S1', async () => {
  ctxA = await ctxOf(); pageA = await ctxA.newPage(); cur = pageA
  await go(pageA, '/signup')
  await pageA.getByRole('textbox', { name: 'Nom du cabinet *' }).waitFor({ timeout: 60000 })
  await pageA.getByRole('textbox', { name: 'Nom du cabinet *' }).fill(`Cabinet OptOut ${run}`)
  await pageA.getByRole('combobox', { name: 'Ville / Gouvernorat *' }).click()
  await pageA.getByRole('option', { name: 'Tunis', exact: true }).click()
  await pageA.getByRole('textbox', { name: 'Numéro de téléphone *' }).fill('22 123 456')
  await pageA.getByRole('button', { name: 'Suivant' }).click()
  await pageA.getByRole('textbox', { name: 'Nom complet *' }).waitFor({ timeout: 30000 })
  await pageA.getByRole('textbox', { name: 'Nom complet *' }).fill(A.name)
  await pageA.getByRole('textbox', { name: 'E-mail *' }).fill(A.email)
  await pageA.getByRole('textbox', { name: 'Mot de passe *' }).fill(A.password)
  const spec = pageA.getByRole('combobox', { name: 'Spécialité *' })
  if (await spec.count()) { await spec.click(); await pageA.getByRole('option').first().click() }
  const t0 = Date.now() - 2000
  await pageA.getByRole('button', { name: 'Créer mon cabinet' }).click()
  await waitText(pageA, /Vérifiez votre boîte mail/, 60000)
  const link = L.linkIn(await L.latestMail(A.email, { after: t0 }), 'signup/verifier')
  if (!link) throw new Error('no sign-up e-mail')
  await pageA.goto(link, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await leftLogin(pageA, 90000)
  await pageA.waitForLoadState('networkidle').catch(() => {})
  const inApp = await enrol(pageA, A, 'S1')
  const row = userRow(A.email)
  check('S1', inApp && row.enrolled && row.codes > 0, 'A (admin, own cabinet) enrolled and signed in with a code', JSON.stringify(row))
})

// ── S2 — D invited, accepts, enrols; B1 — D opts out over the wire with an OLD body; D re-enrols ───────────
await scenario('S2', async () => {
  if (!A.secret) return skip('S2', 'A was not enrolled')
  await go(pageA, '/users')
  await pageA.getByRole('button', { name: 'Inviter un collègue' }).click()
  const dlg = visibleDialog(pageA); await dlg.waitFor({ timeout: 20000 })
  // Addressed by role: the invitation form's ids are not the old create-user ones.
  await dlg.getByRole('textbox', { name: 'Nom complet' }).fill(D.name)
  await dlg.getByRole('textbox', { name: 'E-mail' }).fill(D.email)
  await dlg.getByRole('combobox', { name: 'Rôle' }).click()
  await pageA.getByRole('option', { name: 'Médecin', exact: true }).click()
  await pageA.waitForTimeout(400)
  // A doctor's invitation also asks the practitioner's first and last name (Spécialité comes pre-filled).
  const first = dlg.getByRole('textbox', { name: 'Prénom du praticien', exact: true })
  if (await first.count()) await first.fill('OptOut')
  const last = dlg.getByRole('textbox', { name: 'Nom du praticien', exact: true })
  if (await last.count()) await last.fill(`D${run}`)
  const t0 = Date.now() - 2000
  cur = pageA
  await dlg.getByRole('button', { name: "Envoyer l'invitation" }).click()
  const mail = await L.latestMail(D.email, { after: t0 })
  const link = L.linkIn(mail, 'invitation')
  if (!link) throw new Error('no invitation e-mail')
  ctxD = await ctxOf(); pageD = await ctxD.newPage(); cur = pageD
  await pageD.goto(link, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await pageD.locator('input[type=password]').first().waitFor({ timeout: 60000 })
  await pageD.locator('input[type=password]').first().fill(D.password)
  await pageD.getByRole('button', { name: /Enregistrer|Valider|Créer|Choisir|Continuer|Activer/i }).last().click()
  await pageD.waitForURL(u => { const p = new URL(u).pathname; return !p.startsWith('/invitation') && !p.startsWith('/login') }, { timeout: 60000 })
  const inApp = await enrol(pageD, D, 'S2')
  check('S2', inApp && userRow(D.email).enrolled, 'D (doctor) accepted the invitation and enrolled')
})
await scenario('B1', async () => {
  if (!D.secret) return skip('B1', 'D was not enrolled')
  const login = await L.wireLogin(D)
  if (!login?.accessToken) throw new Error('wire login for D failed')
  const before = userRow(D.email)
  const r = await L.post(`${API}/auth/totp/disable`, { totpCode: '000000' }, { Authorization: `Bearer ${login.accessToken}` })
  const after = userRow(D.email)
  check('B1', r.status === 200 && !after.enrolled && !after.secret && after.codes === 0, 'an OLD client body { totpCode: "000000" } is ignored: 200 and the factor is off', `status=${r.status} ${JSON.stringify(after)}`)
  check('B1', after.version === before.version, `self opt-out leaves TokenVersion alone (${before.version} → ${after.version})`)
  const r2 = await fetch(`${API}/auth/totp`, { headers: { Authorization: `Bearer ${login.accessToken}` } })
  check('B1', r2.status === 200, `the same access token still works after the opt-out (GET /auth/totp → ${r2.status})`)
  delete D.secret
  const again = await enrol(pageD, D, 'B1-D-reenrol')
  check('B1', again && userRow(D.email).enrolled, 'D enrols again afterwards')
})

// ── D1 · C2 setup — device B signs A in with a code, then waits on /patients ───────────────────────────────
await scenario('D1', async () => {
  if (!A.secret) return skip('D1', 'A was not enrolled')
  ctxB = await ctxOf(); pageB = await ctxB.newPage(); cur = pageB
  const r = await uiLogin(pageB, A)
  check('D1', r.codeAsked && r.inApp, 'while enrolled, A\'s sign-in on device B asks the code (and accepts it)', JSON.stringify(r))
  await go(pageB, '/patients')
  await pageB.getByRole('button', { name: /Exporter/ }).first().waitFor({ timeout: 30000 })
})

// ── D2 · B4 · C1 · D3 — the enrolled state, before the opt-out ─────────────────────────────────────────────
await scenario('D2', async () => {
  if (!A.secret) return skip('D2', 'A was not enrolled')
  cur = pageA
  await go(pageA, '/patients')
  await pageA.getByRole('button', { name: /Exporter/ }).first().click()
  const o = await stepUpOffer(pageA)
  await shot(pageA, 'D2-export-enrolled')
  check('D2', o.code && o.switchToPassword, 'enrolled: the export step-up shows the code first, with « Utiliser mon mot de passe »', o.text.slice(0, 160))
  await pageA.keyboard.press('Escape')
})
await scenario('B4', async () => {
  if (!A.secret) return skip('B4', 'A was not enrolled')
  cur = pageA
  await go(pageA, '/securite')
  const regen = pageA.getByRole('button', { name: 'Régénérer les codes' })
  await regen.waitFor({ timeout: 30000 })
  check('B4', !(await regen.isEnabled()), '« Régénérer les codes » is disabled while the code field is empty')
  await pageA.locator('#manage-totp-code').fill('000000')
  await regen.click()
  await pageA.waitForTimeout(2500)
  const refused = await waitText(pageA, /invalide|incorrect/i, 8000)
  check('B4', refused && userRow(A.email).enrolled, 'a wrong code is refused for « Régénérer les codes » (it still asks the code)')
  await pageA.locator('#manage-totp-code').fill('')
})
await scenario('C1', async () => {
  if (!A.secret) return skip('C1', 'A was not enrolled')
  const ctx = await ctxOf({ width: 320, height: 740 }); const p = await ctx.newPage(); cur = p
  // A third device for A, so pageA's session is not touched by the viewport change.
  const r = await uiLogin(p, A)
  if (!r.inApp) throw new Error('could not sign A in at 320')
  await go(p, '/securite')
  await p.getByRole('button', { name: 'Désactiver le second facteur' }).waitFor({ timeout: 30000 })
  const o = await L.overflow(p)
  await p.getByRole('button', { name: 'Désactiver le second facteur' }).scrollIntoViewIfNeeded()
  await shot(p, 'C1-securite-320')
  check('C1', o.doc <= 1 && o.main <= 1, '« Sécurité » (enrolled) at 320: no horizontal overflow', JSON.stringify(o))
  await ctx.close()
})
await scenario('D3', async () => {
  if (!A.secret) return skip('D3', 'A was not enrolled')
  const ctx = await ctxOf({ width: 390, height: 844 }); await ctx.addInitScript(shellStub)
  const p = await ctx.newPage(); cur = p
  await go(p, '/pc-de-secours')
  await p.locator('#relay-email').waitFor({ timeout: 60000 })
  await p.locator('#relay-email').fill(A.email)
  await p.locator('#relay-password').fill(A.password)
  await p.getByRole('button', { name: /Installer/i }).last().click()
  const asked = await p.locator('#relay-totp').waitFor({ timeout: 20000 }).then(() => true).catch(() => false)
  await shot(p, 'D3-pc-de-secours-enrolled')
  check('D3', asked, 'enrolled: /pc-de-secours asks the code after the first submit')
  await ctx.close()
})

// ── O1 · O2 · O3 — the opt-out itself ──────────────────────────────────────────────────────────────────────
let beforeOptOut = null
await scenario('O1', async () => {
  if (!A.secret) return skip('O1', 'A was not enrolled')
  cur = pageA
  beforeOptOut = userRow(A.email)
  await optOutInUi(pageA, 'O1', 'O1-securite')
})
await scenario('O3', async () => {
  if (!beforeOptOut) return skip('O3', 'O1 did not run')
  const after = userRow(A.email)
  check('O3', !after.enrolled && !after.secret && after.codes === 0, 'DB: no enrolment date, no secret, no recovery codes', JSON.stringify(after))
  check('O3', after.version === beforeOptOut.version, `DB: TokenVersion unchanged (${beforeOptOut.version} → ${after.version}) — nobody is signed out`)
})
await scenario('O2', async () => {
  if (!beforeOptOut) return skip('O2', 'O1 did not run')
  cur = pageA
  const seen = []
  for (const path of ['/', '/patients', '/settings', '/users']) {
    await go(pageA, path); await pageA.waitForTimeout(1500)
    seen.push(`${path}→${new URL(pageA.url()).pathname}`)
  }
  const session = await pageA.evaluate(async () => (await fetch('/bff/auth/session', { credentials: 'include' })).status)
  check('O2', !seen.some(s => s.endsWith('→/login')) && session === 200, 'the same tab keeps working across 4 screens, session 200', `${seen.join(' ')} session=${session}`)
})

// ── C2 · O4 — device B, opened before the opt-out ──────────────────────────────────────────────────────────
await scenario('C2', async () => {
  if (!beforeOptOut || !pageB) return skip('C2', 'O1 or device B did not run')
  cur = pageB
  check('C2', !onLogin(pageB), 'device B is still on /patients, not sent to /login')
  await pageB.getByRole('button', { name: /Exporter/ }).first().click()
  const o = await stepUpOffer(pageB)
  await shot(pageB, 'C2-deviceB-export-stale')
  check('C2', passwordOnly(o), 'device B (page loaded BEFORE the opt-out, no reload): the export step-up asks the password only', o.text.slice(0, 200))
  await pageB.keyboard.press('Escape')
})
await scenario('O4', async () => {
  if (!beforeOptOut || !pageB) return skip('O4', 'O1 or device B did not run')
  cur = pageB
  await pageB.reload({ waitUntil: 'domcontentloaded' }); await pageB.waitForLoadState('networkidle').catch(() => {}); await pageB.waitForTimeout(2000)
  check('O4', !onLogin(pageB), `device B after a reload: still signed in (url ${new URL(pageB.url()).pathname})`)
})

// ── O5 — a fresh sign-in asks no code ──────────────────────────────────────────────────────────────────────
await scenario('O5', async () => {
  if (!beforeOptOut) return skip('O5', 'O1 did not run')
  delete A.secret
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  const r = await uiLogin(p, A)
  await shot(p, 'O5-signed-in')
  check('O5', !r.codeAsked && r.inApp, 'sign-in with e-mail + password lands in the app — no code step', JSON.stringify(r))
  await ctx.close()
})

// ── O6 · O7 · O8 · O12 — every step-up asks the password only ──────────────────────────────────────────────
await scenario('O6', async () => {
  if (!beforeOptOut) return skip('O6', 'O1 did not run')
  cur = pageA
  await go(pageA, '/patients')
  await pageA.getByRole('button', { name: /Exporter/ }).first().click()
  const o = await stepUpOffer(pageA)
  await shot(pageA, 'O6-export')
  check('O6', passwordOnly(o), 'export: password only, no code field, no « Utiliser un code »', o.text.slice(0, 200))
  const dl = pageA.waitForEvent('download', { timeout: 30000 }).catch(() => null)
  await o.dlg.locator('input[type=password]').fill(A.password)
  await o.dlg.getByRole('button', { name: 'Confirmer' }).click()
  const file = await dl
  const done = file || await waitText(pageA, /Export terminé/, 10000)
  check('O6', !!done, 'the password confirms the export (download / « Export terminé »)')
})
await scenario('O7', async () => {
  if (!beforeOptOut) return skip('O7', 'O1 did not run')
  cur = pageA
  await go(pageA, '/settings')
  const btn = pageA.getByRole('button', { name: "Télécharger l'archive" })
  if (!(await btn.first().isVisible({ timeout: 15000 }).catch(() => false))) {
    await btn.first().scrollIntoViewIfNeeded().catch(() => {})
  }
  if (!(await btn.count())) return skip('O7', '« Télécharger l\'archive » not on /settings for this cabinet')
  await btn.first().click()
  const o = await stepUpOffer(pageA)
  await shot(pageA, 'O7-archive')
  check('O7', passwordOnly(o), 'archive: password only, no code field, no « Utiliser un code »', o.text.slice(0, 200))
  const dl = pageA.waitForEvent('download', { timeout: 60000 }).catch(() => null)
  await o.dlg.locator('input[type=password]').fill(A.password)
  await o.dlg.getByRole('button', { name: /Confirmer|Télécharger/ }).last().click()
  const file = await dl
  check('O7', !!file || await waitText(pageA, /archive|téléchargée/i, 5000), 'the password confirms the archive download')
  // Main's « archive livrée » save stalls ~60 s on its own audit lock and blocks this cabinet's audited saves
  // meanwhile (pre-existing, walk run-3.md § Observations) — wait for it, or O8's « Masquer » lands inside the stall.
  const t0 = Date.now(), delivered = await archiveDelivered(A.email)
  check('O7', delivered, 'the archive is recorded as delivered', `after ${Math.round((Date.now() - t0) / 1000)} s`)
})
await scenario('O8', async () => {
  if (!beforeOptOut) return skip('O8', 'O1 did not run')
  cur = pageA
  await go(pageA, '/settings')
  const hide = pageA.getByRole('button', { name: 'Masquer', exact: true })
  if (!(await hide.count())) return skip('O8', '« Mode discret » not on /settings')
  await hide.scrollIntoViewIfNeeded(); await hide.click()
  await pageA.waitForTimeout(1500)
  const noDialogOnHide = !(await visibleDialog(pageA).isVisible().catch(() => false))
  const show = pageA.getByRole('button', { name: 'Afficher', exact: true })
  const hidden = await show.waitFor({ timeout: 15000 }).then(() => true).catch(() => false)
  check('O8', noDialogOnHide && hidden, '« Masquer » hides at once, nothing asked')
  if (!hidden) return
  await show.click()
  const o = await stepUpOffer(pageA)
  await shot(pageA, 'O8-afficher')
  check('O8', passwordOnly(o), '« Afficher »: password only, no code field, no « Utiliser un code »', o.text.slice(0, 200))
  await o.dlg.locator('input[type=password]').fill(A.password)
  await o.dlg.getByRole('button', { name: 'Confirmer' }).click()
  const back = await pageA.getByRole('button', { name: 'Masquer', exact: true }).waitFor({ timeout: 15000 }).then(() => true).catch(() => false)
  check('O8', back, 'the password brings the money back (« Masquer » again)')
})
await scenario('O12', async () => {
  if (!beforeOptOut) return skip('O12', 'O1 did not run')
  cur = pageA
  await go(pageA, '/settings')
  const sw = pageA.locator('#team-attendance')
  if (!(await sw.count())) return skip('O12', 'no « Pointage » switch on /settings')
  const wasOn = (await sw.getAttribute('aria-checked')) === 'true'
  if (!wasOn) { await sw.scrollIntoViewIfNeeded(); await sw.click(); await pageA.waitForTimeout(2500) }
  const add = pageA.getByRole('button', { name: 'Ajouter une borne' }).first()
  if (!(await add.isVisible({ timeout: 10000 }).catch(() => false))) { if (!wasOn) await sw.click().catch(() => {}); return skip('O12', '« Ajouter une borne » not shown after turning « Pointage » on') }
  await add.click()
  await pageA.locator('#borne-name').waitFor({ timeout: 15000 })
  await pageA.locator('#borne-name').fill(`Borne QA ${run}`)
  // The form refuses until a device is picked (« Choisissez l'appareil qui sera la borne »).
  const radio = visibleDialog(pageA).getByRole('radio').first()
  if (await radio.count()) await radio.click(); else await visibleDialog(pageA).getByText(/Cet appareil/).first().click()
  await visibleDialog(pageA).getByRole('button', { name: 'Enregistrer la borne' }).click()
  const o = await stepUpOffer(pageA)
  await shot(pageA, 'O12-borne')
  check('O12', passwordOnly(o), 'borne: password only, no code field, no « Utiliser un code »', o.text.slice(0, 200))
  await pageA.keyboard.press('Escape'); await pageA.waitForTimeout(500); await pageA.keyboard.press('Escape')
  if (!wasOn) { await go(pageA, '/settings'); await pageA.locator('#team-attendance').click().catch(() => {}); await pageA.waitForTimeout(1500) }
})

// ── O9 · B5 — A (no 2FA now) resets D's factor ─────────────────────────────────────────────────────────────
await scenario('O9', async () => {
  if (!beforeOptOut || !D.secret) return skip('O9', 'O1 or D did not run')
  cur = pageA
  const dBefore = userRow(D.email)
  await go(pageA, '/users'); await pageA.waitForTimeout(2000)
  await pageA.getByRole('button', { name: `Actions pour ${D.name}` }).first().click()
  const item = pageA.getByRole('menuitem', { name: /second facteur/i })
  if (!(await item.waitFor({ timeout: 10000 }).then(() => true).catch(() => false))) return bad('O9', '« Réinitialiser le second facteur » not offered on D\'s row')
  await item.click()
  const o = await stepUpOffer(pageA)
  await shot(pageA, 'O9-reset-D')
  check('O9', passwordOnly(o), 'resetting D\'s factor: A is asked the password only', o.text.slice(0, 200))
  await o.dlg.locator('input[type=password]').fill(A.password)
  await o.dlg.getByRole('button', { name: /Réinitialiser|Confirmer/ }).last().click()
  await pageA.waitForTimeout(3000)
  const dAfter = userRow(D.email)
  check('O9', !dAfter.enrolled, 'D\'s factor is cleared', JSON.stringify(dAfter))
  check('B5', dAfter.version === dBefore.version + 1, `an admin clearing SOMEBODY ELSE still signs them out (D TokenVersion ${dBefore.version} → ${dAfter.version})`)
  delete D.secret
})

// ── O10 — /pc-de-secours ───────────────────────────────────────────────────────────────────────────────────
await scenario('O10', async () => {
  if (!beforeOptOut) return skip('O10', 'O1 did not run')
  const ctx = await ctxOf({ width: 390, height: 844 }); await ctx.addInitScript(shellStub)
  const p = await ctx.newPage(); cur = p
  await go(p, '/pc-de-secours')
  await p.locator('#relay-email').waitFor({ timeout: 60000 })
  await p.locator('#relay-email').fill(A.email)
  await p.locator('#relay-password').fill(A.password)
  await p.getByRole('button', { name: /Installer/i }).last().click()
  await p.waitForTimeout(4000)
  const asked = await p.locator('#relay-totp').count()
  const calls = await p.evaluate(() => window.__relayCalls?.length ?? 0)
  const text = (await bodyText(p)).replace(/\s+/g, ' ')
  await shot(p, 'O10-pc-de-secours')
  check('O10', asked === 0, 'no code field on /pc-de-secours after the opt-out')
  check('O10', calls === 1 || /lancée|installé|en cours/i.test(text), 'the install goes ahead with e-mail + password', `calls=${calls} ${text.slice(0, 160)}`)
  await ctx.close()
})

// ── O11 · O13 · C3 — password reset by e-mail, then « Sécurité » ───────────────────────────────────────────
await scenario('O11', async () => {
  if (!beforeOptOut) return skip('O11', 'O1 did not run')
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  await go(p, '/login')
  await p.getByRole('link', { name: 'Mot de passe oublié ?' }).click()
  await p.getByRole('textbox', { name: 'E-mail' }).waitFor({ timeout: 30000 })
  await p.getByRole('textbox', { name: 'E-mail' }).fill(A.email)
  const t0 = Date.now() - 2000
  await p.getByRole('button', { name: 'Envoyer le lien' }).click()
  const link = L.linkIn(await L.latestMail(A.email, { subject: 'mot de passe', after: t0 }), 'reinitialiser-mot-de-passe')
  if (!link) throw new Error('no reset e-mail')
  await p.goto(link, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await p.locator('input[type=password]').first().waitFor({ timeout: 60000 })
  A.password = 'OptOut-Admin-2026-b!'
  await p.locator('input[type=password]').first().fill(A.password)
  await p.getByRole('button', { name: /Enregistrer|Valider|Changer|Choisir|Confirmer/i }).last().click()
  const landed = await p.waitForURL(u => { const q = new URL(u).pathname; return !q.startsWith('/reinitialiser') && !q.startsWith('/login') }, { timeout: 60000 }).then(() => true).catch(() => false)
  await p.waitForTimeout(2000); await shot(p, 'O11-reset-landed')
  const codeAsked = await p.getByRole('textbox', { name: 'Code de vérification' }).isVisible().catch(() => false)
  check('O11', landed && !codeAsked, `password reset lands signed in, no code asked (url ${new URL(p.url()).pathname})`)
  // O13 — « Sécurité » now offers to turn it on, and nothing else
  await go(p, '/securite'); await p.waitForTimeout(1500)
  const t = (await bodyText(p)).replace(/\s+/g, ' ')
  const offOffered = await p.getByRole('button', { name: 'Désactiver le second facteur' }).count()
  const codeField = await p.locator('#manage-totp-code').count()
  const activer = await p.getByRole('link', { name: 'Activer maintenant' }).count()
  await shot(p, 'O13-securite-off')
  check('O13', /Second facteur non activé/.test(t) && activer === 1 && offOffered === 0 && codeField === 0, '« Sécurité »: « non activé », « Activer maintenant », no « Désactiver », no code field', `activer=${activer} off=${offOffered} code=${codeField}`)
  // C3 — the owner's laptop height
  await p.setViewportSize({ width: 1536, height: 730 }); await p.waitForTimeout(600)
  const o = await L.overflow(p)
  const btnBox = await p.getByRole('link', { name: 'Activer maintenant' }).boundingBox()
  await shot(p, 'C3-securite-1536x730')
  check('C3', o.doc <= 1 && o.main <= 1 && btnBox && btnBox.y + btnBox.height <= 730, '« Sécurité » at 1536×730: no overflow, « Activer maintenant » on screen', JSON.stringify({ o, btnBox }))
  await ctx.close()
})

// ── O14 · O15 · B2 · B3 — turn it back on, then off again ──────────────────────────────────────────────────
await scenario('O14', async () => {
  if (!beforeOptOut) return skip('O14', 'O1 did not run')
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  const first = await uiLogin(p, A)
  if (!first.inApp) throw new Error('could not sign A in before re-enrolling')
  const inApp = await enrol(p, A, 'O14')
  check('O14', inApp && userRow(A.email).enrolled, 'A turns the code back on from « Sécurité »')
  const ctx2 = await ctxOf(); const p2 = await ctx2.newPage()
  const second = await uiLogin(p2, A)
  check('O14', second.codeAsked && second.inApp, 're-enrolled: the next sign-in asks the code again', JSON.stringify(second))
  await ctx2.close()
  // O15 — and off again, a second time, still without a code
  const before = userRow(A.email)
  await optOutInUi(p, 'O15', 'O15-securite')
  const after = userRow(A.email)
  check('O15', !after.enrolled && after.version === before.version, 'second opt-out: cleared, TokenVersion unchanged', JSON.stringify({ before, after }))
  delete A.secret
  const ctx3 = await ctxOf(); const p3 = await ctx3.newPage()
  const third = await uiLogin(p3, A)
  check('O15', !third.codeAsked && third.inApp, 'after the second opt-out, sign-in asks no code', JSON.stringify(third))
  await ctx3.close()
  // B2 — an account without a factor cannot « disable » it
  const login = await L.wireLogin(A)
  const r = await L.post(`${API}/auth/totp/disable`, {}, { Authorization: `Bearer ${login?.accessToken}` })
  check('B2', r.status >= 400 && r.status < 500 && /enrôlé/.test(JSON.stringify(r.body)), 'disable on an account with no factor is refused « n\'est pas enrôlé »', `status=${r.status} ${JSON.stringify(r.body)}`)
  await ctx.close()
})
await scenario('B3', async () => {
  const r = await L.post(`${API}/auth/totp/disable`, {})
  check('B3', r.status === 401, `disable with no session → 401 (got ${r.status})`)
})

await browser.close()
console.log('\n──────── summary ────────')
const fails = findings.filter(f => f.kind === 'fail'), skips = findings.filter(f => f.kind === 'skip')
console.log(fails.length ? `RED ${fails.length} fail(s), ${skips.length} skip(s)` : `GREEN, ${skips.length} skip(s)`)
for (const f of findings) console.log(JSON.stringify(f))
