# QA run 3 — clinic-referral (parrainage), the gaps

**Date:** 2026-11-19 · **Plan:** `plan.md` (+ « Added for run 3 ») · **Driver:** `walk.mjs` (whole plan + E/C/D rows)
· **Log:** `run-3.log` · **Why:** the owner asked « did we test everything thoroughly? » → test every gap.

**Environment:** fresh isolated stack — DB `clinic_referral_qa` re-copied from the dev DB and migrated on boot, API
`:5196`/`:5499` (worktree `bin/Debug`), web `next dev :3196`, console `next dev :3197`, new console account
(`platform-account create`, same key ring as the API), shared mailpit. Peers live, none on these ports or this DB.
Money rows written on the throwaway DB only.

**Result of the drive:** 87 ✅ · 10 ❌. Triage below: 3 product defects, 7 probe misses.

## Scenarios (new rows; A–D rows as run 2, all ✅ again)

| ID | Outcome | Evidence |
|----|---------|----------|
| E0 | ✅ | friends #3–#6 signed up with the code, verified, referral rows written |
| E1 | ✅ | sheet opened on « 1 × 20 % »; #3 paid in a 2nd tab (bell row 3); save refused « … ont changé … Rechargez la page. »; nothing written — `E1-stale-refusal.png` |
| E2 | ❌ **product** | no « Recharger »; pressing again is refused again; the sheet keeps « 1 × 20 % » and 559,200 — only a page reload helps (it then reads « 2 × 20 % = −40 % » ✅) |
| E3 | ⚠ probe | preview « Cabinet Dentaire Ibn Khaldoun perdra la remise que ce premier… » seen in `E3-cancel-friend-preview.png`; the probe then waited for a « Fermer » that unmounts with the refreshed page. Effect confirmed by E4 (card back to −40 % only after re-recording) |
| E4 | ✅ | re-recorded: no second bell row; #3 « Abonné · remise gagnée »; « −40 % » |
| E5 | ✅ | « 3 × 20 % = −60 % », `279,600`; two clicks in one task → **one** payment, 3 remises linked — `E5-sixty-percent.png` |
| E6, E7 | ⚠ probe | same « Fermer » probe; effects confirmed by E8 (5 available after both cancels) and E9's history (the −60 % row « Annulé ») |
| E8 | ✅ | `subscription-grant` for #5 → bell row 5; card « 5 remises gagnées sur 5 », « −100 % » |
| C4 | ✅ | console sheet at 390 × 844 and 820 × 1180: nothing past the edge, button on screen — `C4-sheet-*.png` |
| E9 | ✅ / ❌ **product** | « 5 × 20 % = −100 % », `0,000`, recorded; 5 remises linked; card 5 « Remise utilisée ». History reads « 699,000 DT − 100 % parrainage **→ ·** 0,000 DT » |
| E10 | ✅ | #6 past the limit: no bell row; « Abonné », no remise |
| E11 | ⚠ probe | the secretary is shown « Accès restreint — L'abonnement du cabinet est réservé au praticien et à l'administrateur », no card (re-driven, `E11-secretary-abonnement.png`); the probe waited for the state card |
| E12 | ✅ | the doctor sees the page, no « Parrainage » card |
| D1 | ✅ | `/setup` renders the wizard: no code field, step-1 fields inside the card at 320 px — `D1-setup-320.png` |
| C5 | ✅ | `/signup` step 1 at 390 and 820: fields inside the card, no overflow |
| C6 | ⚠ probe | the media-feature emulation never matched (inputs stayed 36 px). Re-driven with device metrics + touch, `matchMedia('(pointer: coarse)')` true: Copier / WhatsApp / Copier le lien 44 px (overlay), sign-up code field 44 px |
| D7 | ✅ | clipboard holds `56F6WB`, then `…/signup?parrain=56F6WB` |
| C7 | ✅ | dark screenshots taken (read in the fix pass) |
| G1 | ✅ / pre-existing | console `tsc` ✅, `npm run build` ✅; `e2e/scripts/check-coverage.mjs` exits 1 on **64 untested tier-0 + 18 wire-only rows** — none of them parrainage; this branch changes nothing under `e2e/` or the catalogue, so origin/main gives the same |

**Unit tests added this round** (`ReferralConsoleEdgeTests`, `PlatformClinicRestoreTests`): cancel-preview lines (5
cases) · same-sheet replay spends remises once · `subscription-grant` rings the parrain · a restored cabinet gets a
fresh code — all ✅. **One ❌ product:** a second submission that read the idempotency key before the first saved is
refused with « … ont changé » instead of replaying the payment that was recorded.

**Widths / modes looked at:** 320 (`/setup`), 390 + 820 (`/signup`, console sheet), 1536 × 730, coarse pointer at
390, dark mode (card, sign-up, console sheet).

## Findings

### F2 — major · the console's stale-remise refusal is a dead end

- **Repro:** open the parrain's « Enregistrer un paiement » (1 remise); a friend pays in another tab; type the tarif;
  Enregistrer.
- **Expected:** the repo's 409 rule — the refusal offers « Recharger » (or the sheet re-reads by itself) and the next
  press can succeed.
- **Observed:** red sentence « Rechargez la page. », no control; a second press is refused again; the sheet still
  shows « 1 × 20 % = −20 % » and `559,200`. Only closing (confirm « Abandonner ? ») and reloading the page helps.
- **Owner:** `console/components/record-payment-sheet.tsx` — the `!response.ok` branch sets the error and nothing
  else; `rewardsAvailable` comes from props the page never re-reads.

### F3 — minor · history line « parrainage → · 0,000 DT »

- **Observed:** « Paiement · 699,000 DT − 20 % parrainage → · 559,200 DT · Virement » (every discounted row).
- **Owner:** `console/app/cabinets/[clinicId]/page.tsx:272-275` — the amount keeps its own « · » after the arrow.

### U1 — minor · a racing second submission is refused instead of replayed

- **Repro (unit):** `ReferralConsoleEdgeTests.A_Second_Submission_That_Read_Before_The_First_Saved_Still_Answers_With_The_First_Payment`.
- **Observed:** `referral_rewards_changed` — the remises are already spent by the first submission, so the count
  check refuses before the idempotency index can replay. Money is right (one payment); the answer is wrong.
- **Owner:** `RecordSubscriptionPeriodCommand.cs:209-216` — the refusal does not re-check the key.

## Observations (off-plan)

- A confirmed cancellation's « Période annulée » outcome unmounts at once: the refreshed page renders the dialog only
  for live entries (`page.tsx:303`). Pre-existing (`platform-console` Part 5).
- Once a cancelled discounted payment's remises are re-spent, its row loses « − 60 % parrainage » (the percentage is
  derived from the referrals pointing at it, by design) and reads « Paiement · 279,600 DT ».

**Status: RED (3 findings — 1 major, 2 minor)**

## Fixes applied (cycle 2)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F2 | confirmed | the sheet caught the 409 into a plain error and its remise count came from props nothing re-read, so every later press sent the same stale count | `console/components/record-payment-sheet.tsx` (branch on `referral_rewards_changed` → own sentence + `router.refresh()`; received amount derived on render from tarif × remises), `console/lib/api/platform.ts` (`REFERRAL_REWARDS_CHANGED_CODE`) | console sheet only — A11/E5/E9 auto-fill and D3 (no remises) re-run |
| F3 | confirmed | the amount kept its own « · » separator after the arrow | `console/app/cabinets/[clinicId]/page.tsx` | console history only |
| U1 | confirmed | the stale-count refusal ran before the idempotency index could replay the first submission | `RecordSubscriptionPeriodCommand.cs` (re-check the key before refusing) | refusal branch only |
| E3/E6/E7 · E11 · C6 | probe | dialog unmounts after refresh · secretary sees « Accès restreint » · media-feature emulation never matched | `qa/walk.mjs` | — |

**Gates after the last edit:** dotnet test 7 280 ✅ (0 failed) · web check:responsive 88/88 ✅ · web tsc ✅ · web build ✅ ·
console tsc ✅ (console build re-run after the walk, its dev server shares `.next`). API restarted on a fresh DB copy.
