// Arranges the QA fixture over the API (isolated stack :5098, DB copy). Writes fixture.json beside this file.
// Usage: node arrange.mjs   (API_BASE defaults to http://localhost:5098/api)
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const API = process.env.API_BASE ?? 'http://localhost:5098/api'
const here = path.dirname(fileURLToPath(import.meta.url))

const login = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'qa.doctor@ibnkhaldoun.test', password: 'QaAudit2026!y' }),
}).then((r) => r.json())
const token = login?.value?.accessToken
if (!token) throw new Error(`login failed: ${JSON.stringify(login)}`)

async function call(method, url, body) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${text}`)
  return json
}

const run = Date.now().toString().slice(-5)
const patient = await call('POST', '/patients', { firstName: 'Pose', lastName: `QA${run}` })
const patientId = patient.id ?? patient.value?.id
// The signed-in doctor's own fiche: the visits are hers.
const me = await call('GET', '/doctors/me')
const doctor = { id: me.id ?? me.doctorId }

function at(daysFromToday, hour, minute = 0) {
  const d = new Date()
  d.setDate(d.getDate() + daysFromToday)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

async function visit(daysFromToday, hour) {
  return call('POST', '/appointments', {
    patientId,
    appointmentDateTime: at(daysFromToday, hour),
    durationMinutes: 30,
    doctorId: doctor?.id,
    allowOutsideWorkingHours: true,
    allowOverlap: true,
  })
}

async function bon(work, tooth) {
  return call('POST', '/lab-orders', {
    patientId,
    prosthetist: 'Labo QA',
    workDescription: work,
    toothNumber: tooth,
    sentDate: new Date().toISOString().slice(0, 10),
  })
}

const v0 = await visit(-1, 10)
const v1 = await visit(3, 10)
const b1 = await bon('Couronne QA-A', 14)
const b2 = await bon('Bridge QA-B', 36)
await call('PUT', `/lab-orders/${b2.id}/status`, { status: 'Received' })
const b3 = await bon('Inlay QA-C', 26)
await call('PUT', `/lab-orders/${b3.id}/status`, { status: 'Received' })
const b3Read = (await call('GET', `/lab-orders?search=${encodeURIComponent('Inlay QA-C')}&pageSize=50`))
const b3Row = (b3Read.items ?? b3Read).find((o) => o.id === b3.id)
await call('PUT', `/lab-orders/${b3.id}/fitting`, { appointmentId: v0.id, version: b3Row.version })
const b4 = await bon('Facette QA-D', 11)
await call('PUT', `/lab-orders/${b4.id}/status`, { status: 'Received' })
await call('PUT', `/lab-orders/${b4.id}/status`, { status: 'Fitted' })

const fixture = {
  run,
  patientId,
  patientName: `Pose QA${run}`,
  lastName: `QA${run}`,
  doctorId: doctor?.id,
  v0: v0.id,
  v1: v1.id,
  v1At: v1.appointmentDateTime,
  b1: b1.id,
  b2: b2.id,
  b3: b3.id,
  b4: b4.id,
}
writeFileSync(path.join(here, 'fixture.json'), JSON.stringify(fixture, null, 2))
console.log(fixture)
