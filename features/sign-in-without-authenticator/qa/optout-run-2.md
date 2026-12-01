# Run 2 — opt-out asks no code (re-run of optout-plan.md after the F-1 fix)

**Build:** worktree `siwa-test`, `1f418f7d` + the `StepUpDialog` fix; API :5094 unchanged (the fix is web only),
production web rebuilt and restarted on :3094. DB `clinic_siwa_qa`, bucket `siwa-qa`. Fresh accounts
`qa.optout.a.mx2afrj5@clinic.local` / `qa.optout.d.mx2afrj5@clinic.local`. Salma untouched.
**Driver:** the same `optout-walk.mjs`, unchanged since run 1's last drive. Screenshots: `shots/optout-run-2/`.

**Result: 47 ✅ · 0 ❌ · 0 ⏭ — GREEN**

| ID | Result | Note |
|---|---|---|
| S1 · S2 | ✅ | A enrolled; D invited, accepted, enrolled |
| B1 | ✅ | old body ignored, 200, TokenVersion unchanged, same token still valid, D re-enrolled |
| D1 · D2 · D3 | ✅ | while enrolled: login, export step-up and `/pc-de-secours` all ask the code |
| B4 | ✅ | « Régénérer les codes » still needs a code; a wrong one refused |
| C1 | ✅ | « Sécurité » at 320, no overflow |
| O1 · O3 · O2 | ✅ | one click, no code; DB cleared, TokenVersion unchanged; same tab keeps working |
| **C2** | ✅ | page opened before the opt-out, no reload: the export step-up now asks the **password only** — `C2-deviceB-export-stale.png` (was ❌ in run 1) |
| O4 | ✅ | device B still signed in after a reload |
| O5 | ✅ | fresh sign-in, no code step |
| O6 · O7 · O8 · O12 | ✅ | export, archive, mode discret « Afficher », borne: password only, and the password works |
| O9 · B5 | ✅ | A resets D's factor with the password; D is signed out (TokenVersion +1) |
| O10 | ✅ | `/pc-de-secours`: no code field, install goes ahead |
| O11 · O13 · C3 | ✅ | reset by e-mail lands signed in; « Sécurité » offers only « Activer maintenant »; fits 1536×730 |
| O14 · O15 | ✅ | turned back on → code asked again; turned off again → no code, sign-in asks none |
| B2 · B3 | ✅ | « non enrôlé » refusal; 401 without a session |

**Widths looked at:** 320, 390, 1440, 1536×730.
**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · build ✅ · dotnet test 7 617 ✅ (API unchanged
since).
