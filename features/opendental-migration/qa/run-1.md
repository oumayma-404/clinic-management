# QA run 1 — OpenDental import rehearsal

**Date:** 2026-12-13 · **Plan:** `qa/plan.md` · **Driver:** `qa/walk.mjs` (one launch, re-run after probe fixes)
**Environment:** isolated — API :5099 (worktree Debug build), web :3099 (worktree `next dev`, started 16:37 UTC), DB
`clinic_od_qa` (copy of `clinic_cnam_qa`, same 204 migrations as the branch), clinic « Cabinet Horaires », own MinIO
bucket `clinic-od-qa`. Shared tiers: only the docker postgres (started and recorded by this session). Prod untouched.
**Screenshots:** scratchpad `od-qa/shots/` (real patient data — not in the repo).

## The rehearsal (tool, not browser)

| Step | Result |
|---|---|
| Seed | 37 desk patients N° 1–37 (9 of them also in OpenDental, one with first/last name swapped) + 2 doctors |
| `fetch-existing` → `plan` | 9/9 matched (7 « sûr », 2 « nom seul »); 28 unmatched → 12391–12418; counter target 12418 |
| `renumber` precheck · capture · rehearse · commit · verify | 35 moved, counter 37 → 12418; undo file applied (numbers + « ouvert le » back) then re-committed |
| `import` (50, then all, with `--rdv`) | 11 880 created · 9 matched got history only · 78 273 lines · 0 failures · 10 min at the boosted pace (3 000/min) |
| RDV | 91 future: 76 booked · 6 refused « créneau pris » (OpenDental double bookings, listed not forced) · 9 not booked (their practitioner has no app doctor) |
| Re-run, same journal | 8 calls, 0 writes |
| Re-run, journal lost | 42 « déjà créé » found again by N°, 503 lines recognised, 0 writes |

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | 11 917 patients, 11 917 distinct N°; 11 880 imported, 0 whose N° ≠ the number in « Importé d'OpenDental (dossier n° …) » |
| A2 | ✅ | 78 273 lines in the app = 78 273 in the plan |
| A3 | ✅ | counter 12418 after the import (unchanged by it) |
| A4 | ✅ | N° 4170: 11 groups in the fixed order, every « (n) » = SQL count |
| A5 | ✅ | Consultations / À faire / Paiements / Labo / Communications tables carry their column titles at 1440 |
| A6 | ✅ | `/patients` search « 4170 » → N° 4170 first row (`A6-search.png`) |
| A7 | ✅ | a desk patient created without a number → N° 12419 |
| B1 | ✅ | `importedNumber: 12388` again → 400 `patient_number_taken` |
| B2 | ✅ | a matched desk patient: « Autres » holds « Fiche patient OpenDental (dossier n° …) » |
| B3 | ✅ | an unmatched desk patient: 6 tabs, no « Ancien logiciel » |
| B4 | ✅ | 76 RDV stored; RDV 54440 planned 11:00 Tunis → stored 10:00 UTC |
| C1 | ✅ | 320: cards only, `main` overflow 0 (`C1-rich-320.png`) |
| C2 | ✅ | 390: `main` overflow 0 |
| C3 | ✅ | 1536 × 730: 11 tables, overflow 0 |
| C4 | ✅ | « Dents » line reads « Sans date » |
| D1 | ✅ | « Ordonnances » table (Médicament · Posologie · Note · Date) |
| D2 | ✅ | « Diagnostic » first, above « Consultations » |
| D3 | ✅ | = A7 |

Widths looked at: 320 · 390 · 1440 · 1536 × 730 (PNG read at 320 and 1440).

## Probe fixes (same launch, no source change)

- Sign-in waited for a code screen: this account has no second factor (optional since #131).
- Column titles are uppercased by CSS → compared case-insensitively; the « (n) » count has no space in `innerText`.
- Patient rows are not links → the first row's N° cell is read instead.
- Screenshots now scroll to the tab panel.

## Findings

None.

## Observations (off-plan)

- 6 future RDV clash with another RDV of the same doctor **inside OpenDental** — on switch day they are listed for the
  cabinet to place by hand (or booked with overlap if they say so).
- The 9 future RDV of the practitioner with no app doctor need one added first, or `--doctor 2=<id>`.

**Status: GREEN**
