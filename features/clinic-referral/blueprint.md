# Parrainage (clinic referral) — implementation blueprint

**Status:** Option A chosen by the owner, 2026-11-19 (`/think-solution`). Not started.
**Options page:** https://claude.ai/artifact/Jk1HgVZ3Z2oepw6RBnrwDT

## Decisions

| Decision | Value | Who |
|---|---|---|
| Reward | −20 % on the referrer's **next payment**, applied by the vendor in the console payment sheet (pre-ticked) | owner |
| Stacking | every available remise applies to the same payment: 3 → −60 %, 5 → free year, capped at 100 % | owner |
| Trigger | the friend's **first** payment: `Kind == Paid`, `Amount > 0`, not cancelled | decided |
| Limit | the code works for any number of friends; only the first 5 who pay earn a remise | decided |
| Base | 20 % of the next payment, whatever its length (month or year) | decided |
| Cancelled payment | friend's qualifying payment cancelled → remise taken back, unless already used; referrer's discounted payment cancelled → its remises become available again | decided |
| Who sees it | cabinet **admin** only (not the secretary) | decided |
| Code | its own 6-character code, alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I), never the staff join code | decided |
| Where | `HostedMultiTenant` only — gated on `RequiresSubscription` (signup parts on `AllowsPublicClinicSignup`). No new capability | decided |

## Summary

Every cabinet gets a referral code. A friend types it (or arrives with it in a link) at sign-up; that writes a
`Referral` row owned by the **referrer**. Whether the remise is earned is **never stored**: a pure fold reads the
friend's subscription ledger and the referrer's own payments every time it is asked, so cancelling a mis-keyed
payment on either side corrects the reward with no extra code and nothing can drift — the same rule that makes
`ClinicSubscription.EndsOn` a re-fold of `SubscriptionPeriod`. Using remises is a link from each `Referral` to the
referrer's discounted `SubscriptionPeriod`, written in the same transaction as that payment.

## Model

### `Clinic.ReferralCode` (new column)
- `string?` in the database (backfilled), required in practice. `varchar(8)`, unique filtered index.
- Set by `Clinic.AssignReferralCode(string)` — Domain validates the alphabet and length only.
- Minted by `ReferralCodeMinter.MintAsync(IClinicRepository, ct)` (Application): CSPRNG
  (`RandomNumberGenerator.GetInt32(32)`), exists-check loop **bounded to 10 tries** (the join-code loop is uncapped).
- ⚠️ Do **not** reuse `ClinicCodeGenerator`: the join code is a credential, regenerable by an admin, redacted from
  archives. A referral code must be stable for the life of the cabinet, or links already shared break.

### `Referral` (new aggregate, `Domain/Entities/Referral.cs`)

| Field | Type | Note |
|---|---|---|
| `Id` | Guid | |
| `ClinicId` | Guid | the **referrer** — owns the reward, so the tenant filter shows it its own referrals |
| `ReferredClinicId` | Guid | unique: a cabinet is referred once |
| `CodeUsed` | string(8) | as typed, normalised |
| `RewardPercent` | int | copied from policy at creation, so a later policy change never alters a promise already made |
| `Source` | `ReferralSource` | `Signup = 1`, `EnteredLater = 2` (appended-only, `HasConversion<int>()`) |
| `CreatedAtUtc` | DateTime | |
| `RewardPeriodId` | Guid? | the referrer's period this remise was spent on. Un-FK'd + indexed (like `PlatformAccessEntry.SubscriptionPeriodId`) |
| `RewardAppliedAtUtc` | DateTime? | |
| `Version` | xmin | |

- `Referral.Create(referrerClinicId, referredClinicId, code, rewardPercent, source, nowUtc)` refuses
  `referrer == referred` (plus a DB `CHECK`).
- `ApplyTo(Guid periodId, DateTime nowUtc)` — the caller has already decided the remise is available.

### `ReferralRewardPolicy` (Domain constants)
`PercentPerReward = 20`, `MaxRewards = 5`, `MaxStackedPercent = 100`. Exposed in every DTO that needs them —
web and console never hard-code 20 or 5.

### `ReferralRewards.Fold` (Domain service, pure, no clock — beside `SubscriptionLedger`)

Input per referral: `ReferralFacts(Id, CreatedAtUtc, RewardPercent, QualifiedAtUtc?, RewardPeriodId?, RewardPeriodIsLive)`.

| Order | Rule | Status | Card label |
|---|---|---|---|
| 1 | `RewardPeriodId` set and that period not cancelled | `Used` (counts toward the 5) | « Remise utilisée le … » |
| 2 | no qualifying payment | `Trial` | « En essai » |
| 3 | qualified, sorted by `QualifiedAtUtc` then `Id`, first `5 − used` | `Earned` (available) | « Abonné · remise gagnée » |
| 4 | qualified, beyond the limit | `BeyondLimit` | « Abonné » |

Totals: `UsedCount`, `AvailableCount`, `AvailablePercent = min(100, Σ RewardPercent of Earned)`.
A `Used` remise stays used even if the friend's payment is later cancelled — the money was already given.

### `SubscriptionPeriod.ListAmount` (new column)
`decimal?` — the tariff **before** remises, set only when remises were applied. The applied percentage is
**not** stored on the period: it is derived from the referrals pointing at it (one source of truth).
`SubscriptionPeriod.Create` gains an optional trailing `listAmount`; refuse `listAmount < amount`.

### `ClinicSignup.ReferralCode` (new column)
`string(8)?`, normalised. Set by `Create` and `Renew`.

### `StaffNotification.ReferralId` (new column)
`Guid?`, dedupe key for the « votre filleul s'est abonné » row — the `SubscriptionThresholdDays` precedent.

## Flows

1. **Mint.** `LocalClinicProvisioning.ProvisionAsync` mints the new cabinet's code before its single save.
   Existing cabinets: migration backfill.
2. **Sign up with a code.** `/signup?parrain=K7M4QX` prefills step 1's « Code de parrainage (facultatif) ».
   At 6 characters the wizard calls the lookup and shows « ✓ Invité par Cabinet Dentaire Ben Ali » or
   « Code inconnu ». `POST /api/auth/signup` carries `referralCode`; `SignUpClinicCommand.Validate` normalises it
   (uppercase, strip spaces/dashes) and refuses an unknown one with `referral_code_unknown` — a fact about what was
   typed, like the password length, so the email-neutral response is unaffected. Stored on `ClinicSignup`.
3. **Verify.** `VerifyClinicSignUpCommand` resolves the stored code to a clinic **at verify time** and passes
   `ReferrerClinicId` through `LocalClinicRequest`; `ProvisionAsync` stages `Referral.Create(…, Signup)` in the
   same save. Referrer gone since sign-up → provision without a referral. **A referral never fails a sign-up.**
4. **Enter later.** On « Abonnement », while the cabinet has no referral and no qualifying payment:
   « Vous avez un code de parrainage ? ». `ApplyReferralCodeCommand` refuses `referral_code_unknown`,
   `referral_code_own`, `referral_already_set`, `referral_too_late`.
5. **Friend pays.** Nothing is written for the reward itself (derived). `SubscriptionRefold.SaveAsync` — the one
   path both payment doors (console `RecordSubscriptionPeriodCommand`, CLI `GrantSubscriptionPeriodCommand`) and
   the cancel go through — calls `ReferralQualificationNotice.StageAsync`: if the pending entry is this cabinet's
   first live qualifying payment, a `Referral` exists for it, and the fold says it lands as `Earned`, stage one
   `StaffNotification` for the referrer's admins (deduped on `ReferralId`), deep link `/abonnement`:
   « Cabinet Dr Trabelsi s'est abonné » / « Vous avez gagné −20 % sur votre prochain paiement. »
6. **Referrer's next payment (console).** The sheet shows the remises ticked, `n × 20 % = −p %`, a « Tarif » field
   and « Montant reçu » prefilled with `tarif × (1 − p/100)` (millimes), still editable. The command links every
   available referral to the new period, in the refold's transaction.
7. **Cancellation (console Part 5).** No new write. The `IfCancelled` preview gains the consequence line:
   « 3 remises parrainage redeviendront disponibles » (referrer's period) or « Cabinet Dentaire Ben Ali perdra
   sa remise » (friend's qualifying payment, remise not yet used).

## API

| Endpoint | Auth | Gate | Body / response | Refusal codes |
|---|---|---|---|---|
| `GET /api/auth/referral-codes/{code}` | anonymous, `AnonymousAuthPolicy` rate limit | 404 unless `AllowsPublicClinicSignup` | `{ referrerName }` | 404 `referral_code_unknown` |
| `POST /api/auth/signup` (changed) | anonymous | unchanged | `+ referralCode?: string` | 400 `referral_code_unknown` |
| `GET /api/subscription/referrals` | `AdminOnly` | 404 unless `RequiresSubscription` | `ReferralSummaryDto` | — |
| `POST /api/subscription/referral` | `AdminOnly` | 404 unless `RequiresSubscription` | `{ code }` → `ReferralSummaryDto` | 400 `referral_code_unknown` · `referral_code_own` · 409 `referral_already_set` · `referral_too_late` |
| `POST /api/platform/clinics/{id}/subscription-periods` (changed) | `PlatformConsole` | unchanged | `+ applyReferralRewards, expectedReferralRewardCount?, listAmountDt?` | 400 `referral_rewards_need_payment` · 409 `referral_rewards_changed` |
| `GET /api/platform/clinics/{id}` (changed) | `PlatformConsole` | unchanged | `+ referral: PlatformClinicReferralDto` | — |

```
ReferralSummaryDto {
  code: string, shareUrl: string | null,           // {FrontendUrl}/signup?parrain=CODE, null when FrontendUrl unset
  percentPerReward: 20, maxRewards: 5,
  usedCount, availableCount, availablePercent,
  items: [{ clinicName, city | null, signedUpOn, status: "Trial"|"Earned"|"Used"|"BeyondLimit", usedOn | null }],
  referredBy: { clinicName } | null,               // this cabinet's own parrain
  canEnterCode: boolean
}
PlatformClinicReferralDto {
  code, referredBy: { clinicId, name } | null, friendFirstPaymentPending: boolean,
  usedCount, availableCount, availablePercent, maxRewards, percentPerReward,
  items: [{ clinicId, name, status, qualifiedOn | null, usedOn | null }]
}
```

Refusal sentences live in `ReferralRefusals` (codes as `public const`, French sentences, the
`SubscriptionRefusals` shape). Clients branch on the code only.

## Files to create

| File | Purpose |
|---|---|
| `api/ClinicManagement.Domain/Entities/Referral.cs` | aggregate above |
| `api/ClinicManagement.Domain/Enums/ReferralSource.cs` | `Signup = 1`, `EnteredLater = 2` |
| `api/ClinicManagement.Domain/Services/ReferralRewards.cs` | `Fold`, `ReferralFacts`, `ReferralRewardStatus`, `ReferralRewardPolicy` |
| `api/ClinicManagement.Domain/Interfaces/IReferralRepository.cs` | see signatures |
| `api/ClinicManagement.Application/Features/Subscriptions/Referrals/ReferralCodeMinter.cs` | CSPRNG + bounded loop |
| `…/Referrals/ReferralCodeFormat.cs` | `Normalize`, `IsWellFormed`, alphabet constant — one owner |
| `…/Referrals/ReferralRefusals.cs` | codes + sentences |
| `…/Referrals/ReferralFactsReader.cs` | builds `ReferralFacts` for one referrer (cross-tenant reads via the repository) |
| `…/Referrals/ReferralQualificationNotice.cs` | stages the referrer's notification from `SubscriptionRefold` |
| `…/Referrals/Queries/GetReferralSummaryQuery.cs` | `GET /api/subscription/referrals` |
| `…/Referrals/Queries/LookupReferralCodeQuery.cs` | anonymous lookup |
| `…/Referrals/Commands/ApplyReferralCodeCommand.cs` | enter later |
| `api/ClinicManagement.Application/DTOs/ReferralSummaryDto.cs` | |
| `api/ClinicManagement.Infrastructure/Persistence/Configurations/ReferralConfiguration.cs` | table `Referrals`, query filter, indexes, `CHECK` |
| `api/ClinicManagement.Infrastructure/Repositories/ReferralRepository.cs` | |
| `api/ClinicManagement.Infrastructure/Migrations/<ts>_AddClinicReferrals.cs` | see Migration |
| `web/lib/referral.ts` | `normalizeReferralCode`, `whatsAppShareUrl(code, shareUrl)` (the message text's one owner) |
| `web/components/subscription/referral-card.tsx` | referrer view · enter-code form · « Parrainé par » line |
| `features/clinic-referral/notes.md` | written when it ships |

Tests: see Test strategy.

## Files to modify

| File | Change |
|---|---|
| `Domain/Entities/Clinic.cs` | `ReferralCode` + `AssignReferralCode` |
| `Domain/Entities/SubscriptionPeriod.cs` | `ListAmount` + optional `Create` parameter |
| `Domain/Entities/ClinicSignup.cs` | `ReferralCode` on `Create` / `Renew` |
| `Domain/Entities/StaffNotification.cs` | `ReferralId` + a factory for the referral row |
| `Application/Features/Clinics/LocalClinicProvisioning.cs` | `LocalClinicRequest.ReferrerClinicId` (optional trailing); mint code; stage `Referral` |
| `Application/Features/Auth/Commands/SignUpClinicCommand.cs` | `ReferralCode` on command + `Validate` + `IssueAsync` |
| `Application/Features/Auth/Commands/VerifyClinicSignUpCommand.cs` | resolve code → `ReferrerClinicId` |
| `Application/Features/Subscriptions/SubscriptionRefold.cs` | call `ReferralQualificationNotice.StageAsync` |
| `Application/Features/Platform/Commands/RecordSubscriptionPeriodCommand.cs` | apply remises (flow 6) |
| `Application/Features/Platform/Commands/CancelSubscriptionPeriodFromConsoleCommand.cs` + the `IfCancelled` read | consequence lines (flow 7) |
| `Application/Features/Platform/Dtos/PlatformClinicDetailDtos.cs` + its query | `Referral` block |
| `Application/Common/Maintenance/SchemaVerificationService.cs` + `SchemaVerificationReader` | `VerifyReferrals` (below) |
| `API/Controllers/AuthController.cs` | lookup endpoint; `referralCode` mapping |
| `API/Models/ClinicSignUpRequest.cs`, `RecordSubscriptionPeriodRequest.cs` | new fields |
| `API/Controllers/SubscriptionController.cs` (whatever serves `/api/subscription`) | two endpoints |
| `Infrastructure/Persistence/ApplicationDbContext.cs` | `DbSet<Referral>` + `HasQueryFilter` |
| `Infrastructure/Persistence/ClinicArchiveScope.cs` | `Referral` in `Excluded`; `Clinic.ReferralCode` in `Redacted` |
| `Infrastructure/DependencyInjection.cs` | `IReferralRepository` |
| `web/app/signup/page.tsx` | read `?parrain=` inside a `Suspense` boundary, pass `initialReferralCode` |
| `web/components/setup-wizard.tsx` | field on step 1, **only when `isSignup`**; send `referralCode`; on `referral_code_unknown` go back to step 1 |
| `web/lib/api/auth.ts` | `referralCode` on `ClinicSignUpRequest`; `lookupReferralCode` |
| `web/lib/api/subscription.ts` | `getReferrals`, `applyReferralCode` |
| `web/app/abonnement/page.tsx` | full-width « Parrainage » card under the two existing cards, admin only |
| web notification label/route map | the new notification kind |
| `console/components/record-payment-sheet.tsx` | remises block (flow 6) |
| `console/app/cabinets/[clinicId]/page.tsx` | « Parrainé par » + « Parrainage 2 / 5 » + list; history row `699,000 − 60 % parrainage → 279,600` |
| `console/app/bff/paiements/route.ts` | passes the new fields through (verify it forwards the body as-is) |
| `api/ClinicManagement.API/CLAUDE.md`, root `CLAUDE.md` index | after it ships |

## Key signatures

```csharp
// Domain
public sealed class Referral : AggregateRoot<Guid>
{
    public static Referral Create(Guid referrerClinicId, Guid referredClinicId, string codeUsed,
        int rewardPercent, ReferralSource source, DateTime nowUtc);
    public void ApplyTo(Guid subscriptionPeriodId, DateTime nowUtc);
}

public static class ReferralRewards
{
    public static ReferralFold Fold(IReadOnlyList<ReferralFacts> referrals);   // no clock
}
public sealed record ReferralFacts(Guid ReferralId, DateTime CreatedAtUtc, int RewardPercent,
    DateTime? QualifiedAtUtc, Guid? RewardPeriodId, bool RewardPeriodIsLive);
public sealed record ReferralFold(IReadOnlyList<(Guid ReferralId, ReferralRewardStatus Status)> Items,
    int UsedCount, int AvailableCount, int AvailablePercent, IReadOnlyList<Guid> AvailableReferralIds);

public interface IReferralRepository
{
    Task<IReadOnlyList<Referral>> GetForReferrerAsync(Guid referrerClinicId, CancellationToken ct);  // filtered
    Task<Referral?> GetByReferredClinicAsync(Guid referredClinicId, CancellationToken ct);           // ⚠️ IgnoreQueryFilters, ReferredClinicId only
    Task<Guid?> FindClinicIdByReferralCodeAsync(string normalizedCode, CancellationToken ct);
    void Add(Referral referral);
}
// On ISubscriptionPeriodRepository (cross-tenant, IgnoreQueryFilters, ids passed in):
Task<IReadOnlyDictionary<Guid, DateTime>> GetFirstQualifyingPaymentAsync(IReadOnlyCollection<Guid> clinicIds, CancellationToken ct);

// Application
public static class ReferralCodeMinter
{
    public static Task<string> MintAsync(IClinicRepository clinics, CancellationToken ct);  // ≤ 10 tries, then throws
}
public static class ReferralQualificationNotice
{
    public static Task StageAsync(Guid refereeClinicId, IReadOnlyList<SubscriptionPeriod> ledger,
        SubscriptionPeriod? pendingEntry, /* repos */ DateTime nowUtc, CancellationToken ct);
}
public sealed record LocalClinicRequest(/* existing… */, Guid? ReferrerClinicId = null);
```

## Migration `AddClinicReferrals`

- `Clinics.ReferralCode varchar(8) NULL` + unique index `WHERE "ReferralCode" IS NOT NULL`.
- `Referrals` table: FKs `ClinicId` and `ReferredClinicId` → `Clinics` cascade; unique `ReferredClinicId`;
  index `ClinicId`; index `RewardPeriodId`; `CHECK ("ClinicId" <> "ReferredClinicId")`.
- `SubscriptionPeriods.ListAmount numeric(18,3) NULL`; `ClinicSignups.ReferralCode varchar(8) NULL`;
  `StaffNotifications.ReferralId uuid NULL` + partial unique index.
- **Backfill, below all DDL:** a `DO` block giving every clinic with a NULL code one built from
  `uuid_send(gen_random_uuid())` bytes (`get_byte(..) & 31` → the 32-symbol alphabet; strong random on PG ≥ 13),
  looping on a collision. Idempotent — it touches NULLs only, so it is also the remedy for the verify-schema check.
- ⚠️ Delete the scaffolded `AddColumn<uint>("xmin")` lines.
- Run `verify-schema` before and after, and diff.

## verify-schema (`VerifyReferrals`, `NotApplicableIn` LAN)

| Check | Drift when | Remedy |
|---|---|---|
| `every-clinic-has-a-referral-code` | a clinic with NULL code | re-run the migration's backfill statement (documented in `deploy/README.md`) |
| `referral-reward-period-belongs-to-referrer` | `RewardPeriodId` names a period of another clinic or none | cancel that period in the console |
| `referral-rewards-within-limit` | > 5 live used remises for one referrer | cancel the extra period in the console |

## Wiring

- `IReferralRepository` → `ReferralRepository` in `AddInfrastructure` (scoped), **so the `provision-clinic` verb's
  container (infrastructure only) resolves it** — same reason the subscription repository is registered there.
- Code lives under `Features/Subscriptions/…`, so no new realtime key: `Subscriptions` is already on
  `RealtimeResourceResolver.ExcludedAreas` (state learned by re-read).
- No new `DeploymentProfile` capability; endpoints 404 by the existing `ISubscriptionPolicy` /
  `AllowsPublicClinicSignup` seams.

## Blast radius

| Symbol touched | Who else consumes it | Verdict |
|---|---|---|
| `LocalClinicProvisioning.ProvisionAsync` / `LocalClinicRequest` | `VerifyClinicSignUpCommand`, `CreateClinicCommand` (Local), `provision-clinic` verb | additive; all three now mint a code → **re-test all three** |
| `new Clinic(` doors | the above + `CreateClinicCommand` Cloud branch if still present | **guard test** (below) |
| `SubscriptionPeriod.Create` | console record, CLI grant, trial provisioning | optional trailing param → unchanged |
| `SubscriptionRefold.SaveAsync` | record, grant, both cancels, provisioning trial | gains notification staging → **re-test every caller**; trial/complimentary must stage nothing |
| `RecordSubscriptionPeriodCommand` + request | console sheet only | new fields default off → unchanged when absent |
| `ClinicSignup.Create/Renew` | `SignUpClinicCommand` only | additive |
| `SetupWizard` | `/setup` (LAN first run) **and** `/signup` | field only when `isSignup` → **re-test `/setup`** |
| `PlatformClinicDetailDtos` | console cabinet page; `PlatformReadShape` closed-list test | update the list |
| `ClinicArchiveScope` | archive + restore | `Referral` excluded, `Clinic.ReferralCode` redacted → **re-test a restore into a new clinic** |
| `StaffNotification` | bell, purge, `SubscriptionWarningJob` | new nullable column; web label map |
| `/abonnement` | admin + secretary | card admin-only → secretary view unchanged |
| anonymous endpoint set | `ControllerAuthorizationCoverageTests` | add the lookup |

## Potential pitfalls

1. **Tenant filter.** `Referral.ClinicId` is the referrer. The friend's side (its « Parrainé par », the
   enter-later check, the notification staged during the friend's payment under `UseClinic(friend)`) reads across
   tenants: only through the narrow `IgnoreQueryFilters` methods above, each filtered on one explicit id. Never a
   general unfiltered query. A test per method.
2. **Restore.** Without `Referral` in `Excluded`, a practice could restore remises from a file it controls (the
   `SubscriptionPeriod` reason). Without `Clinic.ReferralCode` in `Redacted`, a restore into a fresh clinic while
   the original exists dies on the unique index.
3. **`SubscriptionRefold`'s retry loop** retries the whole fold on `ConflictException`, assuming the conflicting
   row is the subscription. A conflict on a `Referral` row would retry five times with the same stale tracked
   referrals. Read the loop first: reload the referrals inside each attempt, or answer 409
   `referral_rewards_changed`.
4. **Stale sheet.** A friend can pay between the vendor opening the sheet and pressing Enregistrer.
   `expectedReferralRewardCount` must equal the fold's available count at save, or 409 — otherwise the price on
   screen and the remises spent disagree silently. The idempotency replay check stays **first**, so a double-click
   never spends remises twice.
5. **`ResendAsync` ignores a second submission while a token is live** — so a code added on a second try within
   24 h is dropped. Keep it (it stops a stranger re-pointing a pending sign-up's referral); « enter later »
   covers the forgotten case.
6. **A referral never fails a sign-up or a verify.** Unknown at verify (referrer deleted) → provision without it.
7. **A 100 % remise year has `Amount = 0`**, so it does **not** qualify that doctor for their own parrain.
   Intended; test it.
8. **`useSearchParams` in `/signup`** needs a `Suspense` boundary in the App Router or `npm run build` fails.
9. **Privacy.** The referrer sees the friend's cabinet name, city, sign-up date and status — never activity,
   patients or amounts. Same closed-DTO discipline as `PlatformReadShape`.
10. **Fake friends.** A doctor can open a second cabinet with another mailbox and pay a month to earn 20 % of a
    year. Nothing automatic blocks it beyond « not your own code »; the console shows « Parrainé par » on the
    friend's payment sheet, so the vendor sees who pays whom.
11. **No helper text** under the field or on the card (owner rule). « ✓ Invité par … », « Code inconnu »,
    « 2 / 5 » and the status pills are facts, and stay.
12. **Device contract** (`.claude/rules/frontend-web.md`): the friend list is already a list (works as cards at
    320 px); share buttons 44 px on a coarse pointer; « Partager sur WhatsApp » uses a plain `https://wa.me/?text=`
    link, and the native share sheet when `navigator.share` exists.

## Test strategy

xUnit + Moq, sentence-style names, `<summary>` citing the decision. The unfiltered suite is the gate.

**Domain**
- `ReferralRewardsFoldTests`: none qualified → all `Trial` · 3 qualified → 3 `Earned`, 60 % · 7 qualified → first 5
  by payment date `Earned`, 2 `BeyondLimit` · 5 used + 1 new → `BeyondLimit` · reward period cancelled → back to
  `Earned` · friend's payment cancelled before use → `Trial` · after use → stays `Used` · percent capped at 100 ·
  a stored 15 % keeps 15 after the policy moves to 20.
- `Referral.Create` refuses self-referral.
- `Clinic.AssignReferralCode` refuses 0, O, 1, I and a wrong length.

**Application**
- Sign-up: unknown code refused with `referral_code_unknown` · lowercase / spaced / dashed code accepted and stored
  normalised · stored on `Create` and on `Renew` · email-neutral response unchanged when a valid code is present.
- Verify: creates exactly one `Referral` in the provisioning save · referrer deleted since sign-up → clinic still
  provisioned, no referral.
- Provisioning: every new cabinet gets a code · minter gives up after 10 collisions.
- Enter later: own code · already referred · after first payment · unknown — each its own code.
- Record payment: remises applied → every available referral linked, `ListAmount` stored · complimentary + remises
  refused · expected count ≠ available → 409 · double-click spends once · no remises flag → behaviour identical
  to today.
- Notification: first qualifying payment stages one row for the referrer's admins · second payment none ·
  complimentary none · cancel + re-record none (dedupe) · CLI grant path stages it too · `BeyondLimit` none.
- Cancel preview: the two consequence lines.
- Summary read: friend's activity and amounts never appear.

**Derived guards**
- Every `new Clinic(` door mints a referral code (extend `ClinicCreationEntitlementTests`' scan; red-proof test).
- `ControllerAuthorizationCoverageTests` allow-list gains the lookup; `TenantScopeFilterTests` picks up `Referral`
  by its `ClinicId`; `ClinicArchiveScopeTests` passes; `PlatformReadShape` list updated.

**Database / browser**
- `verify-schema` before and after the migration; the three new checks clean on dev.
- `npm run check:responsive` + `npx tsc --noEmit` + `npm run build` (web and console).
- `/test-in-browser` plan: sign-up via `?parrain=` · typo shows « Code inconnu » · `/setup` shows no field ·
  « Parrainage » card at 320/390/820/1440 · secretary sees no card · console: friend's sheet shows « Parrainé
  par », doctor's sheet pre-ticked with the right price, cancel preview lines.

## Out of scope

- A link from the marketing site to `/signup` (the site has none today; site changes need the owner's OK).
- A reward for the friend, online payment, an e-mail to the referrer, a console action to attach a referral by hand.
