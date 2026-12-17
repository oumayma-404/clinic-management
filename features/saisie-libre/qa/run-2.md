# Saisie libre — QA run 2 (after `/fix-qa-findings`)

- **Date:** 2026-12-15 · same `qa/walk.mjs`, whole plan, one launch · isolated stack :3099 / :5099
- **Arranged:** fresh patient « QA Libre-mxp828mh » (V1 14/12 10:00, V2 13/12 11:00, fiche 10/12 100 / 60).
- **Widths:** 320×640 · 390×844 · 820×1180 · 1180×820 · 1440×900 · 1536×730 · coarse at 820.
- **Result:** 75 pass · 1 fail → the fail is a probe bug (below), re-driven → **all pass**.

## Run-1 findings

| # | Finding | Run 2 |
|---|---|---|
| 1 | Header buttons covered « Historique · N à compléter » at 320/390 | ✅ D8 320/390: buttons wrap under the title (`D8-band-320-run2.png`); 820/1180/1440 still one row |
| 2 | Notes strip named a libre « Soins dentaires » | ✅ D10 |
| 3 | Patient summary titled a libre « Soins dentaires » | ✅ D11 |
| 4 | Delete title said « fiche de soins » | ✅ B5 « Supprimer cette saisie libre ? » (`B5-delete-confirm-run2.png`) |
| 5 | Act name cut to « E… » at 320 | ✅ paid / reste stacked below `sm:`, name reads « Extraction c… » |
| probe | D4 clicked « Enregistrer » that had become « Corriger la note » | ✅ D4 reads the footer: « Corriger la note — 100,000 DT », note still 100 / 60 |

## Run-2 red, triaged

| Id | Observed | Verdict |
|---|---|---|
| A4 label | « Rendez-vous lié » read once, before the patient's RDVs loaded (same code passed in run 1) | probe — walk now polls; re-drive from the `libreHref` deep link: « 13/12/2026 11:00 · Extraction chirurgicale … » on first read (`A4-redrive-run2.png`) |

## Also checked

- New derived guard **N64** `record-title-has-one-owner`: red on a planted violation, green on the tree.
- Console: 409 (C5), 400 (B6), ERR_FAILED (B7) — all expected by the scenario.

**Status: GREEN**
