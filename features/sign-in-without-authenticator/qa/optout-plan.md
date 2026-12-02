# QA plan — « Désactiver le second facteur » asks no code, signs nobody out (commit 1f418f7d)

**Question the owner asked:** once someone removes the authenticator, is the code ever asked again — anywhere?
**Change under test:** `DisableTotpCommand` takes no code and calls `User.OptOutOfTotp` (no `TokenVersion` bump);
« Sécurité » enables « Désactiver » without a code.

## Environment (isolated)

- DB `clinic_siwa_qa` (copy of `clinic_management`), bucket `siwa-qa`, API = worktree `siwa-test` on :5094, web =
  its production build on :3094 (`node .next/standalone/server.js`), shared Mailpit :8025 read through its API.
- Fresh accounts made by the walk (sign-up cabinet admin **A**, invited doctor **D**). **Salma is not touched** —
  the owner is testing with her in an open browser.
- Own headless `playwright-core` Chrome, fresh contexts; driver `optout-walk.mjs`.

## Every place a code can be asked (from the source)

| Surface | Decides from | After opt-out must be |
|---|---|---|
| `/login` code step | `LoginCommand.SecondFactorApplies` (DB) | no code step |
| Step-up dialog (export, archive, mode discret « Afficher », borne, reset someone's 2FA, PC de secours card) | `getTotpState` on open, **or** `hasTotp` read by the caller **at mount** | password only, no « Utiliser un code » |
| `/pc-de-secours` installer | `LoginCommand` (`totp_required`) | no code field |
| Password reset by e-mail | `SessionOpener.MailboxMaySignIn` | lands signed in, no `/login` detour |
| « Sécurité » | `GetTotpState` | « Second facteur non activé » + « Activer » |
| « Utilisateurs » 2FA badge | `ClinicUserMappingExtensions` | off |

## Scenarios

| ID | Tier | Setup | Action | Expected (observable) | Layer | Width |
|---|---|---|---|---|---|---|
| S1 | setup | — | sign up cabinet A (Mailpit link), enrol A from « Sécurité » | A signs in with a code; DB `TotpEnrolledAt` set | browser+sql | 1440 |
| S2 | setup | A enrolled | invite D, D accepts, D enrols | D enrolled | browser+sql | 1440 |
| D1 | D | A enrolled | sign in A in a 2nd context (device B) | code step shown and required | browser | 1440 |
| D2 | D | A enrolled | export on `/patients` | step-up shows the code first + « Utiliser mon mot de passe » | browser | 1440 |
| D3 | D | A enrolled | `/pc-de-secours` with A | code field appears after first submit | browser | 390 |
| O1 | A | A enrolled, `/securite` | press « Désactiver » with the code field **empty** | button enabled; toast « Second facteur désactivé. »; subtitle « Second facteur non activé »; no code typed | browser | 1440 |
| O2 | A | after O1 | navigate dashboard → patients → settings in the same tab | never redirected to `/login`; session read 200 | browser | 1440 |
| O3 | A | after O1 | read DB | `TotpEnrolledAt` null, secret null, 0 recovery codes, `TokenVersion` unchanged | sql | — |
| O4 | A | device B signed in before O1 | reload on device B | still signed in | browser | 1440 |
| O5 | A | after O1 | sign out, sign in with e-mail + password | lands in the app, no code step | browser | 1440 |
| O6 | A | after O1 | export on `/patients` | step-up: password field only, no code field, no « Utiliser un code » link; password works | browser | 1440 |
| O7 | A | after O1 | « Télécharger l'archive » | step-up password only; download starts | browser | 1440 |
| O8 | A | after O1 | mode discret « Masquer » then « Afficher » | hide asks nothing; « Afficher » asks password only; money visible again | browser | 1440 |
| O9 | A | after O1 | « Utilisateurs » → reset **D's** second factor | step-up password only; D's factor cleared | browser+sql | 1440 |
| O10 | A | after O1 | `/pc-de-secours` with A | no code field; install proceeds (shell stub called) | browser | 390 |
| O11 | A | after O1 | « Mot de passe oublié » → Mailpit → new password | lands signed in (no `/login` code detour) | browser | 1440 |
| O12 | A | after O1 | borne de pointage « ajouter » | step-up password only (⏭ if the screen is not reachable on this cabinet) | browser | 1440 |
| O13 | A | after O11 | « Sécurité » | shows « Activer maintenant », no « Désactiver », no code field | browser | 1440 |
| O14 | D | after O13 | re-enrol A, sign out, sign in | code asked again (enrolment still works) | browser | 1440 |
| O15 | A | after O14 | opt out a second time | no code asked; DB cleared again | browser+sql | 1440 |
| B1 | B | A enrolled (via O14 re-enrol? no — fresh state) | POST `/auth/totp/disable` with an old body `{ totpCode: "000000" }` | 200, factor off (body ignored) | api | — |
| B2 | B | A not enrolled | POST `/auth/totp/disable` | refused « n'est pas enrôlé », nothing written | api | — |
| B3 | B | no session | POST `/auth/totp/disable` | 401 | api | — |
| B4 | B | A enrolled | « Régénérer les codes » with the field empty / a wrong code | button disabled when empty; wrong code refused | browser | 1440 |
| B5 | B | O9 | D's sessions | D's `TokenVersion` +1 (an admin clearing someone else still signs them out) | sql | — |
| C1 | C | A enrolled | « Sécurité » at 320 px | no horizontal overflow; « Désactiver » reachable | browser | 320 |
| C2 | C | device B on `/patients` **before** O1, no reload | after O1, press export on device B | expected: password only. Probe for a stale `hasTotp` read at mount | browser | 1440 |
| C3 | C | after O1 | `/securite` at 730 px tall | page readable, controls on screen | browser | 1536×730 |

Money/clinical rows: none written (fresh cabinet, no patients). Mode discret is reset to « visible » by O8 itself.
