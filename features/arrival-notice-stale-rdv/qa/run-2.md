# QA run 2 — « Signaler l'arrivée » leaves the RDV window stale

**Date:** 2026-12-09 (~21:00 Tunis)
**Cycle:** 2 of at most 3 (re-run of the WHOLE plan after the F-1 fix)
**Plan:** features/arrival-notice-stale-rdv/qa/plan.md (14 browser rows incl. the new B5b + 5 e2e rows)
**Driver:** features/arrival-notice-stale-rdv/qa/walk.mjs — the same file as run 1, plus row B5b (76 s)
**Code under test:** 2065f648 + the uncommitted F-1 fix in `edit-appointment-dialog.tsx` (`arrivalInFlight`)
**Environment:** isolated — DB copy `clinic_arrival_qa`, bucket `arrival-qa`, API :5096 (this worktree's `bin/Debug`, no API change since run 1), web standalone :3096 **rebuilt** after the fix (20:58), headless Chrome
**Peer sessions live during the run:** clinic-management-cc (busy), -9d, -f1, -20 (idle) — none on these ports or this DB
**Widths looked at:** 1536×730 (A1, A3, B1, B4, B5, C3, D1, D3) · 320×700 (C1)
**Status:** walk GREEN (0 ❌ · 0 ⏭) — full e2e suite (A4 · B7 · C4 · D4 · D5) still running when this was committed; its result goes on the PR

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | « En cours » → arrival → « Planifié »; note kept; no banner; button « Signalé à 20:57 par … »; shots/A1-after-arrival-1536x730.png |
| A2 | ✅ | closed; API notes = typed, Scheduled, Waiting |
| A3 | ✅ | the same, signed in as the secretary |
| B1 | ✅ | « Absent » picked, arrival → « Planifié », no banner naming « Statut », saved Scheduled |
| B2 | ✅ | resend confirm → toast → save stored the note |
| B3 | ✅ | arrival sent over the API while open → « déjà signalé » confirm naming who → resend → save stored the note |
| B4 | ✅ | banner names « Notes », not « Statut »; colleague's note shown and saved; shots/B4-banner-1536x730.png |
| B5 | ✅ (was ❌ F-1) | immediate « Enregistrer » waits for the arrival, then saves: note stored, Waiting; shots/B5-after-fast-save-1536x730.png shows the agenda with every QA visit « en salle » |
| B5b | ✅ (new) | Enter in « Prix pour ce rendez-vous » right after the arrival: no refusal; the next « Enregistrer » stored the note |
| B6 | ✅ | arrival + immediate « Fermer » + visit 2 from the agenda: still visit 2 after 2.5 s, saved; visit 1 untouched, waiting |
| C1 | ✅ | 320: « Signalé à … » inside the panel, no sideways scroller; shots/C1-after-arrival-320.png |
| C2 | ✅ | reopen, new note, saved; still Scheduled + Waiting |
| C3 | ✅ | « Annuler le RDV » right after an arrival → Cancelled |
| D1 | ✅ | agenda bell (secretary): toast, « Signalé à … — signaler à nouveau », Waiting |
| D2 | ✅ | agenda « ⋯ » → « Signaler l'arrivée »: toast, menu closed, Waiting |
| D3 | ✅ | /salle-attente lists A1's patient |
| A4 · B7 · C4 · D4 · D5 | see « Full e2e suite » | CHAT-09 · CHAT-05 · EDIT-06/07 · EDIT-05 · every spec |

## Findings

None from the walk.

## Observations (off-plan)

- At 1536×730 the « Modifié entre-temps par quelqu'un d'autre » banner (B4) renders under the notes, below the fold of the window's scrolling body; it is found by scrolling. Its placement predates this change; not chased.
- All QA visits share one dentist and one hour, so the récapitulatif warns « déjà un rendez-vous ». Arrange artefact.
