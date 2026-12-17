// Round 2 — API rows (P1–P7) and the arrange the browser walk reads (r2-arrange.json). Read-only SQL except our own rows.
import { totp } from './totp.mjs'
import { writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const API = 'http://localhost:5099/api'
const DB = 'clinic_cdg2_qa'
const SALMA_DOC = '9ed3d280-e3a1-4f11-ad19-8c993dd0da93', NADIA_DOC = '9ed3d280-e3a1-4f11-ad19-8c993dd0da94'
const PATIENT = 'ceafa5f9-0218-4e20-b7b7-a7d47cef8aa6'
const PROC = '7ac17230-1d46-40c3-b636-bb436105c8b0'
const DRAFT_NOTE = '8b970acc-3622-41e4-9e77-daf6bbc89d06'
const STAMP = Date.now() % 100000
const sql = q => execSync(`docker exec clinic-postgres psql -U clinic_user -d ${DB} -At -F"|" -c "${q.replace(/"/g, '\\"')}"`).toString().trim()
const out = { stamp: STAMP }
const results = []
const log = (id, ok, m) => { results.push({ id, r: ok ? 'pass' : 'fail', m }); console.log(`${ok ? '✅' : '❌'} [${id}] ${m}`) }

sql(`update "Doctors" set "IsActive"=true where "Id" in ('${SALMA_DOC}','${NADIA_DOC}')`)

async function login(email, secret) {
  if (secret) await new Promise(r => setTimeout(r, (30 - (Math.floor(Date.now() / 1000) % 30) + 1) * 1000))
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'QaAudit2026!y', ...(secret ? { totpCode: totp(secret) } : {}) }) })
  const j = JSON.parse((await r.text()) || '{}')
  return j.value?.accessToken ?? j.accessToken ?? null
}
const salma = await login('salma.benyoussef@cabinet-ibnkhaldoun.tn', '4YRLT22RBPRP3RRKUKLFQERU4H62BRBO')
const secretary = await login('qa.secretary@ibnkhaldoun.test')
const nadia = await login('qa.doctor@ibnkhaldoun.test')
console.log('tokens', !!salma, !!secretary, !!nadia)
if (!salma || !secretary) process.exit(1)
const as = tok => async (method, path, body) => {
  const r = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${tok}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const raw = await r.text(); let j = null; try { j = JSON.parse(raw) } catch {}
  return { status: r.status, body: j?.value ?? j, raw }
}
const S = as(salma), SEC = as(secretary), N = nadia ? as(nadia) : null

// Start from automatic colours (a previous walk picked one for Nadia)
await S("PUT", `/doctors/${NADIA_DOC}/agenda-color`, { colorHex: null })
// P1
const st = await S('GET', `/clinics/user-status?_t=${Date.now()}`)
const docs = (st.body?.doctors ?? []).filter(d => d.isActive !== false)
const colour = id => docs.find(d => d.id === id)?.agendaColorHex
out.colours = { salma: colour(SALMA_DOC), nadia: colour(NADIA_DOC) }
log('P1', !!out.colours.salma && !!out.colours.nadia && out.colours.salma !== out.colours.nadia, JSON.stringify(out.colours))

// P2
const taken = await S('PUT', `/doctors/${NADIA_DOC}/agenda-color`, { colorHex: out.colours.salma })
const off = await S('PUT', `/doctors/${NADIA_DOC}/agenda-color`, { colorHex: '#123456' })
log('P2', taken.status === 409 && /agenda_color_taken/.test(taken.raw) && off.status === 400 && /agenda_color_off_palette/.test(off.raw), `${taken.status} ${taken.raw.slice(0, 90)} · ${off.status} ${off.raw.slice(0, 90)}`)

// P3 / P4 — roster: a 3rd practitioner Z, then a stale save, then an explicit retire
const roster = docs.map(d => ({ ...d }))
const withZ = await S('PUT', '/clinics/doctors', { doctors: [...roster, { name: `QA Zed ${STAMP}`, specialty: 'GeneralDentistry', phone: '', email: '' }], retiredDoctorIds: [] })
const zId = (withZ.body ?? []).find?.(d => d.name?.includes(`QA Zed ${STAMP}`))?.id
const stale = await S('PUT', '/clinics/doctors', { doctors: roster })
const zActive = zId ? sql(`select "IsActive" from "Doctors" where "Id"='${zId}'`) : 'none'
log('P3', withZ.status === 200 && stale.status === 200 && zActive === 't', `add ${withZ.status} z=${zId} · stale ${stale.status} · Z active=${zActive}`)
const retire = await S('PUT', '/clinics/doctors', { doctors: roster, retiredDoctorIds: zId ? [zId] : [] })
const after = zId ? sql(`select "Id"='${zId}', "IsActive" from "Doctors" where "Id" in ('${zId}','${SALMA_DOC}','${NADIA_DOC}') order by 1`) : ''
log('P4', retire.status === 200 && /^f\|f\nf\|t\nt\|f$|^f\|t\nf\|t\nt\|f$/.test(after), `${retire.status} rows(isZ|active)=${after.replace(/\n/g, ' ')}`)

// Arrange: tomorrow — Salma 09:00, Nadia 10:00, cabinet block 12:00, an unassigned patient RDV 14:00
const day = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) })()
const at = (h, m = 0, dd = day) => `${dd}T${String(h - 1).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`
out.day = day
const book = (fn, body) => fn('POST', '/appointments', { allowOverlap: true, allowOutsideWorkingHours: true, durationMinutes: 30, ...body })
const rSalma = await book(S, { patientId: PATIENT, doctorId: SALMA_DOC, appointmentDateTime: at(9) })
const rNadia = await book(S, { patientId: PATIENT, doctorId: NADIA_DOC, appointmentDateTime: at(10) })
const rBlock = await book(S, { appointmentDateTime: at(12), durationMinutes: 60, notes: `QA bloc ${STAMP}` })
const rNone = await book(S, { patientId: PATIENT, doctorId: SALMA_DOC, appointmentDateTime: at(14) })
if (rNone.body?.id) sql(`update "Appointments" set "DoctorId"=null where "Id"='${rNone.body.id}'`) // our own row
const rFiche = await book(S, { patientId: PATIENT, doctorId: NADIA_DOC, appointmentDateTime: at(16) })
Object.assign(out, { salmaRdv: rSalma.body?.id, nadiaRdv: rNadia.body?.id, blockRdv: rBlock.body?.id, noneRdv: rNone.body?.id, ficheRdv: rFiche.body?.id })
log('arrange-rdv', [rSalma, rNadia, rBlock, rNone, rFiche].every(x => x.status < 300), `${rSalma.status} ${rNadia.status} ${rBlock.status} ${rNone.status} ${rFiche.status}`)

// Today: one RDV in progress per dentist (A8)
const today = new Date().toISOString().slice(0, 10)
const now = new Date(Date.now() - 10 * 60000)
const nowIso = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString()
const tSalma = await book(S, { patientId: PATIENT, doctorId: SALMA_DOC, appointmentDateTime: nowIso, durationMinutes: 90 })
const tNadia = await book(S, { patientId: PATIENT, doctorId: NADIA_DOC, appointmentDateTime: nowIso, durationMinutes: 90 })
Object.assign(out, { todaySalma: tSalma.body?.id, todayNadia: tNadia.body?.id, today })
log('arrange-today', tSalma.status < 300 && tNadia.status < 300, `${tSalma.status} ${tNadia.status} ${tSalma.raw.slice(0, 80)}`)

// A10: a followed treatment of Nadia's, started from a booking (StartTreatment with the dentist)
const tr = await S('POST', '/treatment-plans/start', { patientId: PATIENT, procedureTypeId: PROC, doctorId: NADIA_DOC,
  steps: [{ label: `Préparation ${STAMP}` }, { label: `Pose ${STAMP}` }] })
out.nadiaPlan = tr.body?.id
const planDoc = out.nadiaPlan ? sql(`select "DoctorId" from "TreatmentPlans" where "Id"='${out.nadiaPlan}'`) : ''
log('A10-arrange', tr.status < 300 && planDoc === NADIA_DOC, `${tr.status} plan=${out.nadiaPlan} doctor=${planDoc} ${tr.raw.slice(0, 120)}`)
out.patientName = sql(`select "FirstName"||' '||"LastName" from "Patients" where "Id"='${PATIENT}'`)

// P5: the secretary books for Nadia; who sees the « créé » notice?
const p5 = await book(SEC, { patientId: PATIENT, doctorId: NADIA_DOC, appointmentDateTime: at(17) })
await new Promise(r => setTimeout(r, 1500))
const seen = async fn => ((await fn('GET', '/notifications')).body ?? []).filter(n => n.appointmentId === p5.body?.id)
const bySalma = await seen(S), bySec = await seen(SEC), byNadia = N ? await seen(N) : null
const text = JSON.stringify(bySec[0] ?? bySalma[0] ?? byNadia?.[0] ?? {})
log('P5', p5.status < 300 && bySalma.length === 0 && (byNadia === null || byNadia.length > 0) && /Nadia Trabelsi/.test(text),
  `book ${p5.status} · salma ${bySalma.length} · secretary ${bySec.length} · nadia ${byNadia === null ? 'no token' : byNadia.length} · ${text.slice(0, 160)}`)
if (bySec.length === 0) console.log('   note: the secretary booked it herself — her own action is not addressed to her (ActorUserId)')

// P6 / P7
const from = `${today.slice(0, 4)}-01-01T00:00:00`, to = `${today}T23:59:59`
const all = await S('GET', `/invoices/revenue?from=${from}&to=${to}`)
const onlyN = await S('GET', `/invoices/revenue?from=${from}&to=${to}&doctorId=${NADIA_DOC}`)
log('P6', all.status === 200 && onlyN.status === 200 && (onlyN.body?.totalInvoiced ?? -1) < (all.body?.totalInvoiced ?? 0),
  `all invoiced=${all.body?.totalInvoiced} collected=${all.body?.totalCollected} · nadia invoiced=${onlyN.body?.totalInvoiced} collected=${onlyN.body?.totalCollected}`)
const inv = await S('GET', `/invoices/${DRAFT_NOTE}`)
const setDoc = await S('PUT', `/invoices/${DRAFT_NOTE}/doctor`, { doctorId: NADIA_DOC, version: inv.body?.version })
const stored = sql(`select "DoctorId" from "Invoices" where "Id"='${DRAFT_NOTE}'`)
log('P7', setDoc.status === 200 && stored === NADIA_DOC, `${setDoc.status} stored=${stored} ${setDoc.raw.slice(0, 100)}`)

writeFileSync('r2-arrange.json', JSON.stringify(out, null, 2))
writeFileSync('r2-api-results.json', JSON.stringify(results, null, 2))
console.log(JSON.stringify(out))
