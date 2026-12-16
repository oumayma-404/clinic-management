# Progress: Endodontie dans la fiche et sur l'odontogramme

**Started:** 2026-12-15
**Type:** Small (forced — the owner picked Option 1 and ran `/implement-small-feature` on the blueprint)
**Branch:** feature/endo-canal-record (worktree `.claude/worktrees/endo-canal-record`, from `origin/main` d900b8c4)

## Status
- [x] Implementation
- [x] Quality checks — `dotnet build` Release 0 errors (71 warnings, all pre-existing, none in a changed file) · `tsc` 0 · `check:responsive` 95/95 · `next build` green
- [x] Blast radius closed (12 rows: 8 changed, 4 to re-test)
- [x] Tests — 7 new test classes + 3 existing classes extended (see Test Plan); targeted 148/148 ✅ · full suite 8034 passed, 0 failed, 6 skipped (pre-existing)
- [x] Browser QA — GREEN at run 2 (`qa/run-1.md` RED 2 minor → fixed → `qa/run-2.md` 26/26, 56 checks)

## Blast Radius
| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `DentalRecordActInput` (+`Endo` last, optional) | the act's input record | `DentalRecordActParser` (positional), `ToothChartingSync` (positional), `PlanCarriedActPricing` / `FicheExtraPlanActs` / `FichePlanActAdditions` / `ToothChartingRules` (`with` / list copies), 7 test files | must change: the two positional sites (`ToothChartingSync` → new `DentalRecordAct.ToInput()`); others unaffected — `with` copies carry every member |
| 2 | `DentalRecordActDto` / `DentalActInput` (C# + TS) | wire shape | mapping, `actFromDto`, modal `parsedActs`, N36, ~12 tests using object initialisers | must change both directions; tests unaffected (optional property) |
| 3 | `BuildToothStates` | act × tooth → state | Create, Update, `ToothChartingSync` | must re-test: endo in progress → no `TraitementDeCanal` state; legacy rows unchanged |
| 4 | `ClearDiagnosesForTreatedTeethAsync` | driven off the states | Create, Update, sync | must re-test: « Lésion périapicale » kept until the canals are closed |
| 5 | `odontogram.tsx` `ToothCell` | both drawings, tooltip, ring, tooth dialog | N35, N37 | must change + re-test: both tabs × both views |
| 6 | `tooth-symbols.tsx` glyph + legend | symbol drawing | `tooth-symbol-covers-every-condition`, record-tooth-chart, acts chart | must change (new prop, not a `TOOTH_SYMBOLS` key); other callers unaffected (prop optional) |
| 7 | `fiche-merge.ts` `canonicalAct` | 409 « Recharger » compare | reconcile | must change: `endo` compared through its canonical form (key order) |
| 8 | `use-session-acts.ts` reducer | act store | bridge roles, surfaces, `isUnfinished`, carried acts (D23) | must re-test: bridge roles / surfaces untouched; D23 carry keeps `endo` (plain JSON) |
| 9 | `PatientDossierPackager` | dossier ZIP | patient export | must change (`endodontie.csv`) |
| 10 | Archive, relay, purge, `verify-schema` | derived from the EF model | — | unaffected: a nullable text column on an existing table |
| 11 | Realtime keys | `RealtimeResourceResolverTests` | — | unaffected: no new `Features/<Area>` |
| 12 | `PatientRecordModal` | fiche modal | patient page, `example-fiche-host` | must change: loads the patient's fiches itself, only when an endo act is on the fiche; no prop added, so both hosts unaffected |
| 13 | `endoSeedSourceDate` (QA F-2) | « Repris de la séance du … » per tooth | `endo-section` only | must change: no label on a tooth the edited fiche already holds; `latestEndoSeed`/`seededBlock` untouched |
| 14 | `DraftNumber` placeholders (QA F-1) | canal measurement inputs | file-local | must change: example numbers removed |

## Working tree note (start of session)
Fresh worktree from `origin/main`; only `features/endo-canal-record/` (blueprint + this file) is new.
The main checkout (`feature/security-remediation`) has unrelated uncommitted work — not touched.

## Files Changed
**Backend**
- New: `Domain/Enums/EndoVocabulary.cs`, `Domain/ValueObjects/EndoRecord.cs`, `Domain/Services/EndoRules.cs`, `Domain/Services/EndoCharting.cs`, `Application/DTOs/EndoRecordDto.cs`, `Application/Features/Patients/EndoMapping.cs`, `Infrastructure/Persistence/EndoJson.cs`, migration `20261215202650_AddDentalRecordActEndo` (+ Designer)
- Changed: `DentalRecordAct.cs` (`Endo`, `ToInput()`), `DentalRecordDto.cs`, `DentalRecordActParser.cs`, `DentalRecordMappingExtensions.cs`, `ToothChartingSync.cs`, `PatientDossierPackager.cs` (`endodontie.csv`), `DentalRecordActConfiguration.cs`, model snapshot, `Domain/CLAUDE.md`

**Web**
- New: `lib/endo/{endo-vocabulary,mm,default-canals,tooth-endo}.ts`, `components/record/endo/{endo-section,endo-tooth-block,endo-canal-row,endo-session-chips,endo-chip}.tsx`, `components/odontogram-endo-panel.tsx`
- Changed: `lib/api/types.ts`, `record/use-session-acts.ts`, `record/fiche-merge.ts`, `record/act-card.tsx`, `patient-record-modal.tsx`, `tooth-symbols.tsx`, `odontogram.tsx`, `odontogram-acts-chart.tsx`, `scripts/check-responsive.mjs` (N67, N68), `components/CLAUDE.md`

**Docs**: `features/e2e-hot-paths/scenarios.md` — § 5d FICHE-45…52, ODO-09…11; coverage count updated.

## Derived guards (each proved red on a deliberate violation, then green)
| Check | Holds | Red-proof |
|---|---|---|
| N67 `endo-fold-has-one-owner` | no `.endo.x` / `.endo?.x` read outside `lib/endo/` | a throwaway `components/__probe_endo.tsx` reading `a.endo?.teeth` → red |
| N68 `endo-passes-through-whole` | `actFromDto` reads `endo: a.endo ?? null`; the modal sends `endo: endoToSave(…)` | `actFromDto` rebuilt as `{ teeth: [], session: null }` → red |

## Widths
Looked at in the QA walk (screenshots read): fiche at 320 · 390 · 820 · 1180 · 1440 and 1536×730; « Dent 36 » sheet at 390×844; patient page at 1440×900, both tabs × both drawings. Headless Chrome, fine pointer — the coarse sizes were checked by class (`coarse:min-h-11`), not on a touch device.

## Auto-Approved Deviations
| Deviation | Reason |
|-----------|--------|
| No `spec.md`; the blueprint is the approved spec | the owner picked Option 1 and ran the skill on the blueprint |
| `ToothChartingSync` copies through a new `DentalRecordAct.ToInput()` instead of a `with` | there is no input to `with` from — it rebuilds from the entity; one owner beside the constructor |
| The fiche loads the patient's fiches itself (`dentalRecordsApi.list`), only when an endo act is present | the patient page reads them inside `Odontogram`, out of the modal's reach; a prop would have meant lifting that read |
| Canal rows hinge at `@xl` (576 px of section), not `@lg` | the row is eight tracks with ~480 px fixed: at `@lg` (512 px) the repère field would get ~30 px |
| No client range checks on LT / ISO / taper; the server refuses (`EndoRules.FirstRefusal`) | one authority; the fiche shows the server's French sentence and keeps the input |
| A seeded canal starts « Bouché » unless the act is « non terminé » (« Non accessible » is kept as is) | the séance that does not continue is the one that closes; the tick already says which |
| The endo block is a neutral `bg-muted/30` surface, not the blueprint's violet | `--zone-clinical` is reserved for orientation (`lib/zones.ts`); a tint there is a second meaning |
| The endo section is withheld while the patient's earlier fiches load | an empty seed shown first and replaced a moment later reads as « nothing recorded before » |
| « Planifier » opens `/appointments?patientId=…` without a motif | the booking deep link has no motif parameter; adding one is a booking-dialog change outside this feature |
| `endoInProgressTeeth` (planned helper) not shipped | `endoHistoryByTooth` gives the chart the status per tooth; the set had no reader |

## Significant Deviations
**DEV-1 — an endo act with no canal listed charts « Traitement de canal » unless ticked « non terminé ».**
- Plan: chart only once every canal is closed.
- Actual: with no canal listed for the tooth, `EndoCharting.ChartsCanalTreatment` falls back to `!IsUnfinished`.
- Why: every existing row (and a dentist who never opens the endo block) would otherwise stop charting — a silent regression on the chart.
- Impact: none on existing data; the rule tightens only once canals are entered. Approved: within the blueprint's « legacy rows unchanged » line.

## Deferred to /test-small-feature — all done (the e2e line landed with the review fixes)
- `EndoVocabularyMirrorTests` — C# enums ↔ `lib/endo/endo-vocabulary.ts`, both directions (the TS file's header claims it).
- `EndoRules` refusals (LT 5–40, ISO 6–140, taper 2–12, ≤ 6 canals, name ≤ 6), `EndoRecord.Normalize` (foreign tooth dropped, empty → null).
- `EndoCharting.ChartsCanalTreatment`: no canals ± unfinished · all Bouché · Bouché + NonAccessible · all NonAccessible · one EnCours.
- `BuildToothStates` / `ClearDiagnosesForTreatedTeethAsync`: « Lésion périapicale » kept while canals are open (blast rows 3–4).
- `EndoJson` round-trip: camelCase out, case-insensitive in, enums by name; a legacy null column reads null.
- `PatientDossierPackager`: `endodontie.csv` present only when a fiche carries endo.
- e2e: FICHE-45/46/48/49 — now `e2e/specs/endo-canal-record.spec.ts` (see Review fixes).

## Test Plan
| Outcome (blueprint) | Action | Target file | Notes |
|---|---|---|---|
| Ranges refused with a French sentence (LT 5–40, ISO 6–140, conicité 2–12, ≤ 6 canaux, nom ≤ 6, référence ≤ 40, ciment ≤ 60) | New class | `UnitTests/Domain/EndoRecordTests.cs` | bounds both sides, rounding onto a bound accepted; the act's ctor backstop throws the same sentence |
| `Normalize`: foreign tooth dropped, duplicate tooth/canal folded, blank row dropped, unnamed row refused, LT rounded to 0,1, empty → null | New class | `UnitTests/Domain/EndoRecordTests.cs` | séance alone kept; irrigants/incidents de-duplicated; ciment trimmed |
| Odontogram « en cours » until every canal is closed | New class | `UnitTests/Domain/EndoChartingTests.cs` | no canal ± non terminé (DEV-1) · all Bouché · Bouché + Non accessible · Non accessible alone · one En cours · two-tooth act · canals outrank the tick |
| `BuildToothStates` withholds only `TraitementDeCanal`, per tooth | Add scenarios | `UnitTests/Features/Patients/DentalRecordActParserTests.cs` | + parser refusals (range, unknown name), trimming to the act's teeth, no endo → null |
| « Lésion périapicale » kept while a canal is open, closed at obturation; refusal commits nothing; saved record returned | Add scenarios | `UnitTests/Features/Patients/DentalRecordActHandlerTests.cs` | create + update handlers, real harness |
| Endo survives the fiche editor (`SetActs` replaces the list) | New class | `UnitTests/Features/Patients/EndoRoundTripTests.cs` → `EndoRoundTripTests` | fully-populated fixture + reflection check that no field is left unset; aggregate → DTO → input → parse → aggregate; `ToInput()`; `with` copy |
| Wire mapping: names any case, unknown/number refused, no state → En cours | New class | `EndoRoundTripTests.cs` → `EndoMappingTests` | caught the blank-entry crash below |
| Chart re-draw (« Détacher la fiche ») keeps withholding an open canal | New class | `EndoRoundTripTests.cs` → `EndoChartingSyncTests` | `ToothChartingSync.ApplyAsync` over a two-tooth act |
| JSON column: camelCase out, any case in, enums by name, blank → null; comparer sees an edit; column nullable `text` in model + snapshot | New class | `UnitTests/Infrastructure/Persistence/EndoJsonTests.cs` | model-only, no connection |
| C# enums ↔ `web/lib/endo/endo-vocabulary.ts` | New class | `UnitTests/Domain/EndoVocabularyMirrorTests.cs` | enum set derived from `EndoRecord`'s own shape; both directions; proved red by deleting `Butee` from the TS file |
| Dossier patient: `endodontie.csv` one line per canal, a tooth with no canal still listed, absent without endo | Add scenarios | `UnitTests/Features/Patients/PatientDossierPackagerTests.cs` | exact lines asserted (LT « 20,5 », French labels) |

**Coverage notes (no unit surface):**
- Fiche endo section, seeding from the last séance (« Repris de la séance du … »), odontogram panel, dashed « en cours » glyph, widths → browser QA `qa/run-2.md` (26/26) + `tsc` + `check:responsive` (N67, N68) + `next build`.
- Migration `AddDentalRecordActEndo` → model/snapshot column asserted in `EndoJsonTests`; the SQL itself is `verify-schema`'s job (nothing in UnitTests touches a database).
- e2e FICHE-45/46/47/48/49 → `e2e/specs/endo-canal-record.spec.ts`, written with the review fixes; `check-coverage.mjs` back to 64 untested tier-0 (the pre-existing count).

## Tests Run
| Suite | Filter | Result |
|---|---|---|
| Unit (build to scratch OutDir, `dotnet vstest`) | `EndoRecordTests · EndoChartingTests · EndoVocabularyMirrorTests · EndoJsonTests · EndoRoundTripTests · EndoMappingTests · EndoChartingSyncTests · DentalRecordActParserTests · DentalRecordActHandlerTests · PatientDossierPackagerTests` | 148 passed, 0 failed |
| Unit (whole suite, after the last edit) | none | 8034 passed, 0 failed, 6 skipped (pre-existing) |
| Build `ClinicManagement.UnitTests` Release `--no-incremental` | — | 0 errors; 0 warnings in any changed file (all warnings pre-existing) |

## Bug found & fixed by the tests
- **Caught by:** `EndoMappingTests.A_Blank_Irrigant_Or_Incident_Is_Skipped_Not_A_Crash`.
- **Root cause:** `EndoMapping.ToDomain` did `Parse<T>(i)!.Value` on each irrigant/incident; a blank or null entry parses to null, so `.Value` threw `InvalidOperationException` out of the parser — an unhandled error instead of a save.
- **Fix:** `ParseAll<T>` skips blank entries, the same way a blank select already reads as « not set » (`EndoMapping.cs`, one helper, two call sites).

## Review fixes (`reviews/feature-review.md`, 41 findings)
| Verdict | Findings |
|---|---|
| Fixed | Majors 1–9 + 11 · Minors 13, 14, 15, 17, 19–37 |
| Challenged | 12 (a lenient `EndoJson` read + `SetActs` would erase data silently) · 16 (the private exception is caught in the same method) · 18 (only `EndoJson.Serialize` writes the column, always non-null lists) |
| Deferred to the merge with main | 10 (regenerate the migration Designer on main's model) · scenarios.md totals |
| Skipped | 38–41 (suggestions; 40 was wrong — `Cast<EndoCanal?>` is needed for CS8619) |

**e2e (finding 11):** `e2e/specs/endo-canal-record.spec.ts` — FICHE-45 (typed LT + Ca(OH)₂ + non terminé → server → reopen), FICHE-46 (notes-only re-save keeps endo byte-identical), FICHE-47/48 (seeded séance, obturation → Bouché → « Traitement de canal »), FICHE-49 (open canals: no condition, dashed ring + dashed canals). 4/4 passed against the worktree stack (:3093/:5093), 2.6 min.
