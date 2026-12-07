# QA run 1 — PR #143 (« Séance passée » à la fin du créneau · 5 min au fauteuil)

**Date:** 2026-12-07, 10:26–10:45 (Tunis). **Plan:** [`sp-plan.md`](sp-plan.md). **Driver:** [`sp-walk.mjs`](sp-walk.mjs)
(run `G757`, results `sp-results.json`, re-drive `sp-results-redrive.json`).

**Environment:** isolated — API :5097 built from `fix/waiting-room-seance-passee` (9b38b96c) on the DB copy
`clinic_wrsp_qa` (copied from `clinic_management`, migrated by the branch to main's 204), bucket `clinic-wrsp-qa`,
web standalone :3097, headless Chrome via `playwright-core`. The robot (`AppointmentProgressJob`) ran every minute on
that API only. Shared tiers at the time: docker UP (owned by `role-gestionnaire`), web :3000 UP (`letterhead-toumi`)
— neither touched. Account: the dev admin (2 dentists in the clinic, admin linked to one, `canCallNext=true`).

## Scenarios

| ID | Result | Evidence |
|---|---|---|
| A1a | ✅ | « Arrivé » inside the slot → `Scheduled`, lane Waiting |
| A1 | ✅ | robot, after slot end 10:28: `AwaitingClosure`, lane Waiting, `arrivedAtUtc` 09:26:46Z kept |
| A2a | ✅ | robot: ended visit, not arrived → `AwaitingClosure` |
| A2 | ✅ | « Arrivé » after the slot → stays `AwaitingClosure`, lane Waiting (Rawand's case) |
| A3 | ✅ | 3 s in the chair → `Completed`, start 09:42 (Tunis), `01:00:00`, `plannedStartUtc` null — booking kept |
| A4 | ✅ | called 09:26:50Z, left 09:32:00Z → `Completed`, start 10:26, 7 min, « prévu 09:29 » / 60 kept |
| B1 | ✅ | « Arrivé » before the slot → `Scheduled` |
| B2 | ✅ | « Pas là » after the slot → lane Waiting, `AwaitingClosure` |
| B3 | ✅ | back from « Terminé » after the slot → `AwaitingClosure` |
| B3b | ✅ | back from « Terminé » inside the slot → `Scheduled`, 10:16 / 60 min unchanged |
| B4 | ✅ | « Annuler » a call after the slot → `AwaitingClosure`, lane Waiting |
| B4b | ✅ | « Annuler » a call inside the slot → `Scheduled`, lane Waiting |
| B5 | ✅ | 90 s after A4's slot end (still seated): status `InProgress`, lane InChair — robot left him alone |
| D1-1440 | ✅ | `/salle-attente`: A1, A2 in `[data-lane=Waiting]`, A3 in Done, main overflow 0 — `shots/sp-D1-1440.png` |
| D1-390 | ✅ | same at 390 × 844, overflow 0 — `shots/sp-D1-390.png` |
| D2 | ✅ | agenda: A3 block 65 px for a 65 px hour; label « QaA3 · 09:42 · 60 min · Terminé » — `shots/sp-D2-agenda.png` |
| D2b | ✅ | agenda: A4 block 18 px; label « QaA4 · 10:26 (prévu 09:29) · 7 min · Terminé » |
| D3 | ✅ | `GET /appointments/to-close`: A2 listed (6 rows) |
| D3b | ✅ | `/a-cloturer` shows A2 — `shots/sp-D3-a-cloturer.png` |
| D4 | ✅ | `e2e/specs/waiting-room.spec.ts` against :3097/:5097 — **7 passed** (34 s) |

**Widths looked at:** 1440 × 900 (board, agenda), 390 × 844 (board). Screenshots read.

## Probe fixes (same run, not product)

- **D3** first read `r.items`; the response is `{ visits: { items, totalCount } }`. Fixed in the driver, re-driven.
- **D2** first timed out on a visibility text locator: the week view truncates names to « Q… » and the first
  « Jour » button is the hidden phone toolbar. The driver now measures the block's box against the hour grid
  and clicks only the visible « Jour ». Re-driven on the same visits (`REDRIVE=D2,D3`).

## Not exercised

- A fiche « Terminer la séance » or a payment ending a short chair — clinical/money writes; held by
  `AppointmentWaitingRoomTests` (`A_Fiche_Ending_A_Short_Chair_Also_Keeps_The_Booked_Time`) and e2e WAIT-08.

## Observations (off-plan)

- A4's real chair time was 5 min 10 s and the agenda shows **7 min**: start is floored to the minute (09:26:50 →
  09:26) and end ceiled (09:32:00.2 → 09:33). Existing rounding of `SettleChairTime`, unchanged by this PR.
- Week view with ten visits on one morning truncates every name to « Q… » — existing, unrelated.

## Findings

None.

**Status: GREEN** (20 rows: 19 ✅ + e2e 7/7, 0 ❌, 1 group ⏭ by design).
