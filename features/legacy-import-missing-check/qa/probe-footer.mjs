// One-off probe (QA run 2 triage): what the sticky footer holds after a failed re-check.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { freshCode } from 'file:///C:/dev/clinic-migration/lib.mjs'
const SCRATCH = process.argv[2]
const { chromium } = createRequire(join(SCRATCH, 'x.js'))('playwright-core')
const S = JSON.parse(readFileSync(join(SCRATCH, 'lmc', 'state.json'), 'utf8'))
const WEB = 'http://localhost:3096'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await ctx.route('**/notifications/pending-reviews**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
const page = await ctx.newPage()
await page.goto(`${WEB}/login`)
await page.fill('input[type=email]', S.manager.email)
await page.fill('input[type=password]', S.manager.password)
await page.click('button:has-text("Se connecter")')
const code = page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first()
await code.waitFor()
await code.fill(await freshCode(S.manager.totp))
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 120000 })
await page.goto(`${WEB}/import-ancien-logiciel`)
await page.locator('main input[type=file][webkitdirectory]').nth(0).setInputFiles(join(SCRATCH, 'lmc', 'data', 'dossiers-check'))
await page.getByRole('button', { name: 'Vérifier ce qui manque' }).click()
await page.getByText('Déjà importés', { exact: true }).waitFor({ timeout: 120000 })
await page.waitForTimeout(1500)
const dump = async (label) => console.log(label, JSON.stringify(await page.evaluate(() => {
  const f = document.querySelector('div.sticky')
  return { html: f?.innerText, buttons: [...(f?.querySelectorAll('button') ?? [])].map((b) => b.textContent.trim()) }
})))
await dump('before')
await ctx.route((u) => u.pathname.endsWith('/backup/file-manifest'), async (route) => {
  const res = await route.fetch(); const body = await res.json(); body.totalCount += 1
  await route.fulfill({ response: res, json: body })
})
await page.getByRole('button', { name: 'Revérifier' }).click()
await page.waitForTimeout(3000)
await dump('after-failure')
await page.screenshot({ path: join(SCRATCH, 'lmc', 'probe-footer.png') })
await browser.close()
