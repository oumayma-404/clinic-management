# Saisie libre — QA run 1

- **Date:** 2026-12-15 · **Plan:** `qa/plan.md` · **Driver:** `qa/walk.mjs` (one launch, headless Chrome, fr-FR, Africa/Tunis)
- **Environment:** isolated stack — web :3099 (`next dev`, worktree), API :5099 (worktree `bin/Debug`, DB copy
  `clinic_saisielibre_qa`). Peers live (ListAgents): 5 — none on :3099/:5099 or this database.
- **Arranged:** patient « QA Libre-mxp7raps » (V1 14/12 10:00, V2 13/12 11:00, fiche 10/12 100 / 60 payés),
  empty patient « QA Vide-mxp7raps ». Act: « Extraction chirurgicale (sagesse / dent incluse) » 200 DT.
- **Widths looked at:** 320×640 · 390×844 · 820×1180 · 1180×820 · 1440×900 · 1536×730 · coarse pointer at 820.
- **Result:** 69 pass · 6 fail · 0 not exercised → after triage **5 product findings, 1 probe bug**.

## Scenarios

| Id | Outcome | Evidence |
|---|---|---|
| B7 failed read | ✅ | « Les séances n'ont pas pu être lues. », no « Aucune séance »; « Réessayer » loads |
| A1 band | ✅ | « 2 à compléter », V1 · V2 · fiche newest first, fiche « 60,000 DT reste 40,000 DT » |
| D6 fiche doors | ✅ | band row, Fiches tab pencil, notes-strip pencil, `?editRecord`, `?addRecord=1` → fiche modal |
| B1/B2/B3 refusals + discard | ✅ | « Écrivez une note ou un montant. », « Montant invalide. », « Abandonner les modifications ? », nothing written |
| A2 / A3 save 50 DT | ✅ | toast, band row « Saisie libre · Acompte couronne · 50,000 DT »; Libre cost 50 paid 50, one note 50/50 |
| D1 / D2 money | ✅ | owes 40 (the fiche's); caisse today one 50 DT movement |
| C4 unchanged re-save | ✅ | no correction, same note |
| A7 Fiches tab | ✅ | table + cards titled « Saisie libre », pencil → sheet |
| **D10 notes strip** | ❌ | line reads « 15/12/2026 Soins dentaires Acompte couronne » |
| D7 libre doors | ✅ | notes-strip pencil and `?editRecord=<libre>` → sheet |
| A6 amber row | ✅ | visit fixed, date = V2 day, untouched Annuler asks nothing |
| A4 / A5 / D3 / D9 À clôturer | ✅ | « Saisie libre » closes V1, 0 DT → no note, nothing to collect; « Remplir la fiche » → fiche modal |
| **D11 patient summary** | ❌ | card titled « Soins dentaires 15/12/2026 » |
| C5 stale save | ✅ | « Recharger », colleague's note kept and named, save goes through |
| B6 lower 50 → 45 | ✅ | « Corriger la note », old note Cancelled, live note 45/45 |
| B4 Compléter en fiche | ✅ | same record → Fiche with the act; band names the act |
| **B5 delete** | ❌ | description « Saisie libre du 14/12/2026 », but title « Supprimer cette fiche de soins ? » |
| D4 billed fiche | ❌ probe | the save button itself becomes « Corriger la note »; the walk clicked « Enregistrer… » and timed out |
| C1 320×640 | ✅ | no sideways scroll; « Enregistrer » in view |
| C2 1536×730 | ✅ | footer visible with « Mode » shown |
| **D8 band at 320/390** | ❌ | header buttons sit ON TOP of « Historique · 2 · 2 à compléter » (shots `D8-band-320/390-run1.png`) |
| D8 band 820/1180/1440 | ✅ | one row, nothing clipped |
| C3 coarse | ✅ | four controls answer a 44 px touch |
| C6 empty patient | ✅ | « Aucune séance enregistrée. » + both buttons |

## Findings

| # | Sev | What | Where | Fix |
|---|---|---|---|---|
| 1 | major | Header buttons cover the title and « N à compléter » on a phone | `components/patient/patient-history.tsx:104` — `flex-1` + `min-w-0` lets the title shrink to 0 instead of wrapping the buttons | `grow basis-64` + inner `flex-wrap` |
| 2 | minor | Notes strip names a libre's note « Soins dentaires »; its pencil says « la fiche » | `components/patient/patient-notes-strip.tsx:87,262` | `recordTitle(record)`; aria by kind |
| 3 | minor | Patient summary titles a libre « Soins dentaires » | `components/patient-summary-modal.tsx:360` | `recordTitle(r)` |
| 4 | minor | Delete confirm title says « fiche de soins » for a libre | `app/patients/[id]/page.tsx:4252` | title by kind |
| 5 | minor | At 320 a record row's act name is cut to « E… » by the money | `patient-history.tsx` RecordRow | paid / reste stacked below `sm:` |
| — | same shape | « Facturer » dialog would title an unbilled libre « Soins dentaires » | `factures/bill-dental-record-dialog.tsx:170` | `recordTitle` + guard **N64** |

## Observations (off-plan)

- On a phone the band shows one row then « Tout afficher » — deliberate (`max-h-[36px]` below `sm:`), noted only.
- Console: 409 (C5, expected), 400 (B6 `dental_record_acts_changed_after_billing`, expected), ERR_FAILED (B7 abort, expected).

**Status: RED (5 findings)**
