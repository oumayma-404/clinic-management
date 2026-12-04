# QA run 1 — Numéro patient

**Date:** 2026-12-04
**Cycle:** 1 of at most 3
**Plan:** features/patient-number/qa/plan.md (22 scenarios: A11 B3 C4 D5 — D5 done before the run)
**Driver:** features/patient-number/qa/walk.mjs (browser rows) · API/SQL rows answered first with a scratchpad script
**Environment:** isolated — api :5092 and web :3092 `next dev`, both started by me from the worktree today · DB copy
`clinic_patientnumber_qa` in `clinic-postgres` (migrated at API start) · bucket `qa-patient-number` · own headless
Chrome (playwright-core, `channel: chrome`), not the shared Playwright profile. Nothing shared was started or restarted.
**Peer sessions live during the run:** clinic-management-9d, clinic-management-0d [78eaf8], clinic-management-f1 — all idle (`ListAgents`)
**Widths looked at:** 320 · 390 · 820 · 1440
**Status:** GREEN (0 findings · 2 off-plan observations, both pre-existing)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | header « N° 2255 », counter before 2254, DB 2255; shots/A1-A9-patient-1440.png (see observation O-1 for the navigation) |
| A2 | ✅ | SQL: 2 235 pre-existing patients over 4 cabinets, 0 off `ROW_NUMBER() OVER (ClinicId ORDER BY CreatedAt, Id)`, 0 null |
| A3 | ✅ | `POST /api/patients/import` (20-line CSV) → `createdCount 20`; « Patient 01…20 » = N° 2233…2252 in file order |
| A4 | ✅ | admin `DELETE` N° 2252 → 204; next create → N° 2253 (not 2252) |
| A5 | ✅ | edit dialog: 19 labels, none for the number, no input holds 2255; shots/A5-edit-dialog-1440.png |
| A6 | ✅ | `POST` with `"number": 5` → N° 2232 (= max + 1); `PUT` with `"number": 5` → 200, still 2232 |
| A7 | ✅ | first header « N° », first cell « 2254 » with `tabular-nums`; shots/A7-list-1440.png |
| A8 | ✅ | 390: 25 cards, « N° 2255 · âge inconnu », main overflow 0; shots/A8-cards-390.png |
| A9 | ✅ | 1440: chip right of the name, same row, overflow 0 · 320: name on 3 lines, chip 16–88 px of 320, one line, overflow 0; shots/A9-patient-320.png |
| A10 | ✅ | « 2255 » and « N° 2255 » → 1 row each, N° 2255; shots/A10-search-number-1440.png |
| A11 | ✅ | « 225 » → 18 rows, N° 2255 not among them (API twin: « 223 » does not list N° 2237) |
| B1 | ✅ | « Aucun résultat pour « N° 999999 » » with only « Effacer la recherche »; shots/B1-empty-1440.png |
| B2 | ✅ | API: « 2237 », « N° 2237 », « #2237 », « n°2237 », « no. 2237 », « N°2237 », «  n 2237  » → N° 2237 each |
| B3 | ✅ | API: « 2237 a », « 1234567890 », « N° », « # » → 200, 0 rows · « 0 » → 200, 50 rows (text match) |
| C1 | ✅ | 320: 25 cards, main overflow 0, no clipped subtitle; shots/C1-cards-320.png |
| C2 | ✅ | 820: card form, « N° 2255 · âge inconnu », overflow 0; shots/C2-cards-820.png |
| C3 | ✅ | page 2: 25 rows, 2228, 2227, 2226… (page 1 started 2254) |
| C4 | ✅ | 390: « N° 2255 · âge inconnu »; shots/C4-no-dob-390.png |
| D1 | ✅ | « ben » → 2 rows, both in the name · « hédi » → « Hédi Chaabane » |
| D2 | ✅ | header search « ben » → 2 results; shots/D2-header-search-1440.png |
| D3 | ✅ | `/appointments?newAppointment=1` picker « ben » → 47 options; shots/D3-picker-1440.png |
| D4 | ✅ | notes saved (toast « Informations patient mises à jour »), `Number` still 2255 |
| D5 | ✅ | verify-schema before/after on a copy — only `Patients(ClinicId, Number)` MISSING → ok (progress.md) |

## Findings

None.

## Observations (off-plan)

- **O-1 · « Créer le patient » from `/patients` saves but stays on the list.** The page's `onSuccess` asks for
  `router.push('/patients/<id>')`; the browser stayed on `/patients` (dev log shows `GET /patients/<id>` served,
  URL never changed). Likely the create dialog's close popping its history entry
  (`web/lib/hooks/use-dirty-guard.ts:167`, `history.back()`) after the push. None of the three files is in this
  diff — pre-existing on `main`. Seen under `next dev` only; not checked on a production build. shots/A1-after-create-1440.png
- **O-2 · At 320 px the card heading breaks a long name mid-word** (« Abderrahman / e »), next to the two row
  icons. `ui/card-list.tsx` heading, not in this diff. shots/C1-cards-320.png

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| A1 | `waitForURL` timeout → A5/A9/A10/A11/C4/D4 skipped | O-1 above; the walk now opens the new patient by id when the page does not |
| A1 | expected number from `MAX(Number)` | wrong after a delete — the counter (`PatientNumberCounters.LastNumber`) is the truth |
| B1 | « Aucun résultat » « not found » | `.first()` hit the hidden card tree; `visible=true` added |

## Test data left on the copy (dropped with the database)

« Qa Numero Ignore » (2232) · « Qa Import Patient 01…19 » (2233…2251) · « Qa Apres Suppression » (2253) ·
« Mohamed-Amine Abderrahmane Qa Essai Run1 » (2254, renamed by SQL after the first drive so the re-drive's
create was not a duplicate) · « Mohamed-Amine Abderrahmane Ben Abdelkader El Kairouani » (2255).
