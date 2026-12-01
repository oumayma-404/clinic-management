# Run 3 — « Vérifier ce qui manque », 2026-12-01

**Cycle:** 3 of at most 3 (after the cycle-2 fixes of F-2, F-3, F-4)
**Plan:** `qa/plan.md` · **Driver:** `qa/walk.mjs` on a FRESH fixture (DB recreated → provision → `setup.mjs` → `seed.mjs`)
**Environment:** API :5096 (worktree Debug, restarted on the new DB), `next dev` :3096 (worktree), `clinic_lmc_qa`,
bucket `lmc-qa-throwaway`, headless Chrome (playwright-core). Fake people only.
**Peers live:** clinic-management-d2, -ac, -bf, -ff, -41 — none on these ports or this DB.
**Widths looked at:** result screen 320×640 · 390×844 · 820×1180 · 1180×820 · 1440×900 · 1536×730; « Séparer »
dialog 1536×730 · 390×844 · 1440×900. PNGs read: B6-incomplete, B7-changed (plus the C1 set).
**Status:** GREEN — 40/40 ✅, 0 ❌, 0 ⏭, no page error

## Scenarios

| ID | Outcome | Evidence |
|---|---|---|
| D1 · D2 · D4 · D3 · FIX | ✅ | D1 « Import terminé. » in 26 s; relaunch unchanged (1018 · 1046 · 63); 1023 on 1022's patient, line once; radios-only folder on 1001 |
| A0/B14 · B1 · B2 · B3 | ✅ | gestionnaire: button, disabled with no PDF folder; secretary: no button, file list 403; admin check 2.2 s |
| A1 (C4, C5) | ✅ | 1010 · 5 · 5 · 2, every status, accent and scanned file imported |
| C6 | ✅ | 1 022 dossiers in **1.7 s**, click → settled result |
| C1 ×6 | ✅ | no sideways scroll, cards fit, « Préparer l'import » on screen at every width |
| C7 | ✅ | Space on « Ne pas importer » → `aria-pressed` true, « Créer » false |
| B7 | ✅ | « La vérification a changé pour 1 dossier … », plan not opened, 1016 « Patient créé, sans son PDF » |
| A2/B8 · B12 · A3 · B9 | ✅ | plan right (1015 + 1018 to create; 1004 · 1016 · 1019 to their patients); a lost create answer → 1 patient; import 6 s |
| A4 · B11 · B10 | ✅ | only 1017 and 1020 left; 1019 « partagé »; « Même personne » hides the row; « Annuler » writes nothing |
| C2 · C3 · A5 dialog | ✅ | « Séparer » on screen at 1536×730, 390×844, 1440×900 |
| A5 · A6 · B13/A7 · A8 | ✅ | PDF, radios (right bytes) and history on the new patient; resumable after a mid-way refusal; nothing twice; nothing left « À vérifier » |
| B4 | ✅ | « Connexion perdue : nouvel essai dans 3 s. » then the full result (11 s) |
| B6 · B6-F3 | ✅ | refusal worded per F-2; **footer** says « La vérification n'a pas abouti : le résultat affiché est celui d'avant. » (F-3) |
| B5 · B5-F3 | ✅ | 116 s of pauses → failure + « Réessayer » in the body and the footer; Réessayer → result |
| F-4 (in A1) | ✅ | 1018 / 1019 rows read « D'après le dossier : né(e) le 04/03/1981 » / « … 07/08/1988 » beside the candidate |
| D5 · D6 | ✅ | archived filter; move refusal `legacy-history-move-foreign-lines`, nothing moved |

## Findings

None.

## Observations (off-plan)

- B7's notice read « relisez **-le** » (stray space before the hyphen). Wording only; fixed after the run in
  `missing-check.tsx` (`relisez-le` / `relisez-les`). Not re-driven: one string, no logic.

## Gates after the last edit

check:responsive 93 ✅ · tsc ✅ · `npm run build` ✅ · pure specs 56/56 ✅ (before the wording fix; no spec reads that
string) · backend 7 639 ✅ / 0 ❌ / 6 skipped
