# QA run 3 — new wording + « Nom du cabinet »

**Date:** 2026-12-01 · same plan + rows E1–E3, same `walk.mjs`, same isolated stack (API restarted on the new code;
migration `AddReminderSmsClinicName` applied to the copy).

| Row | Checks |
|---|---|
| E1 | the band shows « Rappel : Bonjour, n'oubliez pas votre rendez-vous pour Détartrage le … », no patient name |
| E2 | « Nom du cabinet » prefilled with what is sent; the preview follows the typing; saved → the band states it; stored as `SmsClinicName` |
| E3 | emptied → stores nothing; the band is back to the cabinet's own name |

| Gate | Result |
|---|---|
| `dotnet test` (unfiltered) | ✅ 7 764 passed, 0 failed |
| `check:responsive` · `tsc` · `build` | ✅ 93/93 · ✅ · ✅ |
| walk | **70 ✅ · 0 ❌ · 0 ⏭** |

**Finding fixed during the drive:** this copy's cabinet has an EMPTY name — the field showed a blank while the SMS
says « chez votre cabinet », and the first E2/E3 probe passed vacuously on it. The server now answers
`clinicName = « votre cabinet »` for a nameless cabinet (`ReminderText.OwnClinicName`), and the probe asserts a
non-empty expectation.

**Status: GREEN**
