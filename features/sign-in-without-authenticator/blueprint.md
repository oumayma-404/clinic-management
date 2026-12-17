# Blueprint — sign in with e-mail + password, nothing else

**Status:** plan, approved direction 2026-11-28. Not started. Branch `feature/sign-in-without-authenticator`
(off `origin/main` @ `25f71137`).

## 0. The decision

- **Owner, 2026-11-28:** « I just want it to be put mail and password and you're in. » No authenticator, no
  e-mail code, no code of any kind at sign-in, for any role, on any deployment.
- **And:** « it should not sign out already signed in user ». Section 3 is how that is held.
- **Evidence:** a new dentist met 10 screens before the dashboard, 4 of them only for Google Authenticator
  (`features/guided-first-days/blueprint.md` § 0: 2 of 12 self-serve cabinets never got past the QR).
- **No legal reason existed.** The factor was a security choice (`hosted-security-hardening` FR-1.1, threat T2 in
  `SECURITY_ARCHITECTURE.md`): admins/managers only, hosted + PC de secours only. Every INPDP mention in the repo is
  about residency, none about authentication.
- **The consequence, accepted:** a stolen password now opens the cabinet, and a mailbox now resets a password with
  nothing behind it. What remains: the 5-tries-per-account+address lock, the durable lock at 50, the anonymous
  rate limits, the 12-character minimum, `TokenVersion` revocation, and step-up by password on the sensitive
  actions. The customer-facing promise in `SECURITE-DOSSIER-PATIENT.md` (« double authentification
  obligatoire », « un mot de passe volé ne suffit pas ») becomes false and is rewritten in this change.
- **Out of scope:** the vendor's own console keeps its mandatory TOTP (`PlatformAccount`). It is one person, it
  is not the friction, and it guards every cabinet.

## 1. What people see

| Journey | Today | After |
|---|---|---|
| New dentist | Cabinet → Vous → Horaires → « Vérifiez votre boîte mail » → « X est créé » + install the app → Login → QR + code → 8 recovery codes → 2nd code → dashboard (**10**) | Cabinet → Vous → « Vérifiez votre boîte mail » → click « Ouvrir mon cabinet » → **dashboard** (**4**) |
| Daily sign-in | e-mail + password + 6-digit code (admins) | **e-mail + password → in** |
| New PC / phone | same + code | **e-mail + password → in** |
| Secretary invited | link → password → login again → in | link → password → **in** |
| Forgot password | link → new password → login again (+ code) | link → new password → **in** |
| Sensitive action (export, archive, money reveal, PC de secours, borne) | password or code; money + PC de secours code only | **password** |

Also, from the « inclus » list the owner saw:
- « Rester connecté » **ticked by default** in a browser too (it already is in the Windows/phone apps).
- No « Confirmer le mot de passe » on sign-up, invitation and reset (every password field has the eye).
- « Horaires » leaves the sign-up wizard (defaults apply; edited later in Paramètres).

## 2. Two releases (expand → contract)

| Release | What | Schema | Why split |
|---|---|---|---|
| **R1** (one PR) | Every behaviour change: server, web, console, tests, tooling, docs | **None.** The TOTP columns and `UserRecoveryCodes` stay, unread | Rollback = redeploy the previous images. An installed PC de secours keeps running its old build on the kept columns until `RelayUpdater` moves it to the cloud's build |
| **R2** (≥ 2 weeks later) | Drop the 5 `User` columns + `UserRecoveryCodes`, and the relay scope entries that name them | One migration | Only once every paired PC reports the R1 build — the relay replicates by EF model |

## 3. Never sign anybody out — the guarantees

| # | Guarantee | How it is held |
|---|---|---|
| G1 | No `TokenVersion` bump anywhere in R1 | Diff review + a unit test: a previously-enrolled admin's login and refresh leave `TokenVersion` unchanged |
| G2 | Session families and refresh tokens untouched | R1 has no migration; `RefreshTokenCommand.cs` is **not** in the diff |
| G3 | Access tokens keep their claims; no new required claim | `LocalAuthClaims` not in the diff; middleware only **loses** the `totp_enrolment_required` refusal |
| G4 | Cookie names and `clearSessionCookies` unchanged | `session-cookie.ts` gains nothing that clears |
| G5 | Old tab still open during the deploy | A login posting `totpCode` → System.Text.Json ignores the unknown field → signs in. Old code paths reading `requiresSecondFactor` from `/auth/mode` get `undefined` → falsy |
| G6 | Windows / phone apps | They render the server's bundle; the stale-app notice reloads in place, no sign-out |
| G7 | PC de secours on an old build | Columns kept in R1, so its TOTP sign-in keeps working until it self-updates |
| G8 | Admins stuck mid-enrolment (pending QR, `TotpReenrolmentRequired`) | Signed in with the password from R1 on |

The browser QA (§ 10) proves G1–G6 end to end: sessions opened on the **old** build survive the switch.

## 4. Server — R1

### 4.1 Delete

| File | Note |
|---|---|
| `Application/Features/Auth/Commands/EnrolTotpCommand.cs` | + endpoint `AuthController` `EnrolTotp` |
| `Application/Features/Auth/Commands/ManageTotpCommands.cs` | regenerate codes, disable — + their endpoints |
| `Application/Features/Auth/Commands/RedeemRecoveryCodeCommand.cs` | + endpoint |
| `Application/Features/Auth/Queries/GetTotpStateQuery.cs` | + endpoint |
| `Application/Features/Auth/TotpEnrolmentUri.cs` | grep first: delete only if no platform caller |
| `Application/Features/Users/Commands/ResetUserTotpCommand.cs` | + `UsersController` endpoint (`:130-145`) + step-up action `reset-user-totp` |
| `Application/Common/SecondFactorResetNotice.cs` | its in-app + e-mail notice |
| `Application/Features/Platform/Commands/ResetClinicUserSecondFactorFromConsoleCommand.cs` | + `PlatformClinicSecurityController.cs:66` endpoint |
| `API/Maintenance/ResetUserTotpConsoleCommand.cs` | + `Program.cs:142` verb `reset-user-totp` |
| `Application/Common/Interfaces/ISecondFactorPolicy.cs` + `Infrastructure/.../SecondFactorPolicy.cs` | + `Extensions.cs:484` |

### 4.2 Modify

| File | Change |
|---|---|
| `Infrastructure/Deployment/DeploymentProfile.cs` | Remove `RequiresAdminSecondFactor` (ctor param, property, 4 profiles). Its reasoning moves to `notes.md` |
| `Application/Features/Auth/Commands/LoginCommand.cs` | Remove `TotpCode`, `SecondFactorApplies` and the whole factor block (`:115-118`, `:198-242`). Session minting moves to `SessionOpener` (4.3) |
| `API/Models/LoginRequest.cs` | Remove `TotpCode` |
| `Application/DTOs/LoginResultDto.cs` | Remove `MayReplaceSecondFactor` |
| `Application/Features/Auth/ClinicAuthRefusals.cs` | Remove `totp_required`, `totp_enrolment_required`, `totp_invalid`, `totp_already_enrolled`, `totp_not_enrolled`, `relay_authenticator_required` |
| `API/Controllers/AuthController.cs` | Drop the deleted endpoints; status map `:637-654` loses those codes; `/auth/mode` (`:128`) drops `requiresSecondFactor` and `vendorResetsSecondFactor` (grep `supportPhone` before touching it) |
| `API/Middleware/LocalAuthEnforcementMiddleware.cs` | Delete `:77-87` (the enrolment refusal). `TokenVersion` / `MustChangePassword` checks stay |
| `Application/Features/Auth/Commands/StepUpCommand.cs` | Password only: remove `TotpCode`, `CodeOnlyActions`, `ITotpService`, `IUserSecretProtector`, `ITotpReplayGuard`. One message: « Mot de passe incorrect. ». Own failure counter unchanged |
| `Application/Features/Clinics/Commands/HideMoneyCommand.cs` | Remove the `:59` factor refusal; `ClinicMoneyMask.NotEnrolled` goes |
| `Application/Features/Relay/Commands/IssueRelayPairingCodeWithCredentialsCommand.cs` | Remove the code demand (`:55`) and `:89` refusal. Still runs `LoginCommand` then `EndSessionCommand` |
| `Domain/Entities/User.cs` | Delete `IsTotpEnrolled`, `HasReusablePendingTotpSecret`, `IssueTotpSecret`, `CompleteTotpEnrolment`, `ConsumeRecoveryCode`, `DisableTotp`, `GrantTotpReplacement`, `IsTotpReplacementGranted`. **Keep the 5 properties + `RecoveryCodes` mapped and inert until R2.** `RequireNewCredentials` keeps only `MustChangePassword = true; TokenVersion++` |
| `Application/DTOs/ClinicUserDto.cs` + `ClinicUserMappingExtensions.cs:25` | Remove `HasSecondFactor` |
| `Application/Features/Auth/Commands/VerifyClinicSignUpCommand.cs` | Returns a session too (4.3). Welcome e-mail `:294-349` loses the 6-step authenticator walkthrough: « Votre cabinet est prêt » + tutorials + « Ajoutez votre secrétaire » |
| `Application/Features/Auth/Commands/SignUpClinicCommand.cs` | E-mail button reads « Ouvrir mon cabinet » |
| `Application/Features/Auth/Commands/AcceptStaffInvitationCommand.cs` | `IRequest<Result>` → `IRequest<Result<LoginResultDto>>`, opens a session |
| `Application/Features/Auth/Commands/CompletePasswordResetCommand.cs` | Same; drop the « TOTP still guards the next sign-in » comments (`:17-34`) and the matching one in `RequestPasswordResetCommand.cs:31-34`, `:339` |
| `Application/Common/PasswordResetNotice.cs:93`, `Common/Email/EmailContent.cs:14` | Remove code wording |
| `Application/Features/Dashboard/GettingStartedRules.cs` + `Queries/GetGettingStartedQuery.cs` | Remove `SecurityCode` from `GettingStartedKeys.All`, `SecurityCodeSet`, `includeSecurityCode` |
| `Application/Common/Maintenance/SchemaVerificationService.cs:629` + `ISchemaVerificationReader` + `SchemaVerificationReader` | Remove check `admins-without-a-factor-holding-a-live-session` |
| `Domain/Enums/PlatformAccessAction.cs` `SecondFactorReset = 8`, `NotificationCategory.cs` `SecondFactorReset = 12` | **Keep both members** (stored as int; old journal and bell rows must still render). Doc comment: historical, no writer |

### 4.3 Create — one session opener

Today 4 commands mint a session inline (`new SessionFamily` + `GenerateRefreshToken` + `GenerateToken`). R1 adds 3
more callers (sign-up verify, invitation accept, reset complete). A 7th inline copy is this repo's commonest
defect (a correct rule wired to one call site of many), so the minting gets one owner.

```
Application/Features/Auth/Sessions/SessionOpener.cs
public interface ISessionOpener
{
    Task<LoginResultDto> OpenAsync(User user, SessionRequest request, CancellationToken ct);
}
public sealed record SessionRequest(bool TrustDevice, string? DeviceLabel, string? ClientSurface);
```

`OpenAsync`, in this order (copied from `LoginCommand.cs:255-300`, whose comments carry the reasons):
1. `_auditActor.AuthenticatedAs(user.Id, user.Email)` — **before** the save, or the journal says « Tâche automatique ».
2. `user.RecordSuccessfulLogin()`; `user.RecordPhoneAppSignIn(request.ClientSurface)`.
3. `new SessionFamily(...)` → `GenerateRefreshToken` → `family.Rotate` → `GenerateToken`.
4. One `SaveChangesAsync`. Returns the `LoginResultDto` (with `MustChangePassword`).

Callers: `LoginCommand`, `VerifyClinicSignUpCommand`, `AcceptStaffInvitationCommand`, `CompletePasswordResetCommand`.
`StartDemoSessionCommand` and `TradeRelayAssertionCommand` keep their own minting (unchanged code, special
lifetimes) and stay in the guard's exemption map. Registered in `Application/Extensions.cs` (or `Infrastructure/
Extensions.cs` beside `ILoginAttemptTracker` — follow wherever `ILocalAuthService` consumers are wired).

Session flags for the 3 new doors: `TrustDevice = true` (the new default), `DeviceLabel`/`ClientSurface` sent by the
page exactly as the login page sends them.

⚠️ `CompletePasswordResetCommand` still bumps `TokenVersion` (other devices signed out after a reset — correct, and
the user's own action), **then** opens the new session, so the new tokens carry the new version.

⚠️ A sign-up link opened twice: the second time `ConsumedAtUtc` is set → no session, page says « Votre cabinet est
déjà prêt » + « Se connecter » (e-mail pre-filled). Same for a used invitation (410 `invitation_invalid`, unchanged).

## 5. Web — R1

### 5.1 Delete

- `web/components/security/totp-code-field.tsx`, `totp-enrolment-step.tsx`, `recovery-codes-panel.tsx`.
- `web/app/bff/auth/totp-enrol/route.ts`, `web/app/bff/auth/recovery/route.ts`.
- `client.ts:278` `onSecondFactorRequired` + `:683` branch; `session.tsx:256-259` redirect.

### 5.2 Modify

| File | Change |
|---|---|
| `web/app/login/page.tsx` | One state: `login`. Delete `totp`, `enrol`, `codes`, `recovery`, `replace` and their lines (« Je n'ai plus accès… », « Pas de code de récupération ? »). `?enrol=1` / `?replace=1` (old e-mails, bookmarks) just show the form. « Rester connecté » default **true** (`:243`, `:249`) |
| `web/app/bff/auth/local-login/route.ts` | Remove `RELAYED_CODES` and `totpCode` |
| `web/lib/api/auth.ts` | Remove `requiresSecondFactor`, `vendorResetsSecondFactor`, TOTP calls; `verifySignup`, `acceptInvitation`, `completePasswordReset` go through the new BFF routes (5.3) |
| `web/components/setup-wizard.tsx` | Sign-up: drop « Confirmer » and the « Horaires » step (`:409-415`); LAN `/setup` keeps « Horaires » only if it has no other home — check before cutting it there |
| `web/app/signup/verifier/page.tsx` | Posts the token to `bff/auth/signup/verify` → session → `router.replace('/')`. Delete the « code de sécurité » block (`:23-26`, `:156-186`). Waiting screen: « Ouvrez l'e-mail et cliquez sur « Ouvrir mon cabinet » » + « Déjà confirmé sur un autre appareil ? Se connecter » |
| `web/app/invitation/page.tsx` | Drop « Confirmer »; success → `/` (lands per role), not `/login?passwordChanged=1` (`:114`) |
| `web/app/reinitialiser-mot-de-passe/page.tsx` | Drop « Confirmer » and `:125` code wording; success → `/` |
| `web/components/security/step-up-dialog.tsx` | Password field only; delete `hasTotp` (`:73`, `:101-123`) |
| `web/components/money-discreet-card.tsx` | Hiding no longer refused (`:27-29`, `:118`); reveal asks the password (`:104`, `:127-134`) |
| `web/app/pc-de-secours/page.tsx:160-167` | E-mail + password; button enabled without a code |
| `web/components/relay/relay-card.tsx`, `relay-install-offer.tsx` | Step-up by password (copy only; the dialog does the rest) |
| `web/app/securite/page.tsx` | Remove the factor sections (`:203-285`); keeps « Mes appareils » and the password change. Role visibility unchanged |
| `web/components/user-management.tsx` | Remove the « code de sécurité » badge and « Réinitialiser le code » (`:463`, `:946-963`) |
| `web/lib/getting-started.ts`, `components/dashboard/getting-started-card.tsx:27` | Remove `securityCode` |
| `web/scripts/check-responsive.mjs` | Fix `:1255` and `:2934` wording; **add** `no-authenticator-on-clinic-screens` (5.4) |

### 5.3 Create

- `web/lib/auth/session-response.ts` — `respondWithSession(apiValue, request): NextResponse`, the one place a BFF
  route turns a `LoginResultDto` into cookies (`writeSessionCookies`). `local-login` uses it too.
- `web/app/bff/auth/signup/verify/route.ts`, `web/app/bff/auth/invitation/accept/route.ts`,
  `web/app/bff/auth/password-reset/complete/route.ts` — call the API, pass `forwardedForHeader`, return through
  `respondWithSession`. The anonymous API endpoints already exist, so `ControllerAuthorizationCoverageTests` only
  loses rows.

### 5.4 The derived guard

`check:responsive` › `no-authenticator-on-clinic-screens`: fails on `/authentificateur|Google Authenticator|code de
récupération|totp/i` in `web/app`, `web/components`, `web/lib` (comments masked, as N40 does). A stray line about
an app nobody has any more is the likeliest leftover, and nothing else would catch it.

## 6. Console — R1

- Remove the « Réinitialiser le second facteur » action for a clinic user (the dialog beside
  `reset-clinic-password-dialog.tsx`; fix `:260` wording there).
- The journal must still render old `SecondFactorReset` rows: keep its label.
- The console's own TOTP: untouched.

## 7. Desktop, Android, iOS

No code change. `IdentityGate` / lock gate / `confirmIdentity` unlock a **paused** session and are unrelated.
`mobile/STORE-SUBMISSION.md:141-146`: the reviewer account may now be any role.

## 8. R2 — drop the dead columns (separate PR, ≥ 2 weeks after R1)

Precondition: every `ClinicRelay` row reports the R1 build (console or read-only SQL).

- `User`: remove `ProtectedTotpSecret`, `TotpEnrolledAt`, `TotpEnrolmentStartedAt`, `TotpReenrolmentRequired`,
  `TotpReplacementAllowedUntil`, `RecoveryCodes`; delete `Domain/Entities/UserRecoveryCode.cs` + configuration.
- Relay: `ClinicRelayScope.WrappedSecrets[User]` and `PerSideColumns[User]` entry, `RelayFence` `UserRecoveryCode`
  entry, `RelayHandbackPlanner:17`, `RelayFollower.Unwrap` (if nothing else is wrapped). Keep
  `RelayRecoveryCodeUse` readable on the wire (an old PC may still send it) — ignore it.
- `API/Maintenance/ReprotectSecretsCommand.cs` clinic-TOTP part; `SecretProtectionCoverageTests` entry;
  `RecoveryCodeLoadingCoverageTests`.
- Migration `DropClinicUserSecondFactor`: check the scaffold for the `AddColumn("xmin")` trap; `verify-schema`
  before and after, diff.

## 9. Tests

### 9.1 Delete or rewrite (R1)

| Test | Action |
|---|---|
| `ClinicTotpAuthTests` | Delete the factor cases; keep « every refusal code maps to a status » over the codes that remain |
| `LoginCommandHandlerTests` | Rewrite the factor cases into G1/G8 cases (9.2) |
| `PlatformSecondFactorResetTests` | Delete |
| `UserOnboardingSignInTests`, `GetGettingStartedQueryTests`, `ListUsersQueryHandlerTests` | Remove factor/`securityCode`/`HasSecondFactor` assertions |
| `ClinicMoneyMaskTests` | Hide without a factor; show by password; wrong password refused with session intact |
| `CompletePasswordResetCommandHandlerTests` | Now returns a session; `TokenVersion` bumped before the tokens are made |
| `BorneAssignmentTests`, `PatientExportLedgerTests`, `DeclareRelayLostCommandTests`, `RelayInstallOfferTests`, `SelfRegistrationGateTests`, `SchemaVerificationServiceTests`, `LocalDataProtectionTests` | Remove code paths / code-only expectations |
| `DeploymentProfileTests` | Matrix loses the column |
| `AdminFactorCheckScopeTests` | Delete |
| `SecondFactorCoverageTests` | **Replace** with `SessionMintingCoverageTests`: `GenerateRefreshToken(` appears only in `SessionOpener` + `RefreshTokenCommand`, plus the exemption map (demo, relay ticket) — both directions |
| `TotpReplayCoverageTests` | Keep; its site list becomes the console's two |
| `ControllerAuthorizationCoverageTests`, `SubscriptionExemptionCoverageTests`, `AttendanceLockExemptionCoverageTests`, `RelayStandbyExemptionCoverageTests`, `RelayOnlineOnlyCoverageTests`, `RelayFenceCoverageTests` | Remove the deleted endpoints from their lists |
| `TotpServiceTests`, `PlatformAuthTests` | Untouched (console) |

### 9.2 New (R1)

- **Login:** admin with an enrolled TOTP signs in with e-mail + password only (G8); a request still carrying
  `totpCode` signs in (G5); `TokenVersion` unchanged by login (G1); hosted, LAN, relay and demo profiles identical.
- **Middleware:** a live token of an admin who never enrolled passes (G3).
- **SessionOpener:** audit actor set before the save; `LastLoginAt` stamped; one save; `MustChangePassword` returned.
- **Sign-up verify:** link → clinic + admin + session; second click → no session, « déjà prêt »; expired → refused.
- **Invitation accept / reset complete:** session returned; used/expired token → no session.
- **Step-up:** password grants the token for that action only; a token for one action does not open another; 3
  failures → refused, session untouched.
- **Relay pairing with credentials:** e-mail + password suffice; the temporary session is ended.

### 9.3 Gate

Full unfiltered suite (`BaseOutputPath=<temp> dotnet test … -c Release`), `npm run check:responsive`,
`npx tsc --noEmit`, `npm run build`, `node e2e/scripts/check-coverage.mjs`, console build.

## 10. Tooling

- `e2e/lib/global-setup.ts`: e-mail + password; drop the 30-second retry. Delete `e2e/lib/totp.ts`,
  `CLINIC_TOTP_SECRET` (`lib/env.ts`, credentials example, `README.md` steps 3 and 139-152, `bootstrap.mjs`
  enrolment) and the CI `e2e` job's comment + export (`ci.yml` ~`:625-633`). CI loses ~90 s.
- New e2e rows (browser): SIGN-01 login → dashboard with no code; SIGN-02 invitation accept lands signed in;
  SIGN-03 reset lands signed in; SIGN-04 sign-up link lands on the dashboard (Mailpit locally).
- `.claude/skills/start-clinic/SKILL.md:63,95-97` + `scripts/start.ps1:200,275-276`; the `/clinic-browser` skill's
  TOTP walk (wherever it lives); `site/capture-phones.mjs`. Old `features/*/qa/totp.mjs` stay as history.

## 11. Docs

- **Rewrite:** `SECURITE-DOSSIER-PATIENT.md` line 20 and § 3 table (the promise is now false);
  `SECURITY_ARCHITECTURE.md` § 2 and T2.
- **Update:** `FEATURE-OVERVIEW.md:148`, `GO-LIVE.md:255,312`, `deploy/README.md` (805, 899-920, 958),
  `deploy/VPS-BRINGUP.md:257,265`, `deploy/RESTORE-DRILL.md:35,113`, `deploy/KEY-CUSTODY.md` (clinic TOTP lines
  only), `packaging/README.md` (`reset-user-totp`), `mobile/STORE-SUBMISSION.md`.
- **Mark superseded:** `features/hosted-security-hardening/` (FR-1.x), `features/password-recovery-gaps/notes.md`
  (« A mailbox may replace a password… safe only because TOTP… »), `features/money-discreet-mode/notes.md`,
  `features/guided-first-days/` (same-QR part), `SECURITY_POSTURE_2026-08-16.md` (historical).
- **Maps:** root `CLAUDE.md` (Auth row, `/clinic-browser` line), `api/*/CLAUDE.md`, `web/CLAUDE.md`,
  `web/components/CLAUDE.md`.
- **New:** `features/sign-in-without-authenticator/notes.md` at ship — the decision, its consequence, G1–G8.

## 12. Blast radius (to finish before the first edit — `regression-safety.md` § 1)

| Symbol touched | Other consumers | Verdict |
|---|---|---|
| `LoginCommand` | `AuthController.Login`, `IssueRelayPairingCodeWithCredentialsCommand`, `SignInRefusalBehavior` (PR #110, open) | must re-test |
| `RequiresAdminSecondFactor` | LoginCommand, middleware, GetTotpState, ManageTotp, GettingStarted, verify-schema, `/auth/mode`, profile tests | all removed together |
| `StepUpCommand` | 10 actions: archive ×2, exports ×2, borne, money, relay ×5 | must re-test each |
| `User.RequireNewCredentials` | `DeclareRelayLostCommand:91` | must re-test |
| `/auth/mode` DTO | login, signup, securite, user-management, `lib/api/auth.ts` | must re-test |
| `ClinicUserDto.HasSecondFactor` | user-management | removed |
| `GettingStartedKeys.All` | card, server rules, `TickedStepsCsv` (cannot hold `securityCode`) | must re-test |
| `writeSessionCookies` | local-login, token, change-password, demo-session, new routes | unchanged signature |
| `HideMoneyCommand` / `show-money` | money card, every money surface reading the mask | must re-test |
| setup wizard | `/signup` **and** LAN `/setup` | must re-test both |
| `PlatformAccessAction.SecondFactorReset`, `NotificationCategory.SecondFactorReset` | journal, bell | kept, render only |
| relay sealed secret | relay sync, handback, digest | untouched in R1 |

## 13. Pitfalls

- **Overlapping work:** PR #110 (sign-in alerts, open) edits login refusals — whichever lands second rebases. The
  main checkout's uncommitted `feature/security-remediation` edits (2FA rescue in `user-management.tsx` + login
  line) and branch `fix/second-factor-rescue` become moot — her call to drop them; never touch them from here.
- **R1 must not change the model** (properties stay mapped) or EF scaffolds a drop on the next migration anyone adds.
- **The money mask:** clinics with `IsMoneyHidden = true` today reveal by password from R1 — say so in notes.
- **A forgotten password** in an always-signed-in app now blocks a step-up; the way out is « Mot de passe oublié »,
  which signs out other devices (`TokenVersion`). Accepted.
- **Sign-up link opened in a phone's mail app** opens the session there; the PC signs in normally (no code now).
- **Rate limits:** the 3 new BFF routes hit existing anonymous endpoints — no new partition needed.
- **Old welcome e-mails** in inboxes still describe the authenticator; harmless.

## 14. Browser QA (`/test-in-browser`, isolated stack — never the shared DB)

Stack per memory « Isolated test stack »: worktree API :5099 / web :3099, own database copy, own Chrome.

1. **Upgrade (the owner's requirement):** on the `origin/main` build, sign in as an enrolled admin (with code) and as
   a secretary, « Rester connecté » on and off. Switch the stack to this branch (stop/start API + web only).
   Without touching the browser: still signed in, navigate, wait past a token renewal, export by password, reveal
   money by password. Then sign out → e-mail + password → in.
2. New sign-up (Mailpit) → click « Ouvrir mon cabinet » → dashboard; second click → « déjà prêt ».
3. Invite a secretary → accept → lands on her screen; reset a password → lands signed in.
4. Regression sweep from § 12: archive download/restore step-up, borne, PC de secours page, « Mes appareils »,
   lock-gate pause, Premiers pas card, users screen, login at 320 px and in the Windows shell.

## 15. Prod rollout (each step needs her OK)

1. `/check-prod-integrity` baseline + read-only count of live `SessionFamilies`.
2. Deploy R1 (workflow). Re-take: live session count must not drop beyond normal expiry; no `EndedReason` spike.
3. Optional: a message to cabinets « Plus besoin de Google Authenticator — vous pouvez supprimer APEXA de
   l'appli. » (her call).
4. R2 after every PC de secours reports the new build.
