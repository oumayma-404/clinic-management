# QA plan — Endodontie dans la fiche et sur l'odontogramme

**Written:** 2026-12-15
**Change under test:** `feature/endo-canal-record` (worktree, uncommitted, from `origin/main` d900b8c4)
**Rendering files in the diff:** 10 — `record/endo/{endo-section,endo-tooth-block,endo-canal-row,endo-session-chips,endo-chip}.tsx`, `odontogram-endo-panel.tsx`, `odontogram.tsx`, `odontogram-acts-chart.tsx`, `tooth-symbols.tsx`, `record/act-card.tsx` (+ `patient-record-modal.tsx`, `use-session-acts.ts`, `fiche-merge.ts`, `lib/endo/*` behind them)
**Blast-radius table:** `features/endo-canal-record/progress.md` § Blast Radius (12 rows; `must re-test`: #3, #4, #5, #8 — plus #7 and #12, exercised here because they render)
**Budget:** large (clinical record + migration) → tiers A, B, C, D · 24 scenarios
**Stack:** isolated — API `:5099` + web `:3099` on a copy of `clinic_management` (`clinic_endo_qa`) and a throwaway MinIO bucket, because this branch adds a migration. Signed in as `qa.doctor@ibnkhaldoun.test`.
**Test data:** one patient created for this pass (« QA Endo <stamp> »); no shared row is edited. Fiches are written on that patient only — writing a fiche is the change under test.

Fixture used below: tooth **36** (lower first molar → default canals MV · ML · D), today = 15/12/2026.

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | `/patients/<qa>?addRecord=1` | pick the endo act (« Traitement de canal », catalogue category Endodontie), tooth 36 | an « Endodontie » section with « Dent 36 » and three canal rows named MV, ML, D | browser | 1440 |
| A2 | same (FICHE-45) | LT 20,5 / 20,0 / 21,5 · Médication « Ca(OH)₂ » · tick « Acte non terminé » → Enregistrer → reopen the fiche, arm the act | the three LT read back 20,5 · 20,0 · 21,5, « Ca(OH)₂ » is pressed, « non terminé » is ticked | browser | 1440 |
| A3 | — | read the saved act | `DentalRecordActs.Endo` is camelCase JSON, `state":"EnCours"`, `workingLengthMm":20.5`, `medication":"HydroxydeDeCalcium"` | sql | — |
| A4 | — (FICHE-49) | read the tooth states | no `TraitementDeCanal` state on 36 for this patient | sql | — |
| A5 | patient page, « État dentaire » (FICHE-49) | look at 36, Cases then Symboles; hover 36 | a dashed ring on 36 in both drawings; the tooltip says « Traitement de canal · en cours » and « MV 20,5 · ML 20,0 · D 21,5 mm »; the Symboles legend lists the en-cours mark | browser | 1440 |
| A6 | `?addRecord=1` (FICHE-47) | new fiche, same act on 36 | « Repris de la séance du 15/12/2026 »; LT prefilled 20,5 / 20,0 / 21,5 | browser | 1440 |
| A7 | same (FICHE-48) | Obturation « Condensation latérale » → Enregistrer | before save every canal's état reads « Bouché »; after save 36 holds a `TraitementDeCanal` treatment state | browser + sql | 1440 |
| A8 | patient page (ODO-09) | hover 36 in Cases and in Symboles | « Traitement de canal · bouché » + « MV 20,5 · ML 20,0 · D 21,5 mm » in both | browser | 1440 |
| A9 | « Dent 36 » dialog (ODO-10) | open the tooth | an « Endodontie » block: « Bouché le 15/12/2026 · 2 séances », three canal lines, two séance lines, « Radio de contrôle à 6 mois : juin 2027 », « Planifier » | browser | 1440 |
| A10 | « Planifier » | press it | lands on `/appointments` with the create dialog open and the QA patient selected | browser | 1440 |
| A11 | « Actes réalisés » (ODO-11) | tap 36 | the popover lists the endo act with « MV 20,5 · ML 20,0 · D 21,5 mm » under it | browser | 1440 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | first fiche (FICHE-46) | reopen, change only « Notes de séance » → Enregistrer | the stored `Endo` JSON is byte-identical before and after | sql | — |
| B2 | new fiche (FICHE-51) | endo act on 46, LT 45 → Enregistrer | a French refusal is shown, the dialog stays open, the field still reads 45; no fiche written | browser + sql | 1440 |
| B3 | new fiche (FICHE-52) | the patient's fiches read fails (500), then pick the endo act on 36 | « Les séances précédentes n'ont pas pu être lues. » + « Réessayer », no seeded block; after the read recovers, « Réessayer » brings « Repris de la séance du … » | browser | 1440 |
| B4 | new fiche (FICHE-50, DEV-1) | endo act on 46, remove its three canals (« Aucun canal pour cette dent. »), not « non terminé » → Enregistrer | 46 holds a `TraitementDeCanal` treatment state | browser + sql | 1440 |
| B5 | reopened first fiche | add tooth 37 to the endo act | « Renseigner les canaux » appears; pressing it adds « Dent 37 » with MV · ML · D | browser | 1440 |
| B6 | new fiche, seeded (A6's state, before any edit) | tick « Acte non terminé » | the seeded canals' état switch from « Bouché » to « En cours » | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px floor | the A1 fiche with the endo section open | no sideways scroll in the dialog body or the page; canal rows are cards (labels « LT (mm) » visible) | browser | 320, 390 |
| C2 | the `@xl` hinge | same fiche | 820: still cards or a row that fits (no field under 40 px wide); 1180 / 1440: one row per canal, every field ≥ 40 px | browser | 820, 1180, 1440 |
| C3 | owner's laptop height | same fiche at 1536 × 730 | « Enregistrer » is on screen without scrolling the page (dialog footer pinned) | browser | 1536×730 |
| C4 | « Dent 36 » sheet on a phone | A9 at 390 | the Endodontie block fits, no sideways scroll; « Planifier » carries `coarse:min-h-11` | browser | 390 |
| C5 | stale version (blast #7) | open the first fiche in two tabs; tab 2 edits notes + saves; tab 1 changes ML to 19,5 + saves → « Recharger » → Enregistrer | the 409 offers « Recharger »; after it, no section is named as changed by both; the stored ML is 19.5 and tab 2's note is kept | browser + sql | 1440 |

## Tier D — regression sweep (from the blast-radius table)

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #4 `ClearDiagnosesForTreatedTeethAsync` | a « Lésion périapicale » diagnosis charted on 36 before A2 | still present after A2 (canals open); gone after A7 (bouché) | sql | — |
| D2 | #3 `BuildToothStates` | a non-endo restoration (« Obturation » on 25) saved on the QA patient | 25 holds its `Obturation` state; its act's `Endo` is NULL | sql | — |
| D3 | #5 `odontogram.tsx` | « État dentaire » × Cases/Symboles and « Actes réalisés » × Cases/Symboles on the QA patient | all four render teeth, no error text, screenshot each | browser | 1440 |
| D4 | #5 | the same four on a pre-existing patient with no endo data | no dashed ring anywhere; no « en cours » legend entry | browser | 1440 |
| D5 | #8 `use-session-acts` — bridge roles | « Couronne / bridge » on 14 · 15 · 16, 15 marked pontique → Enregistrer | `PonticToothNumbers` = [15], act `Endo` NULL; no « Endodontie » section on that card | browser + sql | 1440 |
| D6 | #8 — `isUnfinished` on a non-endo act | D2's act ticked « non terminé » | `IsUnfinished = true` stored | sql | — |
| D7 | #12 `PatientRecordModal` | open a fiche with only a non-endo act | the modal issues no extra read of the patient's fiches | browser | 1440 |
| D8 | legacy data | a pre-existing fiche (another patient) carrying a canal-treatment act with no endo data: reopen, arm, Enregistrer unchanged | `Endo` stays NULL; that patient's tooth states unchanged | browser + sql | 1440 |

## Not covered, and why

| Area | Why not |
|------|---------|
| `endodontie.csv` in the patient dossier ZIP | server-only; a unit test in `/test-small-feature` (progress.md « Deferred ») |
| Range refusals other than LT (ISO, taper, 6 canals, name length) | same rule as B2 in one function; unit tests owe the matrix |
| A real touch device | `coarse:` cannot be emulated by this harness — CSS-verified (class present) only |
| Billing a séance | money is not under test (verification.md § 7) |
