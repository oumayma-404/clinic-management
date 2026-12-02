# Rappels activés : le cabinet est prévenu — what shipped

Owner's ask (2026-12-02): when the vendor switches a cabinet's reminders on, its doctor gets an e-mail and a
« Nouveauté ». Decisions in `spec.md` (D1 personal Nouveauté · D2 console button for cabinets switched on before ·
D3 every off → on is announced).

- **A news can be one cabinet's announcement.** `PlatformNewsBroadcast.AudienceClinicId` (null = every cabinet, as
  before) + `Topic` (`General = 0`, `RemindersActivated = 1`, appended only). Migration `AddPlatformNewsAudience`:
  two columns + one index, no backfill — every existing news stays « everyone ».
- ⚠️ **`AudienceClinicId` is not a tenant column**: no query filter, no FK. The console reads it system-wide, and the
  vendor's record of a send outlives the cabinet (`ClinicPurge.SurvivesByDesign`).
- ⚠️ **One rule for « what this cabinet's page shows »** — `PlatformNewsRepository.VisibleInApp(clinicId)`, read by
  the list, the unread badge and « marquer lu ». A fourth read that forgets it shows one cabinet's announcement to
  every cabinet, or makes the badge and the page disagree. `InAppNewsTests` keys its mocks on the reader's clinic.
- **The switch stages the announcement in its own save** (`IRemindersAnnouncer.StageAsync`), stamped with the switch's
  instant; the controller queues `PlatformNewsDispatchJob`. A repeated switch records nothing, so a double tap
  announces nothing.
- **« The current activation »** = an announcement recorded at or after `ClinicSubscription.RemindersIncludedChangedAtUtc`
  (`RemindersActivatedAnnouncement.BelongsToCurrentActivation`) — the console's status line and « Envoyer l'annonce »
  both ask it.
- **No address or no SMTP still announces in the app**: `CreateForClinic` accepts 0 recipients and settles at once.
  A product news (`Create`) still refuses 0 recipients.
- **The console history lists product news only** (`ListAllAsync` filters `AudienceClinicId == null`); a cabinet's
  announcement shows on its own file, « Rappels » box.
- The e-mail opens on « Bonne nouvelle pour votre cabinet : » (`PlatformNewsEmail.IntroFor(topic)`); a product news
  reads exactly as before. `PlatformNewsDraft.From` carries the topic, so a resumed send keeps it.
- The how-to points at « Rappels » (« Modifier le message ») — and deliberately not at « Modifier » (the delay): the
  owner does not advertise changing the 24 h for now (2026-12-02); the control itself stays. Not
  « Paramètres ».
