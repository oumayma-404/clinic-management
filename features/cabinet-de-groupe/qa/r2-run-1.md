# QA run 1 — cabinet de groupe, round 2

**Date:** 2026-11-28 · **Plan:** `qa/plan-r2.md` · **Commits:** `aadd9041..6573c570`
**Environment:** isolated — API :5099 (Debug, worktree `cabinet-de-groupe`) on `clinic_cdg2_qa` (copy of the dev DB,
new migration applied on the copy only), bucket `cdg2-qa-throwaway`, web `next dev` :3099 (fresh), playwright-core
Chrome headless, three contexts (secretary Ines Gharbi, Salma Ben Youssef). Peers live: clinic-management-bf (busy),
-d2, -ac, -41, anakin-cc (idle) — none on these ports or this database.
**Scripts:** `r2-api.mjs` (API rows + arrange) then `walk-r2.mjs` (browser rows), one launch.

## Triage before this report

The first drive reported 8 failures; **all 8 were the probe**, fixed in the script and the whole plan re-driven in the
same run (no source change):

| Rows | Probe cause |
|---|---|
| A2 | the editor reads `?id=`, the probe sent `?documentId=` |
| A5, D1, A7b, C1 | the agenda opens on the signed-in dentist's own RDV (round 1, D8) — `?doctorId=all` added |
| A6, A8 | headings are upper-cased by CSS; the regex was case-sensitive |
| A10 | « Traitements suivis » is paged (947 rows) — narrowed with the page's own search |
| A4 | a fiche needs one act (« Ajoutez au moins un acte ») — « Contrôle / suivi » added |
| B3 | the probe read a stray « Créneau occupé » tab label — now reads the dialog's warning |

## Scenarios

| ID | Result | Evidence |
|---|---|---|
| P1 | ✅ | Salma `#4F83CC`, Nadia `#E76F51` |
| P2 | ✅ | 409 `agenda_color_taken` · 400 `agenda_color_off_palette` |
| P3 | ✅ | stale roster save → Z still active |
| P4 | ✅ | `retiredDoctorIds=[Z]` → only Z retired |
| P5 | ✅ | secretary books for Nadia: Nadia 1, Salma 0; text « … avec Dr Nadia Trabelsi » |
| P6 | ✅ | all 103 247,2 / Nadia 0 |
| P7 | ✅ | `PUT /invoices/{id}/doctor` → stored Nadia |
| A1 | ✅ | empty « Émis par » → « Choisissez le praticien »; saved issuer Nadia, name « Nadia Trabelsi » — `shots-r2/A1-saved.png` |
| A2 | ✅ | Salma reopens → « Nadia Trabelsi »; « Mettre à jour » keeps Nadia |
| A3 | ✅ | from Nadia's RDV → « Nadia Trabelsi » |
| A4 | ✅ | fiche opens on Nadia (RDV's), saved with Salma → `DoctorId` Salma |
| A5 | ✅ | borders Salma rgb(79,131,204), Nadia rgb(231,111,81); block amber — `A5-week-1440.png` |
| A6 | ✅ | legend « Praticiens — couleur du rendez-vous » SB/NT, « Sans praticien », « Créneau occupé » — `A6-legend.png` |
| A7 | ✅ | 2 colour fields; Salma's swatch disabled; « Violet moyen » → `#9B8EDC`; toast — `A7-settings-colour.png` |
| A7b | ✅ | agenda repainted Nadia rgb(155,142,220) |
| A8 | ✅ | « Au fauteuil · Salma Ben Youssef » + « Au fauteuil · Nadia Trabelsi » — `A8-dashboard.png` |
| A9 | ✅ | Nadia filter → « notes de ce praticien, hors échéances de devis » |
| A10 | ✅ | « Planifier » on Nadia's treatment → booking on Nadia |
| A11 | ✅ | « Praticien » on « Nouvelle facture » and « Nouveau devis » |
| A12 | ✅ | stale Paramètres save → Z2 still active |
| B1 | ✅ | fiche reopened on Salma, re-saved untouched → still Salma (RDV is Nadia's) |
| B2 | ✅ | no-dentist RDV rgb(108,117,125) |
| B3 | ✅ | « Créneau déjà occupé au cabinet à 12:00 (créneau occupé) » — `B3-overlap.png` |
| C1 | ✅ | 390 and 320: `<main>` overflow 0, blocks coloured — `C1-week-320.png` |
| C2 | ✅ | popover 40–312 px at 320 |
| C3 | ✅ | « Émis par » 358 px at 390; on screen at 1536×730 |
| C4 | ✅ | « Praticien » 176 px at 390 |
| D1 | ✅ | month chip in Nadia's colour |
| D2 | ✅ | dashboard filtered on Nadia → one chair, no alert |
| D3 | ✅ | plain booking pre-picks Salma |
| D4 | ✅ | salle d'attente renders |
| D5 | ✅ | patient RDV tab renders |
| O1 | ✅ | one dentist: no « Praticiens » legend, no « avec … » |
| O2 | ✅ | one dentist: no « Émis par », paper names Salma |
| O3 | ✅ | one dentist: no « Couleur d'agenda » |
| O4 | ✅ | one dentist: no « Praticien » on the fiche |

Widths looked at: 1440×900 · 1536×730 · 390×844 · 320×844.

## Findings

None.

## Observations (off-plan)

- The test cabinet has an empty name, so the ordonnance preview prints « [Nom du cabinet] » — test data, not product.
- A fiche opened from tomorrow's RDV is dated today (28/11) — not investigated.

**Status: GREEN** (37/37).
