# QA plan — « Remplir la fiche » v2: séances, total, payé

**Written:** 2026-12-07
**Change under test:** `feature/fiche-from-text`, uncommitted on top of e6a84121
**Rendering files in the diff:** 4 — `web/components/record/apply-fiche-reading.ts`, `record/treatment-money-rule.ts`,
`record/fiche-quick-entry.tsx`, `patient-record-modal.tsx` (band link, « Remettre », « Aussi prévu » and the money
rule turned into actions)
**Blast-radius table:** `features/fiche-from-text/blast-radius-option1.md` (rows 9 and 10 `must re-test`; row 8
`must change` — the modal's undo snapshot)
**Budget:** large (money + clinical) → tiers A, B, C, D · 11 new scenarios + the 17 existing fiche rows re-run
**Stack:** test copy only — web :3096 (standalone build of this tree), API :5096, database `clinic_fiche_qa`
**Driver:** `e2e/specs/fiche-seance-money-browser.spec.ts` (new) + the four existing `e2e/specs/fiche-*.spec.ts`

Every scenario asks the server what the sentence means first (`/read-text`), so a reader miss is reported as a
reader miss and never as a fill defect.

## Tier A — happy path

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| FICHE-62 | `/patients/<id>?addRecord=1`, a numbered devis « Implant » on 36, no RDV | fill « Première séance d'implant sur la 36 » → save | result line names `séance « <step 1> »`; the band reads « Changer … » (linked); one implant card, « Inclus dans le traitement »; saved fiche carries the implant line and step 1 is the one linked to it, step 2 untouched | browser + api | 1440 |
| FICHE-63 | same devis, new fiche | fill « Deuxième séance d'implant sur la 36, total 300, payé 200 » | `séance « <step 2> »`; « Encaissé sur le traitement » = 200,000; « Payé » not filled; held line « Total 300 : les actes sont payés sur le traitement, gardé en note »; « Total 300 » in the notes | browser | 1440 |
| FICHE-64 | no treatment | fill « Détartrage, total 120, payé 50 » → save | « Total » = 120,000, « Payé » = 50,000, result line `total 120,000 DT · payé 50,000 DT`; saved act cost 120, amountPaid 50 | browser + api | 1440 |

## Tier B — alternate paths

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| FICHE-65 | no treatment | fill « Première séance d'implant sur la 36 » | no implant card (one blank card); held line « … : aucun traitement en cours pour cet acte, gardé en note »; the words in the notes | browser | 1440 |
| FICHE-66 | no treatment | fill « Détartrage, payé 500 » | the card; « Payé » empty; held line « … plus que le total de la séance (… DT) … » | browser | 1440 |
| FICHE-67 | two implant devis, 36 and 46 | fill « Deuxième séance d'implant » → held « plusieurs traitements en cours » → Annuler → fill « … sur la 46 » → save | first: band unchanged, held line; second: band names 46, saved fiche carries the 46 line | browser + api | 1440 |
| FICHE-68 | RDV booked on step 1 of the implant | fill « Deuxième séance d'implant sur la 36 » → Annuler → fill « Première séance … » | first: held « cette séance est prévue pour « <step 1> » », still one card; second: `séance « <step 1> »` | browser | 1440 |
| FICHE-69 | devis, new fiche | fill step 2 + « payé 200 » → « Annuler » | band back to its opening state, « Encaissé sur le traitement » gone, one blank card, text back in the box | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| FICHE-70 | 320 px floor | FICHE-65's fill at 320 × 700 | held line wraps inside the dialog: its right edge ≤ the dialog's; no sideways scroll in the dialog body | browser | 320 |

## Tier D — regression sweep

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| FICHE-71 | #9 band link + « Remettre » (now actions) | « Choisir le traitement » → the implant line; delete its card → « Remettre »; « Sans traitement » | linking puts the carried card; « Remettre » brings it back carried; « Sans traitement » leaves no carried card | browser | 1440 |
| FICHE-72 | « Aussi prévu » chip (now an action) | RDV with Détartrage at an agreed price → delete its card → press the chip | the card is back at the agreed price | browser | 1440 |
| D-45…61 | #7, #8 fill contract | the 17 existing fiche rows (quick entry, suggestions, dictation, carried draft) | all green, unchanged | browser | 1440 |
| D-billing | #10 money fields | `billing-guards.spec.ts` (« Encaissé sur le traitement », « Payé ») | all green, unchanged | browser | 1440 |
| D-unit | reader money shape | the unfiltered unit suite | 0 failures — **done before the walk: 8 082 passed** | unit | — |
