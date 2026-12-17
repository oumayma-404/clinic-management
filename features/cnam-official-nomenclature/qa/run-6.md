# QA run 6 — the STMDLP honoraire fills « Honoraires » when an act is picked (2026-12-09)

**Environment:** isolated stack web :3091 → API :5091 (rebuilt Debug after the last edit; its startup pass filled
the fees) → DB `clinic_cnam_qa` (a peer held :3096/:5096). `node walk.mjs shots` with `QA_WEB`/`QA_API` set. Whole
plan re-run: A, B, C, D, Q1–Q17.

**Result: GREEN — 69 ✅, 0 ❌, 0 ⏭.**

| Row | Result |
|-----|--------|
| Q14 | ✅ DCH020030 → « 45.000 » · searched again, DCH020170 → « 150.000 » · typed « 70 », DCH020030 again → « 70 » kept · DCH020010 (label « (QA) » from B6) → blank |
| Q15 | ✅ Karim's séance line « 120.000 » kept after picking DCH020030 |
| Q16 | ✅ saved line 1 Honoraires « 70 »; stored keys `codeActe,cotation,date,honoraires,teeth` |
| Q17 | ✅ « Codes CNAM » DCH020030: Tarif 45,000 DT |
| A1–A17, B1–B7, C1–C4, D2–D6, Q1–Q13 | ✅ unchanged |

**SQL after the restart:** 145 of the QA cabinet's 146 acts carry a fee (Cd 30 · Cds 45 · DCH000030 15 ·
DCH020030 45 · DCH050070 1 050). The one left blank is DCH020010, whose label B6 changes — by design.

**Probe fixes during the run (no source change):**
- Q16 matched « honoraires … 70 » with a regex, but `acts` is a JSON string stored with `\u0022` escapes; it now
  parses the content.
- Q3 « print » read 0 prints on the first drive, right after the API restart, and passed on the re-run with
  nothing changed — the print frame's 5 s load deadline met a cold API. Print code untouched by this change.

**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · dotnet test 7 986/7 986 ✅ · `npm run build` —
pending, run once the owner's browser test is over (it needs the dev server stopped).

**Looked at:** Q14-picked-fee (1440), Q17-codes-tarif (1440).
