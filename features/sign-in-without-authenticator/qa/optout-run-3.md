# Run 3 — opt-out asks no code, on the branch merged with main 10d1dfe5

**Build:** `ff43d8ff` (this branch + main 10d1dfe5): API :5094, production web :3094, OLD API main 10d1dfe5 :5098.
DB `clinic_siwa_qa`, bucket `siwa-qa`. Fresh accounts `qa.optout.a.mx5373mt@clinic.local` /
`qa.optout.d.mx5373mt@clinic.local`. Same stack and setup as `run-3.md`.
**Driver:** the same `optout-walk.mjs` as run 2. Screenshots: `shots/optout-run-3/`.

**Result: 47 ✅ · 0 ❌ · 0 ⏭ — GREEN**

Every row of run 2 ✅ again: S1 · S2, B1, D1–D3, B4, C1, O1–O15, C2 (a page left open across the opt-out asks the
password only), O9 · B5 (admin reset signs the colleague out), O10 (`/pc-de-secours` without a code field), C3
(1536×730).

**Probe change after this drive:** O7 now also waits for the archive's « livrée » write before O8 (mode discret).
This drive's O8 happened to land after the 60 s stall that every archive download causes on main
(`run-3.md` § Observations); the wait keeps the next run from depending on that timing.
