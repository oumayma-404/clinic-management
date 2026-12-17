# QA run 4 — quick-fix 2026-12-09 (bulletin: patient optional, act search, no APCI, image preview)

**Environment:** isolated stack web :3091 → API :5091 → DB `clinic_cnam_qa` (a peer held :3096/:5096).
`node walk.mjs shots` with `QA_WEB`/`QA_API` set. Whole plan re-run (A, B, C, D + Q1–Q7).

**Result: GREEN — every row ✅, 0 ⏭.**

| Row | Result |
|-----|--------|
| Q1 | ✅ « Patient » without *, Imprimer + Télécharger PDF enabled with no patient, Enregistrer disabled |
| Q2 | ✅ « extrac » → 15 matches, list at top; ↓↓ Entrée picked DCH020050 « D 6 », name shown; free text kept |
| Q3 | ✅ image 1600×2184 (soins dentaires half), no PDF frame; print() once; PDF downloaded (1,27 Mo) |
| Q4 | ✅ options MO · Hospitalisation · Suivi de grossesse; no « Code APCI » |
| Q5 | ✅ arrêt: one landscape image 1600×1131 |
| Q6 | ✅ 320: image 288 px, main overflow 0 |
| Q7 | ✅ 1536×730 with a patient: image 764 px |
| A1–A16, B1–B6, C1–C4, D2–D6 | ✅ (C2 now measures the inline list: x 30, w 260 at 320) |

**Triage of the first drive (same launch, not a source fix):** A12 + D5 red because fixture `500b3906…` had lost
its SQL-planted CNAM identity before this session. Re-planted by SQL (throwaway DB); after C4's unchanged save the
row still read `1234567890 · CNRPS · 1500 · 2`, so the patient form keeps it — environment, not product.

**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · build ✅

**Looked at:** Q2-typing, Q3-preview-no-patient (1440), Q6-320-preview, C2-320-picker.

## Observations (off-plan)
- The live preview stamps the code field's text while it is being typed (« extrac »), as it would print.
- With no patient the indicative reimbursement uses the adult rate (no date of birth to read).
