# console-usage-live — shipped notes

## The console's « Utilisation » page is computed when it opens, and the Cabinets list is not

`GET /api/platform/usage?day=AAAA-MM-JJ` (console listener, `PlatformConsole`) → `GetPlatformUsageQuery` →
`PlatformUsageReport.Build`, rendered by `console/app/utilisation/page.tsx`. One Tunisian day of every cabinet:
actions per hour, who acted (staff name, role, device), who only opened the app, RDV of the day, salle d'attente,
8 days, the week against last week, all-time record counts. The portfolio keeps reading the nightly counters
(`ClinicActivitySnapshot`); this page reads the audit log, appointments and sessions on every request.

- ⚠️ **« A real action » is `PlatformUsageRules.IsRealAction`**: the counter pass's actor rule
  (`PlatformCounterPass.NonCabinetActorPrefixes` — `job|`, `console|`, `restore|`) **plus** `AutomaticEntityTypes`,
  which is the pointage's `AttendanceLockRules.NotWorkInTheJournal` (sign-ins, phones, punches, congés asked from
  home) **plus** the bell, push, relay pings, imported history and `FileUploadSession` (one photo was ~4 rows of upload
  mechanics). A unit test holds « superset of the pointage's set ». So this page's figures are **lower** than the
  portfolio's « Enregistrements 7 j ». A file or document **opened** (`AuditAction.Read`) is its own chip,
  « Consultations ».
- ⚠️ **The audit read is filtered in SQL** (`PlatformUsageRules.AuditCriteria`): the portfolio's cabinet ids
  (`ClinicId = ANY`, so `IX_AuditEntries_ClinicId_OccurredAt` serves the range), the three actor prefixes and the
  excluded types — `PlatformUsageQueryTranslationTests` pins it. The report still re-applies the rule in C#.
  Bounded by `PlatformUsageReport.AuditWindow` (Monday of last week → end of the chosen day).
- ⚠️ **The salle d'attente's all-time table is one SQL `GROUP BY` per cabinet**, never the visits themselves; the
  day card's waits are computed from that day's visits.
- ⚠️ **« Depuis l'inscription » is live too**, patients included (the portfolio's `Patients` is the nightly snapshot,
  so it is not used here). RDV = patient-bearing, not set aside, not cancelled; « À venir » = the day card's
  `UpcomingStatuses`; notes leave drafts and cancelled out; devis = **numbered**, not cancelled.
- ⚠️ **Today is compared with last week up to the same clock time** (`SameDaysLastWeekCount`), or a steady cabinet
  reads as a drop every morning. A past day compares whole days.
- ⚠️ **The same day is reused for 30 s** (`PlatformUsageController.ReuseFor`, `IMemoryCache`, keyed on the raw day);
  « Recalculer » sends `fresh=true`. A refusal is never reused. Owner's call 2026-12-17 (« short cache »).
- ⚠️ **Staff names on the console — owner's call, 2026-12-17.** The console otherwise names only a cabinet's admin.
  `StaffName`/`StaffRole` carry a `Staff` prefix in `PlatformReadShape` for the reason `Admin*` does. A blank name
  reads « Compte sans nom », **never the e-mail**. Never a patient, never an amount: payments fall in « Autres ».
  Every count field ends in `Count` so a bare word (`Upcoming`, `Day`) never pre-approves a future list of names.
- ⚠️ **A device is a word from a fixed list** (`PlatformUsageRules.DeviceLabel`): what `web/lib/auth/device-name.ts`
  can produce, else « Autre appareil ». The stored label is client text — any sign-in could put a sentence there.
- ⚠️ **A staff account is matched by user id, then by e-mail within the same cabinet**; an unmatched row is
  « Compte supprimé ». The audit row's id does not always equal `Users.Id`.
- ⚠️ **A session counts for a day when it was opened OR renewed that day**; « vu à » is its renewal in the day, else
  its opening. A session opened before the day and renewed only after it is still missed — the footnote says so, and
  a renewal is not proof of a person.
- ⚠️ **Not written to the access journal**, like the Cabinets list (AC-3.5). Asked again in review (staff names per
  hour): owner kept « no » on 2026-12-17.
- ⚠️ **Each chart's scroll box is `relative`**: the hour and day labels for screen readers are `sr-only`
  (absolute), and they widened the page 88 px at 320 px until it was. `check:responsive`'s
  `scroller-contains-its-absolutes` holds it.
- A blank stored cabinet name reads « Cabinet sans nom » (dev data has one); the Cabinets list does not do this.

QA: `qa/plan.md`, `qa/run-1.md` (3 minor, fixed), `qa/run-2.md` GREEN, `qa/run-3.md` GREEN after the 35-point
review (`reviews/feature-review.md`) — isolated stack on a DB copy.
