# QA run 5 — quick-fixes 2026-12-09 (bulletin without blocking banner, séances picker, doctor's code on the form, no care type)

**Environment:** isolated stack web :3091 → API :5091 (rebuilt Debug after the last edit) → DB `clinic_cnam_qa`
(a peer held :3096/:5096). `node walk.mjs shots` with `QA_WEB`/`QA_API` set. Whole plan re-run: A, B, C, D, Q1–Q13.

**Result: GREEN — 62 ✅, 0 ❌, 0 ⏭.**

| Row | Result |
|-----|--------|
| B4 | ✅ Karim (no CNAM identity): no banner, no « Ouvrir la fiche du patient », Enregistrer enabled |
| B5 | ✅ no Du/Au; picker 12 séances oldest first; « 2 séances · 2 lignes » / « Ajouter (2) »; acts oldest first, hand-typed line last, every Code acte empty |
| B7 | ✅ empty bulletin → toast « Le bulletin ne porte aucun acte. », nothing saved |
| A17 | ✅ arrêt keeps its banner and disabled Enregistrer |
| Q4 | ✅ no « Type de prise en charge », no MO/APCI; the bulletin saved in A12 has no `careType` |
| Q8 | ✅ arrêt: field shown for Salma; typing clears « Ni code conventionnel… »; emptied → nothing saved |
| Q9 | ✅ bulletin: Entrée → « Enregistré dans les paramètres de Salma Ben Youssef. »; SQL `QA778899`; option « Salma Ben Youssef — QA778899 » |
| Q10 | ✅ code on file (Salma after Q9, Nadia): no field, « Son code conventionnel est imprimé… » |
| Q11 | ✅ 320: field x 16, w 288, h 44, main overflow 0 |
| Q12 | ✅ secretary: 51 chars → 400 · blank → 200 · Nadia's → 403 `doctor_code_locked` · other cabinet → 404 |
| Q13 | ✅ doctor: Salma's blank → 200 · Salma's on file → 403 · his own → 200 |
| A1–A16, B1–B3, B6, C1–C4, D2–D6, Q1–Q3, Q5–Q7 | ✅ unchanged |

**Probe fixes during the run (no source change):**
- Q11/Q12 first used the three « khaireddine hamdane » rows — they belong to **other cabinets**, so the option was
  absent and the PUT answered 404 (correct isolation). Now Salma, reset between steps; the 404 is kept as a Q12 case.
- Q12 read « stored » after all cases had run; now read after each case.

**Fix during the run (owner's request):** « Type de prise en charge » removed from the form, and the renderer no
longer ticks the cadre de soins — a saved bulletin carrying `careType` prints it blank too. One stale renderer test
(`From_Empty_Content…` read the removed `ApciCode`) now asserts the model has no `CareType`.

**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · dotnet test 7 972/7 972 ✅ · `npm run build` —
pending, run once the owner's browser test is over (it needs the dev server stopped).

**Looked at:** Q9-bulletin-saved (1440), Q11-320-field (320).
