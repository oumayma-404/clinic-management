# QA plan — CNAM rallumée (codes officiels, documents seulement)

**Written:** 2026-12-08
**Change under test:** worktree `feature/cnam-official-nomenclature`, uncommitted (revert of `191395de` + this feature)
**Rendering files in the diff:** 17 — `app/dental-acts/*`, `dental-acts-table.tsx`, `dental-act-form-modal.tsx`,
`cnam-letter-values-card.tsx`, `document-editor-content.tsx`, `edit-patient-dialog.tsx`, `clinic-settings.tsx`,
`document-preview-dialog.tsx`, `app/documents/*`, `app/patients/[id]/page.tsx`, `lib/nav.ts`, `lib/documents.ts`, …
**Blast-radius table:** features/cnam-official-nomenclature/blast-radius.md (5 rows `must re-test`: #1, #4, #7, #10, #13)
**Budget:** large → tiers A, B, C, D · 26 scenarios
**Stack:** isolated — DB copy `clinic_cnam_qa` (outbound credentials stripped), API :5096, web `next dev` :3096, own Chrome.
**Accounts:** admin `salma.benyoussef@…` (TOTP) · `qa.doctor@ibnkhaldoun.test` · `qa.secretary@ibnkhaldoun.test` (password only)
**Patients (clinic f64a8a75…):** Karim Hamdi `d48ed6b4…` (12 fiches) · Emna Belhadj `d3220000…0003` · QAH Flex 596398
`500b3906…` (fixture planted by SQL: CNRPS, 1234567890, ceiling override 1 500, 2 dependants — not settable through
the product any more, which is the point).

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | nav, admin | sign in as admin | sidebar shows « Codes CNAM »; no « Actes dentaires » | browser | 1440 |
| A2 | `/dental-acts` | open | page title « Codes CNAM »; the list holds the STMDLP's 144 DCH codes + Cd + Cds (« 146 actes », run 3; was 105 + 2); AP banner says « repris de la liste des actes CNAM » + the prothèse adjointe exception, no « n'a pas pu être vérifiée » (run 1 F-1) | browser + api | 1440 |
| A3 | `/dental-acts` | search « DCH020080 » | one row, désignation « Extraction d'une dent en malposition » (STMDLP numbering, run 3) | browser | 1440 |
| A4 | `/dental-acts` | search « DCH020340 » | « désépaicissement d'une crête flotante… », lettre clé `D`, cotation 30; no `KC`, no « Cotation manquante » (run 3) | browser | 1440 |
| A5 | `/dental-acts` | read the page (run 8) | no « Valeurs de la lettre clé » card, no « À vérifier » banner or badge, no « Confirmer les données », no « à confirmer avec votre caisse » | browser | 1440 |
| A6 | `/documents` | open gallery | tiles « Bulletin de soins CNAM » and « Arrêt de travail » present; subtitle count = tile count; subtitle keeps « CNAM » in capitals (F-1 run 1) | browser | 1440, 390 |
| A7 | patient Karim Hamdi | « Autres documents » menu | offers « Bulletin de soins CNAM » and « Arrêt de travail » | browser | 1440 |
| A8 | BS1 editor (Karim Hamdi) | add an act, search picker « DCH020080 », pick | Code acte = `DCH020080`; Cotation « D 20 »; no « Cotation à compléter » (run 3 — every STMDLP act carries its cotation) | browser | 1440 |
| A9 | BS1 editor | pick an AP act (DCH050010 class, any `requiresAccordPrealable`) | « Accord préalable requis — joignez la demande… » under the row | browser | 1440 |
| A10 | BS1 editor | type cotation « D 10 », honoraires 50 | no reimbursement figure on the row, no « Remboursement indicatif » total (run 8 — all or nothing) | browser | 1440 |
| A16 | BS1 editor | pick DCH090010 (implant, absent from CNAM's list), honoraires 900 | Cotation « D 200 »; no « estimation » / « Remb. » / « absent de la liste » on the row or the page (run 8) | browser | 1440 |
| A11 | BS1 editor | Imprimer (print stubbed) | print count = 1, no error toast | browser | 1440 |
| A12 | BS1 editor | fill régime/identité if asked, Enregistrer | success; the patient's Documents tab lists « Bulletin de soins CNAM »; row in `MedicalDocuments` with type `bulletin-cnam` | browser + sql | 1440 |
| A13 | Arrêt de travail editor | open from gallery with a patient | P 061 form renders (« Aperçu de l'arrêt de travail CNAM ») | browser | 1440 |
| A14 | patient Emna Belhadj, Modifier | « Identité CNAM » section | present; no « plafond » input anywhere in the dialog | browser | 1440 |
| A15 | same | fill identifiant `0123456789`, régime CNSS, lien « Assuré lui-même », save | success toast; `CnamIdentifiantUnique = 0123456789`, `CnamRegime = CNSS` | browser + sql | 1440 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | nav, doctor | sign in as `qa.doctor` | no « Codes CNAM » in the sidebar | browser | 1440 |
| B2 | nav, secretary | sign in as `qa.secretary` | no « Codes CNAM » | browser | 1440 |
| B3 | API, doctor | `PUT /dental-acts/{id}` with a doctor token | 403 | api | — |
| B4 | BS1, patient without CNAM identity | open | **run 5 (quick-fix 2):** no « incomplet » banner, no « Ouvrir la fiche du patient », Enregistrer enabled — the patient fills it by hand | browser | 1440 |
| B5 | BS1 « Pré-remplir depuis les soins » | open the picker, tick 2 séances, Ajouter | **run 5:** no Du/Au fields; séances oldest first; footer counts; acts land oldest first with **empty** Code acte | browser | 1440 |
| B7 | BS1 with no act | Enregistrer | toast « Le bulletin ne porte aucun acte. », nothing saved | browser | 1440 |
| A17 | arrêt de travail, incomplete | open | the arrêt keeps its banner and disabled Enregistrer (only the bulletin's went) | browser | 1440 |
| B6 | `/dental-acts` edit modal | Modifier DCH020010, change désignation, save | title « Modifier un code CNAM »; désignation is a textarea showing the whole label (run 1 F-2); toast; new label in the list | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px floor | `/dental-acts` | `main` has no horizontal overflow; DCH020080's long label wraps inside its card | browser | 320 |
| C2 | 320 px | BS1 editor, picker open | popover inside the viewport; no `main` overflow | browser | 320 |
| C3 | 1536 × 730 | `/dental-acts` edit modal | Enregistrer button visible without page scroll (inside the dialog) | browser | 1536×730 |
| C4 | tri-state, stored ceiling | QAH Flex 596398: Modifier, change nothing in CNAM, save | `CnamAnnualCeilingOverride` still 1500, `CnamDependantCount` still 2, identity intact | browser + sql | 1440 |

## Tier D — regression sweep

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #1, #4 | seed on the copy | 144 DCH + 2 consultation rows per clinic, 0 duplicate codes (run 3; was 105 + 2) | sql | — |
| D7 | off-list rule | `CnamActList` vs the copy | every untouched DCH row carries a coefficient; the 48 off-list codes exist in the catalogue; AP flags = STMDLP's (24 rows) | sql | — |
| D2 | #13 | `/documents/prescription` | ordonnance editor still opens (heading present) | browser | 1440 |
| D3 | #13 | `/documents/certificat` | certificat editor still opens | browser | 1440 |
| D4 | #10 | `/dental-acts` as doctor by URL | page renders without a crash (reads are open; writes are refused server-side) | browser | 1440 |
| D5 | preview dialog | open the saved BS1 from the patient's Documents tab | dialog shows the PDF; « Modifier » leads to the BS1 editor, not the generic one | browser | 1440 |
| D6 | settings | Paramètres → Médecins | « Code prof. santé (CNAM) » input present | browser | 1440 |

## Not covered, and why

## Quick-fix 2026-12-09 (rows Q1–Q7, run 4)

| ID | Steps | Expected | Widths |
|----|-------|----------|--------|
| Q1 | bulletin with no patient | label « Patient » (no *), Imprimer + Télécharger PDF enabled, Enregistrer disabled | 1440 |
| Q2 | type « extrac » in « Code acte », ↓↓ Entrée, free text, Échap | list filtered, scrollTop 0; 3rd act picked + cotation + name under the row; free text kept | 1440 |
| Q3 | no patient: preview, Imprimer, Télécharger PDF | portrait image of the soins dentaires half, no PDF frame; print() once; a real PDF downloaded | 1440 |
| Q4 | bulletin form + the bulletin A12 saved | **run 5 (owner, 2026-12-09):** no « Type de prise en charge » at all, no MO/APCI; saved content has no `careType` | 1440 |
| Q5 | arrêt de travail preview | one landscape page image | 1440 |
| Q6 | no patient + one act at 320 | image ≤ 320 px, main overflow 0 | 320 |
| Q7 | with a patient | image shown | 1536×730 |

| Area | Why not |
|------|---------|
| `invoice-form-modal` `dentalActCodeId` round-trip (#6) | re-saving a note writes money; file reset to HEAD (unchanged) |
| Real `window.print()` | crashes the headless tab; stubbed and counted instead |
| Gate B (cotations) | needs a CNAM-contracted dentist, not a browser |

## Doctor's code on the CNAM forms + no care type (rows Q8–Q13, run 5)

| ID | Steps | Expected | Layer | Widths |
|----|-------|----------|-------|--------|
| Q8 | arrêt, pick Salma (no code), type a code, empty it, blur | field shown; typing removes « Ni code conventionnel… » from the banner; emptied → nothing saved | browser + sql | 1440 |
| Q9 | bulletin, pick Salma, type a code, Entrée | no « Mon profil » hint; « Enregistré dans les paramètres de Salma Ben Youssef. »; stored in SQL; option reads « — code »; field kept | browser + sql | 1440 |
| Q10 | fresh bulletin, Salma then Nadia (code on file) | no field; « Son code conventionnel est imprimé… » | browser | 1440 |
| Q11 | bulletin at 320, a doctor with no code | field inside the screen, 44 px tall, no overflow | browser | 320 |
| Q12 | API as secretary | 51 chars → 400 `doctor_code_too_long`; fills a blank → 200; replaces Nadia's → 403 `doctor_code_locked`; another cabinet's doctor → 404 | api + sql | — |
| Q13 | API as doctor (Nadia) | fills Salma's blank → 200; replaces Salma's on file → 403; his own (same value) → 200 | api + sql | — |

The walk resets Salma's code to empty by SQL before Q8, before Q11, between Q13 and Q12 and at the end (its own artefact).

## The STMDLP honoraire on act pick (rows Q14–Q17, run 6)

| ID | Steps | Expected | Layer | Widths |
|----|-------|----------|-------|--------|
| Q14 | bulletin, new line, pick DCH020030; search again, pick DCH020170; type 70, pick DCH020030; new line, pick DCH020010 (relabelled by B6) | 45.000 · 150.000 (an untouched fee follows the act) · 70 kept · blank (an admin's label gets no fee) | browser | 1440 |
| Q15 | Karim, « Pré-remplir », tick every séance, pick DCH020030 on a line with an amount | the séance's amount is kept | browser | 1440 |
| Q16 | save the Q14 bulletin | line 1 stores « 70 »; the stored keys are date, teeth, codeActe, cotation, honoraires — no pick memory | sql | — |
| Q17 | « Codes CNAM », search DCH020030 | Tarif reads 45,000 DT | browser | 1440 |

## The PDF's sections and the BS1 « Prothèses dentaires » table (rows R1–R6, run 7)

| ID | Steps | Expected | Layer | Widths |
|----|-------|----------|-------|--------|
| R1 | read every code over the API; open « Codes CNAM »; search DCH0602, then DCH090030 | 146 codes in section order (11 sections); page 1 headed « Consultations · BS1 : Actes dentaires » then in PDF order; no « Catégorie » column; DCH0602 → « VI · Prothèse · BS1 : Prothèses dentaires »; DCH090030 → « IX · Implantologie · BS1 : Actes dentaires » | api + browser | 1440 |
| R2 | « Codes CNAM » at 390 | cards under section headings, first « Consultations · BS1 : Actes dentaires », no « Catégorie », no overflow | browser | 390 |
| R3 | bulletin, new line, focus the empty « Code acte »; ↓↓ Entrée; type « couronne » | 11 headings in PDF order, VI says « Prothèses dentaires »; ↓↓ picks the 3rd code; typing → no headings, DCH060200's line names « VI · Prothèse » | browser | 1440 |
| R4 | bulletin, pick DCH020030 and DCH060200, save, Télécharger PDF | row 2 reads « Acte 2 · Prothèses dentaires »; saved DCH060200 has `prothese: true`, DCH020030 keeps its 5 keys; the PDF's soins table holds DCH020030, its prothèses table DCH060200 (PyMuPDF, `bs1-tables.py`) | browser + sql + pdf | 1440 |
| R5 | the same bulletin's preview | the crop shows both tables, the prothèse line in the lower one | browser (eye) | 1440 |
| R6 | « Ajouter un code », open « Catégorie » | the 11 sections, titled as the PDF numbers them, in order | browser | 1440 |

Regression rows that cover this change: Q2 (typing still filters, list starts at the top), Q14/Q16 (a non-prothèse
line saves exactly its five keys), Q17 (the « Codes CNAM » search row), A2–A4 (counts and search).
