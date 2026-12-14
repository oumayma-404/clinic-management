# QA plan — « Plusieurs fauteuils » (no chair limit), 2026-12-14

Branch `fix/waiting-room-no-chair-limit` (3772da03). Change: the dentist's « 2 fauteuils » switch becomes « Plusieurs
fauteuils »; switched on, any number of his patients may be seated and nobody is ended; switched off, the one-chair
rule is unchanged. `ChairsFull` (409) and « Les deux fauteuils sont occupés » are gone.

Stack: API :5099 + `next dev` :3099 from the worktree, DB copy `clinic_pf_qa`, bucket `clinic-pf-qa`. Accounts
`qa.doctor` (dentist Nadia) and `qa.secretary` (desk), password-only. Driver: `pf-walk.mjs`.

## Blast radius (from the diff)

| Symbol | Consumers | Verdict |
|---|---|---|
| `WaitingRoomSeating.SeatAsync` | move, « Patient suivant », « Pas là » | must re-test (A2, B2, B4, D1) |
| `ChairsFull` + `STALE_CODES` entry | none left | deleted |
| `chairsFull()` (panel export) | header pill | must re-test (A5) |
| panel labels / « Terminer » per patient | dentist panel | must re-test (A1, A4, C1) |
| wire / DB names (`worksTwoChairs`, `/waiting-room/chairs`) | unchanged | unaffected |

## Scenarios

| ID | Tier | Layer | Steps | Expected (observable) |
|---|---|---|---|---|
| A1 | A | browser | Dentist panel → turn the switch on | Label « Plusieurs fauteuils », heading « Mes fauteuils », toast « Plusieurs fauteuils : « Patient suivant » ne termine plus personne »; no « 2 fauteuils » text anywhere on the page |
| A2 | A | browser | Switch on, 5 patients waiting; dentist presses « Patient suivant » 4 times | 4 « Terminer la séance de … » buttons in the panel, one per patient; « Patient suivant » still offered for the 5th; no « Les deux fauteuils sont occupés » |
| A3 | A | browser | Desk board | « Au fauteuil » lane holds the same 4 cards; none in « Terminé » |
| A4 | A | browser | Dentist presses « Terminer » on the 2nd patient | Only that patient reaches « Terminé »; the 3 others stay seated |
| A5 | A | browser | Dentist on `/appointments` with 3 seated, 1 waiting | Header pill shows « Suivant » (it used to hide it when « full ») |
| B1 | B | browser + sql | Switch off with 3 seated, then « Patient suivant » | Toast « Un seul fauteuil »; label back to « Au fauteuil »; after the call only the new patient is seated, the 3 others are « Terminé » (one-chair rule) |
| B2 | B | api | Switch on, desk moves a 6th patient to « Au fauteuil » | 200 (was 409 `waiting-room-chairs-full`) |
| B3 | B | api | Secretary sets Nadia's chairs | 403 `waiting-room-not-your-chairs` (unchanged) |
| B4 | B | browser | Switch on, 2 seated; « Pas là » on the one just called | He goes back to « En salle d'attente » tagged « Pas là »; the other seated patient stays seated |
| C1 | C | browser | Panel with 4 seated at 390, 320 and 1536 × 730 | No sideways scroll inside `main`; the 4 « Terminer » buttons are reachable |
| D1 | D | browser | Switch off (default), 1 seated, 1 waiting; « Patient suivant » | The seated patient is « Terminé », the new one seated (classic flow unchanged) |
| D2 | D | api | Switch on for Nadia with 2 seated; desk seats Salma's patient | Nadia's 2 stay seated |
| PAGE | — | browser | Whole walk | No page errors |

Money and clinical rows are not touched: the walk creates its own patients and RDV only.
