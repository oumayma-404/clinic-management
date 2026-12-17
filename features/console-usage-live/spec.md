# Feature Specification: Console « Utilisation » — usage computed when the page opens

**Status:** APPROVED
**Type:** Small
**Created:** 2026-12-17
**Scope:** Full
**Feature:** A console page that shows, for one day, how every cabinet used the app — read from the database at the moment it is opened.

## Overview
Today the owner gets the daily usage report as a hand-made page. This moves it into the vendor console as « Utilisation »:
open it and the figures are computed then, unlike the Cabinets list, which shows the nightly counters. Same content as
the report (who worked, when, on what device, RDV of the day, salle d'attente, week), with no patient detail and no money.

## What Changes
- New console page **/utilisation**, linked « Utilisation » in the console header beside « Journal des accès ».
- **Day**: today by default; ‹ previous / next › and a date field to open any past day (Tunis day, 00:00–24:00).
- **Top figures**: cabinets that worked, real actions, visits « arrivé », actions this week so far vs the same days last week.
- **Hour strip**: real actions per hour per cabinet, for the hours that have activity.
- **One block per cabinet that worked or opened the app**:
  - who acted: staff name, role, actions, first–last time;
  - who opened without recording, and on which device (« Application Windows », « Safari sur iOS »…);
  - actions by kind: RDV booked / changed, « arrivé », called in, fiches (saisie libre included), notes, devis, new patients, documents, files, bons de labo, liste d'attente, stock;
  - RDV of the day: patient RDV, done, with a fiche, absent, « Séance passée », still to come, cancelled.
- Cabinets with no activity that day: one line, « pas ouvert ».
- **Last 8 days** (all cabinets) and a **week table** per cabinet: each day Mon → chosen day, week so far, last week.
- **Salle d'attente**: per cabinet that day: arrivé, called in, walk-ins, average and longest wait. All-time totals beside it.
- **Totals** per cabinet: patients, RDV, RDV ahead, fiches, devis, notes, documents, files.
- The time of the calculation is shown (« calculé à 10:43 »).
- « Real action » is defined once on the server:
  - counted: rows written by a person at the cabinet;
  - left out: job and console actors, and automatic rows (notifications, push, device registration, relay pings, sign-in rows);
  - left out: old-software history lines.

## Acceptance Criteria
- **AC-1:** An action recorded at a cabinet at 10:00 shows on the page opened at 10:01; no nightly counter is read.
- **AC-2:** A cabinet whose only rows that day come from jobs (reminders, backups) or from the console shows 0 actions.
- **AC-3:** For each cabinet the page names each staff account with its role, action count and first–last time. Accounts that opened the app that day without recording anything are listed with their device.
- **AC-4:** No field returned can hold a patient's name, an appointment's or document's content, a note's text, or an amount. `PlatformReadShapeTests` passes with only the new names declared. No money figure or money word on the page.
- **AC-5:** `?jour=YYYY-MM-DD` shows that Tunis day; a future or malformed day gets a message, not a blank page.
- **AC-6:** Weeks start on Monday; « semaine dernière » is the whole previous week, and the comparison figure is the same days of last week.
- **AC-7:** A failed read says the usage could not be read. It never shows zeros.
- **AC-8:** At 320 px each cabinet is a card with no horizontal page scroll; the hour strip scrolls inside its own box; every control is ≥ 44 px on a coarse pointer.
- **AC-9:** The reads cover only the chosen day and the two weeks it falls in, never the whole audit log.

## API Contract
### GET /api/platform/usage?day=YYYY-MM-DD&fresh=true
Console port only, `PlatformConsole` policy, `day` optional (default: today, Tunis), from 2020-01-01. The same day
is reused for 30 s unless `fresh=true` (« Recalculer »).
Response 200 (as shipped): `{ usageDay, dayLabel, previousUsageDay, nextUsageDay, computedAt, usageFigures, usageCabinets[ { clinicId, name, city, coverLabel, actionCount, firstActionAt, lastActionAt, actionHours[], staffAccounts[], actionKinds[], dayAppointments, dayWaitingRoom } ], idleCabinets[], lastDayCounts[], weekDayLabels[], usageWeekRows[], waitingRoomRows[], totalsRows[] }`
Errors: `400 usage_day_invalid` · `400 usage_day_in_future`

## Data / Schema Changes
- No table, no column, no migration.
- New names in `PlatformReadShape`, each one reviewed. Staff fields carry a `Staff` prefix (`StaffName`, `StaffRole`), the same way `Admin*` is kept apart from a patient's name.

## Device Behaviour
- **Leading device:** desk (the owner's laptop, ~730 px tall).
- **Narrow width (< 640):** each cabinet block is a card; tables become label/value rows; the hour strip and 8-day strip scroll inside their box.
- **Touch:** nothing is hover-only; every figure is written as text beside its bar.

## Out of Scope
- My hand-written notes (« À surveiller », habits). The page shows figures only.
- The detailed dashboard's habits (how far ahead people book, how long before a fiche is written).
- Server health from the API log (errors, conflicts): not in the database.
- Auto-refresh: reload the page to recompute.
- Hiding the owner's test cabinets: every cabinet is listed, and idle ones are collapsed.
- Recording each page open in « Journal des accès »: like the Cabinets list, this is one read across all cabinets.

## Edge Cases (Critical only)
- An import day counts as a big day (only old-software history lines are left out).
- A staff account deleted since then shows as « compte supprimé ».
- A day where nobody worked: the page says so, with every cabinet as « pas ouvert ».
