# QA run 2 — Réponses des patients au rappel SMS

**Date:** 2026-12-03
**Cycle:** 2 of at most 3 (re-run after the cycle-1 fixes in run-1.md)
**Plan:** features/patient-replies/qa/plan.md (30 scenarios + S0)
**Driver:** features/patient-replies/qa/walk.mjs — the same file, whole plan, `RUN=2`
**Environment:** isolated — api :5093 on `clinic_replies_qa` (mine, no `api/` change since run 1) · web :3093 `next dev`
(mine, hot-reloaded the two fixes) · postgres `clinic-postgres` · own playwright-core Chrome
**Peer sessions live during the run:** clinic-management-aa (busy), -ac, -99, -41 (idle), -ff (shell) — none touch :5093/:3093 or this database
**Widths looked at:** 320 · 390 · 820 · 1180 · 1440 · 1536×730
**Status:** GREEN (31/31, 0 ⏭)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| S0 | ✅ | desk agenda on today with V1 |
| A1 | ✅ | « Bonjour Sami, », time, 3 buttons, URL stays `/r/…` |
| A2 | ✅ | « Merci ! Votre présence est confirmée. » |
| A3 | ✅ | one `Kind = 0` reply, no staff message |
| A4 | ✅ | label live + **green check on the 30-min block**; shots/run-2/A4-desk-day-confirmed.png (was F-1) |
| A5 | ✅ | « …avec 15 min de retard. », « Changer le retard annoncé », « Je serai à l'heure » |
| A6 | ✅ | urgent notice with « Je m'en occupe »; **« +15 » on the block**; shots/run-2/A6-desk-notice.png (was F-1) |
| A7 | ✅ | notice gone, message claimed |
| A8 | ✅ | request sent with « Raison : Je suis malade », no button |
| A9 | ✅ | notice rang; « Annulation demandée » label; dashed outline |
| A10 | ✅ | panel + Libérer · Garder · `tel:+216…` |
| A11 | ✅ | « Motif : Annulé par le patient (SMS) : Je suis malade », cancelled |
| A12 | ✅ | `5 \| Annulé par le patient (SMS) : Je suis malade` |
| A13 | ✅ | reason + note on the desk; kept; V4 `Status = 1`; patient reads « Le cabinet a gardé votre rendez-vous. » |
| A14 | ✅ | log row « Confirmé » |
| A15 | ✅ | switch ON; preview « Répondre : localhost:3093/r/******** » |
| B1 | ✅ | « Ce lien n'est pas valable. Appelez le cabinet si besoin. » — re-driven after a probe fix (below), 6/6 loads |
| B2 | ✅ | confirm + cancel, no « retard » |
| B3 | ✅ | « Ce rendez-vous est passé : … » |
| B4 | ✅ | « …annulé par le cabinet. » |
| B5 | ✅ | reload keeps the request |
| B6 | ✅ | 409, French `error`, nothing written |
| B7 | ✅ | 409 `reply_nothing_to_keep` |
| B8 | ✅ | off → « Pour répondre, appelez le cabinet. » → on → answers back |
| B9 | ✅ | failure sentence + « Réessayer » works |
| B10 | ✅ | staff session sees the patient page |
| C1 | ✅ | no sideways scroll at 320; **every control ≥ 44 px** (was F-2) |
| C2 | ✅ | centred column 448 px |
| C3 | ✅ | back to Confirmé on both sides, « +15 » gone |
| C4 | ✅ | panel first, footer 669 ≤ 730 at 1536×730 |
| C5 | ✅ | « Réponse » column at 1440, card field at 820, no sideways scroll |
| C6 | ✅ | V4's month chip dashed; shots/run-2/C6-month.png |
| D1 | ✅ | patient message in the desk thread; ordinary message sent |
| D2 | ✅ | preview renders, no error |
| D3 | ✅ | no live code on `/rappels` |
| D4 | ✅ | `/login` renders, `/pointage` public, `/rappels` → `/login` |
| D5 | ✅ | day/week/month at 390, 1180, 1440 — V2 drawn, no sideways scroll |
| D6 | ✅ | « Confirmé » tag on V1 in « À venir » |

## Findings

None.

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| B1 | alert text empty | Next's route announcer is an empty `role="alert"` that sometimes comes first; the probe now reads `main [role=alert]` |

## Not covered, and why

Same as the plan: the SMS job minting a link (no SMS may leave), the phone push, the Windows toast, and whether
Android/iPhone turn `app.apexa.tn/r/…` into a tappable link (needs one real SMS — the owner's call).
