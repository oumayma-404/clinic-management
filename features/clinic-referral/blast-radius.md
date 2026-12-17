# Blast radius — clinic-referral

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `LocalClinicProvisioning.ProvisionAsync` | the clinic construction helper | `VerifyClinicSignUpCommand`, `CreateClinicCommand` (Local), `provision-clinic` verb | must re-test — all three now mint a referral code (guard test + sign-up walk) |
| 2 | `new Clinic(` doors | construction | + `CreateClinicCommand` Cloud branch | must change — both doors call `ReferralCodeMinter` (`ReferralCoverageTests`) |
| 3 | `SubscriptionPeriod.Create` | ledger entry factory | console record, CLI grant, trial | unaffected — optional trailing `listAmount` |
| 4 | `RecordSubscriptionPeriodCommand` + request | the console's payment write | console sheet only | must re-test — a payment with no remises behaves as before (D3) |
| 5 | `GrantSubscriptionPeriodCommand` | CLI grant | `subscription-grant` verb, its tests | must change — two new ctor args (verb + test helper updated) |
| 6 | `SignUpClinicCommand` / `ClinicSignup.Create/Renew` | public sign-up | `/signup` | must re-test — a sign-up without a code (D4) |
| 7 | `SetupWizard` | shared form | `/setup` (LAN first run) and `/signup` | must re-test — the field renders on `flow="signup"` only (D1) |
| 8 | `PlatformClinicDetailDto` + `PlatformReadShape` | console read | console cabinet page; read-shape test | must change — new names on the closed list (test green) |
| 9 | `PlatformCancellationPreviewDto` | cancel preview | console cancel dialog | must re-test — preview without referral effects unchanged (D6) |
| 10 | `ClinicArchiveScope` (`Excluded`, `Redacted`) | archive + restore + PC de secours copy | archive, restore, relay scope | must change — `Referral` excluded, `ReferralCode` redacted; restore mints a fresh code |
| 11 | `NotificationCategory` + `StaffNotificationRules` | closed set with throwing switches | bell, push decorator, web panel | must change — `ReferralRewardEarned` classified (in-app only) + web icon/tone |
| 12 | `/abonnement` page | admin + doctor | — | must re-test — state, contact and history cards unchanged (D2) |
| 13 | anonymous endpoint set · subscription-exempt writes | reviewed allow-lists | `ControllerAuthorizationCoverageTests`, `SubscriptionExemptionCoverageTests` | must change — both lists updated |
| 14 | `SetupWizard` grids + `SelectTrigger`s (QA run-1 F1) | layout below `md` | `/signup`, `/setup` | must re-test — C2 measures steps 1 and 2 at 320 px |
| 15 | `record-payment-sheet.tsx` received amount + 409 branch (QA run-3 F2) | console write sheet | console cabinet page only | must re-test — E1/E2 (stale sheet recovers in place), A11/E5/E9 (amount auto-fill), D3 (no remises) |
| 16 | console history line (run-3 F3) | rendering | console cabinet page only | must re-test — A11/E9 history text |
| 17 | `RecordSubscriptionPeriodCommand` stale-count refusal (run-3 U1) | console write | console sheet; `ReferralConsoleEdgeTests` | unaffected beyond the refusal branch — replays only when the same key already recorded |
