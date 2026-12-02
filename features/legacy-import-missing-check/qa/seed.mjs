// The cabinet's state BEFORE the page import (qa/plan.md § The fixture), through the ordinary API as the admin:
// the hand-made patients, and 1 000 « bulk » dossiers already imported the way the import does it (patient + import
// note + its PDF in « Ancien logiciel »). Never SQL.
// Usage: node seed.mjs <scratchDir>
import { readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { call, clinicSignIn } from 'file:///C:/dev/clinic-migration/lib.mjs'
import { person } from './gen-person.mjs'

const API = 'http://localhost:5096/api'
const SCRATCH = process.argv[2]
const S = JSON.parse(readFileSync(join(SCRATCH, 'lmc', 'state.json'), 'utf8'))
const DATA = join(SCRATCH, 'lmc', 'data')
const unwrap = (d) => (d && typeof d === 'object' && 'value' in d ? d.value : d)
const iso = (d) => (d ? d.toISOString().slice(0, 10) : null)
const note = (numero) => `Importé de l'ancien logiciel (dossier n° ${numero}).`

let token = (await clinicSignIn(API, { email: S.admin.email, password: S.admin.password, totpSecret: S.admin.totp, log: () => {} })).token
async function api(method, path, opts = {}) {
  for (let attempt = 0; ; attempt++) {
    const r = await call(API, method, path, { token, ...opts })
    if (r.status === 401 && attempt < 2) {
      token = (await clinicSignIn(API, { email: S.admin.email, password: S.admin.password, totpSecret: S.admin.totp, log: () => {} })).token
      continue
    }
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`)
    return unwrap(r.data)
  }
}
const createPatient = (body) => api('POST', '/patients', { json: { allowDuplicate: true, ...body } })

const seeded = {}
// Hand-made, before any import.
seeded.nour = (await createPatient({ firstName: 'Nour', lastName: 'Jlassi', dateOfBirth: null })).id
seeded.kais = (await createPatient({ firstName: 'Kais', lastName: 'Mzoughi', dateOfBirth: iso(person(1014).birth) })).id
seeded.sami = (await createPatient({ firstName: 'Sami', lastName: 'Ben Ali', dateOfBirth: '1970-01-01' })).id
seeded.hela = (await createPatient({ firstName: 'Hela', lastName: 'Mansour', dateOfBirth: '1980-02-02', notes: note('5000/2020') })).id
seeded.rym = (await createPatient({ firstName: 'Rym', lastName: 'Ferjani', dateOfBirth: '1991-04-04', notes: note('1020/2019') })).id
console.log('hand-made patients created')

// 1 000 bulk dossiers, as the import leaves them.
seeded.bulk = {}
const queue = Array.from({ length: 1000 }, (_, i) => i + 1)
let done = 0
await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length) {
    const n = queue.shift()
    const p = person(n)
    const id = (await createPatient({ firstName: p.first, lastName: p.last, dateOfBirth: iso(p.birth), notes: note(p.numero) })).id
    const folder = await api('POST', `/patients/${id}/files/folders`, { json: { name: 'Ancien logiciel' } })
    const form = new FormData()
    form.append('file', new Blob([await readFile(join(DATA, 'dossiers-bulk', p.file))], { type: 'application/pdf' }), p.file)
    form.append('folderId', folder.id)
    form.append('description', "Dossier de l'ancien logiciel")
    await api('POST', `/patients/${id}/files/upload`, { form })
    seeded.bulk[n] = id
    if (++done % 100 === 0) console.log(`  ${done} bulk dossiers`)
  }
}))
writeFileSync(join(SCRATCH, 'lmc', 'seeded.json'), JSON.stringify(seeded, null, 2))
console.log('seeded')
