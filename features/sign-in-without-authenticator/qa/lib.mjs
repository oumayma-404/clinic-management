import { writeFileSync, mkdirSync } from 'node:fs'
import { freshCode } from './totp.mjs'

export const WEB = 'http://localhost:3094'
export const API = 'http://localhost:5094/api'
export const OLD_API = 'http://localhost:5098/api'
export const MAILPIT = 'http://localhost:8025/api/v1'
export const SALMA = { email: 'salma.benyoussef@cabinet-ibnkhaldoun.tn', password: 'QaAudit2026!y', secret: process.env.SALMA_SECRET ?? '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO' }
export const DESK = { email: 'qa.secretary@ibnkhaldoun.test', password: 'QaAudit2026!y' }
export const DOC = { email: 'qa.doctor@ibnkhaldoun.test', password: 'QaAudit2026!y' }

export async function post(url, body, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  let j = null; try { j = await r.json() } catch {}
  return { status: r.status, body: j }
}

/** Wire sign-in on the NEW API (with a fresh code when the account has a secret). */
export async function wireLogin(who, api = API) {
  const body = { email: who.email, password: who.password, trustDevice: true }
  if (who.secret) body.totpCode = await freshCode(who.secret)
  const r = await post(`${api}/auth/login`, body)
  return r.body?.value ?? null
}

/** Pending post-visit reviews of an account, so a context can be seeded with them snoozed. */
export async function pendingReviewIds(token) {
  const r = await fetch(`${API}/notifications/pending-reviews`, { headers: { Authorization: `Bearer ${token}` } })
  if (!r.ok) return []
  const j = await r.json().catch(() => null)
  const list = Array.isArray(j) ? j : (j?.value ?? j?.items ?? [])
  return list.map(x => x.id ?? x.Id).filter(Boolean)
}

export async function newContext(browser, { width = 1440, height = 900, snooze = [] } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true })
  const map = Object.fromEntries(snooze.map(id => [id, Date.now() + 365 * 86400000]))
  await ctx.addInitScript((m) => {
    try { localStorage.setItem('clinic:pvr-snooze', JSON.stringify(m)) } catch {}
    try { localStorage.setItem('clinic:feedback-prompt-dismissed', '1') } catch {}
  }, map)
  return ctx
}

export async function dump(page, dir, name) {
  mkdirSync(dir, { recursive: true })
  try { writeFileSync(`${dir}/${name}.aria.txt`, await page.locator('body').ariaSnapshot()) } catch {}
  try { await page.screenshot({ path: `${dir}/${name}.png`, timeout: 15000 }) } catch {}
}

/** Browser sign-in through the real form. Returns after leaving /login (or after the code screen shows). */
export async function uiLogin(page, who, { remember = true, expectCode = !!who.secret, code } = {}) {
  await page.goto(`${WEB}/login`, { waitUntil: 'networkidle', timeout: 120000 })
  await page.getByRole('textbox', { name: 'E-mail' }).fill(who.email)
  await page.getByRole('textbox', { name: 'Mot de passe' }).fill(who.password)
  const box = page.getByRole('checkbox', { name: 'Rester connecté sur cet appareil' })
  if ((await box.getAttribute('aria-checked')) !== String(remember)) await box.click()
  await page.getByRole('button', { name: 'Se connecter' }).click()
  if (expectCode) {
    await page.getByRole('textbox', { name: 'Code de vérification' }).waitFor({ timeout: 30000 })
    if (code !== null) {
      await page.getByRole('textbox', { name: 'Code de vérification' }).fill(code ?? await freshCode(who.secret))
      const verify = page.getByRole('button', { name: 'Vérifier' })
      if (await verify.isVisible().catch(() => false) && await verify.isEnabled().catch(() => false)) await verify.click().catch(() => {})
    }
  }
}

export async function leftLogin(page, timeout = 60000) {
  try { await page.waitForURL(u => !new URL(u).pathname.startsWith('/login'), { timeout }); return true } catch { return false }
}

// ── Mailpit ────────────────────────────────────────────────────────────────────────────────────────────────
export async function latestMail(to, { subject, after = 0, timeout = 60000 } = {}) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    const r = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=20`)
    const j = await r.json().catch(() => ({ messages: [] }))
    const m = (j.messages ?? []).filter(x => new Date(x.Created).getTime() >= after && (!subject || (x.Subject ?? '').includes(subject)))
    if (m.length) {
      const full = await (await fetch(`${MAILPIT}/message/${m[0].ID}`)).json()
      return { subject: full.Subject, text: full.Text ?? '', html: full.HTML ?? '', id: m[0].ID }
    }
    await new Promise(r => setTimeout(r, 1500))
  }
  return null
}

export function linkIn(mail, pattern) {
  const hay = `${mail?.html ?? ''}\n${mail?.text ?? ''}`.replace(/&amp;/g, '&')
  const m = hay.match(new RegExp(`https?://[^\\s"'<>]*${pattern}[^\\s"'<>]*`))
  return m ? m[0] : null
}

/** Horizontal overflow of the page scroller and the document, in px. */
export async function overflow(page) {
  return page.evaluate(() => {
    const main = document.querySelector('main')
    const doc = document.documentElement
    return {
      doc: doc.scrollWidth - doc.clientWidth,
      main: main ? main.scrollWidth - main.clientWidth : 0,
    }
  })
}
