# QA plan — Saisie libre

**Written:** 2026-12-15
**Change under test:** `feature/saisie-libre` — `e4c3195f` (server) + the uncommitted web work
**Rendering files in the diff:** 7 — `app/patients/[id]/page.tsx`, `patient/patient-history.tsx` (new),
`record/saisie-libre-sheet.tsx` (new), `patient/record-acts-summary.tsx`, `patient-record-modal.tsx`,
`visits/visit-closure-list.tsx`, `patient/patient-outstanding-strip.tsx` (comment only)
**Blast-radius table:** `features/saisie-libre/blast-radius.md` (7 rows `must re-test`: #2 #6 #8 #9 #10 #11 #13 — #13 added while writing this plan)
**Budget:** large (money + clinical) → tiers A, B, C, D · 32 scenarios
**Stack:** isolated — API :5099 on `clinic_saisielibre_qa`, web :3099 (`next dev`), own Chrome. Never :5000/:3000.
**Data:** a fresh test patient per run (« QA Libre <stamp> »), arranged over the API: 2 past visits with
nothing recorded, 1 ordinary fiche billed 60 paid on 100. Nothing shared is touched.

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | `/patients/<id>` | open the page | « Historique » band lists the fiche (act name, « 60,000 DT », « reste 40,000 DT ») and the 2 undocumented visits in amber, newest first, with « 2 à compléter » | browser | 390, 1440 |
| A2 | band « Saisie libre » | type a note « Acompte couronne », 50, Espèces → Enregistrer | green toast; the sheet closes; a « Saisie libre » row shows « Acompte couronne » and « 50,000 DT » | browser | 1440 |
| A3 | — | read the record back | `Kind = Libre`, `Cost = 50`, `AmountPaid = 50`, no visit, no act; one issued note of 50 collected 50 | api | — |
| A4 | `/a-cloturer` → row of visit V1 → « Saisie libre » | lands on the patient page with the sheet open; the visit is fixed (read-only label names V1's date); note « Contrôle », 0 DT → Enregistrer | toast; back on `/a-cloturer` V1's row is gone | browser | 1440 |
| A5 | — | read V1's record | `Kind = Libre`, `AppointmentId = V1`, no note raised (0 DT) | api | — |
| A6 | band, amber row V2 → « Saisie libre » | the sheet opens with V2 fixed and the **date = V2's day** | label names V2; date field = V2's day; Annuler closes with nothing written | browser | 1440 |
| A7 | Fiches tab | look at the libre rows | title « Saisie libre », the note's first line under it; « Ouvrir » opens the **sheet**, not the fiche modal | browser | 1440, 390 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | sheet, new | Enregistrer with no note and 0 | « Écrivez une note ou un montant. »; sheet stays open; no record added | browser | 1440 |
| B2 | sheet, new | amount « abc » → Enregistrer | « Montant invalide. »; nothing written | browser | 1440 |
| B3 | sheet, new | type a note, press Annuler | discard confirmation (`alertdialog`); « Continuer » keeps the text; then discard → closed, nothing written | browser | 1440 |
| B4 | saved libre (A2) → « Compléter en fiche » | the fiche modal opens on that record; add « Détartrage » on 11; save | toast; the Historique row now names the act; record `Kind = Fiche` (api) | browser + api | 1440 |
| B5 | saved libre (A4) → Supprimer | confirm text names « Saisie libre du … »; confirm | the row leaves Historique; the visit V1 is back in amber « à compléter » | browser | 1440 |
| B6 | the billed libre of A2 (50) → reopen → amount 45 → Enregistrer | « Corriger la note … » appears; « Corriger » | sheet closes; api: one live note for it collected 45, the old one Cancelled | browser + api | 1440 |
| B7 | records read fails | abort `GET …/dental-records` once, load the page | band shows a failure with « Réessayer », never « Aucune séance »; « Réessayer » loads the rows | browser | 1440 |
| B8 | secretary | Supprimer withheld on the sheet | — | source | — |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px floor | band + open sheet at 320 | `main` has no sideways overflow; the sheet's Enregistrer is fully inside the viewport | browser | 320 |
| C2 | owner's laptop | open the sheet at 1536 × 730 | footer (Annuler / Enregistrer) visible without scrolling | browser | 1536×730 |
| C3 | coarse pointer | band action buttons with `pointer: coarse` emulated | each « Saisie libre » / « Remplir la fiche » control ≥ 44 px tall | browser | 820 |
| C4 | save, reopen, save unchanged | reopen the A2 libre (before B4), Enregistrer with no change | no correction dialog; still exactly one live note for it; amount unchanged | browser + api | 1440 |
| C5 | stale version | open a libre's sheet, change its note over the API, then Enregistrer | refusal banner with « Recharger »; Recharger keeps the typed note when only the note changed here, names it when both changed | browser | 1440 |
| C6 | patient with nothing | a second fresh patient, no visit, no record | the band states it is empty and still offers « Saisie libre » and the fiche button | browser | 390 |

## Tier D — regression sweep (from the blast-radius table)

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #2 | « Reste à payer » in the identity strip | after A2 (50 paid, 50 cost) the patient still owes exactly the fiche's 40 | browser | 1440 |
| D2 | #2 | caisse ledger, today | the A2 50 DT is one movement « espèces » for this patient | api | — |
| D3 | #2 | « À encaisser » | the libre of A2/A4 is not listed | api | — |
| D4 | #6 | billed **fiche** reopened, « Payé » lowered 60 → 50 → save | « Corriger la note … » still appears for a fiche; cancelled, nothing written | browser | 1440 |
| D5 | #8 | schema | `verify-schema` on the copy: every column/index ok (drift lines pre-existing) | cli | — |
| D6 | #9 | fiche modal openers | for the ordinary fiche: Historique row, Fiches tab « Ouvrir », notes-strip pencil, `?editRecord=` → « Fiche de soins » modal; `?addRecord=1` → empty fiche modal | browser | 1440 |
| D7 | #9 | libre through the same openers | Historique row, Fiches tab, `?editRecord=<libre>` → the **sheet** | browser | 1440 |
| D8 | #10 | Historique eye pass | screenshots read at 320 / 390 / 820 / 1180 / 1440 — no clipped label, no overflow | browser | all five |
| D9 | #11 | « À clôturer » fiche path | « Remplir la fiche de soins » on a row still lands on the fiche modal with that visit | browser | 1440 |
| D10 | #13 | notes strip | the libre's dated note line names it « Saisie libre », never « Soins dentaires » | browser | 1440 |
| D11 | #13 | `/patients` → « Voir le résumé » | the summary's fiches list titles the libre « Saisie libre » | browser | 1440 |

## Not covered, and why

| Area | Why not |
|------|---------|
| Tunisian midnight default date | needs a clock under control; the default is `todayLocalIso()` / the visit's `localDayIso`, both shared helpers |
| Secretary role in the browser (B8) | no secretary password for this DB copy and the walk must not sign in from a script; the sheet's delete reuses `canDeleteClinicalRecords`, the fiche's own gate — checked in source |
| Payment by cheque on the sheet | `ChequeFields` is the shared component the fiche uses; cheque money is covered by MONEY-14/15 and SEAT-04 (green) |
