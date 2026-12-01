# QA plan — Sign-in without a forced authenticator (2FA optional)

**Written:** 2026-11-28
**Change under test:** worktree `.claude/worktrees/auth-ux-read`, branch `feature/sign-in-without-authenticator`
(uncommitted) over `origin/main` @ `25f71137`.
**Rendering files in the diff:** 15 — `login`, `signup/verifier`, `invitation`, `reinitialiser-mot-de-passe`,
`pc-de-secours` pages; `setup-wizard`, `step-up-dialog`, `money-discreet-card`, `clinic-archive-card`,
`export-button`, `attendance-settings-card`, `relay-card`, `relay-install-offer`, `user-management`; 3 new BFF
routes + `lib/auth/session-response.ts`.
**Blast-radius table:** `features/sign-in-without-authenticator/blast-radius.md` (12 rows `must re-test`/`must change`)
**Budget:** large (auth is shared by every screen) → tiers A, B, C, D · 38 scenarios

## Environment (isolated — never the shared database)

- DB **`clinic_siwa_qa`** = copy of `clinic_management`, dropped after. MinIO bucket **`siwa-qa`**, removed after.
- **OLD** API = `origin/main` build on **:5098**; **NEW** API = this branch on **:5099**. Both: same
  `Auth__Local__SigningKey` (as one deployment keeps its key across a deploy), the main checkout's key ring (it
  encrypts the enrolled admin's TOTP secret), `FrontendUrl=http://localhost:3099`, `Console__Port=0`.
- Web = this branch, `next dev -p 3099` → :5099. Mail = the shared Mailpit (:8025), read through its API.
- Browser = own `playwright-core` Chrome, fresh contexts (never the MCP profile, never the owner's session).

Accounts: **Salma** (`salma.benyoussef@cabinet-ibnkhaldoun.tn`, admin, TOTP enrolled) · **Desk**
(`qa.secretary@ibnkhaldoun.test`, password only) · **Doc** (`qa.doctor@ibnkhaldoun.test`) · **A** = a new
admin created by sign-up in this run · **D** = a doctor A invites in this run.

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | `/signup` | open, read the steps | 2 steps (« Cabinet », « Vous »), no « Confirmer le mot de passe » field, no « Horaires » step | browser | 1440 |
| A2 | `/signup` → waiting screen | fill both steps, submit | « Ouvrez l'e-mail et cliquez sur « Ouvrir mon cabinet » » + a « Se connecter » link to `/login?email=<A>` | browser | 1440 |
| A3 | Mailpit → `/signup/verifier#token=` | open the link in the same context | lands on the dashboard (URL not `/login`), A's name/cabinet visible, signed in | browser | 1440 |
| A4 | dashboard « Premiers pas » | read the card | 6 steps, none named « Code de sécurité » | browser | 1440 |
| A5 | Mailpit welcome e-mail | read it | no « Google Authenticator » / QR walkthrough; one line « double authentification … « Sécurité » » | api | — |
| A6 | `/login` | sign out, open login | « Rester connecté sur cet appareil » is **checked** by default | browser | 1440 |
| A7 | `/login` | A signs in e-mail + password | lands on the app directly — no code screen | browser | 1440 |
| A8 | `/login` | Salma signs in password | the code screen appears; a valid TOTP → lands in the app (she keeps her 2FA) | browser | 1440 |
| A9 | « Utilisateurs » → Inviter → Mailpit → `/invitation` | A invites D (doctor); D opens the link | page has a password field and **no** « Confirmer »; after submit D lands signed in (not `/login`) | browser | 1440 |
| A10 | `/login` « Mot de passe oublié » → Mailpit → `/reinitialiser-mot-de-passe` | Doc (no 2FA) resets | no « Confirmer »; after submit lands signed in | browser | 1440 |
| A11 | « Sécurité » → Activer | A enrols: QR/key → code → recovery codes → sign in with code | enrolment completes; next sign-in asks the code and accepts it | browser | 1440 |
| A12 | « Sécurité » → Désactiver | A (an **admin**) turns it off with a code | refused before this change, now accepted; next sign-in asks no code | browser | 1440 |
| A13 | upgrade — browser | Desk signs in on the **OLD** API; her refresh cookie is put in a fresh context on the NEW web/API | `/` opens signed in (not `/login`), a second page navigates, no sign-out | browser | 1440 |
| A14 | upgrade — wire | Salma signs in (password + code) on the **OLD** API; her refresh token is exchanged on the NEW API; her old access token calls the NEW API | refresh → 200 with new tokens; authenticated GET → 200 | api | — |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | reset on a **2FA** account | Salma resets her password by e-mail | page says the password is saved and the code is still asked; link to `/login`; no session cookie set; login then asks the code | browser | 1440 |
| B2 | sign-up link clicked twice | open A's verification link again | a readable refusal / « déjà » message, no crash, no second cabinet | browser | 1440 |
| B3 | used invitation link | open D's link again | « lien n'est plus valable » (410), no form | browser | 1440 |
| B4 | step-up, wrong password | wrong password in the dialog | error shown, dialog stays open, still signed in | browser | 1440 |
| B5 | step-up dialog, account **with** 2FA | Salma opens an export | the code field shows first with « Utiliser mon mot de passe »; the password path confirms | browser | 1440 |
| B6 | step-up dialog, account **without** 2FA | A opens an export | a password field only, no code field | browser | 1440 |
| B7 | mode discret | A hides the money (no 2FA) | hidden at once; « Afficher » asks the password and shows the money again | browser | 1440 |
| B8 | patients CSV export | A/Salma confirm by password | the download starts | browser | 1440 |
| B9 | archive download | A confirms by password | the download starts | browser | 1440 |
| B10 | `/pc-de-secours`, no 2FA | A: e-mail + password | no code field before submit; a pairing code / success state after | browser | 1440 |
| B11 | `/pc-de-secours`, with 2FA | Salma: e-mail + password | the code field appears after the first submit (`totp_required`); with the code → success | browser | 1440 |
| B12 | relay pairing over the wire | A without code; Salma without code | A → 200; Salma → 401 `totp_required` | api | — |
| B13 | « Utilisateurs » reset second factor | D enrols; A resets D's second factor, confirming by password | D's badge disappears; D signs in with no code | browser | 1440 |
| B14 | wrong code at sign-in | Salma, code `000000` | refused, stays on the code step | browser | 1440 |
| B15 | `/auth/mode` | GET | `requiresSecondFactor: false`, `vendorResetsSecondFactor` still present | api | — |
| B16 | wrong password at sign-in | A, wrong password | « Identifiants invalides. », stays on the form | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px floor | `/login`, `/signup` (both steps + waiting), `/invitation`, `/reinitialiser-mot-de-passe`, `/pc-de-secours`, `/securite`, the step-up dialog | no horizontal overflow (`main` and document); buttons inside the viewport | browser | 320 |
| C2 | owner's laptop height | step-up dialog at 1536 × 730 | the confirm button is inside the viewport | browser | 1536×730 |
| C3 | link opened on another device | A2's link opened in a **second** context while the first stays on the waiting screen | the second context lands signed in; the first's « Se connecter » opens `/login` with the e-mail filled | browser | 1440 |
| C4 | token version | read `TokenVersion` before/after A7 (login) and A10 (reset) | unchanged by the login; +1 by the reset | sql | — |
| C5 | « Rester connecté » unticked | A signs in with the box unticked | signs in (a 12 h session) | browser | 1440 |

## Tier D — regression sweep (blast-radius rows)

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #1 | `verify-schema` on the copy (NEW build) | the « admins without a factor » line reads not applicable; no new drift attributable to the change | api | — |
| D2 | #1 | an admin without 2FA on the hosted profile | never redirected to enrolment on any request (A7 navigates 3 screens) | browser | 1440 |
| D3 | #4 | step-up dialog on « Utilisateurs » reset (B13) and archive (B9) | password field offered | browser | 1440 |
| D4 | #5 | money screen while hidden | « Masqué » state on the caisse for A; visible again after « Afficher » | browser | 1440 |
| D5 | #9 | session cookie after the new BFF doors | A3/A9/A10 each leave a working session (next page loads signed in) | browser | 1440 |
| D6 | #2 | Desk (secretary) signs in on the NEW build | password only, lands on her screen | browser | 1440 |

## Not covered, and why

| Area | Why not |
|------|---------|
| LAN `/setup` wizard (row #10) | unreachable on the hosted profile this stack runs; the fork kept LAN's 3 steps — read in source |
| Windows / phone shells (row #11) | no shell on this machine's test stack |
| Borne « Ajouter une borne », relay retire / lost / reclaim / erase step-ups (row #3) | need the team module / a paired PC de secours; the server rule (password accepted for every action) is unit-tested |
| Vendor console | no diff in `console/` |
| Money / clinical writes | none needed; mode discret is the one money-adjacent write and it is the change under test |
