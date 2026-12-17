# Abonnement + rappels SMS en un clic — what shipped

Owner's ask (2026-12-15, before a vacation): « by one click I activate the abonnement when the trial ends and give
them the forfait SMS then — but some cabinets get the abonnement alone, without SMS ».

## How to use it

Console → cabinet → « Enregistrer un paiement » → 12 mois → tick **« Inclure les rappels SMS »** (or not) → Enregistrer.

- Recorded during the trial, the year starts the day after the trial ends (the ledger's exclusive cursor — unchanged).
- With the box ticked, the reminders switch on **by themselves on that same day**: forfait 200/month, the cabinet's
  « Rappels activés » e-mail + Nouveauté, upcoming visits queued. Exactly what « Activer les rappels » does by hand.
- Without it, the period is recorded alone, as before.
- The payment's line in « Historique » and the « Rappels » box both show « activés automatiquement le JJ/MM/AAAA »,
  then « activés le … » once done.

## Decisions

- **One switch, two doors.** `RemindersOptionSwitch` is the code « Activer les rappels » runs; the automatic start calls
  it too, so forfait, announcement and resync cannot drift apart.
- **The start day is the ledger's own `FromDay`** (`SubscriptionLedger.FoldWithSpans`), never a second date rule.
- **A job, every 15 min** (`start-included-reminders`), only where `SellsVendorMessaging && RequiresSubscription &&
  RunsClinicJobs`. A fenced cabinet (PC de secours) is skipped and retried next tick.
- **A lapsed cabinet starts at once**: the record command calls the starter itself when the period already covers today.
- **Signed by the console account that sold the period**: the option's « changed by » and the announcement name the
  vendor's decision; audit rows name the job. A period recorded by a verb (`job|…`) switches on without an announcement.
- **No journal row** for the automatic start — the payment's own row already records the decision.
- **Not offered** where the vendor does not sell reminders (`reminders_not_sold`, 404), and hidden in the form when the
  option is already on.
- **No CLI flag** on `subscription-grant` — the console is the one door.

## Known edges (stated, not fixed)

- **Day-1 visits get no SMS**: reminders go out 24 h before a visit, so a visit on the start day was due yesterday.
- **A manual « off » before the start day is overridden at the start.** Cancelling the period before that day stops it
  (a cancelled period is never started).
- **Cancelling a period does not switch reminders off** once started — use the « Rappels » switch.
- **An ended period is never started** (e.g. the job was off for its whole stretch).
- A suspended cabinet is still switched on; its sends stay parked by the outbox gate until it is lifted.

## Blast radius

| # | Touching | Other consumers | Verdict |
|---|----------|-----------------|---------|
| 1 | `SubscriptionPeriod` (+2 columns) | archive, relay, purge (model-derived scopes) | unaffected — new columns travel with the model |
| 2 | `SetClinicRemindersIncludedFromConsoleCommand` → `RemindersOptionSwitch` | console « Rappels » switch | must re-test — existing tests green, behaviour unchanged |
| 3 | `IRemindersAnnouncer.StageAsync` | `SendRemindersAnnouncementFromConsoleCommand` | unaffected — `StageAsync` delegates to the new overload |
| 4 | `RecordSubscriptionPeriodCommand` (+flag, +2 optional deps) | console payment form, replay path | must change — both carry the reminders info |
| 5 | `PlatformSubscriptionEntryDto` / `PlatformMessagingDto` (+fields) | console only (`PlatformReadShape` names added) | unaffected — additive, no `web/` consumer |
| 6 | `Program.cs` recurring jobs | Hangfire registrations | must change — gated + `RemoveIfExists`, pinned by a source test |

## Verification

- Unit suite, unfiltered: **7970 passed, 0 failed, 6 skipped** (28 new tests: rule, entity, starter, record command, job).
- Red-proofs: removing the ended-period check and dropping `RequiresSubscription` from the gate each turned a test red.
- Console: `typecheck` + `check:responsive` + `build` green.
- Migration on a DB copy: `verify-schema` before/after diff = timestamps only; the job's read ran on the migrated copy.
- **Not exercised in a browser** — the console form was checked by the gate only.

## Production defect, 2026-12-16 (fixed in `fix/console-reminders-line`)

- The first real use (Wael Saad, 12 mois + rappels) **saved correctly**, then the cabinet page returned 500:
  « Attempted to call remindersLine() from the server ». The page is a server component and `remindersLine` lived
  in `record-payment-sheet.tsx`, a `"use client"` file — `tsc` and `next build` both pass on that.
- Only cabinets with a payment « avec rappels » were hit.
- Fix: the helper moved to `console/lib/reminders-line.ts`. `check:responsive` gained `server-calls-client-fn`,
  which fails on any server file calling a function exported from a client file (red-proofed on the old page).
- Proven with the built console against a fake API: old page 500, fixed page 200 with both SMS lines.
