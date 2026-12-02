# Blast radius — sign-in-without-authenticator

⚠️ Revised 2026-11-28 to the shipped decision: 2FA **optional, off by default** (not removed). Written before the
edits (`.claude/rules/regression-safety.md` § 1). `must re-test` rows are the QA plan's tier D.

| # | Touching | What it is | Other consumers | Verdict |
|---|---|---|---|---|
| 1 | `DeploymentProfile.RequiresAdminSecondFactor` → false on every kind | capability | `LoginCommand.SecondFactorApplies`, `LocalAuthEnforcementMiddleware`, `GetTotpStateQuery`, `ManageTotpCommands` (disable allowed), `GetGettingStartedQuery`, verify-schema « admins without a factor », `/auth/mode`, `DeploymentProfileTests` | must re-test — enrolled accounts still asked, nobody forced, disable now allowed for admins |
| 2 | `LoginCommand` | the sign-in | `AuthController.Login`, `IssueRelayPairingCodeWithCredentialsCommand`, PR #110's `SignInRefusalBehavior` (open) | must re-test — with and without a factor |
| 3 | `StepUpCommand` (no code-only action) | shared confirmation | archive download + restore, recovery-point restore, two exports, borne, money show, relay pairing / retire / lost / reclaim, relay erase (PC) | must re-test each surface, password and code |
| 4 | `step-up-dialog.tsx` | shared UI | every row of #3, `DemoRefusalNotice` | must re-test (password field offered even when the account has a code) |
| 5 | `HideMoneyCommand` / `show-money` | money mask | money card, every `[HiddenWhenMoneyMasked]` read | must re-test |
| 6 | `IssueRelayPairingCodeWithCredentialsCommand` | anonymous pairing | `/pc-de-secours` page, Windows install offer | must re-test — code only when the account holds one |
| 7 | `AcceptStaffInvitationCommand`, `CompletePasswordResetCommand`, `VerifyClinicSignUpCommand` | return shape → session | `AuthController` (3 actions), `web/lib/api/auth.ts`, the 3 pages, 3 new BFF routes | must change; reset of a 2FA account must still open **no** session |
| 8 | `SessionOpener` (new) | session minting | the 3 doors + `LoginCommand`; `SecondFactorCoverageTests` (the guard on minters) | must change the guard's map |
| 9 | `writeSessionCookies` | BFF helper | local-login, token, change-password, demo-session, the new routes | unaffected — signature unchanged |
| 10 | setup wizard (no « Confirmer », no « Horaires ») | shared form | `/signup` **and** LAN `/setup` | must re-test both |
| 11 | « Rester connecté » default | login page | browser, Windows and phone shells | must re-test |
| 12 | `GettingStartedKeys` « securityCode » | mirrored set | card, server rules | unaffected — still declared, now never shown |
| 13 | relay sealed TOTP secret, `UserRecoveryCodes` | replicated data | relay sync, handback, digest | unaffected — kept |
| 14 | e2e sign-in (`global-setup.ts`, `goto.ts`, `bootstrap.mjs`, relay round-trip) | test tooling | CI `e2e` job, deploy smoke | must change — done: password-only, `CLINIC_TOTP_SECRET` optional |
| 15 | docs promising mandatory 2FA | customer + operator docs | `SECURITE-DOSSIER-PATIENT.md`, `SECURITY_ARCHITECTURE.md`, `GO-LIVE.md`, `deploy/*.md`, store submission | must change — done |
| 16 | wizard footer stacked below `sm` (QA run 1, F-1) | shared form footer | `setup-wizard.tsx` — `/signup` **and** LAN `/setup`; `join-wizard.tsx` — LAN `/join` | must re-test — `/signup` at 320 in the walk; `/setup` and `/join` unreachable on the hosted QA stack (checked by build + check:responsive only) |
| 17 | wizard heading « {lastStep} étapes » (QA run 1, F-2) | copy | `/signup` (2) and LAN `/setup` (3) | must re-test — `/signup` in the walk |
