# Feature Review: endo-canal-record (round 2)

**Status:** INCOMPLETE
**Challenged:** No
**Date:** 2026-12-16
**Parent Branch:** main
**Merge Base:** 194e91c5
**PR tip:** 949e7bb0 (`origin/feature/endo-canal-record`, PR #152)
**Files Reviewed:** 47 code files (+4042 / −27) of 82 changed files (+12892 / −32)
**Excluded:** `features/**` (docs, QA shots, plans), migration `*.Designer.cs` + `*ModelSnapshot.cs` (read directly by the breaking-changes agent instead), `*.png`
**Review method:** 6 agents in parallel — code quality · error handling (adapted to `Result<T>`, no ROP in this repo) · business logic · breaking changes · device & UX · frontend logic. Run against a detached worktree at 949e7bb0, so the review did not touch the live test stack.
**Round 1:** `feature-review-round-1.md` (41 findings). Its challenged items (12, 16, 18) and skipped items (38–41) were not raised again.
**Base drift:** `origin/main` (e417842a) is 2 commits ahead of the merge — #151, console only (`console/**` + one notes file). No overlap with this PR, no migrations.

**Checked and clean (breaking changes):** the migration Designer matches the snapshot from line 20 · every `DentalRecordActInput` copy uses `with` or `ToInput()` · the archive writes `Endo` as a plain column and the PC de secours relay copies it as SQL text · N36 covers `endo` both ways · the merge with main lost nothing.

## Findings

### Finding 1
- **Severity:** Major
- **Category:** Frontend Logic / Device & UX
- **File:** web/components/odontogram.tsx
- **Line:** 994
- **Anchor:** `ToothCell` — the `useDirtyGuard` close callback
- **Comment:** « Planifier » calls `router.push(href)` inside the guard's close callback. The guard's cleanup then runs `history.back()`, and Next drops the push: the sheet closes and the dentist stays on the patient page. The round-1 #9 fix moved the push here but never re-tested it — `qa/walk.mjs:363` still clicks a link and the e2e spec has no row for it. Fix: `if (href) afterDialogGuardReleased(() => router.push(href))` (the helper is `use-dirty-guard.ts:186`, already used by `saisie-libre-sheet.tsx:194`), then re-run QA A10.

### Finding 2
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 339
- **Anchor:** `effectiveEndoBlocks` / `endoToSave` (server side: `EndoCharting.ChartsCanalTreatment`, `EndoCharting.cs:12`)
- **Comment:** A new endo act can be saved with `endo: null`, and the server reads null as a legacy row and charts « Traitement de canal » — even when the act is ticked « à continuer ». `ClearDiagnosesForTreatedTeethAsync` then deletes the tooth's « à traiter » too. Two paths reach it: (a) the patient's history read is still loading or failed (`ctx.records == null`, so nothing is seeded); (b) on a reopened fiche, « Changer d'acte » turns an act into an endo act and `applyProcedure` keeps `endoSeeds: false`. Fix: refuse the save of a seeding endo card while the read is unresolved, with a remedy (« Renseigner sans l'historique » / « Réessayer »); set `endoSeeds: true` when `applyProcedure` turns an act into endo.

### Finding 3
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/components/patient-record-modal.tsx
- **Line:** 1438
- **Anchor:** `carriedActContinues`
- **Comment:** « Does this carried act continue? » is decided once per fiche from the lead `billedPlanItem`, not per card. `markCarriedOnPlan` sets `billedOnPlan` on every other devis act, so a one-séance endo beside a 3-step couronne seeds its canals « En cours » for good, and a 2-step retraitement beside a 1-step lead seeds « Bouché » while the server withholds the chart. The « À continuer » box is hidden on `billedOnPlan` cards, so the dentist cannot correct it. Fix: decide per card, from that card's own plan item and its steps.

### Finding 4
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-section.tsx
- **Line:** 64
- **Anchor:** `EndoSection.remove`
- **Comment:** The « Annuler » action on the toast after « Retirer » (round-1 #37 fix) cannot be pressed while the fiche is open. The Radix modal sets `pointer-events: none` on `body`, sonner's toaster has no `pointer-events: auto` (`globals.css:1035`), and it is not in `ui/floating-notice.ts` `FLOATING_OVER_DIALOGS`. A tap lands on the overlay (opens the discard confirm) or, on a tablet, on « Enregistrer la séance » below it. Fix: drop the toast; show an inline « Endodontie retirée · Rétablir » line in the section until the save.

### Finding 5
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/components/patient-record-modal.tsx
- **Line:** 2062
- **Anchor:** `handleSave` → `refuseSave`
- **Comment:** An endo refusal scrolls the acts pile to `block: "center"`, but the sentence sits at the foot of a tall endo card. At 320 / 390 px and at 1536 × 730 it is off screen, so the dentist sees the save do nothing. Fix: scroll to and focus the first `[aria-invalid="true"]` field in that card, and show the sentence inside the endo section.

### Finding 6
- **Severity:** Minor
- **Category:** Breaking Change
- **File:** api/ClinicManagement.Application/DTOs/DentalRecordDto.cs
- **Line:** 378
- **Anchor:** `DentalActInput.Endo`
- **Comment:** A web bundle older than this deploy (a tab left open across it, or the image-swap window) posts acts with no `endo` key, and `SetActs` replaces the whole list — so the next ordinary re-save erases the endo record. Narrow window, and the same class already exists for `isUnfinished` and the bridge lists. Fix: a web build stamp checked on fiche writes (426 « rechargez la page »). Likely a follow-up rather than this PR.

### Finding 7
- **Severity:** Minor
- **Category:** Code Quality / Frontend Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 395
- **Anchor:** `endoSaveRefusal` (+ `endo-tooth-block.tsx:29` `MAX_CANALS`, `endo-canal-row.tsx:120/143`, `endo-session-chips.tsx:80`)
- **Comment:** The client limits are hand-copied and incomplete. `MAX_CANALS` and the `maxLength` 6 / 40 / 60 are literals with no link to `EndoRules`. `endoSaveRefusal` checks only unreadable numbers and duplicate names — not LT 5–40, ISO 6–140, conicité 2–12, or a missing name — so those come back as a server toast that disappears. Rounding is `Math.round(x*10)/10` vs the server's `AwayFromZero`. Fix: one exported `ENDO_LIMITS`, asserted against `EndoRules` by `EndoVocabularyMirrorTests`, and refuse all of them before the save.

### Finding 8
- **Severity:** Minor
- **Category:** Business Logic / Code Quality
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 56
- **Anchor:** `isClosed` / `toothSeances` (line 118)
- **Comment:** The charting rule lives in C# (`EndoCharting`) and TS with no shared corpus, and they already disagree: the client skips `endo == null` acts, which the server charts as finished. Result: a dashed « en cours » ring and « En cours » text over a solid canal glyph, and stale re-seeding from an older séance. Fix: count a later null-endo `TraitementDeCanal` act as deciding; add a shared corpus JSON read by `EndoChartingTests` and by a `check:responsive` check.

### Finding 9
- **Severity:** Minor
- **Category:** Code Quality
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 442
- **Anchor:** `canonicalEndo`
- **Comment:** Lists the endo fields by hand, so a field added later is ignored by the 409 « Recharger » merge and the dirty check. Build it generically, like `prescriptionSnapshot`.

### Finding 10
- **Severity:** Minor
- **Category:** Code Quality
- **File:** web/lib/api/types.ts
- **Line:** 1361
- **Anchor:** `EndoCanalDto`
- **Comment:** The wire type carries screen-only `clientKey` and `unreadable`. Move them to an `EndoCanalDraft` type in `lib/endo/` so the DTO stays the wire shape.

### Finding 11
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Domain/ValueObjects/EndoRecord.cs
- **Line:** 6
- **Anchor:** `EndoRecord` / `EndoTooth` / `EndoSession`
- **Comment:** Records with list members compare by reference, so the EF value comparer has to serialize on every compare and hash, and the Domain test imports Infrastructure to get equality. Give the records value equality (override `Equals`/`GetHashCode` over the lists).

### Finding 12
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Infrastructure/Services/PatientDossierPackager.cs
- **Line:** 292
- **Anchor:** `PatientDossierPackager.Endodontics`
- **Comment:** Invents `EndoTooth(0, …)` as a placeholder for session-only rows; ~55 lines, 4 nested loops and a 23-argument `Row`. Split into a row iterator that yields typed rows.

### Finding 13
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.UnitTests/Domain/EndoRoundTripTests.cs
- **Line:** 138
- **Anchor:** `ToInput_Carries_The_Endo_Record`
- **Comment:** Redundant with `DentalRecordActToInputTests`, and the `with`-expression test at line 144 cannot fail. Delete both.

### Finding 14
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/components/odontogram-endo-panel.tsx
- **Line:** 46
- **Anchor:** control line (`CONTROL_AFTER_MONTHS`, line 20 / label line 88)
- **Comment:** « Radio de contrôle à 6 mois » always shows `closedOn` + 6 months, even years later, and the 12-month control is never offered. The label hard-codes « 6 » next to the constant. Fix: once past, say « à faire depuis … » or move on to the 12-month control; interpolate the constant into the label.

### Finding 15
- **Severity:** Minor
- **Category:** Error Handling
- **File:** api/ClinicManagement.Infrastructure/Persistence/EndoJson.cs
- **Line:** 20
- **Anchor:** `EndoJson.Deserialize`
- **Comment:** The strict read (kept on purpose, round-1 #12) means one unreadable `Endo` row breaks clinic-wide reads: `DentalRecordRepository.GetWithUnfinishedActsAsync` (« Suites à planifier » for the whole clinic), every nightly recovery point (« Échec inattendu … (JsonException) ») and `RestoreTableAsync`. The error names no row (`EnableDetailedErrors` is off). Fix: the worklist projects only the columns it reads; add a `verify-schema` check that lists the failing act ids.

### Finding 16
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-canal-row.tsx
- **Line:** 15
- **Anchor:** `ROW_GRID`
- **Comment:** The `@2xl` hinge (672 px) is 12 px under the section width in the 780 px fiche. A Windows layout scrollbar takes ~15 px, so every Windows desktop gets the phone cards instead of the table. Use about `@[39rem]`.

### Finding 17
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-section.tsx
- **Line:** 118
- **Anchor:** `LoadFailureNotice` (+ `patient-record-modal.tsx:1445` `retry`)
- **Comment:** The inline « Réessayer » is ~16 px tall with no coarse sizing, and `retry` never resets `endoRecordsFailed`, so nothing shows while the re-read runs. Reset the flag on retry and use the banner variant or `coarse:min-h-11`.

### Finding 18
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/endo/endo-canal-row.tsx
- **Line:** 205
- **Anchor:** canal ✕ button
- **Comment:** In the table form on a tablet, the ✕ sits 6 px from the État chevron; one stray tap deletes the canal with no undo. Add an inline « Canal MV retiré · Rétablir » line.

### Finding 19
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/odontogram.tsx
- **Line:** 1450
- **Anchor:** tooth sheet description
- **Comment:** « Dent NN » says « Aucun état enregistré » right above an « Endodontie · En cours » block. Mention the endo in the description.

### Finding 20
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 254
- **Anchor:** `seededState`
- **Comment:** When séance 2 is ticked « à continuer », canals already « Bouché » at séance 1 are reset to « En cours ». Carry `Bouche` forward the way `NonAccessible` is.

### Finding 21
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 171
- **Anchor:** `toothEndoHistory`
- **Comment:** The fold (lines 171/176) does not stop at an earlier closed treatment, so a retraitement shows the old Ca(OH)₂ date and the old diagnoses. Restrict to rows after the last closed séance.

### Finding 22
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 143
- **Anchor:** `toothRemovedAfter`
- **Comment:** Misses an extraction on the same fiche (failed endo then extraction) and an extraction marked directly on the odontogramme, so a missing tooth still gets an endo panel and seeds. Check later acts on the same fiche and the tooth's latest charted state.

### Finding 23
- **Severity:** Minor
- **Category:** Frontend Logic
- **File:** web/lib/endo/mm.ts
- **Line:** 14
- **Anchor:** `parseWhole`
- **Comment:** Rejects the ways a dentist writes a conicité: « .04 », « 0,06 », « 4 % ». Accept and normalise them to the whole number.

### Finding 24
- **Severity:** Minor
- **Category:** Frontend Logic
- **File:** web/components/patient-record-modal.tsx
- **Line:** 1987
- **Anchor:** `adoptSaved`
- **Comment:** After a stay-open save the card keeps `endo: null` with `endoSeeds: true`, so a later 409 merge flags « Actes » as changed when nothing was. Write the saved endo back onto the card and set `endoSeeds: false`.

### Finding 25
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Services/ToothChartingSync.cs
- **Line:** 86
- **Anchor:** `ToothChartingSync.ApplyAsync` (via `MarkTreatmentPlanItemDoneCommand`)
- **Comment:** A devis « Retraitement » marked « Réalisé » without an obturation fiche keeps the dashed ring forever; before this PR it charted. Refuse with a named reason, or close the canals on that path; update both docstrings.

### Finding 26
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** api/ClinicManagement.Domain/ValueObjects/EndoRecord.cs
- **Line:** 55
- **Anchor:** `EndoTooth.Normalize`
- **Comment:** Silently drops a duplicate canal while the client refuses it. Move the check to `EndoRules.FirstRefusal` so the server refuses too.

### Finding 27
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Mapping/EndoMapping.cs
- **Line:** 35
- **Anchor:** unnamed-canal label
- **Comment:** An unnamed canal renders with a double space. Use « sans nom ».

### Finding 28
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** web/components/patient-record-modal.tsx
- **Line:** 637
- **Anchor:** endo records read
- **Comment:** Extract `usePatientEndoRecords` from the 3,702-line modal, and reset `endoEdited` beside the dirty guard.

### Finding 29
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 333
- **Anchor:** `isEndo`
- **Comment:** Recomputed at 4 call sites, and `EndoSection` passes a literal `true`. Compute once per card and pass it down.

### Finding 30
- **Severity:** Suggestion
- **Category:** Business Logic
- **File:** web/lib/endo/default-canals.ts
- **Line:** 9
- **Anchor:** default canals
- **Comment:** Deciduous molars (x4 / x5) get one « Canal ». Map them like the permanent molars.

### Finding 31
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** web/scripts/check-responsive.mjs
- **Line:** 4858
- **Anchor:** N67
- **Comment:** The regex misses destructuring, `endo!.` and `["endo"]`. Widen it.

### Finding 32
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** web/lib/endo/tooth-endo.ts
- **Line:** 228
- **Anchor:** `latestEndoSeed`
- **Comment:** Sorts all records twice on every render. Memoise once per `records`.

### Finding 33
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** api/ClinicManagement.UnitTests/Domain/DentalRecordActToInputTests.cs
- **Line:** 41
- **Anchor:** `IsDefault`
- **Comment:** Blind to value-type fields (a `bool` or `int` left at its default passes). Use `Activator.CreateInstance` to get the default for value types.

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 0 |
| Major | 5 |
| Minor | 20 |
| Suggestion | 8 |
| **Total** | 33 |
