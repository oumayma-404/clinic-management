# Saisie libre — QA run 6 (after the review fixes, the compact column and the history window)

- **Date:** 2026-12-16 · same `qa/walk.mjs`, whole plan, one launch · isolated stack :3099 / :5099
- **Widths:** 320×640 · 390×844 · 768×1024 · 820×1180 · 1180×820 · 1440×900 · 1536×730 · coarse at 820.
- **Result:** **84 pass · 0 fail · 0 not exercised — ALL CLEAR.** e2e `saisie-libre.spec.ts` 8/8 on the same stack.

## Runs 3–5, triaged (no report kept: every red was the probe)

| Run | Red | Verdict |
|---|---|---|
| 3 | UI changed mid-run | void, stopped |
| 4 | A1, A2 row text empty | probe — `entryOf` nested a band-rooted locator inside `has:`, which resolves inside the `li` and matches nothing |
| 4 | B6 threw, B4 « 50,000 » not « 45,000 » | probe — « Tout afficher » clicked before the rows loaded; B4 is B6's knock-on |
| 5 | A1 header count | stale expectation — the count badge hides under 24rem on purpose |
| 5 | B6 « Corriger la note » not seen, B4 knock-on | probe — reproduced C5 → B6 by hand twice: the 400 and « Corriger la note » show every time; run 6 green with request logging |

## New rows this run

- **H1** « Agrandir l'historique » opens the window, lists « 2 séances sans fiche » and the fiche's « reste 40,000 »,
  « Modifier » closes it and opens the fiche; fits 1536×730 and 320×640 with no sideways scroll.
- **C6** « Alertes » and « Notes » stay open on a patient with nothing.

## Console

409 (C5), 400 (B6), ERR_FAILED (B7), 429 (sign-in pacing) — all expected by their scenario.

**Status: GREEN**
