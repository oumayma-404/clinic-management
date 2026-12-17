# Progress: Console « Utilisation » — usage computed when the page opens

**Started:** 2026-12-17
**Type:** Small
**Branch:** feature/console-usage (worktree `.claude/worktrees/console-usage`, from main c93321d9)

## Status
- [x] Implementation
- [x] Quality checks — API Release build 0 errors / 0 warnings in changed files; unfiltered suite 8113 passed / 0 failed (PlatformReadShapeTests green both directions); console `tsc --noEmit` 0, `check:responsive` 18/18, `next build` OK
- [x] Blast radius closed (11 rows: 3 changed — #1 read-shape names, #8 nav link, #10 card fallbacks; 3 to re-test — #1, #5 public port 404, #8 header wrap at 320 px; 5 unaffected)
- [x] Tests — 37 new unit tests in 3 classes (see Test Plan); unfiltered suite 8150 passed / 0 failed; no warning in the new files
- [x] Browser QA — run-1 RED (3 minor) → fixed → run-2 GREEN 29/29, widths 320/390/820/1440/1536×730; stack torn down (DB copy dropped, bucket removed)

## Blast Radius
| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `PlatformReadShape.AllowedLeafNames` | closed set of names the console may return | `PlatformReadShapeTests` (both directions) | must change + must re-test (every new name must be returned, nothing else added) |
| 2 | `IClinicActivityRepository.GetPortfolioAsync` | portfolio read, reused with `paging: null` for every cabinet's name/city/entitlement/patients | portfolio list, summary, detail, news audience | unaffected — called read-only, signature untouched |
| 3 | `PlatformCounterPass.CountsAsCabinetActivity` | « a person at the cabinet » actor rule | counter job, portfolio counters | unaffected — reused, not edited; the usage rule wraps it |
| 4 | `SubscriptionStateReader` / `SubscriptionLabels` | entitlement state + labels | portfolio row mapper, detail | unaffected — reused, not edited |
| 5 | New `/api/platform/usage` action | console read | `ConsolePortGate` (prefix `/api/platform`), `PlatformConsole` policy | unaffected — same prefix and policy as siblings; must re-test that the public port 404s it |
| 6 | `PlatformPortfolioControllerTests` derived « every query property has a parameter » | guards dropped filters | new query's `Day` | must re-test (new controller follows the same rule) |
| 7 | `Infrastructure/Extensions.cs` DI | repository registration | all repositories | unaffected — one added line |
| 8 | Console `app/cabinets/page.tsx` header nav | the console's only nav | journal / retours / nouveautés link back to /cabinets only | must change (add « Utilisation »); must re-test the header wraps at 320 px |
| 9 | Console `lib/api/platform.ts` | API types + fetchers | every console page | unaffected — additive exports only |
| 10 | Console `check-responsive` `card-fallback` | one `<CardList>` per `<Table>` | the new page | must change (each new table ships its card form) |
| 11 | Access ledger (AC-3.5) | detail reads recorded, cross-cabinet reads not | `ListPlatformClinicsQueryHandler` ctor test | unaffected — the usage handler takes no ledger, like the list (spec: Out of Scope) |

## Working tree note (start of session)
Fresh worktree from origin/main; nothing unrelated in it. The main checkout (feature/security-remediation) has other sessions' work and is not touched.

## Files Changed
- `api/ClinicManagement.Domain/Repositories/IPlatformUsageRepository.cs` (new) — the six reads + row records
- `api/ClinicManagement.Infrastructure/Repositories/PlatformUsageRepository.cs` (new) · `Extensions.cs` (registration)
- `api/ClinicManagement.Application/Features/Platform/PlatformUsageRules.cs` (new) — real action, kinds, cover label, day labels
- `api/ClinicManagement.Application/Features/Platform/PlatformUsageReport.cs` (new) — pure builder
- `api/ClinicManagement.Application/Features/Platform/Dtos/PlatformUsageDtos.cs` (new)
- `api/ClinicManagement.Application/Features/Platform/Queries/GetPlatformUsageQuery.cs` (new)
- `api/ClinicManagement.Application/Features/Platform/PlatformReadShape.cs` — 56 new names
- `api/ClinicManagement.API/Controllers/Platform/PlatformUsageController.cs` (new) — `GET /api/platform/usage?day=`
- `console/app/utilisation/page.tsx` (new) · `console/components/usage-{charts,cabinet-card,tables}.tsx` (new)
- `console/lib/api/platform.ts` (types + `fetchUsage`) · `console/lib/format.ts` (`formatTime`, `tunisDayKey`) · `console/app/cabinets/page.tsx` (nav link)

## Deferred to /test-small-feature
- `PlatformUsageReport.Build`: real-action filter (job|/console|/restore| actors, automatic entity types, legacy history), local-day/hour bucketing across midnight UTC, staff resolution by id then same-cabinet e-mail, opened-only staff, week/last-week/same-days sums, waits (negative skipped), appointments split (set aside, cancelled).
- `PlatformUsageRules.CoverLabel` per state/kind; `WeekStart` on a Sunday.
- `GetPlatformUsageQuery`: invalid / future day codes; undeclared tenant scope throws.
- `PlatformUsageController`: `day` reaches the query (the derived « every query property has a parameter » guard).

## Auto-Approved Deviations
| Deviation | Reason |
|-----------|--------|

## Significant Deviations

## Test Plan
| AC | Action | Target file | Test(s) |
|----|--------|-------------|---------|
| AC-1 read live | New class | `Features/Platform/GetPlatformUsageQueryTests.cs` | `A_Past_Day_Reads_Two_Weeks_Of_Audit_And_That_Day_Alone_For_The_Rest` (+ QA A4: a write shows on the next read) |
| AC-2 jobs/console don't count | New class | `Features/Platform/PlatformUsageReportTests.cs` | `Only_Work_Done_By_A_Person_At_The_Cabinet_Counts`; `PlatformUsageRulesTests.A_Real_Action_Keeps_The_Counter_Pass_Actor_Rule` |
| AC-3 staff + opened-only | New class | `PlatformUsageReportTests.cs` | `Staff_Resolves_By_Id_Then_By_Address_In_The_Same_Cabinet_Only`, `Someone_Who_Only_Opened_The_App_Is_Listed_With_Their_Device_And_No_Action` |
| AC-4 no patient / no money | Existing guard + new | `PlatformReadShapeTests` (unchanged, green both ways), `Cover_Label_Never_Carries_An_Amount`, `Action_Counts_Follow_The_Kinds_Order_And_Payments_Hide_In_Others` |
| AC-5 day / refusals | New class | `GetPlatformUsageQueryTests.cs` | malformed (3 cases), future, `The_Day_Reaches_The_Query_From_The_Controller`, `Every_Property_Of_The_Query_Has_A_Parameter_To_Arrive_On`; `Next_Day_Is_Offered_Only_For_A_Past_Day` |
| AC-6 week rules | New class | `PlatformUsageReportTests.cs` | `Week_Last_Week_And_Same_Days_Are_Summed_On_Tunisian_Days`, `A_Row_After_23h_UTC_Belongs_To_The_Next_Tunisian_Day`; `PlatformUsageRulesTests.A_Week_Starts_On_Monday_Even_From_A_Sunday` |
| AC-7 failure ≠ zeros | New class | `GetPlatformUsageQueryTests.cs` | `A_Failed_Read_Is_A_Failure_Not_An_Empty_Day`, `A_Read_With_No_Declared_Cross_Cabinet_Scope_Throws_Rather_Than_Reading_Nothing` |
| AC-8 320 px | — | browser | QA C1 / D3 + `check:responsive` (no FE test runner in `console/`) |
| AC-9 bounded reads | New class | both | `The_Audit_Window_Starts_On_Monday_Of_Last_Week_In_Tunis`, the window assertion above |
| Extra | New class | `PlatformUsageReportTests.cs`, `PlatformUsageRulesTests.cs` | waits (negative skipped), RDV split, blank name, cover labels per state/kind, day labels, kinds |

## Tests Run
| Suite | Filter | Result |
|-------|--------|--------|
| Unit (whole suite) | none | 8150 passed, 0 failed, 6 skipped (pre-existing) |
| Unit (whole suite, after the review fixes) | none | 8184 passed, 0 failed, 6 skipped (pre-existing) |

## Review fixes (`reviews/feature-review.md`, 2026-12-17)
- 33 of 35 points fixed (3 partly: #7 sessions opened or renewed, #18 shared day helpers here only, #34 reads → « Consultations »).
- #32 owner's call: **30 s reuse** of a computed day, « Recalculer » = `fresh=true`. #33 owner's call: **not journaled**.
- New tests: `PlatformUsageQueryTranslationTests` (audit read + salle d'attente in SQL), `Api/PlatformUsageControllerTests`
  (cache, fresh, refusal never reused), `ClinicClockTests` (week start, day key), superset-of-pointage rule, device
  vocabulary, live totals, same-hour comparison, no e-mail as a name.
- Gates: API Release build 0 errors / no warning in changed files · unit suite above · console `tsc` 0 · `check:responsive`
  19/19 (new `scroller-contains-its-absolutes`) · `next build` OK · QA `qa/run-3.md` GREEN 46/46.

