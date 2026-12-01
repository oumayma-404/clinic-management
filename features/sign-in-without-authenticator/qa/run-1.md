# QA run 1 — Sign-in without a forced authenticator (2FA optional)

**Date:** 2026-11-28
**Cycle:** 1 of at most 3
**Plan:** features/sign-in-without-authenticator/qa/plan.md (38 scenarios: A14 B16 C5 D6 — 71 checks)
**Driver:** features/sign-in-without-authenticator/qa/walk.mjs (+ scratchpad `wire.mjs` for the api rows)
**Environment (isolated, all mine):** DB `clinic_siwa_qa` (copy of `clinic_management`) · MinIO bucket `siwa-qa` ·
OLD API = `origin/main` 25f71137 on :5098 · NEW API = this branch on :5094 · web = this branch, **production build**
(`node .next/standalone/server.js`) on :3094 · shared Mailpit :8025 (read only) · own `playwright-core` Chrome, fresh
contexts. Both APIs share one `Auth:Local:SigningKey` and the main checkout's key ring, as one deployment does across
a deploy. QA relaxation: `RateLimiting:Auth` raised (many sign-ins from one address).
**Peer sessions live during the run:** clinic-management-30 (busy), -d2, -ac, -41, anakin-cc (idle). A peer took
:5099/:3099 and :5095/:3095 minutes after I checked them free — left alone, I moved to :5094/:3094.
**Widths looked at:** 320×740 · 1440×900 · 1536×730
**Status:** RED (2 findings: 1 major, 1 minor)

## Drive history inside run 1 (probe fixes, no source change)

- Drive 1 on `next dev`: 9 ❌. **7 were the probe or the environment** — a case-sensitive match on a CSS-uppercased
  title (A4), an ambiguous `getByLabel` (A9), my enrolment probe reading « QR code » in the password screen's own
  sentence (A11), a too-strict pairing-code regex (B10), a TokenVersion read racing the enrolment I had just started
  (C4), and two cascades (B1/B5). A10/B1 also met **« Lien incomplet »** on `/reinitialiser-mot-de-passe`: the dev
  server runs effects twice and the page reads-then-erases the link token in an effect (unchanged by this branch) —
  so the web was switched to the production build, which is what ships.
- Drive 2 (production build): **69 ✅ · 2 ❌ · 0 ⏭** — the result below.

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ❌ F-2 (rest ✅) | rail « Cabinet · Administrateur », no « Horaires »; step 2 has no « Confirmer »; heading still « 3 étapes » — shots/A1-signup-step1-1440.png, A1-signup-step2-1440.png |
| A2 | ✅ | « Vérifiez votre boîte mail » + « Ouvrez l'e-mail et cliquez sur « Ouvrir mon cabinet » »; « Se connecter » → `/login?email=<A>` — shots/A2-waiting-1440.png |
| A3 | ✅ | Mailpit link `http://localhost:3094/signup/verifier#token=…` opened in a second context → `/` signed in — shots/A3-after-link.png |
| A4 | ✅ | « Votre cabinet en 6 étapes », 0 sur 6, no « Code de sécurité » — shots/A4-dashboard.png |
| A5 | ✅ | welcome e-mail: no Google Authenticator / QR / codes de secours; one « double authentification … Sécurité » line |
| A6 | ✅ | `aria-checked="true"` on « Rester connecté sur cet appareil » — shots/A6-login-1440.png |
| A7 | ✅ | A (admin, no 2FA): e-mail + password → app, no code screen |
| A8 | ✅ | Salma (2FA kept): password → code screen → valid code → app |
| A9 | ✅ | one password input on `/invitation`; D lands on `/` signed in — shots/A9-landed.png |
| A10 | ✅ | one password input on the reset page; Doc (no 2FA) lands on `/` — shots/A10-landed.png |
| A11 | ✅ | A (admin) enrols from « Sécurité » (QR → code → 8 codes → sign-in with code); next sign-in asks the code — shots/A11-enrol-qr.png, A11-enrol-codes.png |
| A12 | ✅ | « Désactiver le second facteur » enabled for an admin; DB `TotpEnrolledAt` cleared — shots/A12-securite-enrolled.png, A12-securite-after.png |
| A13 | ✅ | Desk signed in on the OLD API; her refresh cookie in a fresh context on the NEW web → `/salle-attente`, then `/appointments`, never `/login` — shots/A13-upgrade-home.png |
| A14 | ✅ | wire: Salma's OLD-build access token → NEW API `GET /auth/sessions` 200; her OLD refresh token → NEW `POST /auth/refresh` 200; renewed token 200 |
| B1 | ✅ | Salma (2FA) reset → « Mot de passe enregistré … Votre code de vérification reste demandé … » + « Se connecter »; no `local_session` cookie; `/appointments` → `/login` — shots/B1-reset-2fa.png |
| B2 | ✅ | second click on the sign-up link reads « plus valable / déjà », no session; exactly 1 cabinet in DB |
| B3 | ✅ | used invitation → « plus valable », no form — shots/B3-used-invitation.png |
| B4 | ✅ | wrong password in the step-up → « incorrect », dialog stays — shots/B4-wrong-password.png |
| B5 | ✅ | Salma's export: code field first + « Utiliser mon mot de passe »; password path → download — shots/C2-stepup-1536x730.png |
| B6 | ✅ | A's step-up: one password input, no code field |
| B7 | ✅ | A hides the money (no 2FA) → « Afficher »; « Afficher » by password → « Masquer » again — shots/B7-hidden.png |
| B8 | ✅ | patients CSV download after A's password |
| B9 | ✅ | archive download after A's password |
| B10 | ✅ | `/pc-de-secours` (bridge simulated): no code field; A's password alone → `installRelay` called with a pairing code |
| B11 | ✅ | Salma: first submit → « Code de vérification requis. » + code field; with the code → pairing proceeds — shots/B11-code-asked.png |
| B12 | ✅ | wire: Salma without code → 401 `totp_required` (A's half is B10) |
| B13 | ✅ | D enrols; A's row menu « Réinitialiser le second facteur » → password step-up → DB cleared; D signs in with no code — shots/B13-users-before.png, B13-users-after.png |
| B14 | ✅ | code `000000` refused, code step stays |
| B15 | ✅ | `/auth/mode`: `requiresSecondFactor:false` (old build: `true`), `vendorResetsSecondFactor:true` |
| B16 | ✅ | wrong password → « Identifiants invalides. », stays on `/login` |
| C1 | ❌ F-1 (8 of 9 ✅) | 320×740 no overflow on: signup step 1, waiting screen, step-up dialog, `/invitation`, reset page, `/securite`, `/pc-de-secours`, `/login`. **Signup step 2: document 39 px wider** — shots/C1-*.png |
| C2 | ✅ | 1536×730: « Confirmer » at y+h = 553 ≤ 730 — shots/C2-stepup-1536x730.png |
| C3 | ✅ | link opened on the second context; the first one's « Se connecter » opened `/login` with the e-mail filled |
| C4 | ✅ | TokenVersion: login 2 → 2 (unchanged); reset 0 → 1 |
| C5 | ✅ | sign-in with « Rester connecté » unticked works |
| D1 | ✅ | `verify-schema` (NEW build, copy): « admins-without-a-factor-holding-a-live-session: not applicable »; its 5 DRIFT lines are pre-existing dev data (audit chain, fiche backfill, messaging month, key-ring protection, re-protect) |
| D2 | ✅ | A visits `/patients`, `/appointments`, `/settings` — never sent to enrolment |
| D3 | ✅ | password field offered by the archive and the users-reset step-ups |
| D4 | ✅ | la caisse reads « masquée » while hidden, visible after « Afficher » |
| D5 | ✅ | `local_session` cookie written by the sign-up, invitation and reset doors |
| D6 | ✅ | Desk (secretary) signs in with the password on the NEW build → `/salle-attente` |

## Findings

### F-1 · major · Sign-up step 2 overflows at 320 px — « Créer mon cabinet » sticks out 39 px

- **Repro:** `/signup` at 320×740 → fill step 1 → « Suivant ».
- **Expected:** no horizontal scroll; both footer buttons inside the card.
- **Actual:** `document.scrollWidth − clientWidth = 39`; the element past the edge is the footer's submit button
  (`button.touch-target …` right edge 359 px).
- **Evidence:** walk log `{"doc":39,"main":0} ["button.touch-target inline-flex items-center justify-center gap-2 w → 359"]`; shots/C1-signup-step2-320.png.
- **Suspected owner:** `web/components/setup-wizard.tsx` ~`:1020-1050` — the footer is `flex items-center
  justify-between` with « Précédent » and « Créer mon cabinet » (icon + long label, `whitespace-nowrap`) on one row.
- **Regression?** Yes for the sign-up path: the final-step footer used to be on step 3 (« Horaires »); this change
  made step 2 the last step on `/signup`, so the long label now meets every new dentist. (The same footer on
  step 3 of the old flow likely had it too — not measured.)

### F-2 · minor · The sign-up heading still promises « 3 étapes »

- **Repro:** `/signup`.
- **Expected:** the heading matches the 2-step rail.
- **Actual:** « Configurons votre cabinet en 3 étapes simples » above a 2-step rail.
- **Evidence:** walk log A1; shots/A1-signup-step1-1440.png.
- **Suspected owner:** `web/components/setup-wizard.tsx:496` (hard-coded).
- **Regression?** Yes — new with this change (the rail lost « Horaires », the sentence did not).

## Observations (off-plan)

- On `/pc-de-secours` the first ask for the code is rendered as a **red error banner** (« Code de vérification
  requis. ») — it is the normal next step for a 2FA account, not an error. Cosmetic.
- `/login`: the line under the now-default-ticked box still reads « À n'utiliser que sur un poste qui vous
  appartient. » — consistent with the decision, worth a glance from the owner.
- Dev-only: `/reinitialiser-mot-de-passe` (and the same read-then-erase pattern on `/invitation`) flips to « Lien
  incomplet » under `next dev` because effects run twice; production is fine. Pre-existing, unchanged here.
- `verify-schema` on the copy shows 5 pre-existing drifts unrelated to this change.

## Not covered (from the plan)

LAN `/setup` wizard, Windows/phone shells, borne + relay retire/lost/reclaim/erase step-ups, vendor console — reasons
in plan.md « Not covered ».
