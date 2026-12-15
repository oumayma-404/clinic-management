# Progress: Patient search everywhere

**Started:** 2026-12-15
**Type:** Small
**Branch:** feature/patient-search-everywhere (worktree from origin/main d900b8c4)

## Status
- [x] Implementation
- [x] Quality checks — check:responsive 95/95 · tsc · build · dotnet test 7942 passed / 0 failed
- [x] Tests — 45 new cases in 7 classes (see Test Plan); unfiltered suite 7987 passed / 0 failed / 6 skipped
- [x] Browser QA — run 1 RED (F1 role label cut on `/users`, F2 « Aucun patient » for a pending term) → fix cycle 1 → run 2 GREEN (33/33 + 6 api). Widths: 320 · 390 coarse · 820 · 1440 · 1536×730

## Blast Radius
| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `PatientRepository.ApplySearch` | the one patient search rule (SQL) | patients list + header + pickers (`GetByClinicIdAsync`), `/fichiers` (`GetFileSummariesAsync`), `PatientSearchQueryTranslationTests` (reflection, NonPublic) | unaffected — rule unchanged, only `private` → `internal`; must re-test `/patients` and `/fichiers` search |
| 2 | `IPatientRepository.GetIdsMatchingSearchAsync` (new) | id set of patients matching a term, archived included | 1 implementer; Moq mocks in 6 test classes (loose → `null`) | must change — `GetResteAPayerQueryTests` search case needs a setup |
| 3 | Invoice / TreatmentPlan (×2) / LabWorkOrder / WaitingList / RecurringAppointment search clauses | record-list SQL filters | `/factures`, `/treatment-plans` (both halves), `/lab-orders`, `/waiting-list`, `/recurring-series` (retired screen, endpoint live) | must change — OR the patient-id subquery; must re-test each list's old keys still match |
| 4 | Caisse ledger / chèques / créances / reste à payer / relance handlers | in-memory filters | `/caisse`, `/caisse` chèques, `/a-cloturer` « Reste à payer », `/creances` (retired screen), `/rappels`? no — recall worklist has no UI | must change; must re-test caisse + chèques + reste à payer |
| 5 | 7 client-side pickers (`patientsApi.list()` with no term) | full-cabinet loads | create RDV dialog, invoice form, devis form, lab order, waiting list, recurring series, document editor | must change — one shared `PatientPicker`; selected patient no longer found in a loaded list |
| 6 | `PatientSearchList` + header search + 3 server-searched boxes | already server-searched | photo import, file move, staff chat link, arrival search, devis reassign | must change — placeholder; shared `isPatientSearchable`; must re-test each |
| 7 | List placeholders (10) | wording | caisse, labo, séries, traitements, attente, chèques, créances, factures, devis table, reste à payer | must change |
| 8 | Role label « Secrétaire » | mirrored set (web map ↔ `FeedbackRules.RoleLabel` ↔ `StaffLeaveNotices`) + wizards, staff-leave dialog/list, guide, 2 refusals | `/users`, sidebar, attendance card, console feedback, congé e-mail; `FeedbackTests`, `StaffLeaveCommandTests` | must change — all sites + the 3 asserts; derived guard pairs web ↔ server |
| 9 | `USER_ROLE_LABELS_FR.secretary` longer (25 chars vs 10) | display label | `/users` table + role selects, sidebar foot identity line, attendance card, `/users/[id]`, congé picker + table header, wizards | must re-test — width at 320 / 820 px |

| 10 | `usePatientSearch` (new, fix cycle 1) | the one patient search hook — answer tied to its term | picker, header, staff chat link, arrival search, photo-import list | must change — all 5 migrated; must re-test B9–B11, D6–D9 |
| 11 | `/users` role triggers (fix cycle 1) | table `w-[14rem]`; card trigger wraps | `/users` only | must re-test D10, A11 |
| 12 | N63 (fix cycle 1) | guard: one owner + « Aucun patient » gated on `"answered"` | every `.tsx` | red-proofed |

## Working tree note (start of session)
Fresh worktree; nothing unrelated.

## Files Changed
**Backend**
- `Domain/Repositories/IPatientRepository.cs` — `GetIdsMatchingSearchAsync`
- `Infrastructure/Repositories/PatientRepository.cs` — `ApplySearch` internal, `MatchingIds`, `GetIdsMatchingSearchAsync`
- `Infrastructure/Repositories/{Invoice,TreatmentPlan,LabWorkOrder,WaitingList,RecurringAppointment}Repository.cs` — OR the patient-id subquery
- `Application/Features/Billing/Queries/{GetCaisseLedger,GetChequesDue,GetReceivables,GetResteAPayer}Query.cs`, `Recall/Queries/GetPatientsToRecallQuery.cs` — id set
- `Application/Common/RoleLabels.cs` (new) + `FeedbackRules.cs`, `StaffLeaveNotices.cs`, `CreateClinicCommand.cs`, `JoinClinicCommand.cs`
- Tests: `GetResteAPayerQueryTests` (setup for the new method), `FeedbackTests`, `StaffLeaveCommandTests` (new label)

**Frontend**
- New: `lib/patient-search.ts`, `components/patients/patient-picker.tsx`
- Pickers → `PatientPicker`: `create-appointment-dialog`, `factures/invoice-form-modal`, `treatment-plans/treatment-plan-form-modal`, `app/lab-orders`, `app/waiting-list`, `app/recurring-series`, `document-editor-content`
- Server-searched boxes (shared gate, placeholder, N° · téléphone): `dashboard-header`, `waiting-room/arrival-search`, `staff-chat/patient-link-picker`, `patients/patient-search-list`, `treatment-plans/plan-workspace`
- Placeholders: `app/patients`, `app/caisse`, `app/treatment-plans`, `caisse/cheques-table`, `creances/receivables-table`, `factures/invoices-table`, `treatment-plans/treatment-plans-table`, `visits/reste-a-payer-list` (+ the three pages above)
- Role label: `lib/api/users.ts`, `join-wizard`, `setup-wizard`, `staff-leave/staff-leave-request-{dialog,list}`, `lib/guides/secretary.ts`
- Guards: `scripts/check-responsive.mjs` N62 `role-labels-have-one-owner`, N63 `patient-pickers-search-the-server` — both red-proofed with a deliberate violation
- Docs: `components/CLAUDE.md`, `lib/CLAUDE.md`
- `e2e/specs/booking-browser.spec.ts` — the picker's search placeholder
- Fix cycle 1: `lib/patient-search.ts` (`usePatientSearch`), the 5 search boxes above, `user-management.tsx` (role width), N63 rewritten, `qa/walk.mjs` (B10, B11, D10 clip check)

## Auto-Approved Deviations
| Deviation | Reason |
|-----------|--------|
| A picker searches from 2 characters or 1 digit (header's rule), not from any first character | a one-digit N° still searches (the edge case); a single letter would list the whole cabinet |
| Role renamed as a LABEL only (« Assistant(e) / Secrétaire »); stored key `secretary` unchanged; prose « votre secrétaire » kept | the key is what the policies match on; the owner asked for the role's name |
| List boxes share `listSearchPlaceholder(...ownKeys)` | one composer for « …, nom, téléphone ou N° du patient… » |

## Significant Deviations

## Test Plan
| AC | Action | Target file | Notes |
|----|--------|-------------|-------|
| AC-3, AC-5 (SQL lists) | New test class | `UnitTests/Infrastructure/Persistence/PatientSearchInRecordListsTests.cs` | runs each repository's real list read with the database refused, captures the SQL: factures, devis, traitements suivis, bons de labo, liste d'attente, séries récurrentes all OR the patients rule (N° exact, primary + extra phones, both name orders) beside their own keys, and never filter the patient on `IsArchived`; `GetIdsMatchingSearchAsync` is clinic-scoped and keeps archived patients |
| AC-3 (caisse) | Add scenarios | `UnitTests/Features/Billing/CaisseLedgerTests.cs` | a movement found by its patient's N°/phone; a dépense matched on its own fields only |
| AC-3 (chèques) | Add scenario | `UnitTests/Features/Billing/ChequeBankedStampTests.cs` | a cheque found by its patient's phone, its own number/bank still matching |
| AC-3 (créances) | Add scenario | `UnitTests/Features/Billing/InvoiceDebtIsAgedTests.cs` | a debtor found by N°; not found when the patients rule says no |
| AC-3 (reste à payer) | Add scenario | `UnitTests/Features/Billing/GetResteAPayerQueryTests.cs` | a row found by phone through the patients rule, both cards narrowed with it |
| AC-3 (relance) | Add scenario | `UnitTests/Features/Recall/RecallQueryBoundsTests.cs` | a row found by N° through the patients rule; no lookup without a term |
| Role label | New test class | `UnitTests/Common/RoleLabelsTests.cs` | each role's French name, case-insensitive key, unknown passes through |

**Coverage notes (no unit surface here)**
- AC-1, AC-2, AC-6, AC-7 — browser-only (`.tsx` + `lib/patient-search.ts`; `web/` has no test runner): `check:responsive` N62/N63, tsc, build, and QA run 2 GREEN (B1–B11, C1–C4, D1–D10 at 320 · 390 coarse · 820 · 1440 · 1536×730).
- AC-4 — already pinned by `PatientSearchQueryTranslationTests` (N° exact match + `ORDER BY CASE` first); every picker reads the same `GET /patients` path.
- AC-5 picker half (archived excluded) — unchanged `GetPagedAsync` default, covered by QA row A8.

## Tests Run
| Suite | Filter | Result |
|-------|--------|--------|
| Unit | the 7 touched classes (iteration only) | 113 passed, 0 failed |
| Unit | **none — the gate** (`dotnet build -p:OutDir=<scratch>` + `dotnet vstest`) | 7987 passed, 0 failed, 6 skipped (baseline 7942) |

- New warnings in the changed test files: none.
- `PatientSearchInRecordListsTests` carries its own red-proof: the archived check matches the real filter in `PatientRepository.GetByClinicIdAsync(includeArchived: false)`, and a list read with no term carries no patients subquery.
- No product bug found by the tests.
