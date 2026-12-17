# QA plan — « Signaler l'arrivée » leaves the RDV window stale

**Written:** 2026-12-09
**Change under test:** `fix/arrival-notice-stale-rdv` @ 2065f648 (base origin/main 1e7e5776)
**Rendering files in the diff:** 2 — `web/components/edit-appointment-dialog.tsx`, `web/components/staff-chat/arrival-action.tsx`
**Blast-radius table:** features/arrival-notice-stale-rdv/blast-radius.md (6 rows `must re-test`)
**Budget:** small, but a concurrent writer → tiers A, B, C, D · 16 browser scenarios + the full e2e suite
**Stack:** isolated — DB copy `clinic_arrival_qa`, bucket `arrival-qa`, API :5096 (fix branch), web standalone :3096 (fix branch), own Chrome. The shared stack is not touched.
**Accounts:** admin dentist `salma.benyoussef@…` (TOTP) · secretary `qa.secretary@ibnkhaldoun.test` (password only). Each scenario books its own patient for a fresh dentist colleague created over `POST /users` (stamped).

Status words (the window's labels): « Planifié » = Scheduled · « En cours » = InProgress · « Séance passée » = AwaitingClosure. An arrival during the slot sets « Planifié »; after the slot, « Séance passée » (`Appointment.WaitingStatus`).

## Tier A — happy path

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| A1 | RDV window, admin | Visit today, slot running now, statut « En cours ». Open it, type a note, press « Signaler l'arrivée » | Toast « Arrivée signalée au Dr … »; button reads « Signalé à HH:mm par … » and is enabled; statut radio now « Planifié » (aria-checked), no « non enregistré »; the note is still in the box; no « Modifié entre-temps » banner | browser | 1536×730 |
| A2 | same window | Press « Enregistrer » | Window closes; no refusal banner; API: `notes` = typed note, `status` Scheduled, `waitingRoom.lane` Waiting | browser + api | 1536×730 |
| A3 | RDV window, **secretary** | A1 + A2 signed in as the secretary | Same as A1/A2 | browser + api | 1536×730 |
| A4 | RDV window, slot ended | e2e CHAT-09 (full suite) | passes | e2e | — |

## Tier B — alternate paths

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| B1 | RDV window | Slot running, « En cours ». Pick another statut (« Confirmé » or the first other choice), then « Signaler l'arrivée » | The statut radio shows « Planifié » (the arrival's); **no** banner naming « Statut »; « Enregistrer » saves, API status Scheduled | browser + api | 1536×730 |
| B2 | RDV window, resend | Arrival already sent over the API before opening. Open, type a note, press « Signalé à … » → « Signaler à nouveau » | Confirm opens and closes; toast; « Enregistrer » saves the note (API) | browser + api | 1536×730 |
| B3 | RDV window, other door wrote first | Open, type a note; the arrival is then sent over the API (another PC); press « Signaler l'arrivée » | The « déjà signalé » confirm names who; « Signaler à nouveau » → toast; « Enregistrer » saves the note, no refusal | browser + api | 1536×730 |
| B4 | RDV window, a colleague edited too | Open, type a note; a colleague saves another note over the API; press « Signaler l'arrivée » | Banner « Modifié entre-temps par quelqu'un d'autre : « Notes » … » (names Notes, **not** Statut); the colleague's note is shown; « Enregistrer » saves without refusal | browser + api | 1536×730 |
| B5 | RDV window, fast click | Type a note, press « Signaler l'arrivée » and **immediately** « Enregistrer » | Saved, no « modifié par quelqu'un d'autre »; API notes = typed, lane Waiting | browser + api | 1536×730 |
| B5b | RDV window, Enter at once | Type a note, press « Signaler l'arrivée » and **immediately** Enter in the price field | No « modifié par quelqu'un d'autre »; window still open; a following « Enregistrer » saves the note | browser + api | 1536×730 |
| B6 | RDV window, close at once | Press « Signaler l'arrivée », immediately close the window, open visit 2 (other patient) | Visit 2's window shows visit 2's patient, still after 2 s; editing its note and saving works; visit 1's notes unchanged | browser + api | 1536×730 |
| B7 | RDV window, arrival refused | e2e CHAT-05 (full suite) | passes | e2e | — |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px | A1's window after the arrival, at 320 × 700 | « Signalé à … » inside the panel, no sideways scroll in the dialog; screenshot read | browser | 320 |
| C2 | Save, reopen, save again | After A2, reopen the same visit, change the note, « Enregistrer » | Saved; note = second text; status still Scheduled, lane Waiting | browser + api | 1536×730 |
| C3 | « Annuler le RDV » after an arrival | Arrival in the window, then « Annuler le rendez-vous » with its confirm | Cancelled without a refusal (API status Cancelled) | browser + api | 1536×730 |
| C4 | Real 409 still recovers | e2e EDIT-06 / EDIT-07 (full suite) | pass | e2e | — |

## Tier D — regression sweep

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #1 | agenda block bell | Press the bell on a today's visit block → toast; the bell becomes « Signalé à … — signaler à nouveau »; API lane Waiting | browser + api | 1536×730 |
| D2 | #1 | agenda « ⋯ » menu | « Actions du rendez-vous de … » → « Signaler l'arrivée » → menu closes, toast; API lane Waiting | browser + api | 1536×730 |
| D3 | #6 | salle d'attente | `/salle-attente` lists A1's patient among the waiting | browser | 1536×730 |
| D4 | #3 | open-time reconcile with the job's write | e2e EDIT-05 (full suite) | e2e | — |
| D5 | all | the whole hot-path suite | `npx playwright test` — every test, compared with the same suite on origin/main for any red | e2e | — |

## Not covered, and why

| Area | Why not |
|------|---------|
| A real second PC sending the arrival through its own browser | a second signed-in browser of the same account ends the first's session (refresh rotation); B3 sends it over the API instead, which is the same server write |
| Phone app shell | renders the same web bundle; no shell code moved |
