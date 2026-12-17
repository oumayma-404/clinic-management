# Progress: Numéro patient

**Started:** 2026-12-04
**Type:** Small
**Branch:** feature/patient-number (worktree `.claude/worktrees/patient-number`, from `origin/main` 73db679a)

## Status
- [x] Implementation
- [x] Quality checks (build, typecheck, check:responsive, build)
- [x] Tests — 3 new unit classes (38 cases) + a collision case in `e2e/relay-roundtrip`, see Test Plan
- [x] Browser QA — run 1 GREEN (22 scenarios, 320/390/820/1440), see qa/run-1.md
- [x] Review — 22 findings, all fixed (owner: « Everything »), see § Review fixes
- [x] Browser QA — run 2 GREEN (36 scenarios, 320–1440 incl. touch at 320/1024/1180), see qa/run-2.md

## Design
- `Patients.Number` is given by a **database trigger** (`trg_patients_assign_number`) from an unmapped
  `PatientNumberCounters` row per cabinet — so every insert path gets one: the form, the CSV import, the
  « Ancien logiciel » import, the demo builder, an archive restore, the PC de secours return.
- Counter NOT on `Clinics`: that row's `xmin` is round-tripped by the settings forms (`UpdateClinicCommand.Version`),
  so bumping it on each new patient would 409 an admin's settings save.
- Counter NOT mapped in EF: archive, relay digest and purge are all model-derived; an unmapped row stays out of all
  three. A missing/behind counter self-heals (`GREATEST(counter, MAX(Number))`), FK cascade removes it with the clinic.
- An explicit number (archive restore, relay) keeps the counter ahead of it, so a number is never given twice.

## Blast Radius
| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `Patient.Number` (new) | entity property, DB-generated | none yet | unaffected — new |
| 2 | `PatientConfiguration` | unique `(ClinicId, Number)` + CHECK > 0 + `ValueGeneratedOnAdd`, after-save Ignore | every Patient insert: `CreatePatientCommand`, `ImportPatientsCommand`, `DemoCabinetBuilder` (via create), `ClinicArchiveStore` restore, `ClinicRelayRowStore` apply/return | must re-test — create + import end to end |
| 3 | `ClinicArchiveStore` unique-index conflict check | derived from model indexes | old archive rows have no `Number` → key null → not a collision; EF omits 0 → trigger numbers it | unaffected — derived; null key skipped |
| 4 | `PatientRepository.ApplySearch` | shared search | patients list, header search, appointment patient pickers, « Fichiers » directory | must re-test — list search by number; others additive |
| 5 | `PatientDto.Number` / TS `number` | wire field | `ToDto` (list, detail, create, update), e2e casts `as unknown as PatientDto` | unaffected — additive, mapped in the one `ToDto` |
| 6 | Migration `AddPatientNumber` | backfill UPDATE on every patient row | xmin of every patient moves once → an open patient form at deploy time gets one 409 (« Recharger ») | must re-test — verify-schema before/after |
| 7 | `patients-table.tsx` | list (table + `CardList`) | — | must re-test — 320/390/820/1440 |
| 8 | `app/patients/[id]/page.tsx` header | patient page | — | must re-test — long name at 320 |
| 9 | `ClinicPurge` / `ClinicRelayScope` / `ClinicArchiveScope` | model-derived plans | counter table unmapped → invisible; column carried automatically | unaffected — counter cascades with `Clinics`, column is a plain row value |
| 10 | prod integrity check (`/check-prod-integrity`) | row hashes | hashes the BEFORE column list → new column ignored | unaffected |
| 11 | `ClinicRelayRowStore.Handback` | PC de secours return upsert | cloud keeps `Number`; PC-made patient renumbered if taken | must change — done; must re-test in /test-small-feature |
| 12 | `PatientRepository.OrderForList` (review) | list order when the term is a N° | patients page, header lookup, booking picker, calendar-import candidate scan | must re-test — C5/C6/D2/D3; only a N° term changes the order |
| 13 | `SearchTerm.ToPatientNumber` (review, moved from `Patient`) | search-box parser | `PatientRepository.ApplySearch` + `OrderForList` only | unaffected — same rule, 6 digits max so an 8-digit phone stays a phone |
| 14 | `ClinicArchiveStore` restore (review) | numbers a restored patient whose N° is held or absent | console restore, « Restaurer » screen, recovery points | must re-test — R1–R4 |
| 15 | `ClinicRelayScope.ReturnKept` (review) | declared per-table « the return never overwrites » | `ReturnKeptColumns` only | unaffected — same set, declared where its siblings are |
| 16 | `RelayUpdater.SettleAsync` (review) | clears `LastDigestAtUtc` after a PC update | the follower's hourly check | unaffected — one extra check right after an update |
| 17 | `dashboard-header.tsx` search gate (review) | one digit asks and opens the dropdown | every page's header | must re-test — B4/B5/D2 |

## Working tree note (start of session)
- Main checkout (`feature/security-remediation`) carries another author's uncommitted work — nothing taken from it.
  This feature lives in its own worktree off `origin/main`.

## Files Changed
| File | Change |
|------|--------|
| `api/ClinicManagement.Domain/Entities/Patient.cs` | `Number` (private set, DB-given) |
| `api/ClinicManagement.Application/Common/SearchTerm.cs` | `ToPatientNumber` (« 247 », « N° 247 », « #247 », 1–6 digits) — moved off the entity in review |
| `api/ClinicManagement.Application/DTOs/PatientDto.cs` · `Features/Patients/PatientMappingExtensions.cs` | `Number` on the wire, mapped in the one `ToDto` |
| `api/ClinicManagement.Infrastructure/Persistence/Configurations/PatientConfiguration.cs` | unique `(ClinicId, Number)`, CHECK > 0, `ValueGeneratedOnAdd` + `NpgsqlValueGenerationStrategy.None`, after-save Ignore |
| `api/ClinicManagement.Infrastructure/Repositories/PatientRepository.cs` | search: a number-shaped term also matches `Number` exactly, and `OrderForList` puts that patient first, then the chosen sort, then `Id` |
| `api/ClinicManagement.Infrastructure/Migrations/20261204194522_AddPatientNumber.cs` (+ Designer, snapshot) | column + backfill + deferrable unique + CHECK + counter table + `fn_patients_reserve_numbers` (a block, above a floor) + `fn_patients_next_number` (delegates) + trigger |
| `api/ClinicManagement.Infrastructure/Persistence/PatientNumbering.cs` | the SQL names (functions, counter table, constraint, migration) as constants |
| `api/ClinicManagement.Infrastructure/Persistence/ClinicArchiveStore.cs` | a restored patient whose N° is held, or who has none, takes one reserved block, oldest first; the restore names each move |
| `api/ClinicManagement.Infrastructure/Persistence/ClinicRelayScope.cs` | `ReturnKept` (Patients → `Number`) |
| `api/ClinicManagement.Infrastructure/Relay/RelayUpdater.cs` | after a PC update, the next tick runs the hourly check (a migration's backfill writes no change log) |
| `api/ClinicManagement.Infrastructure/Persistence/ClinicRelayRowStore.Handback.cs` | return keeps the cloud's `Number`; renumbers, in creation order through the reserve function, a PC-created patient whose number the cloud gave meanwhile — even one deleted since |
| `web/lib/api/types.ts` · `web/lib/format.ts` | `PatientDto.number`, `patientNumberOf` (0 = none), `formatPatientNumber` (« N° 247 », no-break space) |
| `web/components/patients-table.tsx` | « N° » first column from `xl` (below: on the Nom line), « N° 247 · 34 ans » subtitle (cards), skeleton with the same 7 columns, spoken « Numéro de patient » |
| `web/app/patients/[id]/page.tsx` | « N° 247 » chip beside the name, `nowrap`, spoken « Numéro de patient 247 » |
| `web/components/dashboard-header.tsx` | header lookup asks from one digit (`isSearchable`), each result shows « N° X · téléphone » |
| `e2e/relay-roundtrip/run.sh` · `drive.mjs` · `.github/workflows/ci.yml` | the rig's cut: both sides give the same N°, the cloud deletes one, the PC makes two |
| `.claude/skills/check-prod-integrity/references/known-volatile.md` (main checkout, untracked there) | `PatientNumberCounters` row |

## Quality checks (2026-12-04)
- `dotnet build` 0 errors · unit suite (unfiltered, Release, BaseOutputPath outside repo) **7855 passed / 0 failed / 6 skipped**.
- `npx tsc --noEmit` 0 · `npm run check:responsive` 93/93 · `npm run build` exit 0.
- **Migration on a throwaway copy** (`clinic_patientnumber_qa`, dev data, 2 235 patients, brought to `AddPlatformNewsAudience` first):
  `verify-schema` before = 6 DRIFT (5 dev-data artefacts + `Patients(ClinicId, Number) MISSING`) → after = the same 5,
  the index `ok (unique)`. Backfill: 0 rows off `ROW_NUMBER() OVER (ClinicId ORDER BY CreatedAt, Id)`, 0 counters ≠ MAX.
- **Trigger smoke** (raw SQL on the copy): create → N+1 · delete last then create → no reuse · explicit 99999 kept, next 100000 ·
  other cabinet independent · lost counter row heals from MAX · taken explicit number → unique violation · `-1` → CHECK
  violation · swap under `SET CONSTRAINTS ALL DEFERRED` commits, without it refused · **3 sessions × 200 creates at once:
  0 errors, 1…604 with no gap, no duplicate, sessions interleaved**.

## Auto-Approved Deviations
| Deviation | Reason |
|-----------|--------|
| `NpgsqlValueGenerationStrategy.None` on `Number` | Npgsql scaffolds an `int` + `ValueGeneratedOnAdd` as an IDENTITY column, which would fight the trigger |
| Scaffolded migration hand-edited | backfill, the deferrable constraint, the counter table, both functions and the trigger are SQL EF cannot express |

## Significant Deviations
| Deviation | Reason |
|-----------|--------|
| Uniqueness is a `DEFERRABLE INITIALLY IMMEDIATE` constraint, not a plain unique index | the relay's applies run `SET CONSTRAINTS ALL DEFERRED`; a renumber + reuse in one batch must land whole. Ordinary saves still check per statement. Same name as the model's index, so `verify-schema` matches it |
| `ClinicRelayRowStore.Handback.cs` changed (not in the spec's file list) | without it a PC de secours return would overwrite the cloud's numbers, or collide with a number the cloud gave during the cut |

## Deploy note
- The backfill moves every patient row's `xmin` once → a patient form open at deploy time gets one 409 (« Recharger »).

## Test Plan
| AC / area | Action | Target | Notes |
|-----------|--------|--------|-------|
| Search term → number | New class | `UnitTests/Common/SearchTermPatientNumberTests.cs` (was `Domain/PatientNumberSearchTests.cs`) | terms → 247 (« N° 247 », « n°247 », « #247 », « No. 247 », « 0247 »…); → null (name, an 8-digit phone, « 24a », « 2 47 », 7+ digits, 0, negative) |
| Search reaches SQL | New class | `UnitTests/Infrastructure/Persistence/PatientSearchQueryTranslationTests.cs` | real `ApplySearch` via `ToQueryString()`: `"Number" = @p` OR'd beside the ILIKE; never `"Number"` as text; a name term adds no number predicate; `OrderForList` puts the N° first then the chosen sort then `Id`, and no other term touches the order |
| Model ↔ migration ↔ relay | New class | `UnitTests/Infrastructure/Persistence/PatientNumberPersistenceTests.cs` | OnAdd + strategy None + after-save Ignore · index name = the migration's DEFERRABLE constraint · CHECK > 0 · return keeps `Number` (`ReturnKept` ⊂ cloud-kept) · every `PatientNumbering` name is declared by the migration · archive + return call the reserve function by constant · **no later migration turns the constraint back into a plain index** (6-case red/green proof of the rule) |
| Inputs and DTO | New class | `UnitTests/Features/Patients/PatientNumberInputTests.cs` | no create/update/import input carries a number · DTO maps it (moved out of the persistence class) |
| PC update settles | Add scenarios | `UnitTests/Infrastructure/Relay/RelayUpdaterTests.cs` | a landed update clears `LastDigestAtUtc`; a settle with no update keeps it |
| PC de secours collision | Add scenario | `e2e/relay-roundtrip/run.sh` + `drive.mjs` | both sides create a patient during the cut (same next N°); the cloud also creates one and deletes it; the PC makes a second → after the return no duplicate on either copy, the PC's two come back above every number the cloud gave, in creation order, and the cloud's next patient follows them; digest includes `Number` |

**Coverage notes (no unit surface):**
- AC-1 / AC-3 (automatic, per cabinet) and AC-4 (backfill) — trigger + migration are SQL: trigger smoke + migration on a copy (Quality checks above), browser QA A1/A2, rig.
- AC-2 (unique, never reused, concurrent) — 3 × 200 concurrent creates smoke, QA A4, rig `DUPES` check on both copies.
- AC-5 (import numbered) — QA A3. AC-6 (explicit number keeps counter ahead) — trigger smoke.
- AC-7 (not editable) — `No_Create_Update_Or_Import_Input_Carries_A_Number` + after-save Ignore + QA A5/A6.
- AC-8 / AC-9 (list + patient page, 320/390/820/1440) — `web/` has no test runner: tsc + check:responsive + build + QA run-1.
- AC-10 (search) — the two search classes above + QA A10/A11/B1–B3.

## Review fixes (2026-12-04 — `/review-feature` → `/challenge-review` → `/apply-review-fixes`, owner: « Everything »)
| # | Fix | Where |
|---|-----|-------|
| 1 | a N° term lists the patient with that N° first, then the chosen sort, then `Id` | `PatientRepository.OrderForList` |
| 2 | archive restore: a patient whose N° is held by another takes a fresh one instead of being dropped as a conflict | `ClinicArchiveStore` |
| 3 | archive from before the feature: patients with no N° are numbered on restore, oldest first | `ClinicArchiveStore` |
| 4 | PC de secours return: a PC patient whose N° the cloud gave — even to a patient deleted since — is renumbered | `ClinicRelayRowStore.Handback` |
| 5 | an updated PC re-runs its hourly check right after the update (the backfill writes no change log) | `RelayUpdater.SettleAsync` |
| 6 | `PatientNumberCounters` declared volatile for the prod integrity check | main checkout `known-volatile.md` |
| 7 | search tests split: a name term adds no number predicate; ordering asserted | `PatientSearchQueryTranslationTests` |
| 8 | N° column from `xl` only; below it the N° sits on the Nom line, so 1024/1180 touch gain no width | `patients-table.tsx` |
| 9 | skeleton draws the same 7 columns as the table | `patients-table.tsx` |
| 10 | several colliding PC patients renumbered in creation order, one reserved block | `ClinicRelayRowStore.Handback` + `fn_patients_reserve_numbers` |
| 11 | « the return never overwrites `Number` » declared in `ClinicRelayScope.ReturnKept` | `ClinicRelayScope` |
| 12 | header lookup asks and opens from one digit | `dashboard-header.tsx` (`isSearchable`) |
| 13 | at most 6 digits read as a N°, so an 8-digit phone stays a phone | `SearchTerm.ToPatientNumber` |
| 14 | the parser moved off the entity | `Patient.cs` → `Application/Common/SearchTerm.cs` |
| 15 | « MAX or counter » written once, in `fn_patients_reserve_numbers`; `fn_patients_next_number` delegates | migration |
| 16 | tests reference `PatientNumbering` constants, not escaped source text | `PatientNumberPersistenceTests` |
| 17 | « 0 = no number » in one helper | `patientNumberOf` (`web/lib/format.ts`) |
| 18 | kept « N° · âge inconnu » (AC-18 asks for « âge inconnu »); 320 touch measured, nothing cut | `patients-table.tsx` |
| 19 | guard: no later migration may turn the constraint back into a plain index | `PatientNumberPersistenceTests` |
| 20 | header and chip spoken « Numéro de patient »; « N° » stays the visible text | `patients-table.tsx`, `patients/[id]/page.tsx` |
| 21 | input/DTO tests moved to their layer | `Features/Patients/PatientNumberInputTests.cs` |
| 22 | `formatPatientNumber` computed once | `patients/[id]/page.tsx` |

- **Found after the fixes, by reading:** #12 was half done — the API was asked from one digit, the dropdown still opened from two. Fixed with one `isSearchable` rule (run 2 B4).
- **#18 conflicts with the spec:** the reviewer wanted « âge inconnu » dropped from the card subtitle; AC-18 of `adoption-gaps-remediation` requires it. Kept; owner's call.

## Tests Run (2026-12-04)
- New classes: **38 / 38 passed** (Release, `OutDir` in the scratchpad, `dotnet vstest` — SAC workaround).
- Full unit suite, unfiltered: **7893 passed / 0 failed / 6 skipped** (was 7855 + 38).
- Red-proof: removing the `Number ==` branch of `ApplySearch` and the `Number` kept on return → exactly 3 failures; source restored byte for byte.
- `e2e/relay-roundtrip` (`RT_PREFIX=rtpn`): **PASSED, exit 0** — cloud N° 1 before the cut; cloud N° 2 and PC N° 2 during it;
  after the return the PC's patient is N° 3 on both copies, next cloud patient N° 4; note numbers continuous; reconcile-money
  clean both sides; retire, lease-repair and second-PC endings pass.
- **After the review fixes:** full unit suite unfiltered **7912 passed / 0 failed / 6 skipped** · `tsc` 0 · `check:responsive` 93/93 · `npm run build` exit 0.
- **Browser QA run 2:** GREEN, 36 scenarios (qa/run-2.md) — incl. the SQL smoke for `fn_patients_reserve_numbers` and 3 × 200 concurrent creates (2…601, no gap, no duplicate).
- Not committed.
