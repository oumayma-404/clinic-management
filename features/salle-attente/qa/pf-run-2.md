# QA run 2 — « Plusieurs fauteuils » (2026-12-14)

Same plan (`qa/pf-plan.md`), same driver (`qa/pf-walk.mjs`, plus the C1 overlap measurement and a long-named
patient — no row removed), same stack: API `:5099` (unchanged, no `api/` edit), `next dev` `:3099` hot-reloaded on
the fixed `doctor-next-panel.tsx`, DB `clinic_pf_qa`. Widths looked at (screenshots read): panel 1440, 390 × 844,
320 × 640, 1536 × 730; desk board 1440; `/appointments` 1440.

Before this run the C1 check was proven on the unfixed panel (7 collisions at 320, 3 at 390, 2 px sideways
scroll at 320) — so a green C1 below is a measurement, not a silent check.

| ID | Outcome | Evidence |
|---|---|---|
| B3 | ✅ | 403 `waiting-room-not-your-chairs` |
| D1 | ✅ | one chair: second call ended p1 (status 4), only p2 seated |
| A1 | ✅ | « Plusieurs fauteuils » / « Mes fauteuils » / toast; no « 2 fauteuils » text |
| A2 | ✅ | 4 « Terminer », « Patient suivant » still offered, no « occupés » |
| A3 | ✅ | desk « Au fauteuil » holds the 4 |
| C1 | ✅ | 390 / 320 / 1536 × 730: no sideways scroll, 4 « Terminer », 0 collisions; long name truncates « Mohamed Aziz Ben Abdalla… » with « Appeler » on the next line · `shots/pf-C1-panel-*.png` |
| A5 | ✅ | header pill offers « Suivant » with 4 seated |
| B2 | ✅ | 5th and 6th seated by the desk: 200, 200 |
| D2 | ✅ | Salma's patient seated, Nadia keeps 6 |
| A4 | ✅ | « Terminer » ends only p4 |
| B1 | ✅ | switch off: « Un seul fauteuil », next call ends the 5 others |
| B4 | ✅ | « Pas là »: p11 back waiting, p10 still seated |
| PAGE | ✅ | no page errors |

Note: at 320 and 390, while « Pas là » is offered (10 min after a call), « Terminer » sits on a second line under the
name; after that the row is one line again.

**Status: GREEN (15/15, 0 ⏭)**
