# Run 1 — opt-out asks no code (plan: optout-plan.md)

**Build:** worktree `siwa-test` @ `1f418f7d` (API Debug on :5094, production web on :3094), DB `clinic_siwa_qa`,
bucket `siwa-qa`. Accounts made by the walk: `qa.optout.a.mx2…` (admin, own cabinet) and `qa.optout.d.mx2…`
(invited doctor). Salma untouched (the owner had a browser open on her).
**Driver:** `optout-walk.mjs`, headless Chrome, one launch per drive.

## Drives

- Drive 1: 37 ✅ · 3 ❌ · 2 ⏭. Two of the three were the probe:
  - **S2** — the invite form's inputs are addressed by role now (`#create-user-*` ids are gone), and a doctor's
    invitation also asks « Prénom / Nom du praticien » (`exact: true`: « Nom du praticien » is a substring of the
    other). Fixed in the walk; S2 → B1 → O9 → B5 then ran.
  - **O12** — « Ajouter une borne » refuses until a device is picked; the probe read the borne form as if it were
    the step-up. Fixed (pick the device, press « Enregistrer la borne »).
- Drive 4 (same script, probe fixes only): **46 ✅ · 1 ❌ · 0 ⏭**.

## Scenarios

| ID | Result | Evidence |
|---|---|---|
| S1 | ✅ | A signed up, enrolled from « Sécurité », signed in with a code — `S1-enrol-codes.png` |
| S2 | ✅ | D invited, accepted, enrolled |
| B1 | ✅ | old body `{ totpCode: "000000" }` → 200, factor off, TokenVersion 2 → 2, same access token still 200; D re-enrolled |
| D1 | ✅ | enrolled A on device B: code step shown and accepted |
| D2 | ✅ | enrolled: export step-up shows the code first + « Utiliser mon mot de passe » — `D2-export-enrolled.png` |
| B4 | ✅ | « Régénérer les codes » disabled with no code; a wrong code refused |
| C1 | ✅ | « Sécurité » (enrolled) at 320: no overflow — `C1-securite-320.png` |
| D3 | ✅ | enrolled: `/pc-de-secours` asks the code after the first submit |
| O1 | ✅ | « Désactiver » enabled with an empty code field; toast + « Second facteur non activé »; still on `/securite` |
| O3 | ✅ | DB: no date, no secret, 0 recovery codes, TokenVersion 1 → 1 |
| O2 | ✅ | `/` → `/patients` → `/settings` → `/users`, never `/login`; session 200 |
| **C2** | ❌ | device B, page loaded **before** the opt-out and not reloaded: export step-up shows « Code de vérification » first with « Utiliser mon mot de passe » — `C2-deviceB-export-stale.png` |
| O4 | ✅ | device B after a reload: still signed in |
| O5 | ✅ | fresh sign-in: e-mail + password → app, no code step |
| O6 | ✅ | export: password only; password confirms, file downloaded |
| O7 | ✅ | archive: password only; download |
| O8 | ✅ | « Masquer » asks nothing; « Afficher » password only; money back |
| O12 | ✅ | borne: password only |
| O9 | ✅ | A (no 2FA) resets D's factor with the password only; D cleared |
| B5 | ✅ | D's TokenVersion 3 → 4 — an admin clearing somebody else still signs them out |
| O10 | ✅ | `/pc-de-secours`: no code field; install goes ahead |
| O11 | ✅ | password reset by e-mail lands signed in, no code |
| O13 | ✅ | « Sécurité »: « non activé », « Activer maintenant », no « Désactiver », no code field |
| C3 | ✅ | 1536×730: no overflow, « Activer maintenant » on screen |
| O14 | ✅ | re-enrol works; the next sign-in asks the code again |
| O15 | ✅ | second opt-out: no code, cleared, TokenVersion unchanged; sign-in asks no code |
| B2 | ✅ | disable on an account without a factor → refused « n'est pas enrôlé » |
| B3 | ✅ | disable with no session → 401 |

**Widths looked at:** 320 (C1), 390 (D3, O10), 1440 (rest), 1536×730 (C3).

## Findings

| # | Sev | Finding | Owner |
|---|---|---|---|
| F-1 (C2) | major | A page opened before the opt-out still offers the code first in every step-up it hosts (export, archive, borne, « Réinitialiser le second facteur »), until reloaded. Not forced — « Utiliser mon mot de passe » is there — but it is exactly « asked for the code after removing it ». Cause: those four callers read the factor state once at mount and pass `hasTotp`, and `StepUpDialog` skipped its own read whenever `hasTotp` was given. | `web/components/security/step-up-dialog.tsx:84` |

**Status: RED (1 finding)**

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---|---|---|---|---|
| F-1 | confirmed | the dialog trusted a caller's mount-time `hasTotp` and never re-read | `step-up-dialog.tsx` — re-reads on every open; a caller's `hasTotp` is only the first guess until the read lands | all 10 `<StepUpDialog>` call sites: the 4 that pass `hasTotp` now refresh; the 6 that did not are unchanged (they already read on open). Demo still skips the read |

**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · build ✅ (the API was not touched by this fix;
the full suite ran 7 617 ✅ on `1f418f7d`).
**Re-run:** optout-run-2.md
