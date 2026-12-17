# QA plan — « Remettre dans la liste » always restores (2026-12-14)

PR #146, commit a962d4c8. Before: restoring a set-aside séance whose slot was booked since put it back inside
`EX_Appointments_NoDoubleBooking`, the save hit 23P01 and the screen said « Ce créneau vient d'être réservé pour ce
praticien par quelqu'un d'autre » (prod 14/12, Dr Ferjaoui, 3 refusals; 5 rows in 5 cabinets). After: it always comes
back, and a clash is recorded as a deliberate overlap (`BookedWithOverlap`).

Stack: API :5099 + `next dev` :3099 from the worktree, DB copy `clinic_rm_qa`, bucket `clinic-rm-qa`. Desk account
`qa.secretary`, dentist Nadia. The prod case is rebuilt through the product's API: a « créneau occupé » block on
Nadia, 13:00–14:30 a few days ago, « Supprimer (créé par erreur) », then two visits booked on her 13:00–13:45 and
13:45–15:15. Driver: `remettre-walk.mjs` (`PROBE_OLD=1` runs R0 only).

## Blast radius

| Symbol | Consumers | Verdict |
|---|---|---|
| `DisregardVisitsCommand` restore branch | `DELETE /appointments/{id}/disregard`, `POST /appointments/disregard` (bulk), « Remettre » on « À clôturer » | must re-test (R1–R4) |
| retire branch (same handler) | « Retirer », « Supprimer (créé par erreur) » | must re-test (R5) |
| `MarkBookedWithOverlap` | read by the DB constraint and the waiting-room undo snapshot | unaffected (no new reader) |
| the PR's other half | « Plusieurs fauteuils » | must re-test (R7 = `salle-attente/qa/pf-walk.mjs`) |

## Scenarios

| ID | Tier | Layer | Steps | Expected (observable) |
|---|---|---|---|---|
| R0 | proof | api | The prod case, against the API built WITHOUT a962d4c8 | « Remettre » refused, 409, « Ce créneau vient d'être réservé… » — the setup reproduces prod |
| R1 | A | browser | « À clôturer » → « Voir les N séances retirées » → « Remettre le créneau occupé du … dans la liste » | Toast « Séance remise dans la liste. », no error toast, the row leaves the retired list |
| R1s | A | sql | After R1 | Block: `DisregardedAtUtc` null, `BookedWithOverlap` true; the two visits unchanged (no overlap mark) |
| R2 | B | browser + sql | A set-aside visit with a patient, in a free slot → « Remettre la séance de X dans la liste » | Restored, back in the « À clôturer » list, `BookedWithOverlap` false |
| R3 | B | api + sql | Two set-aside rows overlapping each other, restored in ONE bulk call | 200, `changed` 2, both restored, no 409 |
| R4 | B | api + sql | A cancelled set-aside row over a booked visit, restored | 200, restored, `BookedWithOverlap` false (it holds no slot) |
| R5 | D | api | « Supprimer (créé par erreur) » on a fresh past visit, then « Retirer » in bulk on another | 200, `changed` 1 each, both set aside |
| R6 | D | browser | Agenda, day view of that day | The restored block and both visits are drawn; no page error |
| R7 | D | browser | `salle-attente/qa/pf-walk.mjs` on the same stack | ALL CLEAR (15 rows) |
| PAGE | — | browser | Whole walk | No page errors |

Test rows only; nothing clinical or money-bearing is touched.
