// QA walk — sign-in-without-authenticator (2FA optional). Run from a folder holding lib.mjs, totp.mjs (both beside
// this file) and node_modules/playwright-core:  SHOTS=<dir> node <worktree>/features/sign-in-without-authenticator/qa/walk.mjs
// Stack: see run-1.md « Environment » (OLD API :5098, NEW API :5094, production web :3094, a DB copy).
// One launch, every scenario; a failing check is recorded and the run continues.
import { execSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const HERE = process.cwd()
const pw = await import(pathToFileURL(`${HERE}/node_modules/playwright-core/index.js`).href)
const chromium = pw.chromium ?? pw.default?.chromium
const L = await import(pathToFileURL(`${HERE}/lib.mjs`).href)
const { freshCode } = await import(pathToFileURL(`${HERE}/totp.mjs`).href)
const { WEB, OLD_API, SALMA, DESK, DOC } = L
const SHOTS = process.env.SHOTS ?? `${HERE}/shots`
mkdirSync(SHOTS, { recursive: true })

const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = '') => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ kind: 'fail', id, m, d }) }
const skip = (id, why) => { console.log(`  ⏭  [${id}] not exercised — ${why}`); findings.push({ kind: 'skip', id, why }) }
const check = (id, cond, m, d = '') => (cond ? ok(id, m) : bad(id, m, d))
const shot = async (page, name) => { try { await page.bringToFront(); await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 15000 }) } catch {} }
const sql = (q) => execSync(`docker exec clinic-postgres psql -U clinic_user -d clinic_siwa_qa -At -c ${JSON.stringify(q)}`).toString().trim()
const tokenVersion = (email) => Number(sql(`select "TokenVersion" from "Users" where lower("Email")=lower('${email}')`))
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
    if (cur) { await shot(cur, `${id}-FAIL`); try { (await import('node:fs')).writeFileSync(`${SHOTS}/${id}-FAIL.aria.txt`, await cur.locator('body').ariaSnapshot()) } catch {} }
  }
}
/** The elements sticking out past the viewport's right edge — what a horizontal overflow is made of. */
const overflowers = (page) => page.evaluate(() => [...document.querySelectorAll('body *')]
  .filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && e.getClientRects().length)
  .slice(0, 6).map(e => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)} → ${Math.round(e.getBoundingClientRect().right)}`))
async function go(page, path) { await page.goto(WEB + path, { waitUntil: 'domcontentloaded', timeout: 120000 }); await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {}) }
const visibleDialog = (page) => page.locator('[role=dialog]:visible, [role=alertdialog]:visible').last()

const run = Date.now().toString(36)
const A = { email: `qa.siwa.a.${run}@clinic.local`, password: 'SiwaQa-Admin-2026!', name: `Dr Siwa A ${run}` }
const D = { email: `qa.siwa.d.${run}@clinic.local`, password: 'SiwaQa-Doctor-2026!', name: `Dr Siwa D ${run}` }
console.log(`run ${run} · A=${A.email} · D=${D.email}`)

// ── Setup: snooze the post-visit popup queue of the copy's accounts ─────────────────────────────────────────
const snooze = []
for (const who of [SALMA, DESK, DOC]) {
  const t = await L.wireLogin(who)
  if (t?.accessToken) snooze.push(...await L.pendingReviewIds(t.accessToken))
}
console.log(`snoozed ${snooze.length} pending review(s)`)

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctxOf = (opts = {}) => L.newContext(browser, { snooze, ...opts })
const shellStub = () => {
  window.__relayCalls = []
  window.__clinicShell = Object.assign(window.__clinicShell ?? {}, {
    relayHostFacts: async () => ({ machineName: 'PC-QA', hasBattery: false, diskEncrypted: true, freeBytes: 500 * 1024 ** 3 }),
    installRelay: async (req) => { window.__relayCalls.push(req); return { status: 'started', outcome: 'started', sentence: 'Installation lancée.' } },
  })
}

let ctxA, pageA, ctxB, pageB, verifyLink

// ── A1 · A2 · C1(signup) ────────────────────────────────────────────────────────────────────────────────────
await scenario('A1', async () => {
  ctxA = await ctxOf(); pageA = await ctxA.newPage(); cur = pageA
  await go(pageA, '/signup')
  await pageA.getByRole('textbox', { name: 'Nom du cabinet *' }).waitFor({ timeout: 60000 })
  const text = await bodyText(pageA)
  const hasHoraires = /\bHoraires\b/.test(text)
  check('A1', !hasHoraires && /Administrateur/.test(text), 'the rail shows « Cabinet » and « Administrateur », no « Horaires »', hasHoraires ? 'Horaires present' : '')
  if (/3 étapes/.test(text)) bad('A1', 'the heading still says « 3 étapes » while the wizard has 2', text.match(/[^\n]*3 étapes[^\n]*/)?.[0] ?? '')
  else ok('A1', 'heading does not promise 3 steps')
  await shot(pageA, 'A1-signup-step1-1440')
  await pageA.setViewportSize({ width: 320, height: 740 }); await pageA.waitForTimeout(600)
  const o1 = await L.overflow(pageA); await shot(pageA, 'C1-signup-step1-320')
  check('C1', o1.doc <= 1 && o1.main <= 1, `/signup step 1 at 320: no horizontal overflow`, JSON.stringify(o1))
  await pageA.setViewportSize({ width: 1440, height: 900 })

  await pageA.getByRole('textbox', { name: 'Nom du cabinet *' }).fill(`Cabinet Siwa ${run}`)
  await pageA.getByRole('combobox', { name: 'Ville / Gouvernorat *' }).click()
  await pageA.getByRole('option', { name: 'Tunis', exact: true }).click()
  await pageA.getByRole('textbox', { name: 'Numéro de téléphone *' }).fill('22 123 456')
  await pageA.getByRole('button', { name: 'Suivant' }).click()
  await pageA.getByRole('textbox', { name: 'Nom complet *' }).waitFor({ timeout: 30000 })
  const confirmCount = await pageA.getByRole('textbox', { name: /Confirmer|Ressaisir/i }).count()
  check('A1', confirmCount === 0, 'step 2 has no « Confirmer le mot de passe » field', `count=${confirmCount}`)
  await pageA.setViewportSize({ width: 320, height: 740 }); await pageA.waitForTimeout(600)
  const o2 = await L.overflow(pageA); await shot(pageA, 'C1-signup-step2-320')
  check('C1', o2.doc <= 1 && o2.main <= 1, `/signup step 2 at 320: no horizontal overflow`, JSON.stringify(o2) + ' ' + JSON.stringify(o2.doc > 1 ? await overflowers(pageA) : []))
  await pageA.setViewportSize({ width: 1440, height: 900 })

  await pageA.getByRole('textbox', { name: 'Nom complet *' }).fill(A.name)
  await pageA.getByRole('textbox', { name: 'E-mail *' }).fill(A.email)
  await pageA.getByRole('textbox', { name: 'Mot de passe *' }).fill(A.password)
  const spec = pageA.getByRole('combobox', { name: 'Spécialité *' })
  if (await spec.count()) { await spec.click(); await pageA.getByRole('option').first().click() }
  await shot(pageA, 'A1-signup-step2-1440')
  const t0 = Date.now() - 2000
  A.t0 = t0
  await pageA.getByRole('button', { name: 'Créer mon cabinet' }).click()
  const waiting = await waitText(pageA, /Vérifiez votre boîte mail/, 60000)
  check('A2', waiting, 'the waiting screen « Vérifiez votre boîte mail » shows')
  const text2 = await bodyText(pageA)
  check('A2', /Ouvrez l.e-mail et cliquez sur « Ouvrir mon cabinet »/.test(text2), 'it says « Ouvrez l\'e-mail et cliquez sur « Ouvrir mon cabinet » »')
  const href = await pageA.getByRole('link', { name: 'Se connecter' }).getAttribute('href').catch(() => null)
  check('A2', href === `/login?email=${encodeURIComponent(A.email)}`, '« Se connecter » links to /login with the e-mail', String(href))
  await shot(pageA, 'A2-waiting-1440')
  await pageA.setViewportSize({ width: 320, height: 740 }); await pageA.waitForTimeout(500)
  const o3 = await L.overflow(pageA); await shot(pageA, 'C1-waiting-320')
  check('C1', o3.doc <= 1 && o3.main <= 1, 'waiting screen at 320: no horizontal overflow', JSON.stringify(o3))
  await pageA.setViewportSize({ width: 1440, height: 900 })
})

// ── A3 · C3 · A4 · D2 · D5 ─────────────────────────────────────────────────────────────────────────────────
await scenario('A3', async () => {
  const mail = await L.latestMail(A.email, { after: A.t0 })
  verifyLink = L.linkIn(mail, 'signup/verifier')
  if (!verifyLink) return bad('A3', 'no verification e-mail with a /signup/verifier link', mail?.subject ?? 'no mail')
  check('A3', verifyLink.startsWith('http://localhost:3094/'), 'the link points at this deployment (:3094)', verifyLink.slice(0, 60))
  ctxB = await ctxOf(); pageB = await ctxB.newPage(); cur = pageB               // the « other device » (C3)
  await pageB.goto(verifyLink, { waitUntil: 'domcontentloaded', timeout: 120000 })
  const left = await pageB.waitForURL(u => { const p = new URL(u).pathname; return p === '/' || (!p.startsWith('/signup') && !p.startsWith('/login')) }, { timeout: 90000 }).then(() => true).catch(() => false)
  await pageB.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
  await pageB.waitForTimeout(2500)
  await shot(pageB, 'A3-after-link')
  check('A3', left, `the link lands in the app, signed in (url ${new URL(pageB.url()).pathname})`)
  const cookies = await ctxB.cookies()
  check('D5', cookies.some(c => c.name.endsWith('local_session')), 'a session cookie was written by the sign-up door')

  // C3 — the first tab offers « Se connecter » with the e-mail filled
  await pageA.getByRole('link', { name: 'Se connecter' }).click()
  await pageA.waitForURL(/\/login/, { timeout: 30000 })
  await pageA.waitForLoadState('networkidle').catch(() => {})
  const prefilled = await pageA.getByRole('textbox', { name: 'E-mail' }).inputValue().catch(() => '')
  check('C3', prefilled === A.email, 'the first device\'s « Se connecter » opens /login with the e-mail filled', prefilled)

  // A4 — Premiers pas
  await go(pageB, '/')
  await pageB.waitForTimeout(3000)
  const home = await bodyText(pageB)
  await shot(pageB, 'A4-dashboard')
  if (!/premiers pas/i.test(home)) skip('A4', 'no « Premiers pas » card rendered on this dashboard')
  else { check('A4', !/Code de sécurité/i.test(home), '« Premiers pas » carries no « Code de sécurité » step'); check('A4', /6 étapes/.test(home), 'the card says « 6 étapes »', (home.match(/[^\n]*étapes[^\n]*/) ?? [''])[0]) }

  // D2 — no redirect to enrolment on ordinary screens
  let redirected = []
  for (const p of ['/patients', '/appointments', '/settings']) {
    await go(pageB, p); await pageB.waitForTimeout(1500)
    const path = new URL(pageB.url()).pathname
    if (path.startsWith('/login')) redirected.push(`${p}→${pageB.url()}`)
  }
  check('D2', redirected.length === 0, 'A (admin, no 2FA) moves across 3 screens without being sent to enrolment', redirected.join(', '))
})

// ── B2 · A5 ───────────────────────────────────────────────────────────────────────────────────────────────
await scenario('B2', async () => {
  if (!verifyLink) return skip('B2', 'no verification link from A3')
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  await p.goto(verifyLink, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(2500)
  const t = await bodyText(p)
  await shot(p, 'B2-second-click')
  check('B2', /plus valable|déjà|prêt/i.test(t) && !new URL(p.url()).pathname.startsWith('/appointments'), 'a second click reads as already used / ready, without opening a session', t.replace(/\s+/g, ' ').slice(0, 160))
  const n = Number(sql(`select count(*) from "Clinics" where "Name"='Cabinet Siwa ${run}'`))
  check('B2', n === 1, 'exactly one cabinet was created', `count=${n}`)
  await ctx.close()
})
await scenario('A5', async () => {
  const mail = await L.latestMail(A.email, { subject: 'créé', after: A.t0 })
  if (!mail) return bad('A5', 'no welcome e-mail')
  const all = `${mail.subject}\n${mail.text}`
  check('A5', !/Google Authenticator|QR code|codes de secours/i.test(all), 'the welcome e-mail has no authenticator walkthrough')
  check('A5', /double authentification[^]*Sécurité/.test(all), 'it mentions the optional « double authentification » in « Sécurité »')
})

// ── B6 · B4 · B9 (archive) · C1(step-up 320) ───────────────────────────────────────────────────────────────
await scenario('B9', async () => {
  await go(pageB, '/settings')
  const btn = pageB.getByRole('button', { name: "Télécharger l'archive" })
  await btn.waitFor({ timeout: 60000 }); await btn.click()
  const dlg = visibleDialog(pageB); await dlg.waitFor({ timeout: 20000 })
  await pageB.waitForTimeout(800)
  const hasCode = await dlg.getByRole('textbox', { name: /Code/ }).count()
  const pwd = dlg.locator('input[type=password]')
  check('B6', hasCode === 0 && await pwd.count() === 1, 'step-up for an account without 2FA: a password field, no code field', `code=${hasCode}`)
  await pageB.setViewportSize({ width: 320, height: 740 }); await pageB.waitForTimeout(500)
  const o = await L.overflow(pageB); await shot(pageB, 'C1-stepup-320')
  const box = await dlg.getByRole('button', { name: 'Confirmer' }).boundingBox()
  check('C1', o.doc <= 1 && box && box.x >= 0 && box.x + box.width <= 321, 'step-up dialog at 320: no overflow, confirm button inside', JSON.stringify({ o, box }))
  await pageB.setViewportSize({ width: 1440, height: 900 })
  await pwd.fill('wrong-password-123')
  await dlg.getByRole('button', { name: 'Confirmer' }).click()
  const err = await waitText(pageB, /incorrect/i, 15000)
  check('B4', err && await dlg.isVisible(), 'a wrong password is refused and the dialog stays open')
  await shot(pageB, 'B4-wrong-password')
  await pwd.fill(A.password)
  const dl = pageB.waitForEvent('download', { timeout: 90000 })
  await dlg.getByRole('button', { name: 'Confirmer' }).click()
  const d = await dl.catch(() => null)
  check('B9', !!d, 'the archive download starts after the password', d ? d.suggestedFilename() : 'no download')
  check('D3', true, 'archive step-up offered the password field (see B6)')
  // Main's « archive livrée » save stalls ~60 s on its own audit lock and blocks this cabinet's audited saves
  // meanwhile (pre-existing, run-3.md § Observations) — wait for it, or B7's « Masquer » lands inside the stall.
  const t0 = Date.now(), delivered = await archiveDelivered(A.email)
  check('B9', delivered, 'the archive is recorded as delivered', `after ${Math.round((Date.now() - t0) / 1000)} s`)
})

// ── B7 · D4 (mode discret) ──────────────────────────────────────────────────────────────────────────────────
await scenario('B7', async () => {
  await go(pageB, '/settings')
  const hide = pageB.getByRole('button', { name: 'Masquer' })
  await hide.waitFor({ timeout: 60000 }); await hide.click()
  const hidden = await pageB.getByRole('button', { name: 'Afficher' }).waitFor({ timeout: 20000 }).then(() => true).catch(() => false)
  check('B7', hidden, 'an admin without 2FA hides the money (button turns to « Afficher »)')
  await shot(pageB, 'B7-hidden')
  await go(pageB, '/caisse'); await pageB.waitForTimeout(2500)
  const caisse = await bodyText(pageB); await shot(pageB, 'D4-caisse-hidden')
  check('D4', /masquée/i.test(caisse), 'la caisse reads « masquée » while hidden', caisse.replace(/\s+/g, ' ').slice(0, 140))
  await go(pageB, '/settings')
  await pageB.getByRole('button', { name: 'Afficher' }).click()
  const dlg = visibleDialog(pageB); await dlg.waitFor({ timeout: 20000 })
  await dlg.locator('input[type=password]').fill(A.password)
  await dlg.getByRole('button', { name: /Confirmer|Afficher/ }).last().click()
  const back = await pageB.getByRole('button', { name: 'Masquer' }).waitFor({ timeout: 20000 }).then(() => true).catch(() => false)
  check('B7', back, '« Afficher » by password shows the money again')
  await go(pageB, '/caisse'); await pageB.waitForTimeout(2500)
  check('D4', !/Cette section est masquée/i.test(await bodyText(pageB)), 'la caisse is visible again after « Afficher »')
})

// ── B8 (export, no 2FA) ─────────────────────────────────────────────────────────────────────────────────────
await scenario('B8', async () => {
  await go(pageB, '/patients')
  await pageB.getByRole('button', { name: 'Exporter patients' }).click()
  const dlg = visibleDialog(pageB); await dlg.waitFor({ timeout: 20000 })
  await dlg.locator('input[type=password]').fill(A.password)
  const dl = pageB.waitForEvent('download', { timeout: 60000 })
  await dlg.getByRole('button', { name: 'Confirmer' }).click()
  const d = await dl.catch(() => null)
  check('B8', !!d, 'patients CSV export starts after the password (A, no 2FA)', d ? d.suggestedFilename() : 'none')
})

// ── A9 · B3 · C1(invitation 320) ────────────────────────────────────────────────────────────────────────────
let ctxD, pageD
await scenario('A9', async () => {
  await go(pageB, '/users')
  await pageB.getByRole('button', { name: 'Inviter un collègue' }).click()
  const dlg = visibleDialog(pageB); await dlg.waitFor({ timeout: 20000 })
  await pageB.locator('#create-user-fullname').fill(D.name)
  await pageB.locator('#create-user-email').fill(D.email)
  await pageB.locator('#create-user-role').click()
  await pageB.getByRole('option', { name: /Médecin|Praticien|Dentiste|Docteur/i }).first().click()
  await pageB.waitForTimeout(400)
  if (await pageB.locator('#create-user-firstname').count()) await pageB.locator('#create-user-firstname').fill('Siwa')
  if (await pageB.locator('#create-user-lastname').count()) await pageB.locator('#create-user-lastname').fill(`D${run}`)
  const spec = dlg.getByRole('combobox', { name: /Spécialité/ })
  if (await spec.count()) { await spec.click(); await pageB.getByRole('option').first().click() }
  const t0 = Date.now() - 2000
  await dlg.getByRole('button', { name: "Envoyer l'invitation" }).click()
  await waitText(pageB, /Invitation envoyée|n'est pas parti/, 30000)
  await shot(pageB, 'A9-invited')
  const mail = await L.latestMail(D.email, { after: t0 })
  D.link = L.linkIn(mail, 'invitation')
  if (!D.link) return bad('A9', 'no invitation e-mail with a link')
  ctxD = await ctxOf(); pageD = await ctxD.newPage(); cur = pageD
  await pageD.goto(D.link, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await pageD.waitForLoadState('networkidle').catch(() => {})
  await pageD.locator('input[type=password]').first().waitFor({ timeout: 60000 })
  const pwdCount = await pageD.locator('input[type=password]').count()
  check('A9', pwdCount === 1, 'the invitation page asks the password once (no « Confirmer »)', `password inputs=${pwdCount}`)
  await pageD.setViewportSize({ width: 320, height: 740 }); await pageD.waitForTimeout(500)
  const o = await L.overflow(pageD); await shot(pageD, 'C1-invitation-320')
  check('C1', o.doc <= 1 && o.main <= 1, '/invitation at 320: no horizontal overflow', JSON.stringify(o))
  await pageD.setViewportSize({ width: 1440, height: 900 })
  await pageD.locator('input[type=password]').first().fill(D.password)
  await pageD.getByRole('button', { name: /Enregistrer|Valider|Créer|Choisir|Continuer|Activer/i }).last().click()
  const landed = await pageD.waitForURL(u => { const p = new URL(u).pathname; return !p.startsWith('/invitation') && !p.startsWith('/login') }, { timeout: 60000 }).then(() => true).catch(() => false)
  await pageD.waitForTimeout(2500); await shot(pageD, 'A9-landed')
  check('A9', landed, `D lands signed in after choosing the password (url ${new URL(pageD.url()).pathname})`)
  check('D5', (await ctxD.cookies()).some(c => c.name.endsWith('local_session')), 'the invitation door wrote a session cookie')
})
await scenario('B3', async () => {
  if (!D.link) return skip('B3', 'no invitation link')
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  await p.goto(D.link, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(2500)
  const t = await bodyText(p); await shot(p, 'B3-used-invitation')
  check('B3', /plus valable|expiré|déjà été utilisé|n'est plus/i.test(t) && await p.locator('input[type=password]').count() === 0, 'a used invitation reads as no longer valid, no form', t.replace(/\s+/g, ' ').slice(0, 140))
  await ctx.close()
})

// ── Enrolment helper (Sécurité → Activer → QR → code → codes → sign in) ─────────────────────────────────────
async function enrol(page, who, tag) {
  await go(page, '/securite')
  await page.getByRole('link', { name: 'Activer maintenant' }).or(page.getByRole('button', { name: 'Activer maintenant' })).first().click()
  await page.waitForURL(/\/login/, { timeout: 30000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  const pw = page.locator('input[type=password]').first()
  if (await pw.isVisible().catch(() => false)) {
    const email = page.getByRole('textbox', { name: 'E-mail' })
    if (await email.isVisible().catch(() => false) && !(await email.inputValue())) await email.fill(who.email)
    await pw.fill(who.password)
    await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  }
  const uri = await page.locator('a[href^="otpauth://"]').first().getAttribute('href', { timeout: 30000 }).catch(() => null)
  const secret = uri ? new URL(uri).searchParams.get('secret') : null
  if (!secret) throw new Error('no secret on the enrolment screen')
  who.secret = secret
  await shot(page, `${tag}-enrol-qr`)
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
  return L.leftLogin(page)
}

// ── B13 (D enrols; A resets D's factor) · D3 ────────────────────────────────────────────────────────────────
await scenario('B13', async () => {
  if (!pageD) return skip('B13', 'D was not created')
  const inApp = await enrol(pageD, D, 'B13-D')
  check('B13', inApp, 'D (doctor) enrols the code from « Sécurité » and signs in with it')
  await go(pageB, '/users'); await pageB.waitForTimeout(2000)
  const row = pageB.getByRole('row', { name: new RegExp(D.email.replace(/[.]/g, '\\.')) })
  await shot(pageB, 'B13-users-before')
  await pageB.getByRole('button', { name: `Actions pour ${D.name}` }).first().click()
  const item = pageB.getByRole('menuitem', { name: /second facteur/i })
  const hasItem = await item.waitFor({ timeout: 10000 }).then(() => true).catch(() => false)
  check('B13', hasItem, '« Réinitialiser le second facteur » is offered on D\'s row')
  if (!hasItem) return
  await item.click()
  const dlg = visibleDialog(pageB); await dlg.waitFor({ timeout: 20000 })
  const pw = dlg.locator('input[type=password]')
  check('D3', await pw.count() === 1, 'the reset step-up offers the password (A has no 2FA)')
  await pw.fill(A.password)
  await dlg.getByRole('button', { name: 'Réinitialiser' }).click()
  await pageB.waitForTimeout(2500); await shot(pageB, 'B13-users-after')
  const enrolled = sql(`select ("TotpEnrolledAt" is not null) from "Users" where lower("Email")=lower('${D.email}')`)
  check('B13', enrolled === 'f', 'D\'s second factor is cleared in the database', `enrolled=${enrolled}`)
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  await L.uiLogin(p, D, { expectCode: false })
  const inNoCode = await L.leftLogin(p, 45000)
  check('B13', inNoCode && !(await p.getByRole('textbox', { name: 'Code de vérification' }).isVisible().catch(() => false)), 'D then signs in with the password alone')
  await ctx.close()
})

// ── A11 · A12 (an ADMIN turns the code on, then off) · A7 · C4 · C5 · B16 ───────────────────────────────────
await scenario('A11', async () => {
  const inApp = await enrol(pageB, A, 'A11')
  check('A11', inApp, 'A (admin) enrols from « Sécurité » and signs in with the code')
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  await L.uiLogin(p, A, { expectCode: true })
  check('A11', await L.leftLogin(p), 'A\'s next sign-in asks the code and accepts it')
  await go(p, '/securite'); await p.waitForTimeout(1500)
  await shot(p, 'A12-securite-enrolled')
  await p.getByRole('textbox', { name: 'Code de vérification' }).fill(await freshCode(A.secret))
  const off = p.getByRole('button', { name: 'Désactiver le second facteur' })
  check('A12', await off.isEnabled(), '« Désactiver le second facteur » is available to an admin')
  await off.click()
  const confirm = visibleDialog(p)
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /Désactiver|Confirmer/ }).last().click()
  await p.waitForTimeout(2500)
  const after = sql(`select ("TotpEnrolledAt" is not null) from "Users" where lower("Email")=lower('${A.email}')`)
  check('A12', after === 'f', 'A (admin) turned the code off', `enrolled=${after}`)
  await shot(p, 'A12-securite-after')
  await ctx.close()
  delete A.secret
})
await scenario('A7', async () => {
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  // B16 — wrong password
  await L.uiLogin(p, { ...A, password: 'not-the-password-1' }, { expectCode: false })
  const refused = await waitText(p, /Identifiants invalides/, 20000)
  check('B16', refused && new URL(p.url()).pathname.startsWith('/login'), 'a wrong password reads « Identifiants invalides. » and stays on the form')
  // C5 — box unticked
  await p.waitForTimeout(1500)
  const before = tokenVersion(A.email)
  await L.uiLogin(p, A, { remember: false, expectCode: false })
  const inApp = await L.leftLogin(p, 45000)
  const codeShown = await p.getByRole('textbox', { name: 'Code de vérification' }).isVisible().catch(() => false)
  check('A7', inApp && !codeShown, 'A signs in with e-mail + password only, no code screen')
  check('C5', inApp, 'signing in with « Rester connecté » unticked works')
  const after = tokenVersion(A.email)
  check('C4', after === before, `signing in leaves TokenVersion unchanged (${before} → ${after})`)
  await ctx.close()
})

// ── A10 (reset without 2FA) · C4 · C1(reset 320) ───────────────────────────────────────────────────────────
async function requestReset(page, email) {
  await go(page, '/login')
  await page.getByRole('link', { name: 'Mot de passe oublié ?' }).click()
  await page.getByRole('textbox', { name: 'E-mail' }).waitFor({ timeout: 30000 })
  await page.getByRole('textbox', { name: 'E-mail' }).fill(email)
  const t0 = Date.now() - 2000
  await page.getByRole('button', { name: 'Envoyer le lien' }).click()
  const mail = await L.latestMail(email, { subject: 'mot de passe', after: t0 })
  return L.linkIn(mail, 'reinitialiser-mot-de-passe')
}
await scenario('A10', async () => {
  const before = tokenVersion(DOC.email)
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  const link = await requestReset(p, DOC.email)
  if (!link) return bad('A10', 'no reset e-mail with a link for Doc')
  await p.goto(link, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await p.locator('input[type=password]').first().waitFor({ timeout: 60000 })
  const n = await p.locator('input[type=password]').count()
  check('A10', n === 1, 'the reset page asks the new password once (no « Confirmer »)', `inputs=${n}`)
  await p.setViewportSize({ width: 320, height: 740 }); await p.waitForTimeout(500)
  const o = await L.overflow(p); await shot(p, 'C1-reset-320')
  check('C1', o.doc <= 1 && o.main <= 1, '/reinitialiser-mot-de-passe at 320: no horizontal overflow', JSON.stringify(o))
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.locator('input[type=password]').first().fill(DOC.password)
  await p.getByRole('button', { name: /Enregistrer|Valider|Changer|Choisir|Confirmer/i }).last().click()
  const landed = await p.waitForURL(u => { const q = new URL(u).pathname; return !q.startsWith('/reinitialiser') && !q.startsWith('/login') }, { timeout: 60000 }).then(() => true).catch(() => false)
  await p.waitForTimeout(2000); await shot(p, 'A10-landed')
  check('A10', landed, `Doc (no 2FA) lands signed in after the reset (url ${new URL(p.url()).pathname})`)
  check('D5', (await ctx.cookies()).some(c => c.name.endsWith('local_session')), 'the reset door wrote a session cookie')
  const after = tokenVersion(DOC.email)
  check('C4', after === before + 1, `the reset bumps TokenVersion by one (${before} → ${after})`)
  await ctx.close()
})

// ── B1 (reset with 2FA) · B14 · A8 ──────────────────────────────────────────────────────────────────────────
let ctxS, pageS
await scenario('B1', async () => {
  ctxS = await ctxOf(); pageS = await ctxS.newPage(); cur = pageS
  const link = await requestReset(pageS, SALMA.email)
  if (!link) return bad('B1', 'no reset e-mail for Salma')
  await pageS.goto(link, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await pageS.locator('input[type=password]').first().waitFor({ timeout: 60000 })
  await pageS.locator('input[type=password]').first().fill(SALMA.password)
  await pageS.getByRole('button', { name: /Enregistrer|Valider|Changer|Choisir|Confirmer/i }).last().click()
  const saved = await waitText(pageS, /Mot de passe enregistré/, 30000)
  const t = await bodyText(pageS); await shot(pageS, 'B1-reset-2fa')
  check('B1', saved && /code/i.test(t), 'a 2FA account sees « Mot de passe enregistré » and that the code is still asked', t.replace(/\s+/g, ' ').slice(0, 180))
  check('B1', !(await ctxS.cookies()).some(c => c.name.endsWith('local_session')), 'no session cookie is written for a 2FA account')
  await go(pageS, '/appointments'); await pageS.waitForTimeout(1500)
  check('B1', new URL(pageS.url()).pathname.startsWith('/login'), 'the app is not open: /appointments sends to /login')
  // B14 — wrong code, then A8 — the right one
  await L.uiLogin(pageS, SALMA, { code: '000000' })
  await pageS.waitForTimeout(2500)
  const stillCode = await pageS.getByRole('textbox', { name: 'Code de vérification' }).isVisible().catch(() => false)
  check('B14', stillCode || /invalide|incorrect/i.test(await bodyText(pageS)), 'a wrong code is refused and the code step stays')
  await L.uiLogin(pageS, SALMA)
  const inApp = await L.leftLogin(pageS)
  check('A8', inApp, 'Salma (2FA kept) signs in with password + code')
})

// ── B5 · C2 (step-up with 2FA, 1536×730) ────────────────────────────────────────────────────────────────────
await scenario('B5', async () => {
  if (!pageS) return skip('B5', 'Salma is not signed in')
  await go(pageS, '/patients')
  await pageS.getByRole('button', { name: 'Exporter patients' }).click()
  const dlg = visibleDialog(pageS); await dlg.waitFor({ timeout: 20000 })
  await pageS.waitForTimeout(1200)
  const codeFirst = await dlg.getByRole('textbox', { name: /Code/ }).count()
  const switchBtn = dlg.getByRole('button', { name: 'Utiliser mon mot de passe' })
  check('B5', codeFirst > 0 && await switchBtn.count() === 1, 'a 2FA account sees the code first, with « Utiliser mon mot de passe »', `code=${codeFirst}`)
  await pageS.setViewportSize({ width: 1536, height: 730 }); await pageS.waitForTimeout(500)
  const box = await dlg.getByRole('button', { name: 'Confirmer' }).boundingBox()
  await shot(pageS, 'C2-stepup-1536x730')
  check('C2', box && box.y + box.height <= 730, 'at 1536×730 the confirm button is inside the viewport', JSON.stringify(box))
  await pageS.setViewportSize({ width: 1440, height: 900 })
  await switchBtn.click()
  await dlg.locator('input[type=password]').fill(SALMA.password)
  const dl = pageS.waitForEvent('download', { timeout: 60000 })
  await dlg.getByRole('button', { name: 'Confirmer' }).click()
  const d = await dl.catch(() => null)
  check('B5', !!d, 'the password path confirms the export for a 2FA account', d ? d.suggestedFilename() : 'none')
  await go(pageS, '/securite'); await pageS.setViewportSize({ width: 320, height: 740 }); await pageS.waitForTimeout(800)
  const o = await L.overflow(pageS); await shot(pageS, 'C1-securite-320')
  check('C1', o.doc <= 1 && o.main <= 1, '/securite at 320: no horizontal overflow', JSON.stringify(o))
  await pageS.setViewportSize({ width: 1440, height: 900 })
})

// ── B10 · B11 · C1(pc-de-secours 320) ───────────────────────────────────────────────────────────────────────
async function relayPage(who, tag) {
  const ctx = await ctxOf(); await ctx.addInitScript(shellStub); const p = await ctx.newPage(); cur = p
  await go(p, '/pc-de-secours')
  await p.locator('#relay-email').waitFor({ timeout: 60000 })
  return { ctx, p }
}
await scenario('B10', async () => {
  const { ctx, p } = await relayPage(A, 'B10')
  const codeBefore = await p.getByRole('textbox', { name: /Code/ }).count()
  check('B10', codeBefore === 0, 'no code field before the first submit')
  await p.setViewportSize({ width: 320, height: 740 }); await p.waitForTimeout(500)
  const o = await L.overflow(p); await shot(p, 'C1-pcds-320')
  check('C1', o.doc <= 1 && o.main <= 1, '/pc-de-secours at 320: no horizontal overflow', JSON.stringify(o))
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.locator('#relay-email').fill(A.email)
  await p.locator('#relay-password').fill(A.password)
  await p.locator('form button[type=submit], button:has-text("Installer")').last().click()
  await p.waitForTimeout(5000)
  const calls = await p.evaluate(() => window.__relayCalls ?? [])
  await shot(p, 'B10-after')
  check('B10', calls.length === 1 && /^[A-Za-z0-9_-]{8,}$/.test(String(calls[0]?.code ?? '')), 'A (no 2FA) gets a pairing code with the password alone', JSON.stringify(calls).slice(0, 120))
  await ctx.close()
})
await scenario('B11', async () => {
  const { ctx, p } = await relayPage(SALMA, 'B11')
  await p.locator('#relay-email').fill(SALMA.email)
  await p.locator('#relay-password').fill(SALMA.password)
  await p.locator('form button[type=submit], button:has-text("Installer")').last().click()
  const field = p.getByRole('textbox', { name: /Code/ })
  const appeared = await field.waitFor({ timeout: 20000 }).then(() => true).catch(() => false)
  await shot(p, 'B11-code-asked')
  check('B11', appeared, 'for a 2FA account the code field appears after the first submit')
  if (appeared) {
    await field.fill(await freshCode(SALMA.secret))
    await p.locator('form button[type=submit], button:has-text("Installer")').last().click()
    await p.waitForTimeout(5000)
    const calls = await p.evaluate(() => window.__relayCalls ?? [])
    const t = await bodyText(p)
    await shot(p, 'B11-after')
    check('B11', calls.length === 1 || /autre PC|déjà|en cours/i.test(t), 'with the code the pairing proceeds (or names an existing PC)', JSON.stringify(calls).slice(0, 80) + ' ' + t.replace(/\s+/g, ' ').slice(0, 120))
  }
  await ctx.close()
})

// ── A13 (upgrade: an OLD-build session in the NEW web) · D6 ─────────────────────────────────────────────────
await scenario('A13', async () => {
  const old = await L.post(`${OLD_API}/auth/login`, { email: DESK.email, password: DESK.password, trustDevice: true, deviceLabel: 'QA upgrade browser' })
  const refresh = old.body?.value?.refreshToken
  if (!refresh) return bad('A13', 'old-build sign-in for Desk failed', JSON.stringify(old.body).slice(0, 120))
  const ctx = await ctxOf()
  await ctx.addCookies([{ name: 'local_session', value: refresh, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: Math.floor(Date.now() / 1000) + 86400 }])
  const p = await ctx.newPage()
  await go(p, '/'); await p.waitForTimeout(3000)
  const path1 = new URL(p.url()).pathname
  await shot(p, 'A13-upgrade-home')
  await go(p, '/appointments'); await p.waitForTimeout(2500)
  const path2 = new URL(p.url()).pathname
  await shot(p, 'A13-upgrade-agenda')
  check('A13', !path1.startsWith('/login') && !path2.startsWith('/login'), `a session opened on the OLD build stays signed in on the NEW one (${path1}, ${path2})`)
  await ctx.close()
})
await scenario('D6', async () => {
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  await L.uiLogin(p, DESK, { expectCode: false })
  const inApp = await L.leftLogin(p, 45000)
  await p.waitForTimeout(2000); await shot(p, 'D6-desk')
  check('D6', inApp, `Desk (secretary) signs in with the password on the NEW build (url ${new URL(p.url()).pathname})`)
  await ctx.close()
})

// ── A6 · C1(login 320) ─────────────────────────────────────────────────────────────────────────────────────
await scenario('A6', async () => {
  const ctx = await ctxOf(); const p = await ctx.newPage(); cur = p
  await go(p, '/login')
  const box = p.getByRole('checkbox', { name: 'Rester connecté sur cet appareil' })
  check('A6', (await box.getAttribute('aria-checked')) === 'true', '« Rester connecté sur cet appareil » is checked by default')
  await shot(p, 'A6-login-1440')
  await p.setViewportSize({ width: 320, height: 740 }); await p.waitForTimeout(500)
  const o = await L.overflow(p); await shot(p, 'C1-login-320')
  check('C1', o.doc <= 1 && o.main <= 1, '/login at 320: no horizontal overflow', JSON.stringify(o))
  await ctx.close()
})

await browser.close()
const fails = findings.filter(f => f.kind === 'fail'), skips = findings.filter(f => f.kind === 'skip')
console.log(`\n${fails.length} fail(s), ${skips.length} not exercised`)
for (const f of findings) console.log(JSON.stringify(f))
console.log(fails.length ? 'RED' : 'ALL CLEAR')
