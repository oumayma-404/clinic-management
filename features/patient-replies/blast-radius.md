# Blast radius — patient replies

Written before the first edit (2026-12-03), against `origin/main` @ `73db679a`.

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `StaffConversation.Alerts` / `OffersClaim` | shared predicate | every staff-chat message, call-in, arrival, `StaffChatInbox`, web `desk.ts` `claimViewFor` | must change web `claimViewFor` (patient arm) · must re-test chat + call-in (tier D). New arm only; existing arms untouched |
| 2 | `ReminderText.Render` | SMS composer | `NotificationJob`, `PreviewReminderTextQuery`, `ReminderTemplateRules.CheckTemplate`, `ReminderScheduler` preview | unaffected — `Render` keeps its contract; the link goes through a new `RenderWithLink`. must re-test preview + settings save |
| 3 | `NotificationJob` render/send block | the only SMS sender | the reminder log (reads `Notification.Message`), `ReminderMessage.AnnouncesStaleMoment` (reads the date) | must re-test: stored text is masked, date parse unaffected (code is after the date) |
| 4 | `ClinicReminderSettings` + new `ReplyLinkDisabled` | settings row, tri-state DTO | `ResolvedReminderSettings`, `ReminderSettingsProvider`, settings DTO/mapping/command, web `reminder-settings.tsx`; archive excludes this table | must change all of them in this commit (tri-state: null = unchanged) |
| 5 | `NotificationCategory` (append `PatientReply`) | persisted enum (int) | `StaffNotificationRules.ReachesALockedPhone` / `PushLabel` (throwing switches), web `notification-panel.tsx` `CATEGORY_ICON` (Record over the TS union) | must change: both C# switches + the TS union and icon map |
| 6 | `AuditActor` (new `patient|` prefix) | audit actor string | `AuditLabels.Actor`, `PlatformCounterPass`, `GetAuditEntriesQuery.IsSystemActor`, `AutomaticWriteInterceptor` | must change labels + counter pass + system-actor test; interceptor unaffected (patient path never writes an appointment) |
| 7 | `public-routes.ts` (prefix list) | route gate | `middleware.ts`, `clinic-guard.tsx`, `session.tsx`, N24 | must change N24 · must re-test login, `/pointage` public, `/rappels` guarded |
| 8 | Realtime key `patientreplies` | mirrored set | `clinic-hub.ts`, `RealtimeResourceResolverTests` | must change both sides |
| 9 | Two anonymous endpoints | auth allow-list | `ControllerAuthorizationCoverageTests`, `SystemWideCallerCoverageTests` | must change both lists |
| 10 | New capability `ServesPatientReplyLinks` | deployment profile | `DeploymentProfileCoverageTests` | must change |
| 11 | New tables `PatientReplies` / `PatientReplyLinks` | migration, archive, relay | `ClinicArchiveScope.Excluded` (link excluded), `SecretProtectionCoverageTests` (`TokenHash`), archive/relay coverage tests | must change · verify-schema before/after |
| 12 | Agenda card render (`appointment-calendar.tsx`) | the busiest screen | grid block, phone block, month chip | must re-test at 390 / 1180 / 1440 (tier D) |

Not touched on purpose: `Appointment` (no write from the patient path), `AppointmentStatus` (no new member),
`Notification` (no new column).
