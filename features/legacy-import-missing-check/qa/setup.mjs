// QA setup on the throwaway cabinet (isolated stack, fresh DB clinic_lmc_qa): the admin's first use, then the
// gestionnaire (who runs the check at TDental) and a secretary (who must not see it).
// Usage: node setup.mjs <scratchDir> <adminTemporaryPassword>
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { call, clinicSignIn } from 'file:///C:/dev/clinic-migration/lib.mjs'

const API = 'http://localhost:5096/api'
const PASSWORD = 'Qa-Lmc-Check!2026'
const [SCRATCH, adminPassword] = process.argv.slice(2)
const unwrap = (d) => (d && typeof d === 'object' && 'value' in d ? d.value : d)

const admin = await clinicSignIn(API, { email: 'admin@lmc.test', password: adminPassword, newPassword: PASSWORD })
const state = { admin: { email: 'admin@lmc.test', password: admin.password, totp: admin.totpSecret } }

for (const [key, email, name, role] of [
  ['manager', 'gestion@lmc.test', 'Gestionnaire QA', 'manager'],
  ['secretary', 'secretaire@lmc.test', 'Secrétaire QA', 'secretary'],
]) {
  const created = await call(API, 'POST', '/users', { token: admin.token, json: { email, fullName: name, role } })
  if (!created.ok) throw new Error(`create ${email}: ${created.status} ${JSON.stringify(created.data)}`)
  const v = unwrap(created.data)
  let password = v.temporaryPassword
  if (v.invitationUrl) {
    const t = decodeURIComponent(new URL(v.invitationUrl).hash.replace(/^#t=/, ''))
    const acc = await call(API, 'POST', '/auth/invitation/accept', { json: { token: t, password: PASSWORD } })
    if (!acc.ok) throw new Error(`accept ${email}: ${acc.status} ${JSON.stringify(acc.data)}`)
    password = PASSWORD
  }
  const r = await clinicSignIn(API, { email, password, newPassword: PASSWORD })
  state[key] = { email, password: r.password, totp: r.totpSecret ?? null }
  console.log(`${email} ready (${role}, totp: ${r.totpSecret ? 'yes' : 'no'})`)
}
writeFileSync(join(SCRATCH, 'lmc', 'state.json'), JSON.stringify(state, null, 2))
console.log('state written')
