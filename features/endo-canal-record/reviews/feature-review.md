# Feature Review: endo-canal-record

**Status:** INCOMPLETE
**Challenged:** No
**Date:** 2026-12-16
**Parent Branch:** main
**Merge Base:** d900b8c4 (origin/main is now 7 commits ahead: #147, #148, #149)
**Files Reviewed:** 44 changed files (+3358 lines, −22 lines)

**Review method:** working-tree review — everything is uncommitted, so new files were folded in with `git add -N`,
diffed against `HEAD`, then the index restored. Excluded: the migration `.Designer.cs`, `ApplicationDbContextModelSnapshot.cs`
(both read directly by the breaking-changes agent) and `features/**`. Diff split into backend (16 files) · tests (8) · web (20).

**Agent set (6):** code quality · error handling (adapted from ROP to MediatR + `Result<T>`) · business logic ·
breaking changes (told to read outside the diff and to merge-simulate against origin/main) · frontend logic ·
device & UX (required: 20 rendering files). Findings flagged by several agents are merged and keep the higher severity.

## Findings

### Finding 1
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 281
- **Anchor:** `effectiveEndoBlocks` / `seededState` (via `endoToSave`, patient-record-modal.tsx:2109)
- **Comment:** Raised by 3 agents (business logic, frontend logic, breaking changes). The default canal state only follows `act.isUnfinished`, and `act-card.tsx:580` hides « À continuer » on a card carried by a devis, so that flag is always false there. On séance 1 of a 2-séance « Retraitement endodontique », every seeded canal is therefore saved **« Bouché »**, even if nobody opened the section. The server withholds the chart state correctly through `ToothChartingRules`. The client does not: `toothEndoHistory` reads « bouché », and the tooltip, the panel (« Bouché le … », « Radio de contrôle à 6 mois ») and `endodontie.csv` all claim the treatment is finished while the devis says it is running. This is the documented « chart asserted it from the FIRST séance » trap, reborn on the client. Fix: seed and follow with `unfinished = act.isUnfinished || (carried by a plan step that is not the last)`. The modal already knows the step through `PlanItemOption.steps`.

### Finding 2
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/components/record/endo/endo-canal-row.tsx
- **Line:** 70
- **Anchor:** `DraftNumber` onChange → `onCommit(parse(text))`
- **Comment:** Raised by 3 agents (business logic, frontend logic, device & UX). Unreadable text (« 20,5 mm », « 2O,5 », « 4% ») commits `null`. The field turns red with no words, the save is not refused, and the measurement is gone on reopen. A seeded LT is erased the same way. The docstring says « flagged, never dropped ». The price field already solves this: the raw text stays on the act and `hasInvalidPrice` blocks the save through `refuseSave`. Do the same: keep a client-only « unreadable » marker, refuse the save with a sentence naming the field (« Longueur de travail illisible — canal MV, dent 36 »), keep the last committed value, and let `parseMm` accept a trailing « mm ».

### Finding 3
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 310
- **Anchor:** `endoToSave` (called from patient-record-modal.tsx:2109)
- **Comment:** Raised by 3 agents (frontend logic, business logic, breaking changes). While `dentalRecordsApi.list` is in flight, or after it fails, `endoSeedContext.records` is `null`. `latestEndoSeed` treats that as `[]`, `seededBlock` falls back to the tooth-type defaults (no LT, Bouché), and the save stores them. Séance 2 then hides séance 1's LTs from the tooltip and panel, because history reads the newest row, and séance 3 seeds from the blank séance 2. The UI handles this state (FICHE-52 « n'ont pas pu être lues »); the save does not. This is « a failed read rendering as empty data » on the write side. Fix: while `records == null`, a card that would seed must either refuse the save with a named reason and « Réessayer », or send nothing for its seeded teeth.

### Finding 4
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 139
- **Anchor:** `toothEndoHistory` (status) + `canalsAreClosed` (line 59)
- **Comment:** Raised by 2 agents (frontend logic, business logic). The status comes only from acts that carry `endo`, so nothing can end « en cours ». An extraction (« Extrait / Absent ») or an implant charted later keeps the dashed canals, the dashed ring and « Ca(OH)₂ depuis le … » forever, and so does a tooth whose canals are all « Non accessible ». The rule also differs from `EndoCharting.ChartsCanalTreatment`. When the latest endo act has a séance but no canals for that tooth, the client reaches back to an older séance's « En cours » while the server charts the solid state, so both glyphs show at once. It also ignores `resultingCondition` and reads only the last of two acts. Fix in `lib/endo`, which N62/N65 make the one owner: close the history when a later fiche charts `ExtraitAbsent`/`Implant`, and mirror the server rule (no reach-back when the latest act is not unfinished).

### Finding 5
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/components/record/endo/endo-canal-row.tsx
- **Line:** 109
- **Anchor:** `EndoCanalRow` name input (server side: `EndoTooth.Normalize`, EndoRecord.cs:60)
- **Comment:** Raised by 2 agents (frontend logic, business logic). Only an empty name is flagged. Two canals whose names differ only by case are accepted on screen, but `Normalize` keeps the first and drops the second, LT included, with no error. Repro: on 36, add a canal, type « mv », LT 19,5, save, reopen, and the row is gone. `endo-tooth-block.tsx:54` already builds `taken` for the suggestion chips. Fix: mark the duplicate `aria-invalid` with « nom déjà utilisé pour cette dent », and refuse the save while one exists.

### Finding 6
- **Severity:** Major
- **Category:** Breaking Change
- **File:** api/ClinicManagement.Domain/Services/EndoCharting.cs
- **Line:** 15
- **Anchor:** `EndoCharting.ChartsCanalTreatment` (DEV-1 fallback `return !actIsUnfinished`)
- **Comment:** Existing rows chart differently, which contradicts progress.md's « Impact: none on existing data ». Before this branch, an old act with `ResultingCondition = TraitementDeCanal` and `IsUnfinished = true` charted « Traitement de canal ». All legacy rows have `Endo = null`, so they now take `!actIsUnfinished` and the state is withheld on every re-draw: an ordinary re-save, and `ToothChartingSync` after Mark done, Unmark or Stop. The « à traiter » diagnosis the first save deleted is not restored, so after a typo fix the tooth shows nothing at all. Exposure starts with « non terminé » (2026-09-11). Dev DB: 0 rows. Prod: not measured (`SELECT count(*) FROM "DentalRecordActs" WHERE "ResultingCondition"=4 AND "IsUnfinished";`). Fix: `if (endo is null) return true;` so legacy rows chart as before. New endo cards always carry a seeded record.

### Finding 7
- **Severity:** Major
- **Category:** Breaking Change
- **File:** web/scripts/check-responsive.mjs
- **Line:** 4845
- **Anchor:** checks `endo-fold-has-one-owner` (N62) / `endo-passes-through-whole` (N63)
- **Comment:** origin/main (#148, #149) already uses N62 (`role-labels-have-one-owner`) and N63 (`patient-pickers-search-the-server`). Both sides insert at the same spot, so a 3-way merge gives 2 conflict hunks. Keeping both sides leaves two N62s and two N63s, and every doc citing them becomes ambiguous. Fix: renumber the endo checks to N64/N65, and update the citations in `web/components/CLAUDE.md` (row `record/endo/*`), `features/endo-canal-record/progress.md` and `features/e2e-hot-paths/scenarios.md` FICHE-45's « Defends » cell.

### Finding 8
- **Severity:** Major
- **Category:** Code Quality
- **File:** api/ClinicManagement.Domain/Entities/DentalRecordAct.cs
- **Line:** 187
- **Anchor:** `DentalRecordAct.ToInput`
- **Comment:** `ToInput()` re-lists all 13 positional arguments of `DentalRecordActInput`, and `ToothChartingSync` now depends on it. A 14th optional field would compile and be silently dropped on every re-draw. This is the repo's own trap: a positional copy of `DentalRecordActInput`, cf. `TreatmentPlanItemStepInput`'s fourth argument. Fix: add a derived guard that reflects over `DentalRecordActInput`'s properties and asserts that `ToInput()` round-trips each one (a test that builds an act with every field set, then compares).

### Finding 9
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/components/odontogram-endo-panel.tsx
- **Line:** 89
- **Anchor:** `OdontogramEndoPanel` « Planifier »
- **Comment:** At every width, inside the « Dent NN » sheet or dialog. « Planifier » is a plain Next `<Link>` inside a dialog whose `useDirtyGuard` only catches `onOpenChange` and back. A diagnosis note typed in the same sheet is lost on navigation with no prompt, which breaks frontend-web.md § 5 « confirms before discarding, on every channel ». Fix: make it a button that closes through `guard.onOpenChange(false)` and calls `router.push` only once the dialog has closed.

### Finding 10
- **Severity:** Minor
- **Category:** Breaking Change
- **File:** api/ClinicManagement.Infrastructure/Migrations/20261215202650_AddDentalRecordActEndo.Designer.cs
- **Line:** 1
- **Anchor:** `AddDentalRecordActEndo.BuildTargetModel`
- **Comment:** The snapshot itself merges cleanly with main once line endings are normalised. The Designer is the problem: it lacks main's `SubscriptionPeriod.IncludesReminders` / `RemindersStartedAtUtc`, yet it sorts after main's `20261215200307` and becomes the last migration. EF 8 `Migrate()` doesn't care, but a later `migrations remove` would rebuild the snapshot without main's columns, and the next `add` would re-scaffold them. Fix: after rebasing on main, restore main's snapshot, delete both endo migration files, re-run `migrations add AddDentalRecordActEndo`, and check `Up()` for a stray `xmin`. The dev DB has no `Endo` column yet.

### Finding 11
- **Severity:** Minor
- **Category:** Breaking Change
- **File:** features/e2e-hot-paths/scenarios.md
- **Line:** 849
- **Anchor:** coverage totals table
- **Comment:** Main adds `| HP-23 RDV de pose | 6 | 0 |` and sets the totals to 299/143; this branch sets 304/147. The correct merge keeps the HP-23 row with **Total 310 / 147**. Separately, `check-coverage.mjs --report` now lists FICHE-45, 46, 48 and 49 as tier-0 rows with no test, taking the backlog from 64 to 68.

### Finding 12
- **Severity:** Minor
- **Category:** Error Handling
- **File:** api/ClinicManagement.Infrastructure/Persistence/EndoJson.cs
- **Line:** 20
- **Anchor:** `EndoJson.Deserialize` (EF value converter)
- **Comment:** Raised by 2 agents (error handling, breaking changes). An unknown enum name, from a rollback after a later build appended a member, or bad JSON throws during EF materialisation. That breaks every read of that patient's fiches: `GetDentalRecordsQuery`, `ToothChartingSync`, the dossier export, the archive, backups and the fiche save. Fix: read leniently. Map an unknown name to null for the nullable fields and to `EnCours` for `State`, log it, and never fail the row.

### Finding 13
- **Severity:** Minor
- **Category:** Error Handling
- **File:** api/ClinicManagement.Application/Features/Patients/EndoMapping.cs
- **Line:** 48
- **Anchor:** `EndoMapping.ToDomain`
- **Comment:** « Valeur inconnue : X. » names neither the field nor the tooth, and echoes the raw value untrimmed. Name the field and the tooth the way the range refusals already do.

### Finding 14
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Domain/ValueObjects/EndoRecord.cs
- **Line:** 8
- **Anchor:** `EndoRecord` `Max*` constants
- **Comment:** The limits live on `EndoRecord` while `EndoRules` claims to be their one owner. Move them to `EndoRules`.

### Finding 15
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Patients/EndoMapping.cs
- **Line:** 89
- **Anchor:** `EndoMapping.Label`
- **Comment:** A second French label set with no guard. It already differs from `endo-vocabulary.ts` on 4 words (Pulpe normale/Normale, Nécrose pulpaire/Nécrose, Apex normal/Normal, Condensation verticale à chaud/Verticale à chaud), so the CSV and the screen name the same value differently. Align the labels and extend `EndoVocabularyMirrorTests` to compare labels, not just keys.

### Finding 16
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Patients/EndoMapping.cs
- **Line:** 134
- **Anchor:** `EndoMapping.Parse` / `UnknownEndoValueException`
- **Comment:** An expected refusal travels as an exception. Use a `TryParse` that returns the refusal, matching the repo's `Result.Failure` idiom.

### Finding 17
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Infrastructure/Services/PatientDossierPackager.cs
- **Line:** 299
- **Anchor:** `PatientDossierPackager.Endodontics`
- **Comment:** LT is formatted by hand with a local fr culture, bypassing `CsvCell`. Add `CsvCell.Decimal` (or `Millimetres`) so the formatting has one owner.

### Finding 18
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Domain/ValueObjects/EndoRecord.cs
- **Line:** 17
- **Anchor:** `EndoRecord.Normalize`
- **Comment:** Null lists are guarded on write but not on read, so a stored row with a missing list reaches code that assumes non-null. Normalize missing lists to empty in `EndoJson.Deserialize`.

### Finding 19
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Infrastructure/Persistence/EndoJson.cs
- **Line:** 11
- **Anchor:** `EndoJson.Options`
- **Comment:** `JsonSerializerOptions` is public and mutable, so any caller can change how every row is read. Make it private.

### Finding 20
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.UnitTests/Domain/EndoChartingTests.cs
- **Line:** 82
- **Anchor:** `A_Tooth_The_Record_Does_Not_Name_Falls_Back_To_The_Tick`
- **Comment:** Only the not-ticked branch is asserted. Make it a Theory over both tick values.

### Finding 21
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 256
- **Anchor:** `newCanal`
- **Comment:** Raised by 2 agents (business logic, frontend logic). On incisors and canines, « Ajouter un canal » pre-fills the reference (« Bord incisif », « Pointe canine »), so a row added by mistake is never « wholly blank ». The save is then refused with « Nom de canal vide (dent 31) », while on a molar the same empty row is silently dropped. Fix: set the default reference only once a name is typed, or drop rows that are blank apart from the reference before sending.

### Finding 22
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 327
- **Anchor:** `followUnfinished`
- **Comment:** Toggling « à continuer » rewrites every canal's state, overwriting choices the dentist made per canal (e.g. one canal Bouché, one Non accessible). Fix: only move canals still at the value the previous toggle set.

### Finding 23
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 210
- **Anchor:** `latestEndoSeed`
- **Comment:** Seeds from the newest endo block whatever its state. So a retreatment inherits the finished 2024 treatment's LTs, and a diagnosis-only block with zero canals seeds zero canals. Fix: seed only from an unfinished treatment, and fall back to tooth-type defaults when the source has no canals.

### Finding 24
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Infrastructure/Services/PatientDossierPackager.cs
- **Line:** 284
- **Anchor:** `PatientDossierPackager.Endodontics`
- **Comment:** `endodontie.csv` leaves out the incidents, the intracanal medication, the sensitivity tests and the sealer. An act that has séance data but no tooth block prints nothing at all. Fix: add the columns and emit a séance-only line.

### Finding 25
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-tooth-block.tsx
- **Line:** 153
- **Anchor:** `EndoToothBlock` canal rows `key={index}`
- **Comment:** Raised by 2 agents (frontend logic, device & UX). This happens at every width. `DraftNumber` keeps an unreadable draft after blur, so removing an earlier canal moves that red text onto the next canal's LT or cône, and a correction then writes to the wrong canal. Fix: give each canal a stable client key that is never sent (set in `newCanal`, `seededBlock` and `actFromDto`).

### Finding 26
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/components/patient-record-modal.tsx
- **Line:** 531
- **Anchor:** `useDirtyGuard(open, onOpenChange)`
- **Comment:** The guard only listens for `input`/`change` events. Every `EndoChip` is a `<button>`, and the Radix Selects fire no `change`, so a dentist who only tapped chips or picked diagnoses loses it all on Esc, ✕ or back, with no prompt. Fix: pass `alsoDirty`, derived from the acts differing from their opened copy (`canonicalAct` already exists).

### Finding 27
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/components/record/endo/endo-session-chips.tsx
- **Line:** 70
- **Anchor:** `EndoSessionChips` ciment field
- **Comment:** Turning the obturation off hides the ciment field but keeps `sealer`, so « AH Plus » is saved with no obturation and shown nowhere. Fix: clear `sealer` in the same patch whenever `obturation` becomes null.

### Finding 28
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/components/patient-record-modal.tsx
- **Line:** 645
- **Anchor:** endo records effect / `endoContext`
- **Comment:** With no `patientId` (the guide's `ExampleFicheHost`), the effect returns early, so `endoContext` stays undefined and the Endodontie section never renders in the example fiche, even after picking « Traitement de canal ». Fix: with no patient, treat the records as `[]`.

### Finding 29
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/components/odontogram-endo-panel.tsx
- **Line:** 78
- **Anchor:** `OdontogramEndoPanel` séances list key
- **Comment:** The key `${recordId}-${procedureName}` is not unique when one fiche holds two acts of the same name on the tooth (allowed, only flagged `duplicate`), so React may reuse or drop a row. Fix: add the act index.

### Finding 30
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-canal-row.tsx
- **Line:** 127
- **Anchor:** `EndoCanalRow` remove button
- **Comment:** In the table form (section ≥ `@xl`, about 768 px and up, including a tablet with a keyboard), the X is drawn last with `@xl:order-last` but comes third in the DOM. So Tab goes from LT to « Retirer le canal MV, dent 36 », and Tab then Enter deletes the canal being filled in. Fix: put the X last in the DOM and rebalance the card-form columns.

### Finding 31
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-canal-row.tsx
- **Line:** 14
- **Anchor:** `ROW_GRID`
- **Comment:** At every table width (820/1180/1440/1536), État shows « Non accessi… ». The row container query trips from about 670 px, so between about 670 and 710 px (landscape phone, Split View) Référence reads « Cuspide » for MV, ML and DV alike: the reference the LT is measured from. Fix: switch to the table at `@2xl` and widen État to `8rem`.

### Finding 32
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-tooth-block.tsx
- **Line:** 90
- **Anchor:** `EndoToothBlock` pulp / apical Select
- **Comment:** At 320 px, « Pulpite irréversible symptomatique » and « …asymptomatique » both show as « Pulpite irréversible … », and the apical pair truncates the same way: the word that separates two opposite diagnoses is the part cut off. Fix: let these two triggers wrap (`h-auto min-h-9 py-1.5 *:data-[slot=select-value]:whitespace-normal`), lines 90 and 112.

### Finding 33
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-tooth-block.tsx
- **Line:** 82
- **Anchor:** `EndoToothBlock` Labels / `EndoSessionChips` group (endo-session-chips.tsx:35)
- **Comment:** With a screen reader, « Nerf (pulpe) » and « Bout de la racine » don't name the tooth, so an act on 36 and 37 announces identical comboboxes. The séance group has no act name either. Fix: add an sr-only « , dent {tooth} », and name the group « Séance d'endodontie — {procedureName} ».

### Finding 34
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-tooth-block.tsx
- **Line:** 180
- **Anchor:** `EndoToothBlock` « + MV2 » / « + DL »
- **Comment:** `EndoChip` always sets `aria-pressed`, so the add-canal action is announced as a toggle that never turns on. Fix: make `on` optional and leave out `aria-pressed` when it isn't given, or use an outline `Button`.

### Finding 35
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/patient-record-modal.tsx
- **Line:** 667
- **Anchor:** `PatientRecordModal` `endoContext`
- **Comment:** There is no loading state. While the fiches are read, the section isn't drawn; it then appears late and pushes « Détails / Changer d'acte » under a finger about to tap. On a reopened fiche, stored canals wait for a read they don't need. Fix: render the frame with `role="status"` « Lecture des séances précédentes… », and show stored blocks immediately.

### Finding 36
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/odontogram.tsx
- **Line:** 865
- **Anchor:** `Odontogram` legend
- **Comment:** On a patient whose only open work is a canal treatment with no devis (common), the dashed ring is drawn, but its legend row shows only when `treatments.size > 0`, so nothing on a tablet explains it. Fix: show the row when `treatments.size > 0 || anyEndoInProgress`, and compute that once (it is already inline at line 839).

### Finding 37
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-section.tsx
- **Line:** 71
- **Anchor:** `EndoSection` « Retirer »
- **Comment:** One tap on a ghost « Retirer » wipes the act's whole endo record (diagnoses, tests, canals with LT, séance chips), with no confirm and no undo, and the next save makes it permanent. Fix: keep the previous `endo` and offer the app's 5 s « Annuler » toast (« Endodontie retirée de {acte} »).

### Finding 38
- **Severity:** Suggestion
- **Category:** Error Handling
- **File:** api/ClinicManagement.Domain/ValueObjects/EndoRecord.cs
- **Line:** 60
- **Anchor:** `EndoTooth.Normalize`
- **Comment:** The dedupe is O(n²) and runs before the 6-canal cap. Cap the raw count in `ToDomain` first.

### Finding 39
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Patients/DentalRecordActParser.cs
- **Line:** 79
- **Anchor:** `DentalRecordActParser.Parse`
- **Comment:** The `Normalize` + `FirstRefusal` pair is called in two places. One `EndoRules.Prepare` entry point would keep them in step.

### Finding 40
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** api/ClinicManagement.Infrastructure/Services/PatientDossierPackager.cs
- **Line:** 286
- **Anchor:** `PatientDossierPackager.Endodontics`
- **Comment:** `Cast<Domain.ValueObjects.EndoCanal?>` is unneeded.

### Finding 41
- **Severity:** Suggestion
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-chip.tsx
- **Line:** 14
- **Anchor:** `EndoChip`
- **Comment:** This is the third on/off chip, after `ui/list-toolbar.tsx`'s `FilterChip` and the private one in `feedback/feedback-dialog.tsx:430`, and it is the only copy with correct row sizing on touch (`coarse:min-h-11`, not an overlay). Move it to `ui/toggle-chip.tsx`, with `pressed` optional (see Finding 34).

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 0 |
| Major | 9 |
| Minor | 28 |
| Suggestion | 4 |
| **Total** | 41 |
