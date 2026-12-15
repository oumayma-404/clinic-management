# QA run 2 — Prothèse reçue → RDV de pose

**Date:** 2026-12-15 · **Cycle:** 2 (re-run after `/fix-qa-findings` cycle 1)
**Plan:** [plan.md](plan.md) — 24 scenarios, the whole plan re-run with the same `walk.mjs`
**Environment:** API :5098 (ours, unchanged since run 1) on DB copy `clinic_labfit_qa` · web standalone :3098,
**rebuilt** after the fixes and restarted (ours) · fresh fixture run 74823 · headless Chrome, `fr-FR`,
`Africa/Tunis`. Peers live, none on our ports or DB: « go with 1 » (busy), « go with the short fiche » (busy),
« approved, implement it », « Usage dashboard artifact », « tdental office prod user » (idle).
**Log:** walk-run2.log (scratchpad) · **Shots:** `shots/` (refreshed 22:29–22:32)

## Result — GREEN (23 ✅ · 0 ❌ · 1 ⏭)

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | toast « Statut mis à jour : Reçu » + « Planifier la pose » · A1-toast-1440 |
| A2 | ✅ | patient fixed, badge, 5 day chips, 31 times, **seeded on « Demain » · 09:00** (F-1) · A2-dialog-1440 |
| A3 | ✅ | row « Pose le 21 déc. à 09:30 » (picked Lun. 21 · 09:30) · A3-row-1440 |
| A4 | ✅ | B1 → the new visit, patient's, status Scheduled |
| A5 | ✅ | « Rattacher au RDV du 18 déc. à 10:00 » → toast + row |
| A6 | ✅ | « RDV de pose passé » + « Marquer posé » → Stade Posé · A6-passed-1440 |
| A7 | ✅ | « Prothèse : Bridge QA-B · dent 36 (Reçu) » (F-3), no « Marquer posé » · A7-edit-v1-1440 |
| A8 | ✅ | « Marquer posé » → « (Posé) », DB status 3 · A8-edit-v0-1440 |
| B1 | ✅ | 400 `lab_order_already_booked`, visits 3→3 |
| B2 | ✅ | Détacher le RDV · Modifier · Supprimer |
| B3 | ✅ | toast + « Pose à planifier » in amber |
| B4 | ✅ | Modifier · Supprimer (no pose entry) |
| B5 | ✅ | pressed, `fitting=to-schedule`, only Bridge QA-B · B5-toggle-1440 |
| B6 | ✅ | survives F5 |
| B7 | ✅ | 200 CSV, no Facette |
| B8 | ✅ | agenda cell (time chosen) → no strip · B8-cell-dialog-1440 |
| B9 | ✅ | 400 `lab_order_fitted` |
| C1 | ✅ | 320: `main` overflow 0, pose fields on cards · C1-cards-320 |
| C2 | ✅ | 390: dialog 0–390, badge inside, no sideways scroller · C2-dialog-390 |
| C3 | ✅ | 1536×730: « Créer le rendez-vous » at y 617–653 · C3-dialog-1536x730 |
| C4 | ✅ | 820: cards, overflow 0, 4 ⋯ · C4-cards-820 |
| D1 | ✅ | « Modifier » keeps `AppointmentId`, notes saved |
| D2 | ✅ | Reporter free-slots 200, 14 days |
| D3 | ✅ | 60-min visit in Jour → ⋯ « Reporter… »: « N libres », Matin/Après-midi, « Autre heure… » · D3-reporter-1440 |
| D4 | ✅ | patient file door: strip shown, **seeded 09:00**, no badge, patient preselected (F-2) · D4-patient-booking-1440 |
| D5 | ⏭ | realtime refetch needs a second signed-in client |

**Widths looked at (PNGs read):** 320 (C1), 390 (C2), 1440 (A2, A7, A8, D3, D4), 1536×730 (C3, footer position measured).

## Findings

None.

## Run 1 → run 2

| Finding | Run 1 | Run 2 |
|---------|-------|-------|
| F-1 dialog on a non-free time | ❌ A2 | ✅ A2 seeded on the first free slot |
| F-2 no strip from the patient file | ❌ D4 | ✅ D4 |
| F-3 « 36(Reçu) » | ❌ A7/A8 | ✅ A7, A8 |
| D3 (probe) | ⏭ | ✅ |

## Observations (off-plan)

- A2: after « Reçu » the existing toast « Aucun coût saisi sur ce bon — rien n'a été porté en caisse. » stacks above
  the dialog's top-right corner. Pre-existing message, not this feature's.
- A7/A8 récapitulatif: « Ce praticien a déjà un rendez-vous à 10:00 (patient : « Pose QA27280 ») » — leftover of the
  aborted first fixture in the throwaway DB, not a product defect.
