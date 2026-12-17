# QA run 8 — no estimate anywhere, and the list ships validated (2026-12-10)

**Environment:** isolated stack web :3091 (`next dev`, hot reload) → API :5091 (stopped, rebuilt Debug after the
last edit, restarted — its startup seeder confirmed the official rows) → DB `clinic_cnam_qa`. `node walk.mjs shots`
with `QA_WEB`/`QA_API` set. Whole plan re-run: A, B, C, D, Q1–Q17, R1–R6.

**What changed (owner, 2026-12-10):** « either we do it for all, or nothing » — the CNAM reimbursement estimate is
gone from every screen, and the codes list is validated: no « À vérifier », no « Confirmer les données », no
valeurs de la lettre clé card.

**Result: GREEN — 82 ✅, 0 ❌, 0 ⏭.**

| Row | Result |
|-----|--------|
| A5 | ✅ /dental-acts: 29 rows on page 1, no « Valeurs de la lettre clé » card, no « À vérifier », no « Confirmer les données », no « à confirmer avec votre caisse », no « estimation » |
| A8 | ✅ no « Cotation à compléter » on a line without a coefficient |
| A10 | ✅ row 1 typed D 10 / 50: no « Remb. », no estimate line, no « Remboursement indicatif » total block |
| A16 | ✅ DCH090010 « D 200 »: no estimate wording on the row (« absent de la liste », « rembours… ») or on the page |
| A1–A4, A6–A7, A9, A11–A15, A17, B1–B7, C1–C4, D2–D6, Q1–Q17, R1–R6 | ✅ unchanged (A2-F1 still green; Q16 still stores exactly five keys on a soins line) |

**Data (read-only SQL, `clinic_cnam_qa`):** 1 167 codes confirmed by the seeder, 1 still provisional —
DCH020010, whose désignation earlier QA walks (B6) renamed with « (QA) »: an admin's own label is not the official
act, so it is correctly left. Nothing on screen shows the flag any more.

**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · dotnet test 8 002/8 002 ✅ · `npm run build` —
pending, run once the owner's browser test is over (it needs the dev server stopped).

**Looked at:** A5-1440 (Codes CNAM page: no card, empty Statut column), A16-1440 (BS1 editor + preview: no estimate
under the three acts).

## Observations (off-plan)

- The « Statut » column of the codes table is now empty on every active row (it shows only « Inactif »). Left as is.
