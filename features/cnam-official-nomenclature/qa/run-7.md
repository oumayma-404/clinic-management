# QA run 7 — the PDF's sections, and the BS1's « Prothèses dentaires » table (2026-12-09)

**Environment:** isolated stack web :3091 (`next dev`, hot reload) → API :5091 (stopped, rebuilt Debug after the
last edit, restarted) → DB `clinic_cnam_qa`. `node walk.mjs shots` with `QA_WEB`/`QA_API` set. Whole plan re-run:
A, B, C, D, Q1–Q17, R1–R6.

**Result: GREEN — 82 ✅, 0 ❌, 0 ⏭.**

| Row | Result |
|-----|--------|
| R1 | ✅ API: 146 codes in section order, 11 sections, Consultations → IX · Implantologie · page 1 headings Consultations, Actes isolés, I, II; columns without « Catégorie » · DCH0602 → « VI · Prothèse · BS1 : Prothèses dentaires » · DCH090030 → « IX · Implantologie · BS1 : Actes dentaires » |
| R2 | ✅ 390 px: cards under 4 section headings on page 1, no « Catégorie », main overflow 0 |
| R3 | ✅ empty field: 11 headings in order, 146 codes, VI reads « VI · Prothèse · Prothèses dentaires » · ↓↓ Entrée picked the 3rd code (DCH000010) · « couronne »: no headings, « DCH060200 · D 55 · VI · Prothèse » |
| R4 | ✅ « Acte 1 » / « Acte 2 · Prothèses dentaires » · saved: DCH020030 keys `codeActe,cotation,date,honoraires,teeth`, DCH060200 `prothese: true` · printed page 1: soins `["DCH020030"]`, prothèses `["DCH060200"]`, 2 pages |
| R5 | ✅ preview image 1600×2184; the eye pass shows DCH060200 · D 55 · 165,000 · 12345678 in the « PROTHESES DENTAIRES » table |
| R6 | ✅ section select: 11 options in PDF order |
| A1–A17, B1–B7, C1–C4, D2–D6, Q1–Q17 | ✅ unchanged (Q16 still stores exactly five keys on a soins line) |

**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · dotnet test 7 997/7 997 ✅ · `npm run build` —
pending, run once the owner's browser test is over (it needs the dev server stopped).

**Fixed before the walk (a gate, not the browser):** `CnamClosedSetContractTests` failed — it allows no capitalised
literal in `web/lib/cnam.ts` but a régime or a lien, and the section helpers had been added there. They moved to
`web/lib/cnam-sections.ts`; the mirror test now reads that file.

**Looked at:** R1-codes-headings (1440), R2-codes-390, R3-picker-headings (1440), R5-preview-prothese (1440).

## Observations (off-plan)

- The API log shows `GET /api/clinics/letterhead/header` failing with « Not found » from MinIO: the QA database
  copy names a letterhead whose bands are not in the throwaway bucket. An artefact of the isolated stack.
