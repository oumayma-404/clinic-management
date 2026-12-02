# Progress: Rappels activés — le cabinet est prévenu

**Started:** 2026-12-02
**Type:** Small
**Branch:** feature/rappels-announcement (worktree `.claude/worktrees/rappels-announcement`, from origin/main 837db442)

⚠️ Owner, 2026-12-02: implement, **do not push, merge or deploy** — wait for her.

## Status
- [x] Implementation
- [x] Quality checks — API build 0 errors (no new warning) · console `tsc` ✅ · `check:responsive` 17/17 ✅ · `build` ✅
- [x] Blast radius closed (15 rows: 9 changed, 6 re-tested in QA tier D / B8 / B1–B2)
- [x] Tests — unfiltered suite 7 847 passed / 0 failed / 6 skipped (new: `RemindersAnnouncementTests`, 3 switch cases in `RemindersPromiseTests`, `RemindersAnnouncementControllerTests`)
- [x] Schema — `verify-schema` before/after on `clinic_ann_qa`: diff = the new index only (5 pre-existing drifts on the copy unchanged)
- [x] Browser QA — `qa/run-1.md` GREEN 24/24

## Blast Radius
| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `PlatformNewsBroadcast` (+ `AudienceClinicId`, `Topic`, `CreateForClinic`) | the news aggregate | `SendPlatformNewsCommand` (`Create`), dispatcher, visibility command, repo, config | unaffected — `Create` keeps its signature and its « ≥ 1 recipient » rule |
| 2 | `VisibleInApp` predicate → `VisibleInApp(clinicId)` | **shared predicate, 3 call sites** (list, count, newest) | `GetNewsQuery`, `GetNewsSummaryQuery`, `MarkNewsReadCommand` | must change — all three in this commit, one helper |
| 3 | `IPlatformNewsRepository` app reads gain `clinicId` | interface | the 3 handlers above + `InAppNewsTests` mocks | must change |
| 4 | `ListAllAsync` (console history) | read filter | `ListPlatformNewsQuery` → console « Nouveautés » history | must re-test — product news still listed, announcements not |
| 5 | `ListUnfinishedIdsAsync` | resume sweep | dispatcher | unaffected — sweeping announcements too is wanted |
| 6 | `GetNewsAudienceAsync` (admin projection extracted) | audience read | `SendPlatformNewsCommand`, `GetPlatformNewsAudienceQuery` | must re-test — same admins, same order |
| 7 | `PlatformNewsDraft` / `PlatformNewsEmail.Compose` (intro by topic) | the one e-mail composer | preview, test send, dispatcher | must re-test — a General news reads exactly as before |
| 8 | `SetClinicRemindersIncludedFromConsoleCommandHandler` (+ announcer dep, DTO field) | the switch | `PlatformMessagingController`, `RemindersPromiseTests` (positional ctor) | must change |
| 9 | `PlatformRemindersSwitchedDto` (+ `AnnouncementId`) | wire DTO | controller, console `PlatformRemindersSwitched` | must change (additive, optional) |
| 10 | `PlatformMessagingDto` (+ `Announcement`) | console cabinet file DTO | detail query, console `PlatformMessaging`, `messaging-section.tsx` | must change (additive, optional) |
| 11 | `GetPlatformClinicDetailQueryHandler` ctor (+ news repo) | console detail read | DI, `PlatformMessagingWriteTests` (positional ctor) | must change |
| 12 | `PlatformMessagingController` (enqueue on PUT, new POST) | console routes | `SubscriptionExemptionCoverageTests`, `MessagingVendorCommandReachabilityTests` (name scan) | must change — attribute on the new route; no vendor command name spelled |
| 13 | Migration `AddPlatformNewsAudience` | 2 columns + index | `ClinicPurge.SurvivesByDesign`, `ClinicArchiveScope`, `AuditSaveChangesInterceptor` | must change — purge reason text; archive/audit unaffected (table already excluded) |
| 14 | Console « Rappels » section (`reminders-switch.tsx` / `messaging-section.tsx`) | UI | — | must re-test — switch still works, status line, button |
| 15 | Web `/nouveautes` + rail badge | UI | — | must re-test — no code change; must show the cabinet's announcement, and only there |

15 rows (over the ~12 signal): most are additive DTO/ctor changes moving in this commit; kept as one small feature
because the owner asked for it end to end.

## Working tree note (start of session)
Fresh worktree from origin/main — clean.

## Files Changed
- Domain: `PlatformNewsBroadcast` (+`AudienceClinicId`, `Topic`, `CreateForClinic`), new `Enums/PlatformNewsTopic`,
  `IPlatformNewsRepository`, `IClinicActivityRepository`
- Infrastructure: `PlatformNewsRepository` (one `VisibleInApp(clinicId)`), `ClinicActivityRepository` (one-cabinet
  audience, shared admin read), EF config, migration `AddPlatformNewsAudience` + snapshot, `ClinicPurge` reason text
- Application: new `RemindersActivatedAnnouncement.cs` (text, current-activation rule, `IRemindersAnnouncer`), new
  `SendRemindersAnnouncementFromConsoleCommand`, switch command, detail query, news queries/command, `PlatformNews.cs`
  (topic intro, `PlatformNewsSender`, `IsUniqueViolation` shared), `SendPlatformNewsCommand`, DTOs, `PlatformReadShape`, DI
- API: `PlatformMessagingController` (enqueue on switch-on, new POST), request model
- Console: `reminders-announcement.tsx` (new), `reminders-switch.tsx`, `messaging-section.tsx`, `lib/api/platform.ts`,
  `app/bff/rappels/annonce/route.ts` (new)
- Tests: `RemindersAnnouncementTests` (new), `RemindersAnnouncementControllerTests` (new), `RemindersPromiseTests`,
  `InAppNewsTests`, `SubscriptionExemptionCoverageTests`

## Auto-Approved Deviations
| Deviation | Reason |
|-----------|--------|
| How-to points at « Rappels », not « Paramètres » | timing and text are edited on the « Rappels » page (band « Modifier » / « Modifier le message ») |
| Line 1 says « Le SMS part 24 h avant le rendez-vous. », and the how-to has no « Modifier » (timing) step | owner, 2026-12-02: the delay stays editable on « Rappels » but is not advertised for now |
| The forfait row says « {N} SMS par mois, cumulables, soit {12 N} SMS par an. » | owner, 2026-12-02 |
| Detail query takes the news repository as an optional trailing parameter | `IClinicStoragePolicy`'s precedent beside it; keeps the existing positional test harness unchanged |
| `InAppNewsTests` mocks keyed on the reader's clinic id (compile fix) | stronger than before: a handler passing another clinic reads nothing |

## Significant Deviations
