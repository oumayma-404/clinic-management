# QA plan — OpenDental import (old number = N°) + « Ancien logiciel » groups

**Written:** 2026-12-13
**Change under test:** `feature/opendental-import-number` (uncommitted) + vendor tool `C:\dev\clinic-migration\opendental`
**Rendering files in the diff:** 1 — `web/components/patient/legacy-history-view.tsx`
**Blast-radius table:** `features/opendental-migration/blast-radius.md` (2 rows `must re-test`: #2, #8)
**Budget:** small → tiers A, B, C, D · 17 scenarios
**Environment:** isolated stack — API :5099 (worktree build) / web :3099 (worktree `next dev`), DB `clinic_od_qa`
(copy of `clinic_cnam_qa`), clinic « Cabinet Horaires » `706c78a2-…` seeded with 37 desk patients, renumbered, then the
full plan imported. ⚠️ Real patient data: screenshots go to the scratchpad (`od-qa/shots`), never into the repo.

Test patients are picked by SQL before the walk (numbers only): **RICH** = the imported patient with the most
categories · **ORD** = the one with an « Ordonnance » line · **MATCH** = a desk patient matched to OpenDental ·
**DESK** = an unmatched desk patient (no history).

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | — | every imported patient | N° = its OpenDental PatNum; count = plan's « à créer » + 37; no duplicate N° | sql | — |
| A2 | — | history lines | lines in the app = Σ plan lines of the imported + matched patients | sql | — |
| A3 | — | counter after import | `LastNumber` = 12418 (renumber target), unchanged by the import | sql | — |
| A4 | `/patients/<RICH>?tab=legacy-history` | open the tab | group headings in order: Consultations · (Ordonnances) · Devis · À faire · Paiements · Ajustements · Solde · Labo · Rendez-vous · Communications · Dents · Rappels — only those it has; each heading's « (n) » = SQL count | browser | 1440 |
| A5 | same | read the tables at 1440 | each group is a table with the right column titles (e.g. Paiements: Paiement · Détails · Date) | browser | 1440 |
| A6 | `/patients` search | type RICH's N° | RICH is in the results, first | browser | 1440 |
| A7 | — | create a patient at the desk (API, no number) | gets N° 12419 | api | — |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | — | `importedNumber` already held | 400 `patient_number_taken` (seen in the lost-journal run: 42 found again) | api | — |
| B2 | `/patients/<MATCH>?tab=legacy-history` | open | « Autres » holds the « Fiche OpenDental » line; desk fields unchanged | browser | 1440 |
| B3 | `/patients/<DESK>` | open the file | no « Ancien logiciel » tab | browser | 1440 |
| B4 | — | future RDV | booked = plan's future RDV − past − slot taken − no doctor; one stored at local 09:30 reads 08:30 UTC | sql | — |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px floor | RICH's tab at 320 | cards (no table); `main` has no horizontal scroll | browser | 320 |
| C2 | phone | same at 390 | cards, readable, no overflow | browser | 390 |
| C3 | her laptop | same at 1536 × 730 | tables, no overflow | browser | 1536×730 |
| C4 | no date | « Dents » line | date cell reads « Sans date » | browser | 1440 |

## Tier D — regression sweep

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #8 | ORD's tab | « Ordonnances » table (Médicament · Posologie · Note · Date) still renders | browser | 1440 |
| D2 | #8 | a « Diagnostic » patient | the Diagnostic block still renders above Consultations | browser | 1440 |
| D3 | #2 | « Ajouter un patient » path | A7 — the create without a number still numbers from the counter | api | — |

## Not covered, and why

| Area | Why not |
|------|---------|
| `importedNumber` refused to a secretary / doctor | unit-tested (`PatientImportedNumberTests`); the test clinic has no secretary |
| Files phase | needs `OpenDentImages`, not in the copy we have |
| Relay (PC de secours) during the import | no relay in the test clinic; prod precheck check_3 covers it |
