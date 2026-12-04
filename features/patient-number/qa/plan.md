# QA plan — Numéro patient

**Written:** 2026-12-04
**Change under test:** worktree `.claude/worktrees/patient-number` (uncommitted, off `origin/main` 73db679a)
**Rendering files in the diff:** 2 — `web/components/patients-table.tsx`, `web/app/patients/[id]/page.tsx` (+ `lib/format.ts`, `lib/api/types.ts`)
**Blast-radius table:** `features/patient-number/progress.md` § Blast Radius (rows 2, 4, 6, 7, 8 `must re-test`; 11 deferred to /test-small-feature)
**Budget:** small → tiers A, B, C (reachable), D · 22 scenarios
**Stack:** isolated — API :5092 + web :3092 from the worktree, DB copy `clinic_patientnumber_qa`, bucket `qa-patient-number`, own playwright-core Chrome. Signed in as `qa.doctor@ibnkhaldoun.test` (password only).

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | `/patients` → « Nouveau patient » | create « Mohamed-Amine Abderrahmane » « Ben Abdelkader El Kairouani » with a phone, Enregistrer | patient page opens / is reachable and its header reads « N° {max+1} » where max = the clinic's highest number before the save | browser + sql | 1440 |
| A2 | — | after the API applied the migration on startup | every patient has a number; per clinic `Number = ROW_NUMBER() OVER (ORDER BY CreatedAt, Id)` (0 rows off); min 1, max = count | sql | — |
| A3 | `POST /api/patients/import/commit` | import a 20-line CSV (Qa Import 01…20) | 20 new patients numbered max+1 … max+20, in file order | api + sql | — |
| A4 | `DELETE /api/patients/{id}` (if the route exists) on the newest patient, then create one | the new patient gets max+1 of the counter, never the deleted number | api + sql | — |
| A5 | patient edit dialog | open « Modifier » on the A1 patient | no field offers the number | browser | 1440 |
| A6 | `PUT /api/patients/{id}` / `POST /api/patients` with `"number": 5` | send a number in the body | stored number unchanged / given by the cabinet, never 5 | api + sql | — |
| A7 | `/patients` | load the list | 1440: first header « N° », first cell numeric (tabular) | browser | 1440 |
| A8 | `/patients` | load the list | 390: card subtitle reads « N° X · Y ans » (no-break space after « N° ») | browser | 390 |
| A9 | `/patients/{A1 id}` | open the long-name patient | « N° X » chip next to the name at 1440 and 320; at 320 the name wraps, the chip is fully inside `main`, `main` has no horizontal scroll | browser | 320, 1440 |
| A10 | `/patients` search | type « {N} », then « N° {N} » | patient N° N listed in both | browser | 1440 |
| A11 | `/patients` search | type the number minus its last digit (« 24 » for 247), on a patient whose name/phone/email don't contain it | patient N° N is NOT listed | browser | 1440 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | `/patients` search | « N° 999999 » | filtered-empty state (« Effacer les filtres » / no « Nouveau patient » invite in the empty state) | browser | 1440 |
| B2 | `GET /api/patients?searchTerm=` | « #N », « n°N », « no. N », « N°N » | each returns patient N | api | — |
| B3 | `GET /api/patients?searchTerm=` | « N a » / « 1234567890 » (not a number shape) | no exception, ordinary text search (200) | api | — |
| B4 | header search *(run 2, review)* | type « 7 » | the dropdown opens with one digit; N° 7 is the first result | browser | 1440 |
| B5 | header search *(run 2, review)* | any result list | every result shows « N° X » (· téléphone when there is one) | browser | 1440 |
| B6 | « N° » header + patient chip *(run 2, review)* | read the accessible text | the header says « Numéro de patient », the chip « Numéro de patient X » to a screen reader; « N° » stays the visible text | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 floor, list | `/patients` at 320 | cards; subtitle « N° X · … » on one line or wrapped without overflow; `main` no horizontal scroll | browser | 320 |
| C2 | 820 tablet | `/patients` at 820 | card form (lg hinge) shows « N° X »; no horizontal scroll | browser | 820 |
| C3 | page 2 | `/patients` page 2 at 1440 | numbers shown on page 2 rows too | browser | 1440 |
| C4 | patient with no birth date | card at 390 | subtitle « N° X · âge inconnu » | browser | 390 |
| C5 | search ranking *(run 2, review)* | `GET /api/patients?searchTerm=22`, sort Nom and « Ajoutés récemment » | N° 22 first, then the phone/name matches in the chosen order | api | — |
| C6 | header lookup *(run 2, review)* | `GET /api/patients?searchTerm=7&limit=8` | N° 7 first | api | — |
| C7 | 8-digit term *(run 2, review)* | `searchTerm=98765432` | 200, read as a phone (not a N°) | api | — |
| C8 | tablet landscape, coarse *(run 2, review)* | `/patients` at 1024×768 and 1180×820 with a coarse pointer, then 1280 fine | below `xl` no « N° » column: the Nom cell's 2nd line reads « N° X · Y ans », no sideways scroll; at 1280 the column is back | browser | 1024, 1180, 1280 |
| C9 | 320, coarse *(run 2, review)* | `/patients` cards at 320×730 coarse | every subtitle « N° X · … » whole (not clamped), `main` no horizontal scroll | browser | 320 |
| C10 | loading skeleton *(run 2, review)* | slow the list 4 s | 1440: 7 bars, the first narrow · 1024: 6 bars, « Nom » first | browser | 1440, 1024 |
| R1 | archive restore *(run 2, review)* | fresh cabinet: 4 patients, archive, delete N° 2–4, create N° 5, restore an archive where N° 2 is free, N° 3's row claims 5, N° 4's row has no N° | N° 2 kept | api + sql | — |
| R2 | same | same | the two others get N° 6 and 7 oldest first; warning « N° 5 → N° 6 », nothing for the one with no N° | api + sql | — |
| R3 | same | create one more | counter 7 after the restore, next patient N° 8, no duplicate | api + sql | — |
| R4 | same | restore the same archive again | nothing changes | api + sql | — |

## Tier D — regression sweep

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #4 search | `/patients` name search « ben » and accented « hédi » | rows returned, each containing the term in the name | browser | 1440 |
| D2 | #4 search | header global search « ben » | the dropdown lists patients | browser | 1440 |
| D3 | #4 search | « Nouveau rendez-vous » patient picker, type a name | options appear | browser | 1440 |
| D4 | #2 update path | edit the A1 patient (notes), Enregistrer | toast; stored `Number` unchanged | browser + sql | 1440 |
| D5 | #6 migration | `verify-schema` before/after on a copy | diff = `Patients(ClinicId, Number)` MISSING → ok only (done 2026-12-04, see progress.md) | sql | — |

## Not covered, and why

| Area | Why not |
|------|---------|
| PC de secours return (row #11) | needs a paired PC + cut: `e2e/relay-roundtrip` (both sides give the same N°, the cloud deletes one, the PC makes two) |
| Archive restore (browser), demo builder | the restore is driven over the API (R1–R4); the demo builder uses the same insert path as A1 |
| Concurrency (AC-2) | proven by SQL: 3 sessions × 200 creates, 0 errors, no gap (progress.md) |
| Two cabinets each from 1 (AC-3) | A2's per-clinic check covers it on 8 cabinets |
