# QA run 2 — console « Utilisation » (after cycle-1 fixes)

**Date:** 2026-12-17 · same stack as run 1 (QA API and console restarted on the fixed builds, same DB copy) · driver: the same `walk.mjs`, plus rows F1–F3 for the fixes.

| IDs | Result |
|---|---|
| A1 A2 A3 A4 · B1-api B2-api B3 · C3-api · D2 | ✅ (A4 now 1 → 2: the run-1 patient is still on the copy) |
| login · D4 · A6 · B5-today · A5 · C3 · A7 · B5-past · B1 · B2 · B4 · C1 · C2 · D3 | ✅ |
| F1 « Cabinet sans nom » on card, hour row, week and totals | ✅ |
| F2 « Mardi 8 septembre 2026 » | ✅ |
| F3 strip starts at 10h (first active hour) | ✅ |

Widths read: 390×844 (strip now shows 10h–14h bars without scrolling; cards everywhere), 1536×730 (tables, two-column blocks), plus run 1's 320 / 820 / 1440.

## Findings
None.

**Status: GREEN (29/29, 0 ⏭)**
