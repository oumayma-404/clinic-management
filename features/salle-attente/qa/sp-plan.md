# QA plan — « Séance passée » à la fin du créneau + 5 min au fauteuil (PR #143)

Branch `fix/waiting-room-seance-passee`. Backend-only diff: `Appointment.cs` (`WaitingStatus`, `RestoreWaitingRoom`,
`SettleChairTime` ≥ 5 min), `AppointmentRepository.ElapsedCandidateQuery` (the robot). No `.tsx` changed — the
browser rows check that the screens still read right with the new statuses.

**Stack:** isolated — API :5097 on the DB copy `clinic_wrsp_qa` (migrated to main's 204), bucket `clinic-wrsp-qa`,
web standalone :3097. Robot (`AppointmentProgressJob`) runs every minute on that API only.

**Times:** T = start of the walk. « ended » = slot finished before T. All RDVs are created by the walk, one patient each.

| ID | Tier | Layer | Scenario | Expected (observable) |
|---|---|---|---|---|
| A1 | A | api (robot) | RDV T−28 min, 30 min. « Arrivé » inside the slot, wait for slot end + robot | right after arrival: status `Scheduled`, lane Waiting · within 2 min of slot end: status `AwaitingClosure`, lane still Waiting, `arrivedAtUtc` kept |
| A2 | A | api (robot) | RDV T−90 min, 30 min, not arrived; robot runs; then « Arrivé » (Rawand's case) | before arrival: `AwaitingClosure` · after « Arrivé »: still `AwaitingClosure`, lane Waiting |
| A3 | A | api | RDV T−44 min, 60 min. « Arrivé » → « Patient suivant » → « Terminé » after ~3 s (her case) | status `Completed`, lane Done, start + duration = the booking (not cut to 1 min) |
| A4 | A | api | RDV T−57 min, 60 min. « Arrivé » → « Patient suivant » → « Terminé » after ≥ 5 min 10 s | `Completed`, start = call time (minute), duration ≈ 5 min, `plannedStartUtc` = booked start |
| B1 | B | api | RDV T+30 min. « Arrivé » before the slot | `Scheduled`, lane Waiting |
| B2 | B | api | RDV ended. « Arrivé » → « Patient suivant » → « Pas là » | lane Waiting, status `AwaitingClosure` |
| B3 | B | api | RDV ended. « Arrivé » → seated → « Terminé » → moved back to « En salle d'attente » | `AwaitingClosure`, lane Waiting |
| B3b | B | api | RDV T−10 min, 60 min (slot running). Same back-move | `Scheduled`, booked start/duration unchanged |
| B4 | B | api | RDV ended. « Arrivé » → « Patient suivant » → « Annuler » (restore) | `AwaitingClosure`, lane Waiting |
| B4b | B | api | RDV T−10 min, 60 min. « Arrivé » → « Patient suivant » → « Annuler » | `Scheduled`, lane Waiting |
| B5 | B | api (robot) | A4's patient still in the chair when his slot ends (T+3) | 90 s after slot end: lane InChair, status not `AwaitingClosure` / `Completed` |
| D1 | D | browser | `/salle-attente` at 1440 and 390 | A1 and A2 patients inside `[data-lane=Waiting]`; A3 in Done; no horizontal scroll |
| D2 | D | browser | `/appointments` day view, 1440 | A3's block shows its booked hours; A4's block shows the real time; screenshot read |
| D3 | D | api + browser | « À clôturer » (`GET /appointments/to-close`, `/a-cloturer`) | A2's visit listed (ended, waiting, `AwaitingClosure`) |
| D4 | D | e2e | `e2e/specs/waiting-room.spec.ts` (WAIT-01…08) against :3097 / :5097 | all pass (or skip with the spec's own reason) |

**Not exercised on purpose (unit-tested, money/clinical):** a fiche « Terminer la séance » ending a short chair, a
payment ending the chair — both write clinical/money rows; covered by `AppointmentWaitingRoomTests` and e2e WAIT-08.
