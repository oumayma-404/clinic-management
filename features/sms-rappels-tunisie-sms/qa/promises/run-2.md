# QA run 2 — Rappels : ce qui a été promis (pass « à fond »)

**Date:** 2026-11-30
**Plan:** `plan.md` + « Run 2 additions » (23 + 16 scenarios) · driver `walk.mjs` (same file, extended) · shots `shots/`
**Code under test:** `feature/sms-rappels` ff8d9dea + the preview fix (console cancel preview: « forfait » = the month's
forfait, carried messages counted only in « restants / épuisé »), uncommitted at the time of the run
**Environment:** isolated — API `:5099` (console site `:5444`) on a fresh DB copy `clinic_sms_qa` (migrated to
`20261130093306`), throwaway bucket, Tunisie SMS pointed at a fake gateway `127.0.0.1:5959`; web `:3099`; console
`:3444`. Shared stack and `clinic_management` untouched. Peers live: `clinic-management-d2` (busy), `-ac`, `-bf`, `-41`,
`anakin-cc` — none on these ports or this DB.

## Outside the browser (before the drive)

| Check | Result |
|---|---|
| unit suite, unfiltered | 7 724 ✅ (+10 new: daily pass and dispatcher carry, warnings on what can be spent, cabinet read with carry and with the option off, history with carry, console preview-equals-cancel with carry, signup opens at 0) |
| migration data rules on crafted cabinets (`clinic_sms_mig`) | 12/12 ✅ — provisioned → 0 this month and month row refolded (incl. a top-up of 30); vendor-recorded 300 → option ON, untouched; vendor-recorded 0 → OFF, nothing added; no-ledger cabinet untouched; older months keep a null carry |
| verify-schema after the migration | messaging checks ✅ (other DRIFT lines pre-existing: audit chain, fiche backfill, key ring) |
| migration rollback | its 4 entries cancelled, both columns dropped ✅ |

## Probe fixes made during the run (not source changes)

| Symptom | Cause | Fix |
|---|---|---|
| E1 « send failed » ×3 → Failed | the hosted profile's egress guard refuses any internal address, by design and with no setting — so the fake gateway on 127.0.0.1 is unreachable | E1 asserts « not held — handed to the gateway »; the gateway half is ⏭ |
| E3 / E2 « not released », E19, E16 « 0 carried » | my SQL carry (140 on November with no month behind it) was **correctly** recomputed to 0 by the next forfait change | arranged a real October row that leaves 140 (200 granted, 60 sent) |
| E18 timeout | « Séance terminée » for a visit that ended mid-walk; then a wait on an older toast | re-snooze before every web screen; wait on a live sonner toast |
| D1 « no figures » | `?search=` does not filter the console list | assert on Ibn Khaldoun's own row |

## Scenarios (second drive)

91 checks ✅ · 1 ⏭ · 3 ❌ (G1 real; E18 and D1 probe, fixed for run 3). Highlights:

| ID | Outcome | Evidence |
|----|---------|----------|
| G1 | ❌ | the 2 visits booked while the option was off still have **no** SMS row after « Activer » |
| E13 | ✅ | « La veille » + « 12 h avant » saved → 2 SMS rows; back to one → 1 |
| E4 | ✅ | « presque épuisé » lists « 540 / 590 », « épuisé » does not; fiche Ce mois-ci 590 · Reportés 140 · Restants 50; `/rappels` « 50 restants sur 590 » — `E4-*.png` |
| E1 | ✅ / ⏭ | gate let it through (`1|1|SMS send failed` = the egress guard); gateway content not reachable locally |
| E7 | ✅ | preview « son forfait de ce mois passera à 400 rappels » + « épuisé » — `E7-cancel-preview.png` |
| E3 | ✅ | « Votre forfait est épuisé … un nouveau forfait s'ajoute le 01/12/2026 »; row held « Forfait de rappels épuisé »; released by « Ajouter chaque mois » +10 |
| E2 | ✅ | parked « Rappels non inclus dans l'abonnement de ce cabinet », shown on `/rappels`; double-click « Activer » → 1 journal row, 1 entry; released |
| E8 | ✅ | « Remplacer » 300 → this month stays 460, « Prend effet en décembre 2026 » |
| E9 | ✅ | « Complément ponctuel » 30 → Ce mois-ci 460 → 490, forfait mensuel unchanged; double-clicked save → 1 entry |
| E6 | ✅ | journal « Rappels inclus » / « Rappels retirés » |
| E10 / E11 | ✅ | secretary and doctor see the figures on `/rappels`, neither gets the card |
| E15 | ✅ | `/rappels`, `/settings` card, console fiche at 390×844, 820×1180, 1180×820: no overflow |
| E19 / E16 | ✅ | history « (dont 140 reportés) » fits at 320; `messaging-report` « 140 carried over » |
| E18 | ❌ probe | product checked by hand: pause → « Rappels SMS enregistrés », « Désactivés »; resume → « Activés » |
| D1 | ❌ probe | screenshot: Ibn Khaldoun « 590 / 630 », the others « Non inclus » — correct |
| D4 | ✅ | `monthly-allowance-matches-ledger` and `carried-in-matches-chain` green |
| all run-1 rows | ✅ | unchanged |

## Findings

| # | Severity | What | Repro → expected vs actual | Owner |
|---|---|---|---|---|
| F1 | major | Switching a cabinet ON gives no SMS to the visits it had already booked | book 2 visits while off, « Activer » → expected each has its 24 h SMS; actual none (reminders are only scheduled when a visit is created or edited) | `SetClinicRemindersIncludedFromConsoleCommand`; `IReminderScheduler.ScheduleForAppointmentAsync` |
| F2 | major | The console's cancel dialog tells the vendor « ses rappels SMS continuent normalement » when the forfait runs out — false: SMS are held too | open « Annuler cette allocation » on an entry whose loss exhausts the month → sentence names WhatsApp only and says SMS continue | `console/components/cancel-allowance-dialog.tsx:264,266,294-295` |
| F3 | minor | The cabinet's bell says « Forfait de rappels **WhatsApp** — 80 % utilisés » / « … rappels WhatsApp … est épuisé » although SMS count too | cross a threshold | `NotificationGenerator.cs:1318-1345` |
| F4 | minor | The console's filter group is labelled « Rappels WhatsApp » | open `/cabinets` | `console/components/portfolio-filters.tsx:156` |

## Observations (off-plan)

| # | What | Note |
|---|---|---|
| O1 | console « 1 Issue » | React dev `eval` warning under the console CSP, every page — dev only, pre-existing |
| O2 | switch entries read « · offert » | the history prints « offert » for any entry with no amount, as for provisioned ones |
| O3 | a real send cannot be exercised on this machine | the egress guard refusing 127.0.0.1 is the guard working as designed |

**Status: RED (4 findings)**

## Fixes applied (cycle 2)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F1 | confirmed | reminders are enqueued only when a visit is booked or edited; nothing re-enqueued when the option, the pause or the send times changed | `IReminderScheduler` + `ReminderScheduler.ResyncUpcomingForClinicAsync`, `SetClinicRemindersIncludedFromConsoleCommand`, `UpdateClinicReminderSettingsCommand` | additive member, one implementation; 2 new callers; rows 40–42 |
| F1 (extra) | found while fixing | a re-sync of a visit already reminded would add the « send now » fallback → 2nd SMS | same — already-reminded visits are skipped | unit-covered |
| F2 | confirmed | console cancel dialog wording predates SMS counting | `console/components/cancel-allowance-dialog.tsx` | text only; row 44 |
| F3 | confirmed (worse than filed) | bell said « WhatsApp » and « Vos rappels SMS ne sont pas concernés » — false | `NotificationGenerator.cs` + `MessagingAllowanceWarningTests` (now fails on the false claim) | dedupe keys on columns, not text; row 43 |
| F4 | confirmed | legend predates SMS counting | `console/components/portfolio-filters.tsx` | text only; row 44 |

**Guards added:** `MessagingAllowanceWarningTests` asserts « SMS et WhatsApp » and refuses « SMS ne sont pas concernés »; 4 scheduler tests + 3 settings-save tests + switch on/off/repeat verify the re-sync.
**Gates after the last edit:** dotnet test 7 731 ✅ · console check:responsive ✅ · tsc ✅ · build ✅ (web unchanged)
**New walk rows:** E13 (a visit booked before the send-time change follows it, both ways) · E18 (a visit booked during the pause gets its SMS on resume)
