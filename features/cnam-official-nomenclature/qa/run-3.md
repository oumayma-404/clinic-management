# QA run 3 — CNAM : la nomenclature STMDLP (144 actes, cotations confirmées)

**Date:** 2026-12-09
**Why a third run:** the catalogue changed under the plan — the owner chose the STMDLP PDF (« Nomenclature des actes
dentaires — Honoraires minimales 2018 », from a practising dentist) over CNAM's own « Liste des actes ». 144 DCH codes,
every cotation confirmed, and a new rule: an act CNAM's list does not carry gets no CNAM estimate (`CnamActList`).
Not a fix cycle of run 2 (which was GREEN) — a re-run of the whole plan against the new catalogue.
**Plan:** features/cnam-official-nomenclature/qa/plan.md — A2/A3/A4/A8/D1 expectations moved to the STMDLP facts;
rows added A16 (off-list act) and D7 (SQL); none removed
**Driver:** features/cnam-official-nomenclature/qa/walk.mjs — same file as runs 1–2
**Environment:** isolated — API :5096 (worktree `bin/Debug`, **rebuilt** after the last `api/` edit) · web `next dev`
:3096 (worktree) · DB `clinic_cnam_qa` **re-created** from dev `clinic_management` (read-only on dev; outbound
credentials stripped; fixture QAH Flex re-planted) · bucket `cnam-qa-throwaway` · own headless Chrome
**Peer sessions:** none share this stack
**Widths looked at:** 320 · 390 · 1440 · 1536×730
**Status:** GREEN (34 ✅ · 0 ❌ · 0 ⏭) + D1/D7 by SQL

## SQL rows (before the browser)

| ID | Outcome | Evidence |
|----|---------|----------|
| D1 | ✅ | 8 clinics × **146** rows (144 DCH + Cd + Cds), 0 duplicate (clinic, code). The seeder topped up the 44 new codes and the startup correction rewrote the 100 shipped ones (« Corrected 100 superseded catalog default(s) » per clinic) |
| D7 | ✅ | **1 152 DCH rows compared field by field with `sources/dch-transcription.json`: 0 mismatch** on désignation, lettre clé, coefficient and accord préalable. 0 DCH row without a coefficient. 24 AP rows per clinic (= STMDLP). Lettres: D 1 136 · Z 16 · CD 8 · CDS 8 |

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | nav has « Codes CNAM », no « Actes dentaires » |
| A2 | ✅ | h1 « Codes CNAM », « **146 actes** »; shots/A2-1440.png |
| A2-F1 | ✅ | AP banner names the CNAM list + the prothèse adjointe exception |
| A3 | ✅ | DCH020080 « Extraction d'une dent en malposition », D 20 |
| A4 | ✅ | DCH020340 « désépaicissement d'une crête flotante ou d'une hyperplasie localisée », **D 30** — no KC, no « Cotation manquante » |
| A5 | ✅ | CD=30 CDS=45 D=3 RD=2 |
| A6 | ✅ | « 6 modèles — … arrêt de travail, bulletin de soins CNAM. »; shots/A6-1440.png, A6-390.png |
| A7 | ✅ | « Autre document » lists Arrêt de travail + Bulletin de soins CNAM |
| A8 | ✅ | pick DCH020080 → cotation « **D 20** », no « Cotation à compléter » |
| A9 | ✅ | DCH050010 → « Accord préalable requis » |
| A10 | ✅ | row 1 « D 10 » → « Remb. indicatif : 18,000 DT »; total block 54,000 DT (18 + 36); shots/A10-1440.png |
| **A16** | ✅ | pick DCH090010 (implant) → « D 200 », honoraires 900 → « **Acte absent de la liste CNAM — pas d'estimation.** », no « Remb. indicatif » on the row, total unchanged; shots/A16-1440.png |
| A11 | ✅ | print() called once, no error toast |
| A12 | ✅ | saved, « Mettre à jour » |
| A13 | ✅ | « Aperçu en direct du formulaire CNAM P 061 » |
| A14 | ✅ | « Identité CNAM » open, no « plafond » |
| A15 | ✅ | dialog closed after save |
| B1 | ✅ | doctor: no « Codes CNAM » link |
| B2 | ✅ | secretary: no « Codes CNAM » link |
| B3 | ✅ | doctor same-value `PUT /dental-acts/{id}` (DCH020340) → 200 — AnyClinicRole by decision |
| B4 | ✅ | Karim: blocked, save disabled, missing fields named |
| B5 | ✅ | 12 acts prefilled, every « Code acte » empty |
| B6 | ✅ | « Modifier le code CNAM », edit saved |
| B6-F2 | ✅ | désignation `TEXTAREA` 460×78, nothing clipped |
| C1 | ✅ | 320: main overflow 0 |
| C2 | ✅ | 320 picker popover x=8 w=288, overflow 0 |
| C3 | ✅ | 1536×730: « Enregistrer » bottom at 623 px |
| C4 | ✅ | save unchanged |
| D2 | ✅ | ordonnance editor renders |
| D3 | ✅ | certificat editor renders |
| D4 | ✅ | doctor by URL → « Réservé aux administrateurs » |
| D5 | ✅ | saved BS1 reopens in the BS1 editor |
| D6 | ✅ | « Code prof. santé (CNAM) » saved |

## Probe fixes (same launch, no source change)

| Row | Probe cause | Fix |
|-----|-------------|-----|
| A10 | A8's pick now fills « D 20 », so an estimate was already on screen and `getByText(/Remb\. indicatif/).first()` read **row 2's** 36,000 DT before row 1's debounced re-estimate landed. Passed on `/DT/` alone — weak evidence, not a failure | poll row 1's own card for « 18,000 DT » |
| A16 | screenshot taken before the third card was scrolled into view | `scrollIntoViewIfNeeded()` before the shot |

The whole walk was then re-driven: 34/34.

## Findings

None.

## Observations (off-plan)

- 800 of the 1 152 rows (the 100 shipped codes × 8 clinics) still read « À vérifier »: the correction rewrites the
  values but never confirms on the admin's behalf. The 44 new codes arrive confirmed (cotation `confirmee`).
- The AP banner says « repris de la liste des actes CNAM », and that is still exact: the STMDLP prints no AP, so
  each act takes its matched CNAM act's flag (`cnamCodes`). One act carries AP with no CNAM match — DCH050170
  (préparation orthodontique à la chirurgie), flagged like the rest of orthopédie dento-faciale.
- `RD` 2,000 DT still has no source — dentist question 4.
- The codes list sorts by category name, not the official section order.
- `node e2e/scripts/check-coverage.mjs` exits 1 — 64 untested tier-0 rows, **the same 64 on the main checkout**;
  this feature touches only MONEY-30 (tier 1).
- My artefacts on the copy (DCH020010 « (QA) », BS1 documents, Emna's CNAM identity, a doctor code) die with it.
