# console-usage-live — shipped notes

## The console's « Utilisation » page is computed when it opens, and the Cabinets list is not

`GET /api/platform/usage?day=AAAA-MM-JJ` (console listener, `PlatformConsole`) → `GetPlatformUsageQuery` →
`PlatformUsageReport.Build`, rendered by `console/app/utilisation/page.tsx`. One Tunisian day of every cabinet:
actions per hour, who acted (staff name, role, device), who only opened the app, RDV of the day, salle d'attente,
8 days, the week against last week, all-time record counts. The portfolio keeps reading the nightly counters
(`ClinicActivitySnapshot`); this page reads the audit log, appointments and sessions on every request.

- ⚠️ **« A real action » is `PlatformUsageRules.IsRealAction`**: the counter pass's actor rule
  (`PlatformCounterPass.CountsAsCabinetActivity` — no `job|`, `console|`, `restore|`) **plus** the automatic rows a
  person causes without doing work (`StaffNotification`, `PushDelivery`, `User` sign-ins, `DeviceRegistration`,
  `ClinicRelay`, `PatientLegacyHistoryEntry`). So this page's figures are **lower** than the portfolio's
  « Enregistrements 7 j » for the same days — the portfolio counts the bell and sign-in rows. Deliberate: the page
  replaces the owner's hand-made usage report, which always left those out.
- ⚠️ **Rules in C#, rows from SQL** — `PlatformCounterPass`' reasoning: the repository returns narrow projections
  (two weeks of audit rows, the day's appointments and sessions, staff, counts) and every rule is pure and unit-tested.
  The audit read is bounded by `PlatformUsageReport.AuditWindow` (Monday of last week → end of the chosen day).
- ⚠️ **Staff names on the console — owner's call, 2026-12-17.** The console otherwise names only a cabinet's admin.
  `StaffName`/`StaffRole` carry a `Staff` prefix in `PlatformReadShape` for the reason `Admin*` does. Never a patient,
  never an amount: payments count as actions but fall in « Autres ».
- ⚠️ **A staff account is matched by user id, then by e-mail within the same cabinet**; an unmatched row is
  « Compte supprimé ». The audit row's id does not always equal `Users.Id`.
- ⚠️ **Devices come from `SessionFamilies.LastRotatedAt`**, which keeps only a session's last renewal — for a past
  day a device is known only if the session was not used again since. The page says so.
- ⚠️ **Not written to the access journal**, like the Cabinets list (AC-3.5): one read across every cabinet.
- A blank stored cabinet name reads « Cabinet sans nom » (dev data has one); the Cabinets list does not do this.

QA: `qa/plan.md`, `qa/run-1.md` (3 minor, fixed), `qa/run-2.md` GREEN — isolated stack on a DB copy.
