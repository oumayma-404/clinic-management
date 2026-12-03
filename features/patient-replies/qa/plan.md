# QA plan — Réponses des patients au rappel SMS

**Written:** 2026-12-03
**Change under test:** `feature/patient-replies` — `73db679a..91348c62` (4 commits)
**Rendering files in the diff:** 15 — `app/r/[code]/*`, `components/patient-reply/*`, `components/visits/patient-reply-panel.tsx`,
`edit-appointment-dialog.tsx`, `appointment-calendar.tsx`, `rappels/reminder-log-table.tsx`, `rappels/reminder-message-sheet.tsx`,
`staff-chat/staff-chat-notices.tsx`, `waiting-room/waiting-room-board.tsx`, `waiting-room/arrival-search.tsx`, `app/salle-attente/page.tsx`
**Blast-radius table:** `features/patient-replies/blast-radius.md` (rows 1, 2, 3, 7, 12 marked `must re-test`)
**Budget:** large (new public page + 6 desk surfaces + a scheduling write) → tiers A, B, C, D · 30 scenarios

**Stack:** isolated — API `:5093` on `clinic_replies_qa` (copy of `clinic_sms_qa`, migrated to 204), web `next dev :3093`,
own playwright-core Chrome. Clinic `f64a8a75…` (Ibn Khaldoun). Desk = `qa.secretary@ibnkhaldoun.test`, dentist =
`qa.doctor@ibnkhaldoun.test` (Dr Nadia Trabelsi, doctor `9ed3d280…94`). Password-only accounts.

**Arrangement (each run, fresh):** the doctor's token (read ONCE) creates 6 patients and 6 visits for Dr Trabelsi through
the API (`allowOutsideWorkingHours`, `allowOverlap`):

| Visit | When | Used by |
|---|---|---|
| V1 | today, now + 15 min | confirm, late, ring, claim, salle d'attente |
| V2 | tomorrow 10:00 | no « retard » offered, reminder log row |
| V3 | tomorrow 11:00 | cancel request → « Libérer le créneau » |
| V4 | a day 3–12 days ahead, 08:00 (a month cell of its own) | cancel request (« Autre raison » + note) → « Garder le rendez-vous » |
| V5 | yesterday 10:00 | link over |
| V6 | tomorrow 15:00, then cancelled by the cabinet through the API | cancelled-by-cabinet page |

⚠️ **Links are minted in SQL**, not by the SMS job: the copy has no reminder outbox and no SMS may leave the machine. Each
visit gets one `PatientReplyLinks` row whose `TokenHash` is `sha256(code)` of a code the walk chose — the row the job
writes. The SMS composer is covered by `ReminderText` / `NotificationJob` unit tests and by the sheet's preview (A10).
One `Notifications` row (SMS, sent) is inserted for V2 so the « Rappels » log has a row to read.

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | `/r/{V1}` (no session) | open the link in a fresh context | « Bonjour {prénom}, », the day, the time, 3 buttons « Je confirme ma présence » · « Je serai en retard » · « J'annule »; URL stays `/r/…` | browser | 390 |
| A2 | `/r/{V1}` | « Je confirme ma présence » | status « Merci ! Votre présence est confirmée. »; the confirm button is gone | browser | 390 |
| A3 | — | read back | `PatientReplies` row `Kind = Confirmed` for V1; **no** `StaffMessages` row from `patient` for V1 | sql | — |
| A4 | `/appointments` day view (secretary, open BEFORE A2) | wait for realtime | V1's block carries a « Confirmé » mark and its accessible name ends with « Présence confirmée par le patient » — no reload | browser | 1440 |
| A5 | `/r/{V1}` | « Je serai en retard » → 15 → « Prévenir le cabinet » | « Le cabinet est prévenu : vous arriverez avec 15 min de retard. »; button now « Changer le retard annoncé » | browser | 390 |
| A6 | secretary's page | wait for realtime | an urgent staff-chat notice naming the patient and « 15 min », with « Je m'en occupe »; the agenda block shows « +15 » | browser | 1440 |
| A7 | notice | « Je m'en occupe » | the notice leaves the screen; SQL: the message is claimed by the secretary | browser + sql | 1440 |
| A8 | `/r/{V3}` | « J'annule » → « Je suis malade » (1st reason) → « Envoyer la demande d'annulation » | « Votre demande d'annulation est envoyée au cabinet. » + the reason; no answer button left | browser | 390 |
| A9 | secretary's agenda (tomorrow) | wait for realtime | V3's block has the dashed red outline and its name ends with « Annulation demandée : … »; a notice rang | browser | 1440 |
| A10 | `/appointments?…` V3's RDV window | open it | panel « Annulation demandée : {raison} » at the top, buttons « Libérer le créneau » · « Garder le rendez-vous » · « Appeler » (`tel:` link) | browser | 1440 |
| A11 | V3's RDV window | « Libérer le créneau » | the confirm (alertdialog) shows « Motif : Annulé par le patient (SMS) : {raison} »; confirming cancels | browser | 1440 |
| A12 | — | read back | V3 `Status = Cancelled`, `CancellationReason` = that motif | sql | — |
| A13 | `/r/{V4}` then V4's RDV window | cancel with « Autre raison » + note « Voyage imprévu » → desk « Garder le rendez-vous » | panel reads « …rendez-vous gardé »; V4 still Scheduled; patient page re-opened reads « Le cabinet a gardé votre rendez-vous. » and offers confirm + cancel again | browser | 1440, 390 |
| A14 | `/rappels` | open the log | V2's row shows « Réponse » = « Confirmé » (after V2 is confirmed through its link) | browser | 1440 |
| A15 | `/rappels` → « Modifier le message » | read the sheet | switch « Lien pour répondre : confirmer, retard, annuler » present and ON; the phone preview ends with a « Répondre : localhost:3093/r/… » line | browser | 1440 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | `/r/ZZZZZZZZZZ` | open | « Ce lien n'est pas valable. Appelez le cabinet si besoin. » (alert), no button | browser | 390 |
| B2 | `/r/{V2}` | open | confirm + cancel offered, **no** « Je serai en retard » (not the visit's day) | browser | 390 |
| B3 | `/r/{V5}` | open | « Ce rendez-vous est passé : ce lien n'est plus valable. », no answer button | browser | 390 |
| B4 | `/r/{V6}` | open | « Ce rendez-vous a été annulé par le cabinet. », no answer button | browser | 390 |
| B5 | `/r/{V3}` after A8, before A11 | reload | still « demande d'annulation est envoyée », no button (final on the patient side) | browser | 390 |
| B6 | API | `POST /public/replies/answer` Late 15 on V2 | refused (4xx, French `error`), nothing written | api + sql | — |
| B7 | API | `POST /patient-replies/{V2}/keep` (nothing to keep) | refused with `code = reply_nothing_to_keep` | api | — |
| B8 | sheet switch | turn « Lien pour répondre » OFF, Enregistrer | SQL `ReplyLinkDisabled = true`; `/r/{V2}` then reads « Pour répondre, appelez le cabinet. »; turned back ON → buttons again | browser + sql | 1440, 390 |
| B9 | RDV window | the replies read fails (route returns 500) | « La réponse du patient au rappel n'a pas pu être lue. » + « Réessayer »; the rest of the window works | browser | 1440 |
| B10 | `/r/{V2}` in the SECRETARY's signed-in context | open | the same patient page (no redirect, no « Session expirée ») | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px floor | patient page with the late panel open | no horizontal scroll; every button ≥ 44 px tall | browser | 320 |
| C2 | desktop | patient page | one centred column ≤ 448 px | browser | 1440 |
| C3 | latest answer wins | V1: after « retard », « Je serai à l'heure » | page back to « présence est confirmée »; agenda mark back to « Confirmé », « +15 » gone | browser | 390, 1440 |
| C4 | owner's laptop | V4's RDV window at 1536 × 730 | the reply panel is the first thing in the body; footer buttons visible without scrolling the page | browser | 1536×730 |
| C5 | Rappels hinge | log at 820 (cards) and 1440 (table) | « Réponse » is a card field at 820 and a table column at 1440; no sideways scroll | browser | 820, 1440 |
| C6 | month view | V4 (request open) in Mois | its chip carries the dashed outline | browser | 1440 |

## Tier D — regression sweep

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #1 staff chat | « Messages » panel | the patient's message is in a thread with the patient chip; an ordinary text sent by the secretary appears | browser | 1440 |
| D2 | #2 preview | the sheet's preview | renders the cabinet's message text (A15) with no error banner | browser | 1440 |
| D3 | #3 stored text | `Notifications.Message` of any sent reminder | never holds a live code (only masked) — checked on the V2 row's reader: the log shows no `/r/` code | browser | 1440 |
| D4 | #7 public routes | `/login`, `/pointage` signed out; `/rappels` signed out | login renders; `/pointage` stays public; `/rappels` redirects to `/login` | browser | 1440 |
| D5 | #12 agenda | day / week / month | blocks render, no page-level horizontal scroll, screenshots read | browser | 390, 1180, 1440 |
| D6 | salle d'attente | `/salle-attente` | V1 in « À venir » carries « Confirmé » (or « +15 min annoncé » while late); lanes render | browser | 1440 |

## Not covered, and why

| Area | Why not |
|------|---------|
| The SMS job minting a link | no SMS may leave the machine and the copy has no outbox; covered by `NotificationJob` / `ReminderText` unit tests and A15's preview |
| Phone push (« Réponse d'un patient ») | needs a paired phone; push category covered by unit tests |
| Windows toast | needs the Windows shell |
