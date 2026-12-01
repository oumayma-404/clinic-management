# Rappels SMS — matching what was promised to customers (blueprint)

2026-11-30. Builds on PR #98 (`feature/sms-rappels`). No code yet.

## What was promised, and the owner's answers

| # | Promise | Today | Answer (2026-11-30) |
|---|---|---|---|
| 1 | 200 messages / month | PR = 200; local commit `426a9cdb` lowers it to 100 | back to 200 |
| 2 | Unused messages roll over, never expire | each month starts fresh; a top-up dies with its month | **carry the balance** on the month row |
| 3 | SMS 24 h before the rdv | card defaults to 24 h; server default is 24 h + 6 h (2 SMS / rdv) | install default → 24 h only |
| 4 | Console: type N, added to every month | « Forfait mensuel » *replaces*; « Complément » = one month | new « Ajouter chaque mois » |
| 5 | Only some cabinets; the vendor turns it on | plans gate nothing; the cabinet turns SMS on itself | vendor switch, **starts at once**, doctor can pause |
| 6 | Free-text message, 1 SMS, warn at 2 | does not exist | **new one-off message**, **2 SMS max** |

## 0. Before anything

- Rebase PR #98 on main (main is 130 commits ahead; GitHub reports conflicts).
- Undo only the **100 / month** half of local commit `426a9cdb` (`MessagingAllowancePolicy.DefaultMonthlyAllowance`,
  `MESSAGING_DEFAULT_MESSAGES_PER_MONTH`, migration `LowerDefaultMessagingAllowance`). Keep its 157-character half and
  `29e81ea7` (« +1 », no « Détartrage.. »).
- ⚠️ Check `__EFMigrationsHistory` on the shared dev DB for `LowerDefaultMessagingAllowance` before deleting the
  migration file — if it was applied, it must be reverted there first (shared DB: say so to peers).

## 1. 200 a month

- `MessagingAllowancePolicy.DefaultMonthlyAllowance = 200`, env `MESSAGING_DEFAULT_MESSAGES_PER_MONTH=200`
  (`deploy/.env.hosted.example`, `docker-compose.hosted.yml`, `deploy/README.md`).
- With § 3, 200 is what **« Activer les rappels »** records — no longer what signup records.

## 2. Roll-over: carry the balance

**Rule (pure, clock-free, beside `MessagingAllowanceLedger`):**

```
carried(M)   = max(0, allowance(M-1) + carried(M-1) - consumed(M-1))
available(M) = allowance(M) + carried(M)
remaining(M) = available(M) - consumed(M)
```

- `ClinicMessagingMonth.CarriedInMessages` — `int?`, **null = chain start** (months before the feature), never
  confused with 0.
- One property `Available` on the entity. Every reader of « allowance − consumed » switches to it:
  `OutboxMessagingGate` allowance term · `/rappels` « il vous reste N » + 12-month history · the 80/95/100 % warnings
  (percent of `Available`) · console portfolio columns + « presque épuisé » filter **SQL** · console cabinet section ·
  cancel-allowance preview · `messaging-report`.
- Writers of the month row compute carried-in **at creation** from the previous row: the dispatcher's
  `EnsureCountingRowAsync` and `MessagingAllowanceJob`'s provisioning. Both through one function.
- Grant / cancel refold (`MonthsFedBy`) must **walk the chain forward** to the current month: a cancelled past
  entry changes every later month's carried-in.
- Top-ups now carry too — falls out of the rule, no special case.
- `verify-schema`: new check `carried-in-matches-chain`, re-derived through the real function, both directions.
- Migration: add the nullable column; seed the **current** month's rows with `0` (chain starts now, nothing banked
  from before). No backfill of older months.
- Screens: `/rappels` « 200 ce mois + 140 reportés = 340 · reste 210 »; console section gains a « Report » figure.

## 3. Vendor switch per cabinet (starts at once)

- **Where the flag lives:** `ClinicSubscription.RemindersIncluded` (+ `…ChangedAtUtc`, `…ChangedBy`) — the vendor's
  commercial aggregate. ⚠️ **Not** on `ClinicReminderSettings`: the cabinet's PUT replaces every field there, so a
  cabinet save would be one bug away from switching itself on.
- Meaningful only where `SellsVendorMessaging`. `SelfHostedLan` keeps its own gateway and ignores the flag.
- **Console:** cabinet file → « Rappels » → switch « Rappels inclus » → `POST /platform/clinics/{id}/reminders`
  `{ included }`, journaled like every console write.
  - On: flag on; if the standing figure in force is 0 or none, record standing = 200 (a raise → this month).
  - Off: flag off (sending stops now); record standing 0 (a lowering → next month, so nothing accrues after). The
    banked balance stays — turning back on gets it back.
- **Gate:** `ReminderSettingsProvider` — no channel resolves unless `RemindersIncluded`, so the scheduler enqueues
  nothing. Rows already queued: new `OutboxBlockReason.RemindersNotIncluded` term on `OutboxMessagingGate` (held; a
  re-enable releases what is still in time; the moved/past check drops the rest).
- **Cabinet card** (`reminder-sms-card.tsx`): not included → « Les rappels SMS ne sont pas inclus dans votre
  abonnement » + contact (`IMessagingAllowancePolicy.ContactEmail/Phone`), no switch. Included → `SmsEnabled = null`
  now reads **on**; the doctor's switch is a pause.
- **Signup** provisions standing **0** (« Rappels non inclus ») instead of 200 — otherwise every trial banks 200 a
  month forever.
- **Existing cabinets:** migration appends standing 0 effective the current month for every cabinet (flag defaults
  off) and refolds the current month's snapshot so `monthly-allowance-matches-ledger` stays green.
  ⚠️ Before deploying, a read-only prod query confirming no cabinet has consumed anything this month.
- **24 h:** `RemindersConfig.DefaultLeadTimesHours` and `appsettings.json` `LeadTimesHours` → `[24]`. A cabinet
  switched on from the console never opens the card, so the install default is what it gets. Card: when 2 times are
  ticked, show « 2 envois = 2 messages par rendez-vous ».

## 4. « Ajouter chaque mois » in the console

- `record-allowance-sheet.tsx`: three kinds — **« Ajouter chaque mois »** (+N, default) · « Remplacer le forfait
  mensuel » (to lower / correct) · « Complément ponctuel » (one-off, now never expires).
- `MessagingAllowancePlan.Decide` gains an `addPerMonth` form → standing = `StandingInForce(current) + N`, Kind
  Standing, effective this month (always a raise). Note: « +200 (200 → 400) ». Read inside the write transaction.
- Same form on the `messaging-grant` verb (`--add N`) — one decision, two doors.

## 5. One-off message: « Envoyer un SMS »

- **Where:** patient file → « Envoyer un SMS » (one patient); agenda day → « Prévenir les patients du jour » (every
  patient with a rdv that day — « cabinet fermé demain »). Shown only when `RemindersIncluded` and SMS is live.
- **Who:** admin, doctor, secretary.
- **Text:** free, no variables. Same GSM-7 mapping as `ReminderText` (one normaliser). Counter « 120 / 157 · 1 SMS ».
  Over 157 → « Ce message part en 2 SMS : il compte pour 2 ». Over 2 SMS → refused.
- **Before sending:** « 30 patients × 2 SMS = 60 messages · il vous en reste 210 ». Not enough → refused, **nothing
  written** (never held: a « fermé demain » sent two days late is worse than none).
- **Recipients:** `Patient.SmsNumberE164` (Tunisian mobile) + `ReminderConsent` granted. Skipped ones are listed
  (« 3 sans mobile tunisien · 1 a refusé »).
- **Path:** the same outbox. `Notification` gains `Purpose` (`AppointmentReminder` | `CustomMessage`) and `SmsParts`
  (1 | 2). A custom row: body frozen at compose (no render-at-send, no moved check), `ScheduledFor = now`.
- **Counting:** the gate checks `remaining ≥ SmsParts`; the counting row increments by `SmsParts`, not 1. Reminders
  stay at 1 part (send-time shrink unchanged).
- **Lengths:** 1 SMS = 157 (owner's figure). 2 SMS = 2 × 153 = 306 (standard GSM-7 concatenation) — **to confirm in
  the Tunisie SMS doc**, one constant. `TunisieSmsSender`'s last-line refusal reads the row's `SmsParts`.
- **Code home:** `Features/Messaging` (an existing folder — a new `Features/<Area>` emits a realtime key
  `clinic-hub.ts` must declare).
- **Journal:** `/rappels` log shows « Message » rows with the author; audited.

## Pitfalls

- `null` ≠ `0` everywhere: no entry vs « vendor said none »; carried-in null = chain start.
- Three different « on » states: `SellsVendorMessaging` (deployment) · `RemindersIncluded` (vendor, per cabinet) ·
  `SmsEnabled` (cabinet's pause). Name them, never one boolean.
- Months through `ClinicClock` only.
- `ClinicMessagingMonth` stays a plain entity (incremented minutely, not audited).
- Blast radius: grep every `AllowanceMessages`/`ConsumedMessages` subtraction — add a guard test that nothing
  outside the entity computes remaining by hand (`fixes-dont-propagate`).

## Tests

- Domain: carry chain — leftover carries · clamps at 0 · top-up carries · past cancellation recomputes later months.
- Plan: `addPerMonth` = standing + N, this month; « remplacer » lower still waits a month.
- Gate: not included → held with its own reason; included → passes; remaining uses `Available`; 2-part row needs 2.
- Custom message: 157 → 1 part · 158 → 2 · > 306 refused · consent / mobile filter · short balance → refused, 0 rows.
- `verify-schema` chain check both directions.
- Browser: console switch → cabinet card unlocks; compose dialog counter + 2-SMS warning at 320 px.

## Still owed outside the code

- Tunisie SMS API doc: request shape, and how a 2-part SMS is counted and billed.
- Prod env values (owner's OK).
