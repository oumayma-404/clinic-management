# QA run 2 — Numéro patient (after the review fixes)

**Date:** 2026-12-04
**Cycle:** 2 of at most 3 — re-run of the whole plan after `/apply-review-fixes` (22 findings), plus the rows the
fixes added (B4–B6, C5–C10, R1–R4)
**Plan:** features/patient-number/qa/plan.md (36 scenarios: A11 B6 C10 R4 D5)
**Driver:** features/patient-number/qa/walk.mjs (browser rows, same file as run 1, extended) · API rows with a scratchpad
script · SQL smoke with a scratchpad script
**Environment:** isolated — api :5092 and web :3092 `next dev`, both started by me from the worktree, stopped after ·
DB copy `clinic_patientnumber_qa` made fresh from `clinic_management` (2 235 patients), migrated by the API at start ·
bucket `qa-patient-number` (shared `clinic-files` untouched — checked) · own headless Chrome (playwright-core), not the
shared profile. `stack-lease status`: docker UP (owned by a peer), api/web/browser down — nothing shared started or
restarted.
**Widths looked at:** 320 (mouse + touch) · 390 · 820 · 1024 (touch) · 1180 (touch) · 1280 · 1440
**Status:** GREEN (0 findings · 1 off-plan observation, pre-existing)

## SQL smoke on the copy (the reserve function is new since run 1)

| Check | Result |
|-------|--------|
| Backfill per cabinet = `ROW_NUMBER() OVER (CreatedAt, Id)` | 0 rows off · every cabinet has a counter · every counter = MAX |
| `fn_patients_reserve_numbers(c, 3, 0)` then a create | returns MAX+3 · the create gets MAX+4 |
| `fn_patients_reserve_numbers(c, 2, floor 100)` | 102 · counter 102 |
| Counter row deleted, then a create | MAX+1 (heals) |
| Create, delete it, create | the deleted number is not given again |
| Explicit 99 999, then a create | kept · next 100 000 |
| Explicit number already held | refused by `IX_Patients_ClinicId_Number` |
| Update to −1 | refused by `CK_Patients_Number_Positive` · an **insert** of −1 or 0 is numbered by the trigger (0 is what EF sends for « not set ») |
| Two numbers swapped | lands under `SET CONSTRAINTS ALL DEFERRED`, refused without |
| 3 sessions × 200 creates at once | 0 errors · 2…601, 600 distinct, no gap · 543 interleavings · counter 601 (rows deleted after) |
| `verify-schema` after the migration | `Patients(ClinicId, Number): present (unique)` · the same 5 dev-data drifts as run 1, none about patients |

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | header « N° 2233 », counter before 2232 (N° 2232 was my run-2 test patient, deleted — not given again) · shots/run-2/A1-A9-patient-1440.png |
| A2 | ✅ | SQL smoke above (backfill) |
| A3 | ✅ | run 1 (import unchanged by the fixes) |
| A4 | ✅ | SQL smoke above + A1 (deleted N° 2232 skipped) |
| A5 | ✅ | edit dialog: 19 labels, none for the number |
| A6 | ✅ | run 1 (input shapes unchanged; `PatientNumberInputTests`) |
| A7 | ✅ | 1440: first header « N° », first cell « 2231 » tabular |
| A8 | ✅ | 390: 25 cards « N° 2233 · âge inconnu », overflow 0 |
| A9 | ✅ | 1440 chip right of the name · 320 name on 3 lines, chip inside `main` (16–88 of 320), overflow 0 |
| A10 | ✅ | « 2233 » and « N° 2233 » list N° 2233 |
| A11 | ✅ | « 223 » → 7 rows, N° 2233 not among them |
| B1 | ✅ | « Aucun résultat pour « N° 999999 » » with only « Effacer la recherche » |
| B2–B3 | ✅ | run 1 (the parser moved to `SearchTerm.ToPatientNumber`; its 26 cases are in `SearchTermPatientNumberTests`) |
| B4 | ✅ | header « 7 » opens 8 results, first « N° 7 · +21695330214 » · shots/run-2/B4-header-one-digit-1440.png |
| B5 | ✅ | every header result carries « N° X » (« · téléphone » when there is one) |
| B6 | ✅ | header reads « Numéro de patient », chip « Numéro de patient 2233 » to a screen reader; « N° » stays the visible text |
| C1 | ✅ | 320: 25 cards, overflow 0, no clipped subtitle |
| C2 | ✅ | 820: card form, overflow 0 |
| C3 | ✅ | page 2: 2206, 2205, 2204… |
| C4 | ✅ | 390: « N° 2233 · âge inconnu » |
| C5 | ✅ | API « 22 »: N° 22 first, then 24 phone/name matches — in surname order (sort Nom), newest first (« Ajoutés récemment ») |
| C6 | ✅ | API « 7 », limit 8: N° 7 first |
| C7 | ✅ | API « 98765432 »: 200, read as a phone |
| C8 | ✅ | 1024 touch and 1180 touch: 6 columns from « Nom », its 2nd line « N° 2233 · âge inconnu », the N° line adds **0 px** of width · 1280: the « N° » column is back · shots/run-2/C8-list-1180-coarse.png, C8-list-1024-coarse.png |
| C9 | ✅ | 320 touch: 25 cards, no subtitle cut, overflow 0 |
| C10 | ✅ | skeleton: 1440 → 7 bars, the first 5 % wide · 1024 → 6 bars, « Nom » first |
| R1 | ✅ | fresh cabinet, archive restore: N° 2 (still free) comes back as N° 2 |
| R2 | ✅ | the row claiming N° 5 (held) and the row with no N° get N° 6 and 7, oldest first · warning « N° 5 → N° 6 », nothing for the one with no N° |
| R3 | ✅ | counter 7 after the restore, next patient N° 8, no duplicate |
| R4 | ✅ | the same archive again: restored 0, present 3, conflicts 1, numbers unchanged |
| D1 | ✅ | « ben » → 2 rows, « hédi » → « Hédi Chaabane » |
| D2 | ✅ | header « ben » → 2 results |
| D3 | ✅ | « Nouveau rendez-vous » picker « ben » → 46 options |
| D4 | ✅ | notes saved, `Number` still 2233 |
| D5 | ✅ | `verify-schema` above |

## Findings

None.

## Fixed before the walk (found by reading the source, not by the walk)

- The header asked the API for a one-digit term, but its dropdown still opened only from 2 characters — so « 7 »
  showed nothing. Both now read one `isSearchable` rule (`web/components/dashboard-header.tsx`). B4 is the proof.

## Observations (off-plan)

- **O-1 (run 1) still there** — « Créer le patient » saves but stays on `/patients`. Pre-existing on `main`.
- **O-3 · At 1024 px with the rail open the patients table scrolls sideways** — 94 px with a mouse, 154 px on touch.
  Identical with and without the N° line (measured by hiding it), so it is the table's own width (the Actions column:
  216 px, 276 px on touch, in a 670 px box) — pre-existing on `main`. At 1180 it fits.
- **O-4 · Restoring the same archive twice reports the renumbered patient as « 1 conflit ».** Nothing changes (R4);
  the row differs from the archive only by the N° the first restore gave it.

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| A7, A1 | header/chip text « N°Numéro de patient » | the new screen-reader label; read the `aria-hidden` part and the `.sr-only` part apart |
| C8 | `waitFor` timeout at 1024 | the first `td` is the hidden N° cell below `xl`; wait on `td:visible` |
| C8 | screenshots at 1440 | Playwright's screenshot re-applies its own viewport over a CDP size; captured through CDP instead |
| C8 | « 1024 scrolls 154 px » | O-3 — pre-existing; the row now asserts the N° line adds no width |
| A1 | number not N+1 on the re-drive | the duplicate guard (« Ce patient existe peut-être déjà ») on my run-2 patient; deleted it by SQL (my own artefact) and re-drove the whole walk |

## Test data left on the copy (dropped with the database)

« Mohamed-Amine Abderrahmane Ben Abdelkader El Kairouani » (2233) · « Cabinet Numero QA » (provisioned, 6 patients,
2 archives restored) · counters moved by the smoke (all in rolled-back transactions except the 600 concurrent rows,
deleted).
