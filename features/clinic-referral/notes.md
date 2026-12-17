# clinic-referral (parrainage) — shipped notes

What shipped, and the decisions that are easy to undo by accident. `blueprint.md` is the design (owner's pick:
option A, 2026-11-19); this is what the code does.

## A cabinet invites a confrère, and earns −20 % on its next payment once the confrère pays

| Rule | Value |
|---|---|
| Who | **`HostedMultiTenant` only** — every endpoint 404s unless `RequiresSubscription` (the lookup: unless `AllowsPublicClinicSignup`). No new capability |
| Code | 6 characters, alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I), **stable for the life of the cabinet** — never the staff join code |
| Earned when | the friend's **first** `Paid` entry with `Amount > 0` |
| Reward | `RewardPercent` (20) **copied onto the `Referral` at creation** — a later policy change never alters a promise already made |
| Limit | the code works for any number of friends; only the first 5 who pay (by payment date) earn a remise |
| Stacking | every available remise applies to the **same** next payment (3 → −60 %), capped at 100 % |
| Spent by | the vendor, in the console payment sheet, ticked by default |
| Seen by | cabinet **admin** and **gestionnaire** (« Abonnement » card — merged after `gestionnaire-role` gave him that screen); the vendor (console cabinet page) |

## Nothing about the reward is stored — it is a fold

`ReferralRewards.Fold` (Domain, pure, no clock) decides each referral's status every time it is asked:

| Order | Fact | Status |
|---|---|---|
| 1 | `RewardPeriodId` names a **live** period | `Used` — counts toward the 5, and stays used even if the friend's payment is later cancelled (the money was given) |
| 2 | friend has no qualifying payment | `Trial` |
| 3 | qualified, first `5 − used` by `QualifiedAtUtc` then `Id` | `Earned` |
| 4 | qualified, beyond the limit | `BeyondLimit` |

- ⚠️ **So a cancellation corrects the reward with no extra code.** Cancel the friend's payment → its remise goes
  back to `Trial`. Cancel the referrer's discounted payment → its remises are `Earned` again. Writing the status
  anywhere would re-create the drift this avoids — the `ClinicSubscription.EndsOn` rule, one level over.
- The only write is the **spend**: `Referral.ApplyTo(periodId)` on every available referral, in the payment's own
  transaction. The applied percentage is **not** on the period — it is derived from the referrals pointing at it.
- `SubscriptionPeriod.ListAmount` holds the tariff **before** remises, set only when remises were applied, so the
  history reads « 699,000 DT − 20 % parrainage → 559,200 DT ».

## The tenant filter is the referrer's

`Referral.ClinicId` is the **referrer** — the tenant filter shows a cabinet its own filleuls. Everything the
**friend's** side needs (« Parrainé par », may it still enter a code, the notice staged during its payment) reads
across tenants through narrow `IReferralRepository` methods that `IgnoreQueryFilters` **on one explicit id**.
Never add a general unfiltered query there.

## The four doors

| Door | Where | Notes |
|---|---|---|
| Mint | `ReferralCodeMinter.AssignAsync` (CSPRNG, ≤ 10 tries) | called by `LocalClinicProvisioning`, `CreateClinicCommand`'s Cloud branch and `RestoreClinicFromArchiveCommand`. `ReferralCoverageTests` fails a `new Clinic(` door that does not mint |
| Sign up | `/signup?parrain=CODE` prefills step 1; lookup shows « Invité par … » | stored on `ClinicSignup.ReferralCode`, resolved **at verify time**. Unknown at sign-up → 400 `referral_code_unknown`; referrer gone by verify → provisioned **without** a referral. A referral never fails a sign-up |
| Enter later | « Abonnement » → « Vous avez un code de parrainage ? » | only while not referred **and** never paid (`ReferralStanding.CanEnterCode`). Refusals: `referral_code_unknown` · `referral_code_own` · `referral_already_set` · `referral_too_late` |
| Spend | console payment sheet | request carries `applyReferralRewards`, `expectedReferralRewardCount`, `listAmountDt`. 400 `referral_rewards_need_payment` (offert + remises) · 409 `referral_rewards_changed` when a remise was earned or lost since the sheet opened — the price on screen and the remises spent must not disagree. ⚠️ The sheet **re-reads the fiche on that 409** (`router.refresh()`) and derives the received amount on render, so it re-prices in place and the next press saves; catching it into a plain error left every later press refused with the count it opened on (QA run 3). ⚠️ The refusal re-checks the idempotency key first: a racing second submission of the same sheet finds the remises spent by the payment that is its answer, and replays it |

## « Votre filleul s'est abonné »

- `ReferralQualificationNotice.StageAsync` — called by **both** payment writers (`RecordSubscriptionPeriodCommand`,
  `GrantSubscriptionPeriodCommand`) before their single save, so the bell row commits with the payment.
  `ReferralCoverageTests.Every_Door_That_Records_A_Payment_Tells_The_Referrer` fails a third writer that forgets.
- ⚠️ **Deduped on `Referral.RewardNoticedAtUtc`**, not on a `StaffNotification` column (the blueprint's
  `ReferralId`): a payment cancelled and re-recorded must not ring twice, and the mark lives on the row it is about.
  A friend past the limit is marked too and rings nothing.
- `NotificationCategory.ReferralRewardEarned = 31`, admin-targeted, **in-app only** (never a lock-screen push),
  deep link `/abonnement`.

## Archive and restore

- `Referral` is in `ClinicArchiveScope.Excluded`: a practice must not restore remises from a file it controls (the
  `SubscriptionPeriod` reason).
- `Clinic.ReferralCode` is **redacted**, and a restore mints a fresh one — restoring into a new clinic while the
  original exists would otherwise die on the unique index.

## Migration `20261119100201_AddClinicReferrals`

- `Clinics.ReferralCode varchar(8)` (unique where not null) · `Referrals` table (`CHECK ClinicId <> ReferredClinicId`,
  unique `ReferredClinicId`) · `SubscriptionPeriods.ListAmount` · `ClinicSignups.ReferralCode`.
- Backfill below all DDL: `AddClinicReferrals.BackfillReferralCodesSql`, a `DO` block over NULL codes only —
  idempotent, so it is also the remedy `verify-schema` names.
- Scaffolded `xmin` lines removed.

## `verify-schema`

| Check | Drift when |
|---|---|
| `every-clinic-has-a-referral-code` | a clinic with a NULL code → re-run the backfill SQL |
| `referral-rewards-within-limit` | > 5 live used remises for one referrer → cancel the extra period in the console |

The blueprint's third check (`referral-reward-period-belongs-to-referrer`) was dropped: `ApplyTo` is only reached
from the referrer's own payment write.

## Deliberately not built

- A reward for the friend · online payment · an e-mail to the referrer · a console action to attach a referral by hand.
- A link from the marketing site to `/signup` (site changes need the owner's OK).
- ⚠️ Fake friends: nothing blocks a doctor opening a second cabinet and paying a month. The console shows
  « Parrainé par » on the friend's payment sheet, so the vendor sees who pays whom.
