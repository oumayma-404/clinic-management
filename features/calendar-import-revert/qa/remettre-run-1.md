# QA run 1 — « Remettre dans la liste » always restores (2026-12-14)

Plan: `remettre-plan.md` · driver: `remettre-walk.mjs` · PR #146, commit a962d4c8.

**Environment:** API :5099 + `next dev` :3099 from the worktree, DB copy `clinic_rm_qa` of the dev database
(migrated to the branch), bucket `clinic-rm-qa`, headless Chrome, desk account `qa.secretary`, 1440×900.
R0 ran on an API built from the same tree with `DisregardVisitsCommand.cs` taken from `HEAD~1` (the build
checked: the fixed `Application.dll` holds `TakesATakenSlotAsync`, the old one does not), then the file was put
back and `git diff` was clean. No peer used these ports or this database.

## Scenarios

| ID | Result | Evidence |
|---|---|---|
| R0 | ✅ | Old code: « Remettre » on the block → 409 « Ce créneau vient d'être réservé pour ce praticien par quelqu'un d'autre. Choisissez un autre horaire. » — the setup reproduces prod |
| R1 | ✅ | Toast « Séance remise dans la liste. », no error toast; the « Créneau occupé 10/12/2026 13:00 » row left the retired list (22 → 21) — `shots/rm-R1-before-1440.png`, `rm-R1-after-1440.png` |
| R1s | ✅ | Block: `DisregardedAtUtc` null, `BookedWithOverlap` true; ProdA / ProdB: no mark, not set aside |
| R2 | ✅ | Free-slot visit restored from the screen: no overlap mark, back on `to-close` for that patient — `rm-R2-after-1440.png` |
| R3 | ✅ | Two overlapping set-aside rows in one bulk call: 200, `changed` 2, both restored, the second carries the mark |
| R4 | ✅ | Cancelled set-aside row over a booked visit: 200, restored, no mark (status 5 holds no slot) |
| R5 | ✅ | « Supprimer (créé par erreur) » and bulk « Retirer »: 200 each, both set aside |
| R6 | ✅ | Agenda day view: « Occupé » drawn beside ProdA / ProdB at 13:00 — `rm-R6-agenda-day-1440.png` |
| R7 | ✅ | `salle-attente/qa/pf-walk.mjs` on this stack (DB name swapped, run from a copy so the committed `pf-*` shots stay untouched): ALL CLEAR, 15/15 |
| PAGE | ✅ | No page errors |

**Widths:** 1440×900 for R1/R2/R6 (the change is server-side; R7 covers 320/390/1536×730 for the panel).

## Probe fixes during the run (no source change)

| Row | Probe cause | Fix |
|---|---|---|
| R6 | Looked for « Créneau occupé », which is only the legend; the card reads « Occupé » (`isBusySlot`) | Match « Occupé » as a word |
| R6 | The restored visit raised a « Séance terminée » popup (`alertdialog`) after the snooze list was taken, covering the shot | Dismiss « Plus tard » in `dialog` and `alertdialog`, inside the wait loop |

## Findings

None.

**Status: GREEN (10/10, 0 ⏭)**
