// API rows of qa/plan.md (A8, A9, B8, C4, D3, D5) — run: node api-checks.mjs  (QA API on :5099)
const API = process.env.QA_API ?? "http://localhost:5099/api"
const F = {
  P: { id: "704a1e3e-72ad-492d-a22b-9133d2cd7bb1", name: "Youssef Mrad", num: 8, phone: "98112003" },
  W: { id: "460f6b67-8ee8-405d-8f88-0efa2eb88eb4", num: 6, phone: "92110877", note: "Douleur 36" },
  H: { id: "d48ed6b4-6e1e-40b5-b14a-224b33c6f512", num: 4, phone: "98445123", bank: "STB" },
  X: { id: "7331e006-a086-4d83-92ba-d64957549a9a", last: "Blank-mtxdrf9y0", num: 1366 },
  invoiceNumber: "2026-0095", devisNumber: "2026-0024", prosthetist: "Sfax", expense: "Dentalex",
}
const findings = []
const ok = (id, m) => console.log(`  ✅ [${id}] ${m}`)
const bad = (id, m, d = "") => { console.log(`  ❌ [${id}] ${m} ${d}`); findings.push({ id, m, d }) }

const login = await fetch(`${API}/auth/login`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "qa.doctor@ibnkhaldoun.test", password: "QaAudit2026!y" }),
}).then((r) => r.json())
const token = login.value?.accessToken ?? login.accessToken
const get = async (path, q) => {
  const url = new URL(API + path)
  for (const [k, v] of Object.entries(q ?? {})) url.searchParams.set(k, String(v))
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  const body = await r.json().catch(() => null)
  if (!r.ok) throw new Error(`${r.status} ${path} ${JSON.stringify(body)?.slice(0, 200)}`)
  return body
}
const rowsOf = (j) => {
  if (Array.isArray(j)) return j
  for (const k of ["items", "rows", "movements", "cheques", "entries", "value"]) if (j && Array.isArray(j[k])) return j[k]
  if (j?.value) return rowsOf(j.value)
  throw new Error(`unknown shape: ${Object.keys(j ?? {}).join(",")}`)
}
const pid = (r) => r.patientId ?? r.patient?.id ?? r.patientID

async function step(id, fn) { try { await fn() } catch (e) { bad(id, "threw", e.message) } }

// A8 — exact N° first
await step("A8", async () => {
  const rows = rowsOf(await get("/patients", { searchTerm: "12", limit: 20 }))
  rows[0]?.number === 12 ? ok("A8", `« 12 » → first is N° 12 (${rows[0].firstName} ${rows[0].lastName}), ${rows.length} rows`)
    : bad("A8", "N° 12 is not first", JSON.stringify(rows.slice(0, 3).map((r) => [r.number, r.lastName, r.phoneNumber])))
})

// A9 — every list finds P's rows by phone and by N°, and only P's
const lists = [
  ["invoices", "/invoices", { pageSize: 50 }, F.P],
  ["devis", "/treatment-plans", { pageSize: 50 }, F.P],
  ["treatments-in-progress", "/treatment-plans/treatments-in-progress", { pageSize: 50 }, F.P],
  ["lab-orders", "/lab-orders", { pageSize: 50 }, F.P],
  ["waiting-list", "/waiting-list", { pageSize: 50 }, F.W],
  ["caisse-ledger", "/billing/caisse/ledger", { fromDay: "2020-01-01", toDay: "2026-12-31", pageSize: 200 }, F.P],
  ["cheques", "/billing/cheques", { pageSize: 50 }, F.H],
  ["reste-a-payer", "/billing/reste-a-payer", { pageSize: 50 }, null],
]
for (const [name, path, base, who] of lists) {
  if (!who) continue
  await step(`A9-${name}`, async () => {
    const byName = rowsOf(await get(path, { ...base, search: name === "waiting-list" ? "Bouazizi" : name === "cheques" ? "Hamdi" : "Mrad" })).filter((r) => pid(r) === who.id)
    const byNum = rowsOf(await get(path, { ...base, search: `N° ${who.num}` }))
    const byPhone = rowsOf(await get(path, { ...base, search: who.phone }))
    const numMine = byNum.filter((r) => pid(r) === who.id), phoneMine = byPhone.filter((r) => pid(r) === who.id)
    const strays = byNum.filter((r) => pid(r) && pid(r) !== who.id)
    if (byName.length === 0) return bad(`A9-${name}`, "no row for the fixture even by name — fixture or list window wrong", `rows by num ${byNum.length}`)
    numMine.length === byName.length && phoneMine.length === byName.length && strays.length === 0
      ? ok(`A9-${name}`, `name ${byName.length} = N° ${numMine.length} = phone ${phoneMine.length}; no stray patient on « N° ${who.num} »`)
      : bad(`A9-${name}`, "counts differ", `name ${byName.length} · N° ${numMine.length} (strays ${strays.length}) · phone ${phoneMine.length}`)
  })
}
await step("A9-reste-a-payer", async () => {
  const all = rowsOf(await get("/billing/reste-a-payer", { list: "Running", pageSize: 100 }))
    .concat(rowsOf(await get("/billing/reste-a-payer", { list: "Due", pageSize: 100 })))
  const r = all.find((x) => x.patientNumber ?? x.number ?? pid(x))
  if (!r) return bad("A9-reste-a-payer", "no row at all to search for")
  const p = await get(`/patients/${pid(r)}`)
  const pat = p.value ?? p
  const phone = (pat.phoneNumber ?? "").replace(/\D/g, "").slice(-6)
  const found = []
  for (const list of ["Running", "Due"]) {
    for (const s of [`N° ${pat.number}`, phone].filter(Boolean)) {
      found.push([list, s, rowsOf(await get("/billing/reste-a-payer", { list, search: s, pageSize: 100 })).some((x) => pid(x) === pat.id)])
    }
  }
  found.some(([, s, hit]) => s.startsWith("N°") && hit) && found.some(([, s, hit]) => !s.startsWith("N°") && hit)
    ? ok("A9-reste-a-payer", `${pat.firstName} ${pat.lastName} found by N° ${pat.number} and by phone …${phone}`)
    : bad("A9-reste-a-payer", "not found both ways", JSON.stringify(found))
})

// B8 — pickers exclude archived; C4 — lists include them
await step("B8", async () => {
  const rows = rowsOf(await get("/patients", { searchTerm: F.X.last, limit: 20 }))
  rows.some((r) => r.id === F.X.id) ? bad("B8", "archived patient returned to a picker search") : ok("B8", `archived ${F.X.last} absent from the picker read`)
})
await step("C4", async () => {
  const a = rowsOf(await get("/treatment-plans", { search: F.X.last, pageSize: 50 })).filter((r) => pid(r) === F.X.id)
  const b = rowsOf(await get("/treatment-plans", { search: `N° ${F.X.num}`, pageSize: 50 })).filter((r) => pid(r) === F.X.id)
  a.length > 0 && b.length > 0 ? ok("C4", `archived patient's devis found by name (${a.length}) and by N° (${b.length})`) : bad("C4", "archived patient's devis not found", `name ${a.length} · N° ${b.length}`)
})

// D3 / D5 — the lists' own keys still match
const own = [
  ["D3-invoice-number", "/invoices", { search: F.invoiceNumber, pageSize: 50 }, (r) => r.number === F.invoiceNumber],
  ["D3-devis-number", "/treatment-plans", { search: F.devisNumber, pageSize: 50 }, (r) => r.number === F.devisNumber],
  ["D3-lab-prosthetist", "/lab-orders", { search: F.prosthetist, pageSize: 50 }, (r) => /Sfax/.test(r.prosthetist ?? "")],
  ["D3-waiting-note", "/waiting-list", { search: F.W.note, pageSize: 50 }, (r) => pid(r) === F.W.id],
  ["D5-expense-label", "/billing/caisse/ledger", { fromDay: "2020-01-01", toDay: "2026-12-31", search: F.expense, pageSize: 200 }, (r) => /Dentalex/.test(JSON.stringify(r))],
  ["D5-cheque-bank", "/billing/cheques", { search: F.H.bank, pageSize: 50 }, (r) => /STB/.test(JSON.stringify(r))],
]
for (const [id, path, q, pred] of own) {
  await step(id, async () => {
    const rows = rowsOf(await get(path, q))
    rows.some(pred) ? ok(id, `« ${q.search} » → ${rows.length} row(s), the expected one among them`) : bad(id, `« ${q.search} » no longer finds its row`, `${rows.length} rows`)
  })
}

console.log(findings.length ? `\n${findings.length} finding(s)` : "\nALL CLEAR")
