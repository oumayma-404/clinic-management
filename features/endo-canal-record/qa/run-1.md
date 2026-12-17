# QA run 1 — Endodontie sur la fiche et l'odontogramme

**Date:** 2026-12-15
**Cycle:** 1 of at most 3
**Plan:** features/endo-canal-record/qa/plan.md (24 scenarios: A11 B6 C5 D8 — A2's read-back counted with A2)
**Driver:** features/endo-canal-record/qa/walk.mjs (54 checks, one launch, playwright-core `channel:'chrome'`, headless)
**Environment:** isolated — api :5093 (worktree Debug build, started by me) · web :3093 `next dev` (worktree, started
by me) · DB `clinic_endo_qa` (copy of `clinic_management`, 205 migrations incl. `AddDentalRecordActEndo`) · bucket
`clinic-endo-qa` · postgres `clinic-postgres` (shared container, owner opendental-import). Nothing shared was
restarted; the MCP browser profile was not used.
**Peer sessions live during the run:** Usage dashboard artifact (idle) · go with the short fiche, write the build
plan (busy) · build it from origin/main (idle) · tdental office prod user… (idle) · approved, implement it (idle)
— none touches `clinic_endo_qa`.
**Widths looked at:** 320 · 390 · 820 · 1180 · 1440 (fiche) · 1536×730 (fiche) · 390×844 (« Dent 36 » sheet) ·
1440×900 (patient page, both tabs × both drawings)
**Status:** RED (2 findings: 0 blocker, 0 major, 2 minor)

The walk's mechanical checks are all green (`ALL CLEAR`, 54 ✅). Both findings come from the eye pass on the
screenshots.

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | « Dent 36 » carries groups `Canal MV/ML/D, dent 36` |
| A2 | ✅ | saved, dialog closed; reopened: LT 20,5/20/21,5, Ca(OH)₂ pressed, « À continuer » ticked |
| A3 | ✅ | `{"teeth":[{"tooth":36,…"canals":[{"name":"MV","workingLengthMm":20.5,…,"state":"EnCours"}…` · medication `HydroxydeDeCalcium` |
| A4 | ✅ | 0 `TraitementDeCanal` (4) row on 36 while canals open |
| A5 | ✅ | Cases: dashed ring + « Traitement de canal · en cours » + « MV 20,5 · ML 20,0 · D 21,5 mm »; Symboles: dashed canals (`--chart-mark-done`), legend « Traitement de canal en cours »; shots/A5-symbols.png |
| A6 | ✅ | « Repris de la séance du 15/12/2026 », LT 20,5/20/21,5 seeded |
| A7 | ✅ | « Condensation latérale » → every état « Bouché »; saved → state 4 on 36 |
| A8 | ✅ | both drawings: « Traitement de canal · bouché » + LT line; no ring, no dashed canals |
| A9 | ✅ | « Bouché le 15/12/2026 · 2 séances », 3 canals, 2 séances, « Radio de contrôle à 6 mois : juin 2027 »; shots/A9-dent-36.png |
| A10 | ✅ | « Planifier » → `/appointments`, « Nouveau rendez-vous » for « QA Endo … »; shots/A10-booking.png |
| A11 | ✅ | « Actes faits » popover: « MV 20,5 · ML 20,0 · D 21,5 mm » under each act; shots/A11-acts-popover.png |
| B1 | ✅ | notes-only re-save: `Endo` byte-identical |
| B2 | ✅ | « Longueur de travail du canal MV (dent 46) : entre 5 et 40 mm. » (toast + banner), dialog open, field kept « 45,0 », records 2→2 |
| B3 | ✅ | GET dental-records forced to 500 → « Les séances précédentes n'ont pas pu être lues. », no seed; « Réessayer » → seed appears |
| B4 | ✅ | three canals removed → « Aucun canal pour cette dent. » → saved → state 4 on 46 (DEV-1) |
| B5 | ✅ ⚠️ F-2 | « Renseigner les canaux » adds « Dent 37 » with MV/ML/D; discard keeps `[36]` — but see F-2 on the same screen |
| B6 | ✅ | seeded « Bouché » ×3 → tick → « En cours » ×3 |
| C1 | ✅ ⚠️ F-1 | 320 / 390: 0 px sideways scroll (body and page), LT field 57 / 80 px, 3 card labels « LT (mm) » |
| C2 | ✅ ⚠️ F-1 | 820 / 1180 / 1440: 0 px, LT field 64 px, one table header; shots/C-820-fiche-endo.png |
| C3 | ✅ | 1536×730: « Enregistrer la séance — 150,000 DT » inside the viewport; shots/C3-1536x730.png |
| C4 | ✅ | 390×844 « Dent 36 » sheet: 0 px overflow, « Planifier » carries `coarse:min-h-11`; shots/C4-dent-36-390.png |
| C5 | ✅ | tab 2 saved a note; tab 1 got the 409 with « Recharger », saved → ML 19.5 and « Note QA C5 » both stored |
| D1 | ✅ | `LesionPeriapicale` on 36 kept while open (1), gone once bouché (0) |
| D2 | ✅ | obturation on 25: `Endo` NULL, state `Obturation` on 25 |
| D3 | ✅ | QA patient: État dentaire 32 teeth ×2 drawings; Actes faits 1 tooth with acts ×2 drawings; no error |
| D4 | ✅ | legacy « QAB Flex 780727 »: no endo legend, no endo-dashed canals in any of the 4 views |
| D5 | ✅ | bridge 14·15·16, 15 pontique → `PonticToothNumbers` `[15]`, `Endo` NULL, no endo section |
| D6 | ✅ | « À continuer » on a Détartrage → `IsUnfinished` true, `Endo` NULL |
| D7 | ✅ | non-endo fiche: 0 GET dental-records after open, 0 endo section |
| D8 | ✅ | legacy canal fiche (record `95b6140c…`) re-saved: `Endo` NULL, tooth states unchanged |

## Findings

### F-1 · minor · Empty canal measurements show example numbers that read as recorded values

- **Repro:** `/patients/<id>?addRecord=1` → « Traitement de canal (dévitalisation) » → tooth 36.
- **Expected:** an empty LT / lime / conicité / cône field looks empty — the working length is measured per canal
  and nothing should look recorded before it is.
- **Actual:** every canal shows « 20,5 » under LT, « 25 » under Lime, « 6 » under Conic. %, « 25 » under Cône, as
  placeholders. Beside a typed value only a slight grey shift tells them apart (shots/B5-dent-37.png: typed
  « 20,5 » vs placeholder « 25 »); with nothing typed the row reads as a complete record (shots/C-820-fiche-endo.png,
  C3-1536x730.png). The stored JSON has `masterFileIso: null`, `taperPercent: null`, `masterConeIso: null` (A3).
- **Evidence:** shots/C-820-fiche-endo.png · C3-1536x730.png · A2-before-save.png · B2-refusal.png · A3's JSON.
- **Suspected owner:** `web/components/record/endo/endo-canal-row.tsx:125,162,174,186` — the four `placeholder`s.
- **Regression?** No — new with this feature.

### F-2 · minor · « Repris de la séance du … » on a tooth the reopened fiche already holds

- **Repro:** reopen the saved endo fiche (tooth 36: ML 19,5, états « En cours ») → tap 37 → « Renseigner les canaux ».
- **Expected:** a provenance line only on a tooth whose values were taken from another séance (37, when it has
  history); none on 36, whose values are this fiche's own.
- **Actual:** « Dent 36 · Repris de la séance du 15/12/2026 » above 36's own values (ML 19,5 / « En cours » — the
  other séance holds ML 20,0 / « Bouché »). The line states something false about where the numbers came from.
- **Evidence:** shots/B5-dent-37.png.
- **Suspected owner:** `web/components/record/endo/endo-section.tsx:56` flips `endoSeeds` for the whole card, and
  `:96` shows the label on every block whenever that flag is on.
- **Regression?** No — new with this feature.

## Observations (off-plan)

- B2: the refusal sentence is shown twice at once (red toast + the modal's banner). The modal's existing save-error
  pattern; not chased.
- Legacy patient, État dentaire: a dashed ring on 16. It is the existing « traitement en cours » mark — the patient
  has live devis lines on [16] — not an endo mark (no endo legend, no endo-dashed canals).

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| C1 | « no card labels » at 320/390 | `.first()` hit the table header « LT (mm) », hidden below `@xl` — counted the visible ones instead |
| A2/B1/C5/D8/B5 | « Modifier … » click timed out | a one-act fiche reopens already armed (existing `initialState` rule) — arm only when the at-rest button exists |
| D3/D4 | « 1 tooth drawn » on Actes faits | only teeth with acts carry « Dent NN — … réalisé » there — floor of 1 on that tab |
| D4 | « dashed=2 » on the legacy patient | planned glyphs also use `stroke-dasharray="5 4"` — matched the endo stroke (`--chart-mark-done`) only |
| B2 | « value 45,0 ≠ 45 » | the field formats on blur — compared the parsed number |
| D5 | « État résultant » select not found | the état is a chip until « Corriger l'état résultant de … » is pressed |
| C5 | « Ajouter une note » not found | the fiche already had B1's note, so the field is open — append to it |

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-1 | confirmed | four example numbers set as `placeholder` on the measurement fields | `web/components/record/endo/endo-canal-row.tsx` (placeholders + `DraftNumber`'s now-unused prop) | `DraftNumber` is file-local; no other endo input carries a numeric placeholder (the ciment's « AH Plus, BioRoot… » is a text example, kept) |
| F-2 | confirmed | « Renseigner les canaux » flips `endoSeeds` for the whole card and the label keyed on that flag alone | `web/lib/endo/tooth-endo.ts` (new `endoSeedSourceDate`: no label for a tooth the fiche being edited already holds) · `web/components/record/endo/endo-section.tsx` (its only consumer) | one consumer; `latestEndoSeed` / `seededBlock` unchanged, so seeding itself (A6, B3, B6) is untouched — all re-passed |

**Guards added:** walk rows A1 (no placeholder on a canal's inputs) and B5 (no « Repris » on the fiche's own tooth).
**Gates after the last edit:** check:responsive 95/95 ✅ · tsc ✅ · build ✅ (no `api/` change, so no dotnet run)
**Re-run:** run-2.md — GREEN (26/26, 56 ✅, 0 ⏭)
