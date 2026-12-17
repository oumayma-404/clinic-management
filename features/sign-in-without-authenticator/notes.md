# sign-in-without-authenticator — what shipped, and why it is that way

Plan: [`blueprint.md`](blueprint.md) · blast radius: [`blast-radius.md`](blast-radius.md).

⚠️ **The decision was revised the same day.** The owner first asked to remove the authenticator altogether
(« put mail and password and you're in »), and on 2026-11-28 itself changed it to **optional, off by default**.
`blueprint.md` describes the first version (full removal, R1 + R2); this file is what shipped. The title stayed.

## The second factor is optional, off by default (2026-11-28)

Her words: « just put mail and password and you're in » · « just the one email confirmation at first and that's it »
· « it should not sign out already signed in user » — then: 2FA **optional**, not removed.

- **Nobody is forced to enrol** — not an admin, not a gestionnaire, on no deployment.
  `DeploymentProfile.RequiresAdminSecondFactor` is **false on every kind** (it was true on `HostedMultiTenant` and
  `ClinicRelay`). The capability stays; still no operator key can flip it.
- **Anyone may turn it on in « Sécurité »**, and turn it off there again.
- **Whoever already enrolled keeps it** and is asked for the code at every sign-in. The whole TOTP machinery stays:
  enrolment, recovery codes, the admin's « Réinitialiser le second facteur » in « Utilisateurs », the vendor console
  reset, the `reset-user-totp` LAN verb, `ClinicTotpAuthTests`.
- **Why:** a new dentist met 10 screens before the dashboard, 4 of them only for Google Authenticator, and 2 of the
  12 self-serve cabinets of autumn 2026 never got past the QR (`features/guided-first-days/blueprint.md` § 0). No
  law required the factor: every INPDP / loi 2004-63 mention in the repo is about residency, not authentication.
- **The vendor console keeps its own mandatory TOTP.**

## What changed

| Before | After |
|---|---|
| Admins/gestionnaires on hosted + PC de secours had to enrol before any session | nobody is forced; e-mail + password → session unless the account turned 2FA on |
| Step-up: password or code — but money reveal and the PC de secours actions were **code-only** | password **or** code for every action |
| « Mode discret » needed an authenticator to hide | hiding needs nothing; « Afficher » is an ordinary step-up |
| PC de secours pairing from the installer page: e-mail + password + code | the code only if the account holds one |
| Sign-up link, invitation, password reset opened **no** session (« connectez-vous ») | each opens the session directly — **except a reset of an account holding 2FA**, which still goes to `/login` for the code |
| « Rester connecté » unticked in a browser | ticked by default everywhere |
| Sign-up wizard: « Confirmer le mot de passe » + a « Horaires » step | neither (the eye shows the password; hours are set later) |
| « Premiers pas »: « Code de sécurité » step on hosted | never shown (`GettingStartedRules` shows it only where the deployment requires a factor) |
| « Sécurité » → « Désactiver le second facteur » needed a current code, and signed the account out everywhere (`TokenVersion++`) | no code, nobody signed out (owner, 2026-11-29: « if user wants to opt out, he just opts out ») — `User.OptOutOfTotp`; an admin or the vendor clearing **somebody else's** factor still uses `DisableTotp`, which keeps the bump. « Régénérer les codes » still asks the code. Every step-up re-reads the factor **on open** (`StepUpDialog`), so a page left open across the opt-out asks the password, not the code |

New session openers go through **one** `ISessionOpener` (`Application/Features/Auth/Sessions/SessionOpener.cs`,
`StageAsync(user, SessionRequest, SessionProof)`) so the three new doors and the login cannot diverge — audit actor
declared before the save, `LastLoginAt` stamped, one save.

## The reset rule now holds per account

`password-recovery-gaps` decided « a mailbox may replace a password only because TOTP still gates the sign-in ». With
the factor optional that is true **per account**: a reset of an account holding 2FA touches no factor and opens no
session (the code is still asked at `/login`); a reset of an account without one opens the session, because for
that account the mailbox already is the account.

## The consequence, accepted

- **An account without 2FA is defended by its password alone** — now the default for every clinic account.
- What remains for everyone: the 5-tries-per-account+address lock, the durable lock at 50, the anonymous rate
  limits, the 12-character floor, `TokenVersion` revocation, session-family replay detection, and the step-up on
  exports, archive, money reveal, PC de secours and borne.
- `SECURITE-DOSSIER-PATIENT.md` promised « double authentification obligatoire » — rewritten to « disponible,
  facultative ». `SECURITY_ARCHITECTURE.md` T2 reads « reduced by optional TOTP ».

## Never sign anybody out — G1–G8

| # | Guarantee | Held by |
|---|---|---|
| G1 | No `TokenVersion` bump at deploy | no migration; login and refresh of a previously-enrolled account leave it unchanged |
| G2 | Session families and refresh tokens untouched | `RefreshTokenCommand` not in the diff |
| G3 | Access tokens keep their claims | `LocalAuthEnforcementMiddleware`'s enrolment refusal now never fires (capability false) |
| G4 | Cookie names and `clearSessionCookies` unchanged | |
| G5 | A tab left open across the deploy | its login still sends `totpCode` when it has one; the API still reads it |
| G6 | Windows / phone apps | they render the server's bundle; the stale-app notice reloads in place |
| G7 | A PC de secours still on the old build | nothing it reads was removed; it requires the code of enrolled admins until it self-updates |
| G8 | Admins stuck mid-enrolment (pending QR) | signed in with the password; the pending secret is simply never confirmed |

## What deliberately stayed

- **All TOTP data and code** — enrolled accounts keep their factor; there is **no R2**, nothing to drop.
- **`follow-up/second-factor-reset-promises-re-enrolment.md`** — still open, and now true for **every** account: after
  a reset nobody is asked to enrol again, yet the e-mail, the console and the LAN verb still promise it.
- **The e2e suite signs in with e-mail + password**: the CI account is no longer forced to enrol, and
  `CLINIC_TOTP_SECRET` is optional — set it only for an account that turned 2FA on (a developer's dev admin).
