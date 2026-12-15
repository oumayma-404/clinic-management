# QA run 2 — Patient search everywhere (+ role label)

**Date:** 2026-12-15
**Plan:** `plan.md` — the whole plan, plus **B10** / **B11** (the F2 fix reached two more boxes)
**Driver:** same `walk.mjs`; D10 strengthened (trigger vertical clip + in-view shot) and re-driven alone after the full run
**Environment:** same isolated stack — API :5099 (DB `clinic_pse_qa`), web `next dev` :3099 (hot-reloaded the fixes).
Peers live: « Endodontic fields for odontogramme », « Free patient history section », « Lab order appointment
booking », « Tdental prod user migration timeline » (busy), « Usage dashboard artifact » (idle) — none on these ports.
**Widths looked at:** 1440 × 900 · 320 × 720 (C1, D10) · 390 × 844 coarse (C2) · 820 (D10) · 1536 × 730 (C5).
**Mutations:** none.

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1–A7, A10 | ✅ | same rows as run 1, same results |
| A8, A9, B8, C4, D3, D5 | ✅ | api rows — no backend change since run 1 |
| A11 | ✅ | `/users` 1440: « Assistant(e) / Secrétaire » 154/154 px, whole (`A11-users-1440.png`) |
| B1–B7 | ✅ | unchanged |
| B9 | ✅ | RDV picker: « Recherche… » while « Mrad » is held, then 1 row (`B9-while-searching.png`) — **F2 fixed** |
| B10 | ✅ | header: « Recherche… » while held, then P listed (`B10-while-searching.png`) |
| B11 | ✅ | « Qui arrive ? »: « Recherche… » while held, then P under « Sans rendez-vous » (`B11-while-searching.png`) |
| C1, C2, C3, C5 | ✅ | unchanged |
| D1, D2, D4, D6–D9, D11 | ✅ | unchanged |
| D10 | ✅ | 320: label wraps on 2 lines, trigger 58 px, not clipped, no sideways scroll (`D10-users-320-role.png`); 820: whole, 44 px — **F1 fixed** |

## Findings
None.

## Observations (off-plan)
- `/users` at 1440: the wider « Rôle » column makes long names wrap one more line (« Dr Salma / Ben / Youssef »). Not filed.
- Header search at 320 still clips its placeholder to « Nom, télé » (run 1). Not filed.

**Status: GREEN**
