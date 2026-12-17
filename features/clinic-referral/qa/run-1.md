# QA run 1 — clinic-referral (parrainage)

**Date:** 2026-11-19 · **Plan:** `plan.md` (43 rows) · **Driver:** `walk.mjs` · **Log:** `run-1.log`

**Environment:** isolated stack from worktree `clinic-referral` — API `:5196` (console listener `:5499`) on DB
`clinic_referral_qa` (dev copy, migrated), web `next dev :3196`, console `next dev :3197`, mailpit shared (read
only). Headless Chrome via playwright-core from the scratchpad. Peers live, none on these ports or this DB:
`anakin-9c` (idle), `anakin-89` (idle), `clinic-management-13` (shell), `clinic-management-f7` (shell).

**Probe history inside run 1** (probe fixes, not source fixes — still run 1):

| Drive | Probe bug | Fix |
|---|---|---|
| 1 | wizard « praticien » box ticked by default needs a specialty; console form submitted before hydration | pick a specialty; `networkidle` + 1.5 s |
| 1b | `[role=dialog]` matched two dialogs → the filleul's payment was never recorded, chain of reds | anchor on « Durée (mois) » |
| 1c | C3 measured the sheet mid slide-in (top 220 px instead of 55 px) | wait 1.2 s before measuring |
| 1c | B5/B6 `[role=dialog]` caught Next's hidden dev-overlay dialog | `:not([data-nextjs-dialog])` + anchor on « Motif de l' » |

Between drives, my own run-1b artefacts on the throwaway DB were reverted by SQL (2 `Referrals` rows + 1 bell row
of the parrain), so the counts start from zero. C3 and B6 were re-driven read-only (`redrive.mjs`, scratchpad)
with the fixed probe; `walk.mjs` now carries both fixes.

## Scenarios

| ID | Tier | Outcome | Evidence |
|----|------|---------|----------|
| P1 | A | ✅ | lookup names « Cabinet Dentaire Ibn Khaldoun » |
| P2 | B | ✅ | 404 `referral_code_unknown` |
| A1 | A | ✅ | code `DLMM43`, `wa.me/?text=` with code + `/signup?parrain=`, « 0 remise gagnée sur 5 », empty sentence — `A1-abonnement-1440.png` |
| A2 | A | ✅ | field prefilled, « Invité par Cabinet Dentaire Ibn Khaldoun » |
| A3 | A | ✅ | `ClinicSignups.ReferralCode` = `DLMM43` |
| A4 | A | ✅ | mailpit link → cabinet created; `Referrals` parrain → filleul, `Source=1`, 20 %; filleul has its own code |
| A5 | A | ✅ | filleul « En essai » on the parrain's card |
| A6 | A | ✅ | console filleul page « Parrainé par … »; sheet « ce premier paiement lui fait gagner une remise de 20 % » — `A6-filleul-sheet.png` |
| A7 | A | ✅ | 1 bell row, category 31, `admin`; `RewardNoticedAtUtc` set |
| A8 | A | ✅ | bell « … s'est abonné » — `A8-bell.png` |
| A9 | A | ✅ | « 1 remise gagnée sur 5 », « −20 % sur votre prochain paiement », « Abonné · remise gagnée » — `A9-card.png` |
| A10 | A | ✅ | console parrain page « 1 sur 5 », « −20 % », filleul listed |
| A11 | A | ✅ | block ticked « 1 × 20 % = −20 % », tarif 699 → « Montant reçu » `559,200`; history « 699,000 DT − 20 % parrainage → 559,200 DT »; `RewardPeriodId` linked, `ListAmount` 699 — `A11-history.png` |
| A12 | A | ✅ | « Remise utilisée le … », no −% box |
| B1 | B | ✅ | unknown code → « Suivant » disabled |
| B2 | B | ✅ | 4 chars → disabled; cleared → enabled |
| B3 | B | ✅ | filleul reads « Parrainé par », no code form — `B3-filleul-card.png` |
| B4 | B | ✅ | own code refused under the field; parrain's code accepted, form gone, `Source=2` — `B4-own-code-390.png` |
| B5 | B | ✅ | « 1 remise parrainage redeviendra disponible. », nothing confirmed — `B5-cancel-preview.png` |
| B6 | B | ✅ (re-driven) | filleul's 699 DT cancel preview: no « perdra » line (remise already used) — `B6-cancel-preview.png` |
| B7 | B | ⏭ | stale sheet 409 needs two racing writers — held by `ReferralFlowTests` |
| B8 | B | ⏭ | no doctor password on the copy — held by `isAdmin &&` + `SubscriptionControllerTests` |
| C1 | C | ✅ | `main` overflow 0 at 320 / 390 / 820 / 1440 — `C1-card-*.png` read |
| C2 | C | ❌ | page overflow 0, **but the screenshot shows two fields past the card** — finding F1 |
| C3 | C | ✅ (re-driven) | settled at 1536 × 730: sheet 55→675 px, « Enregistrer le paiement » 622→658 px — `C3-redrive-*.png` |
| D1 | D | ⏭ | `/setup` unreachable on a hosted profile with users; field gated on `isSignup` |
| D2 | D | ✅ | state, contact, history cards render |
| D3 | D | ✅ | no remises block for « Sans Code »; payment recorded; its first payment earned the parrain a 2nd remise |
| D4 | D | ✅ | sign-up without a code stores none, no referral row |
| D5 | D | ✅ | bell panel renders |
| D6 | D | ✅ | ordinary cancel preview has no referral line |

**Widths looked at:** 320, 390, 820, 1440 (`/abonnement`); 320 (`/signup` step 1); 1536 × 730 (console sheet).

## Findings

### F1 — minor (pre-existing) · `/signup` step 1 at 320 px: « Nom du cabinet » and « Ville » run past the card

- **Repro:** `/signup?parrain=DLMM43` at 320 × 720, step 1.
- **Expected:** every field inside the card, like « Adresse » and « Code de parrainage ».
- **Observed:** the first two fields end ≈ 307 px, the card edge ≈ 295 px; « Adresse », « Téléphone » and the code
  field end ≈ 262 px. Page overflow stays 0, so the walk's page check passed — `C2-signup-320.png`.
- **Suspected owner:** `web/components/setup-wizard.tsx:596` — `grid md:grid-cols-2` has no `grid-cols-1` below
  `md`, so the implicit track is sized by the gouvernorat `SelectTrigger`'s nowrap placeholder. Same at `:642`.
- **Why in scope:** not from this change (that grid is untouched), but it is the first screen every parrainage
  link lands on. `walk.mjs` C2 now measures each field against the step's box.

## Observations (off-plan)

- The parrain was offered « Vous avez un code de parrainage ? » before A11: its dev-copy « Paiement » of
  13/09/2026 has **no amount**, so it is not a first payment (rule: `Paid` and `Amount > 0`). By design.
- Next's « 1 Issue » badge on every console page = React dev's `eval()` vs the console CSP. Dev only.
- `setup-wizard.tsx` comments call the step button « Continuer »; the button reads « Suivant ». Comment only.
- `ReferralQualificationNotice`'s summary cites `ReferralNoticeCoverageTests`; the guard is
  `ReferralCoverageTests.Every_Door_That_Records_A_Payment_Tells_The_Referrer`. Comment only.

**Status: RED (1 finding — minor, pre-existing)**

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F1 | confirmed (pre-existing) | the wizard's `SelectTrigger`s keep the primitive's `w-fit` + `whitespace-nowrap`, and its grids have an `auto` track below `md`, so « Sélectionner le gouvernorat » widened the row past the card. Same cause reached step 2's « Spécialité » / « Votre rôle » selects | `web/components/setup-wizard.tsx` — 4 grids `grid-cols-1 md:grid-cols-2`, 4 triggers `w-full` | `/signup` + `/setup` (one component); `ui/select.tsx` untouched; at `md`+ the triggers now fill their cell like the inputs beside them |
| Obs. | comment only | my own comments named the wrong button / test | `setup-wizard.tsx:97` « Suivant »; `ReferralQualificationNotice.cs` → `ReferralCoverageTests` | none |

**Probe carried forward:** C2 now measures every field against the step's box on steps 1 **and** 2 at 320 px; A11's
SQL reads the period the referral points to (robust to an earlier run's row).
**Gates after the last edit:** check:responsive 88/88 ✅ · tsc ✅ · build ✅ · dotnet test 7271 ✅ (0 failed, 6 skipped).
API not restarted: its only change is a doc comment. Web served by `next dev :3196` (hot reload).
**Re-run:** `run-2.md` — GREEN (B6 + D3 re-driven after a hydration-wait probe fix; 3 ⏭ with reasons).
