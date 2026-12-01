# Blast radius — Rappels SMS via Tunisie SMS

Written before the first edit (`.claude/rules/regression-safety.md` § 1).

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `PhoneNumber.IsTunisianMobile` | new VO member | none | unaffected — additive |
| 2 | `Patient.SmsNumberE164()` | new domain method over owned `AdditionalPhoneNumbers` | none | unaffected — additive; owned collection loads with the patient |
| 3 | `Appointment.ActsLabel()` | new domain method over `Procedures` | `GetByIdAsync` includes `Procedures` (`AppointmentRepository.cs:23`) | unaffected — additive |
| 4 | `Notification` ctor + `AppointmentMomentUtc` + `RecordRenderedMessage` | outbox entity + column | `ReminderScheduler` (2 sites), 4 test files, `AuditInterceptorTests` | must change — new optional ctor arg (defaulted), migration, no backfill |
| 5 | `ReminderMessage.FormatAppointmentMoment` | date formatter | `ReminderScheduler`, `NotificationJob`, `NotificationJobTests` | must change — delegates to `ReminderText.FormatMoment` (one owner) |
| 6 | `ReminderMessage.AnnouncesStaleMoment` | body-parsing staleness check | `NotificationJob`, `WhatsAppReminderTemplate` doc | must change — legacy rows only (null moment) |
| 7 | `ReminderScheduler.BuildMessage` / `ReachabilityOfAsync` | enqueue | create / recurring / update appointment handlers, `ScheduleRecallAsync` | must change — per-channel reachability, moment stored, preview rendered by `ReminderText`; `ReminderConsentCoverageTests` must stay green |
| 8 | `NotificationJob.DispatchAsync` | dispatcher | `NotificationJobTests`, `NotificationJobMessagingTests`, `OutboxParkingTests` | must change — consent re-check, SMS number, moved (column), render at send |
| 9 | `OutboxMessagingGate.ReviewAsync` | forfait gate | `NotificationJob` (dispatch + review), `OutboxMessagingGateTests`, `WhatsAppTemplateLifecycleTests` | must change — SMS metered, template term WhatsApp-only, cache per (clinic, channel); `:101` assertion flips on purpose |
| 10 | `NotificationJob.EnsureCountingRowAsync` | per-send counter | `NotificationJobMessagingTests:277` | must change — SMS counts 1; assertion flips on purpose |
| 11 | `ReminderScheduler` recall exhaustion check | recall enqueue | `RecallMessagingRefusalTests` | must change — « every sendable channel metered + exhausted » |
| 12 | `ReminderSettingsProvider.ClaimsItsOwnSms` | credential-ownership boundary | `ReminderSettingsChannelIsolationTests` | must change — false when vendor sells messaging; LAN unchanged |
| 13 | `UpdateClinicReminderSettingsCommand` | settings write | `UpdateClinicReminderSettings…Tests`, web `reminder-settings.tsx` | must change — `ManualSms` refusal on hosted, template + lead-time rules |
| 14 | `ReminderSettingsDto` | wire DTO | web `types.ts`, `reminder-settings.tsx`, `rappels-screen.tsx` | must change — additive fields (`SmsVendorManaged`, `SmsMaxLength`, `AllowedLeadTimeHours`) |
| 15 | `HttpReminderChannelSender.PostJsonAsync` | shared HTTP plumbing | `WhatsAppSender`, `HttpSmsSender` (push senders have their own `PostJsonAsync`) | must change — add `ClassifySuccess` hook (default `Sent`); WhatsApp unaffected by default |
| 16 | `HttpSmsSender` → `TunisieSmsSender` | SMS sender (one per channel, `ToDictionary`) | DI `Extensions.cs:418`, `ReminderChannelSenderTests` | must change — replace, never add |
| 17 | `NotificationRepository` reminder-log counts | log counters | `/rappels` | must re-test — channel-agnostic, SMS held rows now counted |
| 18 | `GetOutboxDepthQuery` / `GET /api/outbox` | mirrors the DUE scan | — | unaffected — the due-scan predicate is not changed |
| 19 | `web/app/rappels/page.tsx` | parked page | nav, `/rappels` | must change — un-park, WhatsApp blocks hidden |
| 20 | `web/components/clinic-settings.tsx` | `/settings` | admins | must re-test — new card mounted |
| 21 | `web/components/reminder-settings.tsx` | channels sheet | `/rappels` | must change — SMS gateway fields hidden when vendor-managed |
| 22 | `ReminderLogDto.SendingChannels` (QA F1) | additive wire field | built in `GetClinicReminderLogQuery` only; read by `rappels-screen.tsx` | must change — both in this pass |
| 23 | `ResolvedReminderSettings.CanSend` (QA F1) | shared predicate | `ReminderScheduler.IsSendable`, `NotificationJob.IsSendable`, the log query | must change — the two private copies now delegate |

## 2026-10-21 — length back to 157, forfait 100 SMS / cabinet / month

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 24 | `ReminderText.SmsMaxLength` 100 → 157 | the length budget | `ReminderTemplateRules`, `TunisieSmsSender`, preview query, DTO → card (served) | must re-test — the card reads « … / 157 » |
| 25 | recall sentence (`ReminderScheduler.BuildRecallMessage`) | fixed text | `ReminderSchedulerTests` | must change — back to the original wording |
| 26 | `MessagingAllowancePolicy.DefaultMonthlyAllowance` 200 → 100 | fallback default | `LocalClinicProvisioning` (both doors), the rollout migration's SQL (fresh DB only, no clinics then) | unaffected — tests mock the policy |
| 27 | `MESSAGING_DEFAULT_MESSAGES_PER_MONTH` | operator config | `docker-compose.hosted.yml`, `.env.hosted.example`, `deploy/README.md`, SETUP.md | must change — and the server's own `.env` if it pins 200 |
| 28 | new data migration (existing cabinets → 100 from next month) | ledger append | `MessagingAllowanceJob` (folds next month's row), `verify-schema` `monthly-allowance-matches-ledger` | must re-test — the current month's snapshot is untouched, so no drift |

## 2026-11-30 — what was promised: 200 a month that roll over, the vendor's switch, « Ajouter chaque mois »

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 29 | 100/month (rows 26–28) | reverted: default 200, migration `LowerDefaultMessagingAllowance` deleted | dev DB had it applied | must change — reverted on the dev DB too (its 6 entries cancelled, history row removed) |
| 30 | `ClinicMessagingMonth.RemainingMessages` / `IsExhausted` now include `CarriedInMessages` | shared predicate | `OutboxMessagingGate`, `ReminderScheduler` (recall refusal), `MessagingReportService`, cancel results, `GetReminderAllowanceQuery` | must re-test — the `/rappels` strip figures |
| 31 | every « allowance − consumed » outside the entity | hand-written copies | `ClinicActivityRepository` SQL (filter + projection), `PlatformClinicRowMapper`, `GetPlatformClinicDetailQuery`, thresholds in `NotificationJob` + `MessagingAllowanceJob` | must change — all read the available figure; console list + « presque épuisé » must re-test |
| 32 | `MessagingAllowanceRefold` | shared write | grant, cancel, console grant/cancel, the new switch | must change — rechains every month from the change |
| 33 | `ReminderSettingsProvider.ResolveEnabledChannels` | channel gate | scheduler (enqueue), dispatcher (park + un-park), `GetReminderAllowanceQuery`, both settings handlers | must re-test — no reminder while the option is off, one at 24 h once on |
| 34 | `LocalClinicProvisioning.StageMessagingAllowanceAsync` opening figure 200 → 0 | provisioning | signup, `provision-clinic`, `CreateClinicCommand` (both branches), demo rebuilder | unaffected in UI — unit-covered |
| 35 | `RemindersConfig.DefaultLeadTimesHours` [24, 6] → [24] | install default | a cabinet that never saved the card | must re-test — one SMS per appointment |
| 36 | `PlatformClinicRow` + DTOs (`RemindersIncluded`, `CarriedIn`) | wire | console list, console cabinet file, `PlatformReadShape` | must re-test — console list + file |
| 37 | `ReminderSettingsDto.RemindersIncluded` / `ReminderAllowanceDto.CarriedIn` + `RemindersIncluded` | wire | `/settings` card, `/rappels` strip + history | must re-test |
| 38 | `PreviewReminderText` policy AdminOnly → AdminOrManager | merge clash with main's « Gestionnaire » | `ManagerRoleAccessTests` | must change — done |
| 39 | migration `AddRemindersOptionAndCarryOver` | schema + data | verify-schema | must re-test — before/after diff on a DB copy |

### QA run 2 fixes (cycle 2)

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 40 | `IReminderScheduler.ResyncUpcomingForClinicAsync` (new) + `ReminderScheduler` gains `IAppointmentRepository` | additive interface member, one implementation | 7 command callers of the other members; test constructions (4) | unaffected — additive; test constructions updated |
| 41 | console switch « Activer » → re-sync after commit | post-commit side effect | none | must re-test — G1: visits booked while off get their SMS |
| 42 | cabinet « Rappels SMS » save → re-sync when on/off or send times change | post-commit side effect | WhatsApp onboarding save (same handler) | must re-test — E13/E18 (send times, pause/resume) |
| 43 | bell wording (`NotificationGenerator` messaging warning title + message) | text only; dedupe keys on threshold + month columns | `/rappels`, the bell | unaffected — no test or reader matches the text |
| 44 | console cancel dialog + portfolio legend wording | text only | none | must re-test — E7 preview, D1 list |

### WhatsApp hidden everywhere (owner, 2026-11-30)

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 45 | `IVendorMessagingAvailability.OffersWhatsApp` (new) + `CanOnboardCabinets` ANDs it | seam, one implementation | every `Mock<IVendorMessagingAvailability>` (defaults false) | must re-test — provider tests set it true |
| 46 | `ReminderSettingsProvider.ResolveEnabledChannels` drops WhatsApp when off | channel gate | scheduler, dispatcher (parks queued WhatsApp rows), recall, log `sendingChannels` | must re-test — B2 |
| 47 | `ReminderSettingsMappings.ToDto` gains a required `whatsAppOffered` | 5 producers | read, save, connect, disconnect ×2 | must change — all 5 pass it |
| 48 | `WhatsAppOffered` on settings / allowance / log / console DTOs | wire | `/rappels`, channels sheet, strip, console fiche; `PlatformReadShape` | must change — read-shape name added |
| 49 | sentences with no channel (bell, `MessagingRefusals`, recall refusal, PC de secours) | text | `MessagingAllowanceWarningTests` | must change — test now refuses « WhatsApp » |
| 50 | the earlier walk's console heading wait | probe | `qa/promises/walk.mjs` | must change — waits on `#messaging-heading` |

### « Rappels » redesign, option A (owner, 2026-12-01)

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 51 | `INotificationRepository.GetClinicLogStatusCountsAsync` (new) | read, one GROUP BY | the log query only | must change — every `Mock<INotificationRepository>` of the log handler stubs it (2 test classes) |
| 52 | `ReminderLogDto.StatusCounts` (trailing, default null) | wire field | `/rappels` only (`reminderSettingsApi.log`) | unaffected elsewhere — additive |
| 53 | `reminder-sms-card.tsx`, `reminder-counters.tsx`, `messaging-allowance-card.tsx` deleted | components | `rappels-screen.tsx` only (grep) | must change — replaced by band / chips / sheet |
| 54 | `MessagingAllowanceHistory` → `ForfaitHistoryDialog` | component | `rappels-screen.tsx` only | must change |
| 55 | `#rappels-sms` anchor | deep link | empty log « Activer », old walks | must re-test — opens the sheet (redesign B2) |
| 56 | `ReminderLogTable` 3 → 5 columns, hinge `@lg` → `@2xl` | component | `/rappels` only | must re-test — C rows at 5 widths |
| 57 | « Paramètres » link card « Ouvrir « Rappels » » | link | — | must re-test — D1 |
| 58 | `qa/promises/walk.mjs` /rappels rows (A7, A8, A9, A10, B2, B3, C2b, E10, E11) | probe | — | superseded by `qa/redesign/walk.mjs` (A1, A3, A5, B3, B4, C) — annotated in the walk |

### New wording + « Nom du cabinet » (owner, 2026-12-01)

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 59 | `ReminderText.DefaultTemplate` | const | renderer (job, scheduler, preview), `CheckTemplate`'s « default always accepted », the DTO's `DefaultMessageTemplate` | must change — 2 tests pinned the old text (`ReminderTextTests`, `ReminderSchedulerTests`) |
| 60 | `Shape.Compose` drops an empty `{acte}`'s lead word | renderer | every cabinet wording with `{acte}` | must re-test — `ReminderSmsClinicNameTests` (5 forms + a non-word) |
| 61 | `ClinicReminderSettings.SmsClinicName` + migration | column | update command, provider, mapping | must change — `ApplyNonSecretSettings` untouched; set by its own method |
| 62 | `ResolvedReminderSettings.SmsClinicName` | model | `NotificationJob.RenderAsync`, `ReminderScheduler` | must change — both read it first |
| 63 | `UpdateReminderSettingsRequest.SmsClinicName` (tri-state) | wire | message sheet (sends), channels sheet (omits) | unaffected for the channels sheet — omitted = unchanged (tested) |
| 64 | `PreviewReminderTextRequest.ClinicName` | wire | sheet (draft), band hook (omits → saved) | must change — both |
| 65 | `GetClinicReminderSettingsQueryHandler` gains `IClinicRepository` | ctor | DI, 1 test class | must change |
