# QA run 2 — CNAM rallumée (codes officiels, documents seulement)

**Date:** 2026-12-08
**Cycle:** 2 of at most 3 (re-run after `/fix-qa-findings` cycle 1)
**Plan:** features/cnam-official-nomenclature/qa/plan.md — all 26 scenarios + A6 at 390, plus `A2-F1`, `B6-F2`
**Driver:** features/cnam-official-nomenclature/qa/walk.mjs — same file as run 1, rows added (B3, A2-F1, B6-F2), none removed
**Environment:** isolated — API :5096 (worktree `bin/Debug`, mine, unchanged since run 1: no `api/` edit) · web `next dev` :3096
(worktree, mine, **restarted after the production build**) · DB `clinic_cnam_qa` (throwaway copy) · bucket `cnam-qa-throwaway` · own headless Chrome
**Peer sessions:** none share this stack
**Widths looked at:** 320 · 390 · 1440 · 1536×730
**Status:** GREEN (33 ✅ · 0 ❌ · 0 ⏭)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | nav has « Codes CNAM », no « Actes dentaires » |
| A2 | ✅ | h1 « Codes CNAM », « 107 actes » |
| A2-F1 | ✅ | banner « Accord préalable : repris de la liste des actes CNAM. Seule exception, la prothèse adjointe … » ; no « n'a pas pu être vérifiée »; shots/A2-1440.png |
| A3 | ✅ | DCH020080 « …Chacune des suivantes : Groupe molaire » |
| A4 | ✅ | DCH020340 `KC` · « Cotation manquante » |
| A5 | ✅ | CD=30 CDS=45 D=3 RD=2 |
| A6 | ✅ | « 6 modèles — … arrêt de travail, bulletin de soins CNAM. »; shots/A6-1440.png, A6-390.png |
| A7 | ✅ | « Autre document » lists Arrêt de travail + Bulletin de soins CNAM |
| A8 | ✅ | code DCH020080, cotation « D », « Cotation à compléter » |
| A9 | ✅ | DCH050010 → « Accord préalable requis » |
| A10 | ✅ | « Remb. indicatif : 18,000 DT » |
| A11 | ✅ | print() called once, no error toast |
| A12 | ✅ | saved, « Mettre à jour » |
| A13 | ✅ | « Aperçu en direct du formulaire CNAM P 061 » |
| A14 | ✅ | « Identité CNAM » open, no « plafond » |
| A15 | ✅ | dialog closed after save |
| B1 | ✅ | doctor: no « Codes CNAM » link |
| B2 | ✅ | secretary: no « Codes CNAM » link |
| B3 | ✅ | doctor `PUT /dental-acts/{id}` (same values, DCH020340) → 200 — AnyClinicRole by decision (7f682815) |
| B4 | ✅ | Karim: blocked, save disabled, missing fields named |
| B5 | ✅ | 12 acts prefilled, every « Code acte » empty |
| B6 | ✅ | « Modifier le code CNAM », edit saved, new label in the list |
| B6-F2 | ✅ | désignation is a `TEXTAREA` 460×78, content 460×78 (nothing clipped); shots/C3-1536x730.png |
| C1 | ✅ | 320: main overflow 0 |
| C2 | ✅ | 320 picker popover x=8 w=288, overflow 0 |
| C3 | ✅ | 1536×730: « Enregistrer » bottom at 623 px |
| C4 | ✅ | save unchanged |
| D1 | ✅ | SQL: 8 clinics × (105 DCH + 2), 0 duplicate (clinic, code) |
| D2 | ✅ | ordonnance editor renders |
| D3 | ✅ | certificat editor renders |
| D4 | ✅ | doctor by URL → « Réservé aux administrateurs » |
| D5 | ✅ | saved BS1 reopens in the BS1 editor |
| D6 | ✅ | « Code prof. santé (CNAM) » saved |

## Findings

None.

## Observations (off-plan, carried from run 1)

- `RD` 2,000 DT has no source — dentist question 4.
- The codes list sorts by category name, not the official section order I–VI.
- My artefacts on the copy (DCH020010 « (QA) » ×4, BS1 documents, Emna's CNAM identity, a doctor code) die with the copy.
