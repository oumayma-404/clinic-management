# Feature Review: patient-number

**Status:** COMPLETE
**Challenged:** Yes
**Date:** 2026-12-04
**Challenged Date:** 2026-12-04
**Parent Branch:** main
**Merge Base:** 73db679a486efb406363bc6b6184dc39d742eef4 (main has not moved since)
**Files Reviewed:** 18 code files (+~440 / −18), working tree (all uncommitted) assembled into one diff with `git add -N`.
Excluded: `20261204194522_AddPatientNumber.Designer.cs` and `ApplicationDbContextModelSnapshot.cs` (generated — snapshot read
separately), 5 `CLAUDE.md` doc edits, `features/**`.
**Review method:** 5 agents — Code Quality, Database (replaces ROP: no ROP in this repo), Business Logic, Breaking
Change, Device & UX. Agents read beyond the diff.

## Challenge Summary

| Metric | Count |
|--------|-------|
| Original findings | 22 |
| Confirmed | 11 |
| Confirmed (adjusted) | 11 |
| Dismissed (false positive) | 0 |
| Dismissed (pre-existing) | 0 |
| **Final findings** | 22 |

Most adjustments lower a Minor to a Suggestion: real, but no behaviour impact, or unmeasured and marginal.

## Findings

### Finding 1
- **Severity:** Major
- **Category:** Business Logic
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Repositories/PatientRepository.cs
- **Line:** 136
- **Anchor:** `PatientRepository.GetByClinicIdAsync` (sort switch after `ApplySearch`)
- **Comment:** A bare number also matches every phone containing those digits, and nothing ranks the exact match first.
  The patients list asks `sort: 'RecentlyAdded'` (`patients-table.tsx:221`) → `CreatedAt DESC`, and a low number is an
  old patient → it sorts last among its phone matches. « 24 » matches ~7 % of 8-digit phones: in a 1 000-patient
  cabinet N° 24 lands around page 3. The header search (`limit: 8`, name order, rows show no number) shows it by luck.
  Only « N° 24 » is precise, and nothing suggests it. Fix: when `Patient.NumberFromSearch(term)` is not null, order
  `p.Number == number` first, before both sort branches.

### Finding 2
- **Severity:** Major
- **Category:** Breaking Change
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicArchiveStore.cs
- **Line:** 289
- **Anchor:** `ClinicArchiveStore.RestoreTableAsync` — `CollidingIndex(uniqueKeys, row, clinicId)`
- **Comment:** `uniqueKeys` is derived from the model's unique indexes, so `(ClinicId, Number)` now joins the restore's
  collision check. After a hosted rollback (PITR / backup restore) the counter rolls back too, new patients re-take the
  lost patients' numbers, and restoring the latest archive / recovery point to recover them refuses each lost patient
  (« un enregistrement existe déjà sous un autre identifiant ») — then every child (fiches, notes, payments, RDV,
  documents) as « n'appartiennent pas à ce cabinet ». Before this PR Patients had no unique index and the same restore
  brought them all back. Fix: for `IX_Patients_ClinicId_Number` only, stage the row with `Number = 0` so the trigger
  renumbers it, and name the renumbered patients in a warning.
- **Challenge note:** The refusal is the existing deliberate design for invoice numbers (comment at line 292: a gapless
  legal sequence must never be renumbered). A patient number is not a legal sequence and is the parent of almost every
  row, so renumbering is the right answer here, as the PC de secours return already does.

### Finding 3
- **Severity:** Minor
- **Category:** Business Logic / Database
- **Verdict:** Confirmed (adjusted — was Major)
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicArchiveStore.cs
- **Line:** 228
- **Anchor:** `ClinicArchiveStore.RestoreTableAsync` (`foreach (var (id, row) in byId)`) + `ReadEntitiesTypedAsync` (line 374)
- **Comment:** Spec edge case « an archive made before this feature gets numbers on restore, oldest first » is not met.
  `StageInsert` leaves a missing `Number` at 0 (EF omits it, the trigger fills it), but the export reads patients with
  no `ORDER BY` and the restore stages them in file order (and EF's batching may reorder by key), so numbers follow
  heap/GUID order, not `CreatedAt`. Fix: after the Patients save, when the archive had no `Number`, re-hand the
  just-given numbers by `ROW_NUMBER() OVER (ORDER BY "CreatedAt", "Id")` (the constraint is deferrable), or insert
  number-less rows one by one in that order. Add a restore test on the order.
- **Challenge note:** Diverges from the spec, but only a restore from an archive made before the deploy reaches it, and
  numbers stay unique and valid — lowered to Minor.

### Finding 4
- **Severity:** Minor
- **Category:** Business Logic / Breaking Change
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicRelayRowStore.Handback.cs
- **Line:** 576
- **Anchor:** `ClinicRelayRowStore.RenumberTakenPatientNumbersAsync`
- **Comment:** AC-6 (« never given twice, not after a deletion ») can break on a PC de secours return: the renumber only
  looks for a LIVE patient holding the number. If the cloud created and deleted N° 1047 during the cut, or deleted its
  last patient before a PC was paired (the PC's counter then heals from MAX), the PC's own N° 1047 comes back as is.
  Fix: read the cloud's `PatientNumberCounters.LastNumber` before the upsert and also renumber every returned patient
  new to the cloud whose number is at or below it.

### Finding 5
- **Severity:** Minor
- **Category:** Breaking Change
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Migrations/20261204194522_AddPatientNumber.cs
- **Line:** 39
- **Anchor:** `AddPatientNumber.Up` — backfill `ROW_NUMBER() OVER (PARTITION BY "ClinicId" ORDER BY "CreatedAt", "Id")`
- **Comment:** Each PC de secours runs the backfill on its own copy, and raw SQL writes nothing to `ClinicChanges`. If
  the PC's copy differs from the cloud's at that moment, the PC gives some patients different numbers until the hourly
  digest (`RelayFeedDecisions.DigestDue`) repairs the table — a cut in that window shows the wrong N° and the PC's new
  patients start from the wrong MAX. Fix: force a Patients digest / re-seed right after a PC update (e.g. clear
  `LastDigestAtUtc` when the update settles).

### Finding 6
- **Severity:** Minor
- **Category:** Breaking Change
- **Verdict:** Confirmed
- **File:** .claude/skills/check-prod-integrity/references/known-volatile.md (main checkout, untracked — not in this branch)
- **Line:** 31
- **Anchor:** known-volatile table (`PushDeliveries` row)
- **Comment:** `prod-integrity.mjs` lists tables from `pg_class` (line 112), so it will see `PatientNumberCounters`,
  whose rows change on every new patient with no audit row. The first check after deploy reports « N new rows with NO
  audit trace » and every later one reports changed counters — a permanent false REVIEW. Fix: add a row —
  `PatientNumberCounters` | patient-number trigger | one counter per cabinet, unmapped, bumped on every new patient.
- **Challenge note:** The file lives in the main checkout, not in this feature's branch — fix it there.

### Finding 7
- **Severity:** Minor
- **Category:** Code Quality
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.UnitTests/Infrastructure/Persistence/PatientSearchQueryTranslationTests.cs
- **Line:** 57
- **Anchor:** `A_Name_Term_Still_Translates_With_The_Number_Branch_In_It`
- **Comment:** For « ben » the number is null and EF drops the branch, so the name promises something that is not in the
  SQL and `Contains("ILIKE")` can never fail. Fix: rename to `A_Name_Term_Adds_No_Number_Predicate` and assert
  `DoesNotContain("\"Number\"", where)` — or delete it (the « ben » case of `The_Number_Is_Never_Matched_As_Text` covers it).

### Finding 8
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed (adjusted — description)
- **File:** web/components/patients-table.tsx
- **Line:** 529
- **Anchor:** `PatientsTable` (table tree, `TABLE_ONLY_LG`)
- **Comment:** The table shows from `lg` (1024). At 1180 px on a coarse pointer (iPad landscape) with the rail open the
  table box is ≈ 828 px; Actions is 5 × 44 px nowrap and `break-words` does not shrink an email's min-content, so the
  new nowrap column (~50 px) may tip the table past its box and push « Supprimer » under the right fade. Fix: show the
  column from `xl:` and put the number in the Nom cell's second line below it — after measuring.
- **Challenge note:** Computed by the reviewer, never measured; QA looked at 820 and 1440 only. Measure 1024 and 1180
  with a coarse pointer first; drop the finding if the table fits.

### Finding 9
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/patients-table.tsx
- **Line:** 90
- **Anchor:** `PATIENT_COLUMN_WIDTHS` (loading skeleton)
- **Comment:** The skeleton still draws 6 columns starting with the wide « Nom » bar; the table now has 7 starting with
  a narrow N°. Every column jumps when data arrives — the shift the skeleton exists to prevent. Fix: add a narrow first
  width and rebalance.

### Finding 10
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicRelayRowStore.Handback.cs
- **Line:** 576
- **Anchor:** `ClinicRelayRowStore.RenumberTakenPatientNumbersAsync`
- **Comment:** Several colliding patients are renumbered by a volatile function inside an unordered `UPDATE`, so they
  get new numbers in heap order. The sibling `RenumberProvisionalAsync` orders with `row_number() OVER (… ORDER BY …)`
  (line 500). Fix: pick the colliding keys `ORDER BY "CreatedAt", "Id"` and assign in that order.
- **Challenge note:** Precedent verified. Numbers stay unique; only their order among patients of one cut is off.

### Finding 11
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicRelayRowStore.Handback.cs
- **Line:** 544
- **Anchor:** `ClinicRelayRowStore.ReturnKeptColumns`
- **Comment:** Every other per-table relay column rule is declared in `ClinicRelayScope` (`Redacted`, `WrappedSecrets`,
  `PerSideColumns`); this one is an inline `table.Name == nameof(Patient)` branch. Fix: declare `ReturnKept` in
  `ClinicRelayScope` beside the others and fold it in `ReturnKeptColumns`.
- **Challenge note:** The claimed consequence (the gap hash `RowHashesAsync` seeing a Number-only difference) is not a
  defect: such a row is sent, upserted with the cloud's number kept, and logged back, so the PC heals. Placement only.

### Finding 12
- **Severity:** Suggestion
- **Category:** Business Logic
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** web/components/dashboard-header.tsx
- **Line:** 102
- **Anchor:** `DashboardHeader` — search effect (`if (term.length < 2)`)
- **Comment:** The header search needs 2 characters, so « 7 » cannot find N° 7. Fix: let a 1-character all-digit term
  through (useful only with Finding 1).
- **Challenge note:** « N° 7 » already works, and only N° 1–9 are affected.

### Finding 13
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Domain/Entities/Patient.cs
- **Line:** 18
- **Anchor:** `Patient.NumberSearch`
- **Comment:** `(\d{1,9})` reads an 8-digit phone typed without spaces (« 98765432 ») as a number, against the test
  class's own doc (« a telephone must never turn into a number match »). Fix: cap at `\d{1,6}` and add `"98765432"` to
  the « no number » theory.
- **Challenge note:** No behaviour impact (OR'd, and no cabinet reaches that number) — the rule and its doc disagree.

### Finding 14
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Domain/Entities/Patient.cs
- **Line:** 17
- **Anchor:** `Patient.NumberFromSearch`
- **Comment:** A search-box parser sits on the aggregate root; its only caller is `PatientRepository.ApplySearch`,
  which already uses `Application/Common/SearchTerm` (« the single authority on what a free-text search box means »).
  Fix: move it to `SearchTerm` and move its tests with it.
- **Challenge note:** Regex in Domain has a precedent (`Domain/Services/ProvisionalNumber.cs`), so this is placement,
  not a layering violation.

### Finding 15
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Infrastructure/Migrations/20261204194522_AddPatientNumber.cs
- **Line:** 83
- **Anchor:** `fn_patients_next_number`
- **Comment:** The `COALESCE((SELECT MAX("Number") …), 0)` subquery is written twice (VALUES line 79 and DO UPDATE line
  83). Fix: `SET "LastNumber" = GREATEST(c."LastNumber" + 1, EXCLUDED."LastNumber")` — same result, one copy.
- **Challenge note:** Equivalent result verified; style only. Do it before the migration ships, never after.

### Finding 16
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.UnitTests/Infrastructure/Persistence/PatientNumberPersistenceTests.cs
- **Line:** 98
- **Anchor:** `The_Return_Renumbers_With_The_Function_The_Migration_Creates`
- **Comment:** Asserts the C#-escaped text `\"fn_patients_next_number\"(` in the Handback source — red on a harmless
  rewrite to a raw string or a move to another partial. Fix: a `const` function name used by the row store's SQL.
- **Challenge note:** Source-scan guards are common in this suite and this one fails red, never falsely green.

### Finding 17
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** web/components/patients-table.tsx
- **Line:** 572
- **Anchor:** `PatientsTable` — desktop row « N° » cell
- **Comment:** `patient.number > 0 ? patient.number : "—"` repeats the « 0 = no number » rule `formatPatientNumber`
  owns. Fix: one helper in `lib/format.ts` used by table, cards and header.
- **Challenge note:** The server always sends a number, so the two never disagree on screen today.

### Finding 18
- **Severity:** Suggestion
- **Category:** Device & UX
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** web/components/patients-table.tsx
- **Line:** 457
- **Anchor:** `PatientsTable` → `CardList` `subtitle`
- **Comment:** The subtitle is `line-clamp-2` (`card-list.tsx:46`). At 320 px on a coarse pointer, for a patient with
  no date of birth, « N° 2255 · âge inconnu » may need 3 lines and be cut to « âge… ». Fix: drop « âge inconnu » when
  there is a number — the card already shows the « Naissance » field.
- **Challenge note:** Computed within ~1 px of the edge, never measured — marginal.

### Finding 19
- **Severity:** Suggestion
- **Category:** Database
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Persistence/Configurations/PatientConfiguration.cs
- **Line:** 34
- **Anchor:** `HasIndex(p => new { p.ClinicId, p.Number }).IsUnique()`
- **Comment:** First EF index backed by a constraint in the DB. A later model change on it scaffolds
  `DropIndex`+`CreateIndex`: PostgreSQL refuses `DROP INDEX` on a constraint's index (startup `Migrate()` fails on a
  SelfHostedLan PC), and a hand-fixed `CreateIndex` returns a non-deferrable index that breaks the relay's deferred
  renumber. Only a comment guards it. Fix: a test scanning newer migrations for `DropIndex`/`CreateIndex` on
  `IX_Patients_ClinicId_Number` without `DROP/ADD CONSTRAINT … DEFERRABLE`.

### Finding 20
- **Severity:** Suggestion
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/patients-table.tsx
- **Line:** 529
- **Anchor:** `PatientsTable` « N° » `TableHead` + patient page chip (`web/app/patients/[id]/page.tsx:2029`)
- **Comment:** The header is the bare « N° »; other tables say « Numéro » (`invoices-table.tsx:675`) and « N° de
  chèque » (`cheques-table.tsx:394`). Fix: `<span aria-hidden>N°</span><span class="sr-only">Numéro de patient</span>`,
  same for the chip.

### Finding 21
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.UnitTests/Infrastructure/Persistence/PatientNumberPersistenceTests.cs
- **Line:** 103
- **Anchor:** `No_Create_Update_Or_Import_Input_Carries_A_Number` / `The_Dto_Carries_The_Number_The_Database_Gave`
- **Comment:** These test Application types (commands, import fields, `ToDto`) inside an `Infrastructure/Persistence`
  class about the EF model. Fix: move them to a `Features/Patients` test class.

### Finding 22
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed
- **File:** web/app/patients/[id]/page.tsx
- **Line:** 2029
- **Anchor:** patient page header — « N° » chip
- **Comment:** `formatPatientNumber(patient.number)` is called twice (guard + content). Fix: compute it once beside
  `patientName`.

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 0 |
| Major | 2 |
| Minor | 7 |
| Suggestion | 13 |
| **Total** | 22 |
