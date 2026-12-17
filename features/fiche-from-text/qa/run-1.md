# QA run 1 — « Remplir la fiche » v2: séances, total, payé

**Date:** 2026-12-07
**Cycle:** 1 of at most 3
**Plan:** features/fiche-from-text/qa/plan.md (11 new scenarios: A3 B4 C1 D2, plus D-45…61, D-billing, D-unit)
**Driver:** `e2e/specs/fiche-seance-money-browser.spec.ts` (new) + `fiche-quick-entry-browser`, `fiche-suggestions-browser`,
`fiche-dictation-browser`, `carried-draft-browser`, `billing-guards` — one Playwright launch, 38 tests, headed Chrome
**Environment:** test copy only — web :3096 (standalone build of this tree, mine) · API :5096 (Debug, mine), pointed
at `e2e/fiche-ai-stub.mjs` :8094 and `e2e/speech-stub.mjs` :8095 for the run, then back to the real workers · DB
`clinic_fiche_qa` · postgres `clinic-postgres`
**Peer sessions live during the run:** clinic-management-9d, -0d, -20, -60 — all idle; none touches :3096 / :5096
**Widths looked at:** 1440 × 900 (every row) · 320 × 700 (FICHE-70, screenshot read)
**Status:** GREEN (0 findings — 1 probe bug fixed in the harness)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| FICHE-62 | ✅ | result line `séance « <step 1> »`; band linked; one card « Inclus dans le traitement »; saved fiche carries the line, step 1 linked to it, step 2 not done |
| FICHE-63 | ✅ | « Encaissé sur le traitement » 200,000; « Payé » empty; « Total 300 : les actes sont payés sur le traitement, gardé en note »; nothing saved |
| FICHE-64 | ✅ | « Total » 120,000, « Payé » 50,000; saved act cost 120, fiche payé 50 |
| FICHE-65 | ✅ | no implant card; held « … aucun traitement en cours pour cet acte, gardé en note »; words in the notes |
| FICHE-66 | ✅ | « Payé » empty; held « … plus que le total de la séance (… DT) » |
| FICHE-67 | ✅ | no tooth → held « plusieurs traitements en cours, choisissez-le sur la fiche », band unchanged; « sur la 46 » → band names 46, saved on the 46 line |
| FICHE-68 | ✅ | séance 2 on a visit booked on séance 1 → held « cette séance est prévue pour « <step 1> » », one card; « première séance » → taken |
| FICHE-69 | ✅ | « Annuler » → band as opened, « Encaissé sur le traitement » as before, one blank card, text back in the box |
| FICHE-70 | ✅ | held line wraps inside the fiche, body overflow ≤ 1 px; `qa/shots/FICHE-70-320.png` read |
| FICHE-71 | ✅ | band by hand: link → carried card; delete → « Remettre » → back carried; « Sans traitement » → released |
| FICHE-72 | ✅ | « Aussi prévu » chip puts the deleted booked act back at its agreed price |
| D-45…61 | ✅ | FICHE-45…51, 61 (quick entry) 8/8 · FICHE-52…55 (suggestions) 3/3 · FICHE-56…60 (dictation) 5/5 |
| D-billing | ✅ | `billing-guards.spec.ts` 9/9 (FEDIT-02…09, MONEY-02…04, FICHE-25…27) |
| D-carry | ✅ | CARRY-01/02 2/2 after the probe fix below (off this diff; rode along in the launch) |
| D-unit | ✅ | unfiltered suite before the walk: 8 082 passed · 0 failed · 6 skipped |

## Findings

None.

## Observations (off-plan)

- `node e2e/scripts/check-coverage.mjs` exits 1 on rows older than this change (64 tier-0 untested, 18 browser rows
  tested on the wire only). None of FICHE-62…72 is flagged.

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| CARRY-01 | « dialog-overlay intercepts pointer events » on a rail link, reproducible alone | after the spec's `page.reload()`, « Séance terminée » opens again — this database has 725 séances to close, CI's fresh one has none — and `gotoApp` only dismisses it on the first load. `railTo` now calls `dismissPostVisitPrompt` first; re-driven: 2/2 |
| FICHE-72 | (fixed before the launch) | « Aussi prévu » chip locator scoped to its row: the act's name also matches its own card's controls |
