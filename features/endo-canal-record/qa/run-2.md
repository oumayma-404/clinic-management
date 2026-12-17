# QA run 2 — Endodontie sur la fiche et l'odontogramme

**Date:** 2026-12-15
**Cycle:** 2 of at most 3 (re-run after the cycle-1 fixes, see run-1.md § Fixes applied)
**Plan:** features/endo-canal-record/qa/plan.md (24 scenarios: A11 B6 C5 D8) + 2 rows added for F-1 / F-2
**Driver:** features/endo-canal-record/qa/walk.mjs — the same file as run 1, two checks added, none removed (56 checks)
**Environment:** isolated — api :5093 (unchanged since run 1: no `api/` edit in the fixes) · web :3093 `next dev`
(worktree, hot-reloaded the two `.tsx`/`.ts` edits; `npm run build` ran beside it, dev output lives in `.next/dev`)
· DB `clinic_endo_qa` · bucket `clinic-endo-qa`
**Peer sessions live during the run:** Usage dashboard artifact (idle) · go with the short fiche, write the build
plan (busy) · build it from origin/main (idle) · tdental office prod user… (idle) · approved, implement it (idle)
**Widths looked at:** 320 · 390 · 820 · 1180 · 1440 (fiche) · 1536×730 (fiche) · 390×844 (« Dent 36 » sheet) ·
1440×900 (patient page, both tabs × both drawings)
**Status:** GREEN (26/26 rows, 56 ✅, 0 ⏭)

## Scenarios

Every row of run 1 passed again on a fresh patient (`16802747…`); figures identical to run 1 unless listed.

| ID | Outcome | Evidence |
|----|---------|----------|
| A1–A11 | ✅ | as run 1 (A3 JSON, A9 « Bouché le 15/12/2026 · 2 séances » / « juin 2027 », A10 booking dialog) |
| A1 + F-1 | ✅ | the MV row's inputs carry no placeholder (`[]`); shots/C-320-fiche-endo.png shows empty LT / lime / conicité / cône |
| B1–B6 | ✅ | as run 1 |
| B5 + F-2 | ✅ | « Dent 36 » block: 0 « Repris de la séance » lines; « Dent 37 » added with MV/ML/D; shots/B5-dent-37.png |
| C1–C5 | ✅ | 0 px sideways scroll at 320/390/820/1180/1440; save on screen at 1536×730; 409 + « Recharger » kept both edits |
| D1–D8 | ✅ | as run 1 (D5 `[15]`, D7 0 reads, D8 legacy `Endo` NULL) |

## Findings

None.

## Observations (off-plan)

Unchanged from run 1 (double refusal message on B2; the legacy « traitement en cours » ring on 16). Not chased.
