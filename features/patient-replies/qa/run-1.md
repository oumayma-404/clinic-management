# QA run 1 — Réponses des patients au rappel SMS

**Date:** 2026-12-03
**Cycle:** 1 of at most 3
**Plan:** features/patient-replies/qa/plan.md (30 scenarios: A15 B10 C6 D6, plus S0 = the desk's agenda opened first)
**Driver:** features/patient-replies/qa/walk.mjs (driven twice in this cycle: the second drive after probe fixes, no source change)
**Environment:** isolated — api :5093 on `clinic_replies_qa` (worktree build, mine) · web :3093 `next dev` (mine) ·
postgres `clinic-postgres` · own playwright-core Chrome (not the shared MCP profile)
**Peer sessions live during the run:** clinic-management-aa (busy), -ac, -99, -41 (idle), -ff (shell) — none touch :5093/:3093 or this database
**Widths looked at:** 320 · 390 · 820 · 1180 · 1440 · 1536×730
**Status:** RED (2 findings: 1 major, 1 minor)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| S0 | ✅ | desk agenda on today with V1 |
| A1 | ✅ | « Bonjour Sami, », time, 3 buttons, URL stays `/r/…`; shots/run-1/A1-patient-390.png |
| A2 | ✅ | « Merci ! Votre présence est confirmée. », confirm withdrawn |
| A3 | ✅ | `PatientReplies.Kind = 0`, 0 `StaffMessages` for V1 |
| A4 | ❌ F-1 | accessible name ends « Présence confirmée par le patient » (live), but **nothing visible** on the 30-min block; shots/run-1/A4-desk-day-confirmed.png |
| A5 | ✅ | « Le cabinet est prévenu : vous arriverez avec 15 min de retard. », « Changer le retard annoncé » + « Je serai à l'heure » |
| A6 | ❌ F-1 | notice « Patient · Retard annoncé · Sami … · 20:25 · en retard de 15 min · Je m'en occupe » ✅, label ✅, **no « +15 » on the block** |
| A7 | ✅ | notice gone, `ClaimedByUserId` set |
| A8 | ✅ | « Votre demande d'annulation est envoyée au cabinet. Raison : Je suis malade. … », no button |
| A9 | ✅ | notice rang; label « Annulation demandée »; outline `dashed`; shots/run-1/A9-desk-tomorrow.png |
| A10 | ✅ | panel « Annulation demandée : Je suis malade », Libérer · Garder · `tel:+216…` |
| A11 | ✅ | alertdialog « Motif : Annulé par le patient (SMS) : Je suis malade », confirmed |
| A12 | ✅ | `5 \| Annulé par le patient (SMS) : Je suis malade` |
| A13 | ✅ | note « Voyage imprévu » on the desk panel; « rendez-vous gardé »; V4 `Status = 1`, `KeptAtUtc` set; patient reads « Le cabinet a gardé votre rendez-vous. » with confirm + cancel |
| A14 | ✅ | log row « Rania … · 04/12/2026 10:00 · Confirmé · … · Envoyé » |
| A15 | ✅ | switch ON; preview ends « Répondre : localhost:3093/r/******** »; shots/run-1/A15-sheet.png |
| B1 | ✅ | « Ce lien n'est pas valable. Appelez le cabinet si besoin. », no button |
| B2 | ✅ | confirm + cancel, no « retard » |
| B3 | ✅ | « Ce rendez-vous est passé : ce lien n'est plus valable. » |
| B4 | ✅ | « Ce rendez-vous a été annulé par le cabinet. » |
| B5 | ✅ | reload keeps the request, no button |
| B6 | ✅ | 409 « Cette réponse n'est plus possible pour ce rendez-vous. … », nothing written |
| B7 | ✅ | 409 `reply_nothing_to_keep` |
| B8 | ✅ | `ReplyLinkDisabled` t → page « Pour répondre, appelez le cabinet. » → f → answers back |
| B9 | ✅ | « …n'a pas pu être lue » + « Réessayer » → answer back; shots/run-1/B9-window-failed.png |
| B10 | ✅ | signed-in secretary sees the patient page, no redirect |
| C1 | ❌ F-2 | no sideways scroll ✅; « Appelez le cabinet » link 38 px tall on a touch phone; shots/run-1/C1-patient-late-320.png |
| C2 | ✅ | centred column 448 px; shots/run-1/C2-patient-1440.png |
| C3 | ✅ | page back to « confirmée », desk back to Confirmé, « +15 » gone (label) |
| C4 | ✅ | panel first in the body, footer bottom 669 ≤ 730; shots/run-1/C4-window-1536x730.png |
| C5 | ✅ | « Réponse » column at 1440, card field = Confirmé at 820, no sideways scroll |
| C6 | ⏭ | not exercised — tomorrow's month cell held 12 visits from both drives, V4 was behind « +N ». Probe fixed (V4 now gets its own day); covered by run 2 |
| D1 | ✅ | patient message in the desk thread; ordinary message sent and stored |
| D2 | ✅ | preview renders; the only `role="alert"` in the sheet is the template refusal's empty live region (screenshot shows no error) |
| D3 | ✅ | no live code on `/rappels` |
| D4 | ✅ | `/login` renders, `/pointage` public, `/rappels` → `/login` |
| D5 | ✅ | day/week/month at 390, 1180, 1440: V2 drawn, no sideways scroll |
| D6 | ✅ | « Confirmé » tag on V1 in « À venir »; shots/run-1/D6-salle-attente.png |

## Findings

### F-1 · major · A 30-minute visit shows no answer on the desk's agenda

- **Repro:** desk at `/appointments?view=day` (1440). The patient of a 30-min visit taps « Je confirme », then « Je serai en retard » 15.
- **Expected:** the block carries a « Confirmé » mark, then « +15 » (plan A4/A6).
- **Actual:** the block shows « Sami QARk9mwV1 · NT » and nothing else. The answer is only in `aria-label`/`title` (hover).
- **Evidence:** shots/run-1/A4-desk-day-confirmed.png; block innerText `"Sami QARk9mwV1\nNT"`.
- **Suspected owner:** `web/components/appointment-calendar.tsx:2027` — `ReplyMark` is gated on `!isVerySmall` (height < 30 px). A 30-min visit is 24 px on the desktop grid, so the default visit length never shows it. The very-small row already carries the dentist chip (`:2018`).
- **Regression?** No — new surface.

### F-2 · minor · « Appelez le cabinet » in the late panel is a 38 px tap target

- **Repro:** `/r/{code}` on a touch phone at 320 → « Je serai en retard ».
- **Expected:** every control ≥ 44 px on a coarse pointer.
- **Actual:** the inline link « Appelez le cabinet » (in « Plus de 30 minutes ? Appelez le cabinet. ») measures 38 px.
- **Evidence:** walk C1 `Appelez le cabinet=38`; shots/run-1/C1-patient-late-320.png.
- **Suspected owner:** `web/components/patient-reply/reply-screen.tsx:275`.
- **Regression?** No.

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| C5 | « Réponse » header not found | the header is uppercased by CSS — matched case-insensitively |
| A15, B8 | « Modifier le message » click timed out | the QA copy's cabinet has no SMS forfait, so the editor is withheld; the walk now flips `remindersIncluded` **in the browser only** (flipping it in the DB would let the job send real reminders to the dev webhook) |
| C6, D5 month | chip not found | a month chip's name starts with its time — matched with `*=` |
| D1 | « no composer » | the probe clicked the patient's name on the agenda, which opened the RDV; it now opens the dentist's desk conversation in the panel |
| D4 | `/login` « not rendered » | counted before the form mounted — now waits for it |
| D2 | « error in the sheet » with empty text | the sheet keeps an empty `role="alert"` live region for the template refusal — only non-empty alerts count |
| C6 | V4 behind « +N » in Mois | both drives booked tomorrow 10:00–15:00; V4 now gets its own day |

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-1 | confirmed | `ReplyMark` was gated on `!isVerySmall` (< 30 px); a 30-min visit is 24 px on the desktop grid, so the default visit never showed it. Now it rides on the name row at 12 px, like the dentist chip | `appointment-calendar.tsx` (+ an optional `className` on `ReplyMark`) | `ReplyMark` has 3 call sites in that file; the new prop is additive. Day + week (desktop) both use this branch; month chips and the phone branch untouched |
| F-2 | confirmed | an inline text link in a sentence on a phone-first page | `reply-screen.tsx` (`inline-flex min-h-11 items-center`) | one element |

**Probe updated:** A4 now looks for the green mark (`bg-success-wash`) on the block — a 24 px block shows the icon, not the word.
**Guards added:** none — both are layout decisions, held by the walk's A4/A6/C1 rows.
**Gates after the last edit:** check:responsive 95 ✅ · tsc ✅ · build ✅ · no `api/` change (suite not re-run; last run 8038/0)
