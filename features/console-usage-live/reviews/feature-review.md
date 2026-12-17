# Feature Review: console-usage-live (PR #159)

**Status:** COMPLETE
**Challenged:** Yes — 33 fixed (3 partly), #32 owner chose a 30 s cache, #33 owner chose « not journaled »
**Date:** 2026-12-17
**Parent Branch:** main
**Merge Base:** c93321d94e7c56b6cbeb5425a6fb6fac2dc339f8 (main has not moved since)
**Files Reviewed:** 21 code files (+2 221 / −1); `features/**` docs excluded from the agents' diff (7 files)
**Review method:** 5 parallel reviewers — Security (dedicated: cross-tenant vendor surface), Business logic & data,
Breaking changes & regression, Code quality & conventions (MediatR + `Result<T>`, not ROP), Device & UX. Every Major
was spot-checked against the source by the orchestrator (snapshot `Patients`, `FileUploadSession` aggregate,
punch actor, `DeviceLabels.Sanitise`).

**No Critical.** No existing console screen, endpoint, DTO, config key or migration is changed; the route exists
only on the console listener (public port 404 verified in QA). The risks are wrong numbers and load on the shared
production database.

## Findings

### Finding 1
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageReport.cs
- **Line:** 142
- **Anchor:** `PlatformUsageReport.Build` (totals)
- **Comment:** « Patients » in « Depuis l'inscription » is `PlatformClinicRow.Patients`, which `GetPortfolioAsync` fills from the nightly `ClinicActivitySnapshot` (`ClinicActivityRepository.cs:331`, `snapshot != null ? snapshot.Patients : 0`). Breaks AC-1 (« no nightly counter is read »); a cabinet created today reads 0 and the table sorts on it. Fix: count patients live in `GetTotalsAsync` (same archived rule as the snapshot) and read it from `PlatformUsageTotalsRow`. Also reword notes.md / API CLAUDE.md, which claim everything is live.

### Finding 2
- **Severity:** Major
- **Category:** Security / Breaking Change (prod load)
- **File:** api/ClinicManagement.Infrastructure/Repositories/PlatformUsageRepository.cs
- **Line:** 37
- **Anchor:** `PlatformUsageRepository.GetWaitingRoomVisitsAsync`
- **Comment:** Unbounded: loads every waiting-room visit of every cabinet ever, through a predicate with no usable index (seq scan of `Appointments`), and runs a correlated `EXISTS` on `DentalRecords` per row for a `HasFiche` it never uses — on every page open / « Recalculer », on the database the clinics use. Contradicts AC-9 and the class doc (« counts »). Fix: aggregate in SQL per `ClinicId` (counts, AVG/MAX of called − arrived where called ≥ arrived) with its own projection, no fiche subquery.

### Finding 3
- **Severity:** Major
- **Category:** Security / Breaking Change (prod load)
- **File:** api/ClinicManagement.Infrastructure/Repositories/PlatformUsageRepository.cs
- **Line:** 25
- **Anchor:** `PlatformUsageRepository.GetAuditRowsAsync`
- **Comment:** `ClinicId IS NOT NULL AND OccurredAt BETWEEN` cannot use `IX_AuditEntries_ClinicId_OccurredAt` as a range (no leading equality, no skip scan in PG16) → cost grows with the whole audit history, not the 2-week window; and two weeks of `job|` / notification / sign-in rows (with `UserEmail`) are pulled into memory only to be dropped in C#. Fix: filter `ClinicId = ANY(@ids)` with the portfolio's ids, push the actor prefixes and the automatic entity types into SQL; run `EXPLAIN ANALYZE` on a prod-sized copy before deploying.

### Finding 4
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageRules.cs
- **Line:** 23
- **Anchor:** `PlatformUsageRules.AutomaticEntityTypes`
- **Comment:** A second « not work » list that disagrees with `AttendanceLockRules.NotWorkInTheJournal`. Borne punches are written as the person (`PointageCommands.cs:417/471`, `AuthenticatedAs(person.Id)`), so a secretary who only clocks in and out makes the cabinet « worked » with « Autres 3 ». Fix: one shared set (e.g. `Application/Common/AuditWorkRules.NotWork`) read by both, covering `AttendanceEntry`, `AttendanceTerminal` and a single decision on `StaffLeaveRequest`.

### Finding 5
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageRules.cs
- **Line:** 23
- **Anchor:** `PlatformUsageRules.AutomaticEntityTypes`
- **Comment:** Upload mechanics count as actions: `FileUploadSession` is an `AggregateRoot` (audited) — Insert on start, an Update per 8 MB part, a Delete on completion. One photo ≈ 4 actions, a 20-photo import ≈ 80, inflating the ranking. Fix: add `nameof(FileUploadSession)` to the shared not-work set.

### Finding 6
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageReport.cs
- **Line:** 119
- **Anchor:** `PlatformUsageReport.Build` (figures)
- **Comment:** On today's page `WeekToDate` counts today up to now but `SameDaysLastWeek` counts last week's same weekday to midnight → the headline always reads as a drop (steady cabinet, Wednesday 10:00: 90 vs 120). Fix: when `day == today`, cut last week's matching day at the same clock time (`Local <= ToClinicLocal(NowUtc).AddDays(-7)`).

### Finding 7
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Infrastructure/Repositories/PlatformUsageRepository.cs
- **Line:** 48
- **Anchor:** `PlatformUsageRepository.GetSessionsAsync`
- **Comment:** « Opened » relies only on `LastRotatedAt`, which moves on every renewal: for a past day, anyone who used the app again later disappears, and a cabinet whose staff only read that day is listed « Pas ouverts » — a false claim. Fix: sessions with `CreatedAt` or `LastRotatedAt` in the day, plus the day's own-actor `User` / `DeviceRegistration` audit rows (already loaded) as « opened » evidence.

### Finding 8
- **Severity:** Major
- **Category:** Device & UX
- **File:** console/components/usage-charts.tsx
- **Line:** 47
- **Anchor:** `UsageHourStrip`
- **Comment:** Screen reader, every width: the hour row and bars are `aria-hidden`, so a cabinet reads « 686 557 1082 … » with no hours (empty hours are ""). Same for `UsageLastDays` (values and day labels in separate grids). Fix: `sr-only` « 10 h : » / « lun. 14 : » before each value, or render as a styled `<table>`.

### Finding 9
- **Severity:** Major
- **Category:** Device & UX
- **File:** console/components/usage-charts.tsx
- **Line:** 17
- **Anchor:** `UsageHourStrip`
- **Comment:** 320–390 px: the fixed `10rem` name column leaves room for 2–5 hour columns; after a swipe the name scrolls away, leaving unnamed rows of bars. Fix: smaller label column below `sm:` (or the name on its own line) and `sticky left-0 bg-card` on the name cell.

### Finding 10
- **Severity:** Minor
- **Category:** Security
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageReport.cs
- **Line:** 275
- **Anchor:** `PlatformUsageReport.Devices`
- **Comment:** `DeviceLabel` is client-supplied free text (`DeviceLabels.Sanitise` only strips control characters, ≤ 200 chars); any staff login — or a self-signup — can make arbitrary text (a patient name, a fake « Support APEXA » message) appear on the vendor console. React escapes it (no XSS), but it is the `Warnings` defect PlatformReadShape already records. Fix: map to a fixed server-side vocabulary (« Application Windows/android/ios », « <navigateur> sur <OS> », else « Navigateur ») and correct the PlatformReadShape comment that calls it « a session's own Application Windows ».

### Finding 11
- **Severity:** Minor
- **Category:** Security
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageReport.cs
- **Line:** 279
- **Anchor:** `PlatformUsageReport.NameOf`
- **Comment:** With a blank `FullName`, `StaffName` falls back to the staff member's **e-mail** — beyond the owner's decision (names, roles, devices) and invisible to the read-shape review. `CreateClinicCommand`/`JoinClinicCommand` create admins/secretaries with no name, so this happens. Fix: fall back to the role label or « Compte sans nom » (and keep « Compte supprimé » for unresolved rows only).

### Finding 12
- **Severity:** Minor
- **Category:** Security
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformReadShape.cs
- **Line:** 398
- **Anchor:** `PlatformReadShape.AllowedLeafNames`
- **Comment:** The guard checks names, not types; bare appointment words (`Booked`, `Upcoming`, `NoShow`, `Cancelled`, `Done`…) and generic ones (`Count`, `Day`, `Hour`, `Week`, `Staff`) pre-approve any future property of that name, e.g. a `List<string> Upcoming` (« 10:00 Mme X »). Fix: suffix counts (`BookedCount`, `UpcomingCount`, …, `ActionCount`), specific names (`UsageDay`, `ActionHour`, `UsageWeekRows`, `StaffAccounts`). Also cut the 5-line comment to one line (comment budget).

### Finding 13
- **Severity:** Minor
- **Category:** Security / Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/Queries/GetPlatformUsageQuery.cs
- **Line:** 64
- **Anchor:** `GetPlatformUsageQueryHandler.Handle`
- **Comment:** No lower bound: `?day=0001-01-01` parses, then `AddDays(-7)` throws inside the try → code-less 400, an Error log with stack trace, and the page says « illisible » instead of the day refusal (AC-5); any ancient day runs every cross-cabinet read for nothing. Fix: refuse days before a fixed floor with `usage_day_invalid`, before the try; keep `OperationCanceledException` out of the catch-all.

### Finding 14
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Infrastructure/Repositories/PlatformUsageRepository.cs
- **Line:** 61
- **Anchor:** `PlatformUsageRepository.GetTotalsAsync`
- **Comment:** The repository decides business rules (contradicting its own interface doc) and they differ from the day card: totals « RDV / À venir » include patient-less blocked slots (a recurring series adds up to 60) and set-aside visits; « Notes » include drafts while « Documents » exclude them; « Devis » counts followed treatments (un-numbered drafts) and cancelled plans. Fix: named status sets in `PlatformUsageRules` passed in; `PatientId != null && DisregardedAtUtc == null`; notes `Status != Draft`; devis `Number != null && !Cancelled` (or label « Traitements »).

### Finding 15
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageReport.cs
- **Line:** 201
- **Anchor:** `PlatformUsageReport.Cabinet` (opened-only)
- **Comment:** `OpenedAt` is the *last* renewal but the card prints « ouvert à HH:MM »; a reception PC left open renews on its own (e.g. a 5-min poll), so « ouvert à 23:40 » or a Sunday appears. Fix: earliest time seen that day, or label « actif jusqu'à », and say in the footnote that a renewal is not proof of a person.

### Finding 16
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageRules.cs
- **Line:** 37
- **Anchor:** `PlatformUsageRules.Kinds`
- **Comment:** « RDV modifiés » includes the visit auto-completed by a fiche save / document creation (`MarkVisitCompleted` under the author); « Devis » counts followed treatments. Fix: exclude status-only appointment updates (from the audit field summary, never values) or rename the chips; « Devis » → « Traitements ».

### Finding 17
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageRules.cs
- **Line:** 79
- **Anchor:** `PlatformUsageRules.CoverLabel`
- **Comment:** Re-derives `SubscriptionStateReader.Read(...)` argument-for-argument like `PlatformClinicRowMapper.ToDto` (two derivations that can drift); literal `"dd/MM/yyyy"` and `"Expiré"` duplicate `SubscriptionRefusals.DateFormat` / `SubscriptionLabels.State(Expired)`. Fix: `PlatformClinicRowMapper.StatusOf(row, today)` used by both; reuse the constants.

### Finding 18
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageRules.cs
- **Line:** 109
- **Anchor:** `PlatformUsageRules.WeekStart`
- **Comment:** Third copy of « Monday of the week » (`DashboardPeriod`, `AppointmentStatusWindow`); sixth hand-written `"yyyy-MM-dd"` parse; lines 76–77 of the handler rebuild `ClinicClock.LocalDayRangeUtc`. Fix: `ClinicClock.WeekStart` / `TryParseDayKey`, reuse `LocalDayRangeUtc`.

### Finding 19
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageReport.cs
- **Line:** 175
- **Anchor:** `PlatformUsageReport.Cabinet`
- **Comment:** `staff.Resolve` called twice per row with a `"?{UserId}"` string sentinel; `staff.ById` three times per session with `!`; every cabinet rescans all day actions and all sessions. Fix: resolve once, group by clinic once (`ToLookup`), drop the `!`.

### Finding 20
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Domain/Repositories/IPlatformUsageRepository.cs
- **Line:** 40
- **Anchor:** `PlatformUsageAppointmentRow`
- **Comment:** `AppointmentDateTime` projected and never read; 3-line summaries over the comment budget (interface, query class). Fix: drop the field; one-line summaries.

### Finding 21
- **Severity:** Minor
- **Category:** Code Quality
- **File:** console/app/utilisation/page.tsx
- **Line:** 67
- **Anchor:** `UsagePage` (nav)
- **Comment:** Second hand-written copy of the console nav, already divergent from `cabinets/page.tsx` (`<nav>` + « Cabinets » + `aria-current` here, a `<div>` with none there); current-link classes joined by template string so two `hover:` colours compete (use `cn`); `single()` is the fourth copy; `Figure` duplicates portfolio-summary's tile. Fix: `components/console-nav.tsx` with `current`, `lib/search-params.ts`, a shared figure tile.

### Finding 22
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/components/usage-tables.tsx
- **Line:** 61
- **Anchor:** `UsageWeekTable` / `UsageTotalsTable` / staff table
- **Comment:** Tables switch to cards at `md:` while every sibling (and CardList's doc) uses `lg:`; at 768–1023 px the 9–10-column week/totals tables squeeze the name column to ~130 px (7 wrapped lines). Fix: `hidden lg:block` / `lg:hidden` in the three tables and the staff table.

### Finding 23
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/components/usage-tables.tsx
- **Line:** 47
- **Anchor:** `UsageWeekTable`
- **Comment:** Below `md:` the « Total » row (incl. last week's full total) exists nowhere, and the week card shows its total as an unlabelled number. Fix: a « Total » card; status « Semaine : 4 421 ».

### Finding 24
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/app/utilisation/page.tsx
- **Line:** 128
- **Anchor:** `UsagePage`
- **Comment:** No loading state: day links / « Recalculer » leave the old day on screen during a multi-second server read, inviting repeat taps (each a full cross-cabinet computation); « calculé à » has no seconds so a recompute looks like nothing. Fix: `<Suspense key={day}>` with a `role="status"` fallback (or `loading.tsx`), pending state on the links, seconds in the time.

### Finding 25
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/app/utilisation/page.tsx
- **Line:** 255
- **Anchor:** `ReadFailure`
- **Comment:** A failed read offers only « Voir aujourd'hui » (no retry of the same day, no nav back). Fix: « Réessayer » on the same URL + a « Cabinets » link.

### Finding 26
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/components/usage-charts.tsx
- **Line:** 69
- **Anchor:** `UsageLastDays`
- **Comment:** 320 px: 25-px columns; a 4-digit total already overflows, a 5-digit one collides with its neighbour. Fix: min column width in an `overflow-x-auto` box, or a short form below `sm:`.

### Finding 27
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/components/usage-tables.tsx
- **Line:** 175
- **Anchor:** `UsageTotalsTable`
- **Comment:** On a phone every cabinet gets an 8-field card of mostly zeros (~3 400 px for 8 cabinets, ~25 000 px at 60). Fix: drop zero fields (CardList omits null) or group empty cabinets in one line.

### Finding 28
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/app/utilisation/page.tsx
- **Line:** 186
- **Anchor:** `UsagePage` (two-column grid)
- **Comment:** From 1280 px the 7-column waiting-room table sits in a half column; long cabinet names wrap ~8 lines. Fix: keep that table full width (or hinge at `2xl:`).

### Finding 29
- **Severity:** Minor
- **Category:** Device & UX
- **File:** console/components/usage-cabinet-card.tsx
- **Line:** 81
- **Anchor:** `UsageCabinetCard`
- **Comment:** `min-[380px]:grid-cols-4` → ~75-px tiles at 390; labels wrap and numbers misalign. Fix: `sm:grid-cols-4`, tiles `justify-between`. Card fields pass « — » where CardList expects null (dropped).

### Finding 30
- **Severity:** Minor
- **Category:** Code Quality
- **File:** console/lib/format.ts
- **Line:** 44
- **Anchor:** `TIME` / `formatMoney`
- **Comment:** The new block was inserted between `formatMoney`'s doc comment and the function, so the money doc now sits on `TIME`. Fix: move the block above the comment.

### Finding 31
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.UnitTests/Features/Platform/PlatformUsageReportTests.cs
- **Line:** 49
- **Anchor:** `PlatformUsageReportTests.Inputs`
- **Comment:** The same list feeds day appointments and all-time waiting-room visits, so the all-time table is never tested on its own; `Cover_Label_Never_Carries_An_Amount` cannot fail; `Guid.NewGuid()` in `PlatformUsageRulesTests.Row`; controller tests belong under `Api/`; unused using. Fix accordingly.

### Finding 32
- **Severity:** Suggestion
- **Category:** Security
- **File:** api/ClinicManagement.API/Controllers/Platform/PlatformUsageController.cs
- **Line:** 28
- **Anchor:** `PlatformUsageController.GetUsage`
- **Comment:** The console's most expensive read is bounded only by the general `/api` limiter (600/min per `sub`). Fix: a named policy (e.g. 6/min per console account, no queue) or a 30–60 s per-day cache that « Recalculer » respects.

### Finding 33
- **Severity:** Suggestion
- **Category:** Security
- **File:** api/ClinicManagement.Application/Features/Platform/Queries/GetPlatformUsageQuery.cs
- **Line:** 47
- **Anchor:** `GetPlatformUsageQueryHandler.Handle`
- **Comment:** Not journaled (spec decision, AC-3.5), but this read shows staff names with per-hour activity for any past day across every cabinet — personal data about clinic employees. One journal row per open would make it accountable (needs a platform-wide action: `PlatformAccessEntry.ClinicId` is non-nullable → small migration, or one row per cabinet shown). Owner's call.

### Finding 34
- **Severity:** Suggestion
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Platform/PlatformUsageRules.cs
- **Line:** 53
- **Anchor:** `PlatformUsageRules.IsRealAction`
- **Comment:** `AuditAction.Read` rows (file/document access, exports) count as actions in « Autres »; excluding every `User` row also drops an admin creating or deactivating staff. Fix: decide on purpose — a « Consultations » chip or exclude reads; exclude only `User` updates.

### Finding 35
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** features/console-usage-live/spec.md
- **Line:** 49
- **Anchor:** API Contract
- **Comment:** Spec lists `usage-day-invalid` / `usage-day-in-future` (hyphens) and an outdated 200 shape; code uses underscores. Align the spec. Also `tunisDayKey` relies on `en-CA` formatting `yyyy-MM-dd` — build it from `formatToParts`.

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 0 |
| Major | 9 |
| Minor | 22 |
| Suggestion | 4 |
| **Total** | 35 |
