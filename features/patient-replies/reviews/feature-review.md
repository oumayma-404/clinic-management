# Feature Review: patient-replies

**Status:** COMPLETE
**Challenged:** Yes
**Date:** 2026-12-03
**Challenged Date:** 2026-12-03
**Parent Branch:** main (origin/main @ 73db679a — has not moved since the branch was cut)
**Merge Base:** 73db679a
**Files Reviewed:** 108 code files (+5 958 / −95) out of 169 (+14 829). Excluded: migration `.Designer.cs` + model
snapshot (read directly by the regression agent), QA screenshots, `features/**`, `CLAUDE.md` files.
**Review method:** 6 agents in parallel, adapted to this stack (no ROP): backend quality + Result idiom · security
(new anonymous surface) · business logic end to end · regression · Device & UX · flow & UX clarity (read the run-2
screenshots). Plus 3 gaps found by `/investigate-issue` the same day (marked K).
**Gate at review time:** 8 038 unit tests green · `tsc` green · `check:responsive` 95/95 green — none of them sees
findings 1–2, because the tests set the visit's status by hand instead of letting the minute job run.

## Challenge Summary

| Metric | Count |
|--------|-------|
| Original findings | 44 |
| Confirmed | 39 |
| Confirmed (adjusted) | 5 |
| Dismissed (false positive) | 0 |
| Dismissed (pre-existing) | 0 |
| **Final findings** | 44 |

Every finding was re-read in the full source file. Adjusted: #8 and #9 (Major → Minor), #35, #36, #37 (Minor → Suggestion).

## Findings

| # | Sev | Verdict | Area | File:line | Finding | Fix |
|---|---|---|---|---|---|---|
| 1 | Major | Confirmed (K1) | Logic | `api/ClinicManagement.Application/Features/PatientReplies/PatientReplyWindow.cs:66` · `web/lib/patient-replies.ts:76` | `AppointmentProgressJob` (`RunningCandidateQuery`) turns a not-arrived Scheduled/Confirmed visit `InProgress` at its start minute. `Evaluate`'s `stillAhead` then fails: after the start « Je serai en retard » is refused and the page reads « Ce rendez-vous est passé : ce lien n'est plus valable ». `LateGrace` (30 min) never runs. `replyBadge` drops « +15 min annoncé » from agenda + salle d'attente at the same minute. | One server rule « still awaiting the patient » = Scheduled/Confirmed, or InProgress set by the job (`VersionBeforeAutoAdvance` non-null) with no arrival, call-in or measured retard; use it in `Evaluate`, expose it on `PatientReplySummaryDto`, let `replyBadge` read it |
| 2 | Major | Confirmed (K2) | Logic | `api/ClinicManagement.Domain/Entities/PatientReply.cs:35` · `GetPatientRepliesQuery.cs:58` | A reply is not tied to the time it answered. A moved visit shows « Confirmé » for a time never confirmed; an open cancel request stays and locks the patient page at the new time (even from the new SMS's link); re-confirming the new time is swallowed by `SameAnswerAs`. | Store `AppointmentAtUtc` on `PatientReply`; an answer for another start no longer counts (window, `SameAnswerAs`, summary). Column goes in the unreleased migration |
| 3 | Major | Confirmed | Logic | `api/.../PatientReplies/PatientReplyRules.cs:98` (`ToSummaryDto`) · `web/components/visits/patient-reply-panel.tsx:120` | A request stays « open » unless the visit is Cancelled. Patient asked to cancel, came anyway, séance « Terminé »: the window still shows « Libérer le créneau », and `Completed → Cancelled` is legal (`Appointment.cs:391`), so one click cancels a treated séance with the motif « Annulé par le patient (SMS) ». Same for NoShow / arrived / in the chair; the Rappels log shows a red pill. | A request is open only while the visit is still awaiting the patient (finding 1's rule) |
| 4 | Major | Confirmed | Flow | `api/.../PatientReplies/Commands/KeepAppointmentCommand.cs:64` · `web/components/staff-chat/staff-chat-notices.tsx:100` | « Garder » and « Libérer » never touch the patient's staff message: the urgent notice stays on every other screen with « Je m'en occupe », so a colleague calls about a settled request. | When the desk keeps or cancels the visit, mark the patient's open message(s) for that appointment as taken by that user |
| 5 | Major | Confirmed | Device & UX | `web/components/appointment-calendar.tsx:962` · `web/app/salle-attente/page.tsx:45` · `web/lib/hooks/use-patient-replies.ts:34` | Both screens destructure only `replies`, never `failed`. A failed read shows no badge — reads as « nobody asked to cancel »; the hook sets `replies` to null on a failed re-read, and it re-reads on every Appointments event, so one blip wipes requests already on screen. | Keep the last good map on a failed re-read; show the screen's load-failure notice with « Réessayer » |
| 6 | Major | Confirmed | Security | `api/.../PatientReplies/Commands/AnswerReminderCommand.cs:101` | Only an identical latest answer is refused. On the visit's day Late 5 → Late 10 → Late 5 (or Confirmed ↔ Late) each records a row and posts an URGENT staff message (sound even when muted, push to every member) — 60/min per IP, all day, from one link. Accidental too: a patient correcting 5 → 10 → 15 rings three times. | Cap answers per visit (e.g. 6 → « Appelez le cabinet »); ring at most once per visit per ~10 min, or update the open unclaimed message in place |
| 7 | Major | Confirmed | Device & UX | `web/components/patient-reply/reply-screen.tsx:226` | On a failed send that is not a refusal (offline, 429) the panel stays open and the error renders above the three answer buttons — off screen below ~640 px of height once the patient scrolled to « Envoyer la demande d'annulation ». The spinner stops, nothing visible changes; a patient may leave believing it was sent. | Render the error inside the open panel, above its button (or scroll it into view + focus) |
| 8 | Minor | Confirmed (adjusted — was Major) | Logic | `api/ClinicManagement.API/BackgroundJobs/NotificationJob.cs:696` | The link is committed before `SendAsync`. While Tunisie SMS answers `Throttled` (breaker pause, daily quota) the row stays Pending and each tick mints a new live link that never left — breaks the `Throttled` arm's « no save at all » contract and grows the table (no purge). | Delete the attempt's link on a definite non-send (`Throttled`, `Blocked`, `NotConfigured`, `RecipientUnreachable`) |
| 9 | Minor | Confirmed (adjusted — was Major) | Flow | `web/components/appointment-calendar.tsx:2032` | On a 30-min block (`isVerySmall`, the default) a request is a 10 px icon only; the word shows only in Jour on blocks ≥ 48 px; the dashed red outline is faint on a coloured block. | A red « Annulation ? » pill when the block is wide enough (decide on width, not height) |
| 10 | Minor | Confirmed (K3) | Flow | `api/.../PatientReplies/Commands/AnswerReminderCommand.cs:131` | « Je serai à l'heure » after « en retard » rings nothing: the chat still says « en retard de 15 min », the agenda says « Confirmé ». | Owner decision: a non-urgent ring only when it replaces an announced retard |
| 11 | Minor | Confirmed | Logic | `api/ClinicManagement.Domain/Entities/PatientReply.cs:35` | Libérer answers the request only through the visit's status. Desk re-opens the visit (Cancelled → Scheduled): the request is open again (red outline, Libérer/Garder) and the re-sent reminder's link opens locked on « demande envoyée ». | Record on the reply that the desk cancelled (like `KeptAtUtc`) |
| 12 | Minor | Confirmed | Logic | `api/ClinicManagement.API/BackgroundJobs/NotificationJob.cs:392` | `MaxLeadTimes = 2`: a cabinet with two reminder times still sends the second SMS after an open cancel request — one SMS of the quota, « RDV demain » to someone who asked to cancel. | Hold the row while a request is open |
| 13 | Minor | Confirmed | Security | `api/ClinicManagement.API/Controllers/CspReportController.cs:48` | `IdSegment` masks GUIDs, digits and 24+ char tokens only: a CSP violation on `/r/K7p2Qx9m` (Chrome translate, an extension) logs the live code at Warning. | Mask the segment after `/r/`; add a test for `/r/AbCd1234` |
| 14 | Minor | Confirmed | Security | `api/.../PatientReplies/PatientReplyPages.cs:84` | Links never expire: a months-old code still returns first name, dentist, date. The guessable set grows with every SMS. | Same 404 once the visit ended more than 24 h ago |
| 15 | Minor | Confirmed | Logic | `api/.../PatientReplies/PatientReplyWindow.cs:64` | A visit removed with « Supprimer (créé par erreur) » keeps its status (only `DisregardedAtUtc` is set): its SMS + link still leave (pre-existing for the SMS) and an answer now rings about a visit the agenda hides. | Treat disregarded as `Over`; skip it in `NotificationJob` |
| 16 | Minor | Confirmed | Logic | `web/components/visits/visit-closure-list.tsx` · `web/lib/patient-replies.ts:76` | « À clôturer » never shows the answer: an unanswered request whose slot ended is closed « Absent » — a patient who cancelled becomes a no-show, and the mark then disappears. | Show the answer on the row; offer « Annulé (demande du patient) » |
| 17 | Minor | Confirmed | Flow | `web/components/patient-reply/reply-screen.tsx:61` | After the desk frees the slot at the patient's own request, the page says « Ce rendez-vous a été annulé par le cabinet. » — sounds like the cabinet cancelled on them. | « Votre rendez-vous est annulé, comme vous l'avez demandé. » when the latest answer is a request |
| 18 | Minor | Confirmed | Flow | `api/.../Messaging/ReminderText.cs:194` | « Répondre : » invites pressing Reply in the SMS app — to a one-way sender nobody reads. | Owner decision on wording (« Confirmer ou annuler : » costs 12 chars) |
| 19 | Minor | Confirmed | Flow | `web/components/patient-reply/reply-screen.tsx:358` · `PatientReplyPages.cs:117` | The cabinet's name is a small grey line, and `OwnClinicName` prints « votre cabinet » when there is none — little to recognise on an unknown link. | Cabinet name as the card heading; never print the fallback here |
| 20 | Minor | Confirmed | Breaking | `api/.../Common/Interfaces/IAuditActorProvider.cs:117` · `GetAuditEntriesQuery.cs:141` | Actor `patient|{linkId}` + `GroupBy(UserId)`: the journal « Auteur » filter gets one « Patient (lien du rappel SMS) » entry per link answered. | Collapse the patient prefix into one option |
| 21 | Minor | Confirmed | Logic | `api/.../PatientReplies/Commands/AnswerReminderCommand.cs:126` | Broadcast + ring run on the request token after the save: a dropped connection cancels the ring, and the retry is a « same answer » → the urgent alert is lost. | `CancellationToken.None` after the save |
| 22 | Minor | Confirmed | Logic | `api/.../PatientReplies/Commands/AnswerReminderCommand.cs:101` | Read-then-insert with no lock: two concurrent POSTs both insert and both ring. | Advisory lock per appointment; re-check under it |
| 23 | Minor | Confirmed | Code | `api/.../PatientReplies/Commands/AnswerReminderCommand.cs:153` | `TryParseDefined` rejects a leading digit only: « +2 » and « Late, Confirmed » still parse on the public endpoint. | Match exactly against `Enum.GetNames` |
| 24 | Minor | Confirmed | UX | `web/components/visits/patient-reply-panel.tsx:136` | « Garder » and « Appeler » inherit the panel's red text: three red buttons, the safe one doesn't stand out (A10, C4). | `text-foreground` on the two outline buttons |
| 25 | Minor | Confirmed | UX | `web/components/visits/patient-reply-panel.tsx:130` · `web/components/edit-appointment-dialog.tsx:1714` | « Libérer le créneau » opens « Annuler le rendez-vous ? » (two names, one action); the ⋯ menu's cancel resets the motif, dropping « Annulé par le patient (SMS) : … » while a request is open. | One name; prefill the motif on every cancel path while a request is open |
| 26 | Minor | Confirmed | UX | `web/components/patient-reply/reply-screen.tsx:234` | After « en retard », the big filled button is « Je serai à l'heure » — the undo sits where the thumb lands. | Outline style |
| 27 | Minor | Confirmed | UX | `web/components/appointment-calendar.tsx:2489` · `:2266` | Month cell slices by time: a request hides under « +9 autres »; the phone month chip shows no mark. | Requests first in the cell, or counted in « +N » |
| 28 | Minor | Confirmed | UX | `web/components/rappels/reminder-log-table.tsx:312` | The patient's own note (« Autre raison ») is only in a hover `title` — unreadable on a tablet. | Print it under the reason |
| 29 | Minor | Confirmed | UX | `web/components/rappels/reminder-message-sheet.tsx:367` · `:174` | The « Lien pour répondre » switch, and its save, exist only once the preview answered; a failed preview hides it. | Carry `replyLinkOffered` on the settings read |
| 30 | Minor | Confirmed | UX | `web/components/edit-appointment-dialog.tsx:1268` · `patient-reply-panel.tsx:75` | The panel renders nothing until its own fetch returns, then pops in ~100 px above « Statut ». | Seed it from the agenda's map, or place it below Statut |
| 31 | Minor | Confirmed | UX | `web/components/visits/patient-reply-panel.tsx:79` · `:114` | « Réessayer » is a bare link (~20 px) on touch; the answer-date line at `opacity-80` falls under 4.5:1. | `touch-target`; drop the opacity |
| 32 | Minor | Confirmed | UX | `web/components/appointment-calendar.tsx:1846` · `:4031` | The dashed outline overrides the keyboard focus ring; `ReplyMark` is `shrink-0`, so at 820 px with 2–3 lanes the word pushes the name and « ⋯ » out. | A focus style that wins; pill `min-w-0 shrink` |
| 33 | Minor | Confirmed | UX | `web/components/patient-reply/cancel-reasons.tsx:60` | The note counter is `aria-live`: read aloud on every keystroke. | Announce only near the limit |
| 34 | Minor | Confirmed | UX | `web/app/r/[code]/page.tsx:9` | The page renders only in the browser: where the bundle cannot run, « Chargement… » forever — not even the phone number. | Server-render the visit + `tel:` link; buttons need JS only |
| 35 | Suggestion | Confirmed (adjusted — was Minor) | UX | `web/components/patient-reply/late-picker.tsx:36` | The picked chip changes border + text colour, but its fill is close to the others. | A check icon or the solid selected style of `appointment-late-arrival-chips.tsx` |
| 36 | Suggestion | Confirmed (adjusted — was Minor) | UX | `web/lib/patient-replies.ts:43` | « Confirmé » also names a status — but a legacy one no transition reaches now; « +15 min », « Gardé » are terse in Rappels. | « Confirmé (SMS) », « Retard 15 min », « RDV gardé » |
| 37 | Suggestion | Confirmed (adjusted — was Minor) | Code | `api/.../PatientReplies/PatientReplyAlert.cs:105` | Re-derives « is the desk open » beside the private `StaffConversation.DeskIsOpen`; this copy also requires an ACTIVE secretary — the stricter, better answer for a ring. | One predicate on `StaffConversation`, with the active check |
| 38 | Suggestion | Confirmed | UX | `web/components/patient-reply/reply-screen.tsx:248` | Late takes 3 taps; « Prévenir le cabinet » falls below the fold at 320 px; « Plus de 30 minutes ? Appelez… » is helper text. | Send on the chip tap; drop the helper line |
| 39 | Suggestion | Confirmed | Flow | `web/components/visits/patient-reply-panel.tsx:120` | « Je veux un autre jour » is filed as a cancel and the filled button is « Libérer ». | For that reason: « Appeler » first, « Changer de jour » |
| 40 | Suggestion | Confirmed | UX | `api/.../PatientReplies/PatientReplyRules.cs:108` | The ring says « Annulation demandée » then « demande d'annulation : … ». | Body: name · time · « Je suis malade » |
| 41 | Suggestion | Confirmed | UX | `api/.../Clinics/Queries/PreviewReminderTextQuery.cs:123` | The sheet preview shows `/r/********` — looks broken. | Show the sample code in the preview |
| 42 | Suggestion | Confirmed | Flow | `api/.../PatientReplies/PatientReplyAlert.cs:76` | A request for a visit 10 days away rings URGENT, like a patient late now. | Owner decision: urgent only for today/tomorrow |
| 43 | Suggestion | Confirmed | UX | `web/components/patient-reply/reply-screen.tsx:193` | ~15 strings; many patients read Arabic better. | Owner decision: « عربي » switch |
| 44 | Suggestion | Confirmed | Code | `late-picker.tsx:21` · `StaffChatPushQueue.cs:79` · `ReminderReplyLinks.cs:35` · `IAuditActorProvider.cs:140` · `PatientReplyRules.cs:24` | Radiogroup without arrow keys; chat-category rule in Infrastructure; issuing behind an Infra seam; dead `IsPatient`; hard-coded « 5 à 30 ». | Tidy |

## Overall

- **Patient flow:** easy — three big buttons, the answer is acknowledged. Weak spots: #1 (late after start), #17 (« annulé par le cabinet »), #19 (cabinet name).
- **Desk flow:** mostly easy — notice → « Voir le rendez-vous » → panel. Weak spots: #4 (ring not cleared), #3 (a finished visit can be « libéré »), #9 (request hard to see on a 30-min block).
- **UI:** clean and calm. Small noise: three red buttons, the ring text twice.

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 0 |
| Major | 7 |
| Minor | 27 |
| Suggestion | 10 |
| **Total** | 44 |
