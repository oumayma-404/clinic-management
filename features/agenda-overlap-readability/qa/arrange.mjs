// Seeds the QA week (Mon 2027-02-15) on the ISOLATED copy only. Usage:
//   node arrange.mjs <apiBase> <patientsCsvFile>
// Tunisia is UTC+1 in February, so a local HH:MM is sent as (HH-1):MM Z.
import { readFileSync, writeFileSync } from "node:fs"

const API = process.argv[2] ?? "http://localhost:5096/api"
if (!/localhost:509[0-9]/.test(API)) throw new Error(`refusing to seed a non-QA API: ${API}`)
const patients = readFileSync(process.argv[3], "utf8").trim().split(",")
const DOCTOR = "9ed3d280-e3a1-4f11-ad19-8c993dd0da93" // Salma Ben Youssef
const ACTS = [
  "d2e278b1-18aa-4161-bed9-3a0ead16a719", // Consultation
  "685ce676-e5c2-46fa-be6e-ae9fd330df46", // Contrôle
  "fe2dcdf0-8810-4a76-bf26-d72c2622bc4d", // Coiffage
  "a976d389-7593-4ba9-b87a-6b8d3bf97572", // Couronne
  "91e359bc-c1e3-46fb-91fe-238c7a29a069", // Blanchiment
]

const login = await fetch(`${API}/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "qa.doctor@ibnkhaldoun.test", password: "QaAudit2026!y" }),
}).then((r) => r.json())
const token = login?.value?.accessToken ?? login?.accessToken
if (!token) throw new Error(`login failed: ${JSON.stringify(login)}`)

const at = (day, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number)
  return `2027-02-${day}T${String(h - 1).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`
}

const PLAN = {
  16: [["08:30", 180], ["09:00", 30], ["09:00", 60], ["09:15", 45], ["09:30", 30], ["09:45", 45], ["10:00", 30], ["10:00", 60], ["10:30", 30], ["11:00", 30]],
  17: [["10:00", 30], ...Array.from({ length: 15 }, () => ["14:00", 30])],
  18: [["10:00", 30], ["10:00", 30], ["10:00", 45], ["10:00", 60], ...[0, 10, 20, 30, 40, 50].map((d) => [`14:${String(d).padStart(2, "0")}`, 60])],
  19: [["11:00", 30]],
}

const created = {}
for (const [day, visits] of Object.entries(PLAN)) {
  created[day] = []
  for (let i = 0; i < visits.length; i++) {
    const [hhmm, minutes] = visits[i]
    const body = {
      patientId: patients[i % patients.length],
      appointmentDateTime: at(day, hhmm),
      durationMinutes: minutes,
      doctorId: DOCTOR,
      procedures: [{ procedureTypeId: ACTS[i % ACTS.length] }, ...(i % 3 === 0 ? [{ procedureTypeId: ACTS[(i + 1) % ACTS.length] }] : [])],
      allowOverlap: true,
      allowOutsideWorkingHours: true,
    }
    const res = await fetch(`${API}/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok) throw new Error(`${day} ${hhmm}: ${res.status} ${JSON.stringify(json)}`)
    created[day].push({ id: json.id ?? json.value?.id, hhmm, minutes })
  }
}
writeFileSync(new URL("./arranged.json", import.meta.url), JSON.stringify(created, null, 2))
console.log(Object.fromEntries(Object.entries(created).map(([d, v]) => [d, v.length])))
