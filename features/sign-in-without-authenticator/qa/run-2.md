# QA run 2 — Sign-in without a forced authenticator (2FA optional)

**Date:** 2026-11-28
**Cycle:** 2 of at most 3 (re-run after the fixes of run 1)
**Plan:** features/sign-in-without-authenticator/qa/plan.md (38 scenarios — 71 browser checks + 5 wire checks)
**Driver:** the same `walk.mjs` (whole plan, no row removed) + scratchpad `wire.mjs`
**Environment:** unchanged from run 1 — DB `clinic_siwa_qa`, bucket `siwa-qa`, OLD API :5098, NEW API :5094 (not
rebuilt — no API change), web **rebuilt** (production build with the fixes) and restarted on :3094.
**Peer sessions live:** as run 1.
**Widths looked at:** 320×740 · 1440×900 · 1536×730
**Status:** GREEN (76/76, 0 ⏭)

## Scenarios

Every row of run 1 re-ran; all ✅. The two rows that were red:

| ID | Run 1 | Run 2 | Evidence |
|----|-------|-------|----------|
| A1 | ❌ F-2 | ✅ | heading reads « Configurons votre cabinet en 2 étapes simples » (A1 passes its « no 3 étapes » check) |
| C1 | ❌ F-1 | ✅ | `/signup` step 2 at 320: document overflow 0 (was 39); footer stacked, « Créer mon cabinet » full width — scratchpad `footer-320.png`, shots/run-2/C1-signup-step2-320.png |

All other rows (A2–A14, B1–B16, C2–C5, D1–D6) ✅ again with fresh accounts (`run mx0xcddf`); wire rows B15, A14
(×3), B12 ✅. Screenshots in `qa/shots/run-2/`.

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-1 | confirmed (regression on `/signup`) | the last step's footer is one non-wrapping row holding two buttons that cannot shrink; the long « Créer mon cabinet » moved onto step 2 when « Horaires » left `/signup` | `web/components/setup-wizard.tsx` (footer stacks below `sm`, buttons `w-full sm:w-auto`) | the same footer copied in `web/components/join-wizard.tsx` (LAN `/join`) — fixed too; `/setup` and `/join` unreachable on this hosted stack, covered by build + check:responsive |
| F-2 | confirmed | heading hard-coded « 3 étapes » instead of reading `lastStep` | `web/components/setup-wizard.tsx:496` → « en {lastStep} étapes » (2 on `/signup`, 3 on LAN `/setup`) | 1 site |

**Guards added:** none — the 320 overflow is held by the walk's C1 row; a source-level guard for « two
`whitespace-nowrap` buttons in one non-wrapping row » would be heuristic.
**Blast-radius table:** rows 16–17 added (wizard footer, wizard heading).
**Gates after the last edit:** check:responsive 91/91 ✅ · tsc ✅ · build ✅ (no API or e2e change in the fixes, so
no dotnet / check-coverage run in this cycle; the last full API suite was 7 498 ✅ before QA).
**Re-run:** this file — GREEN.

## Observations (off-plan, not fixed)

- `/signup` step 2 at 320: the « Spécialité » select is wider than the card (it pokes ~20 px past the card's right
  edge, still inside the viewport, so no page scroll). Pre-existing — the field is unchanged by this branch.
- Carried from run 1: the first « code requis » on `/pc-de-secours` is a red error banner; the default-ticked
  « Rester connecté » keeps its « À n'utiliser que sur un poste qui vous appartient » line; dev-server-only « Lien
  incomplet » on the reset/invitation pages.

## Observations fixed afterwards (owner's request, 2026-11-29)

| Observation | Root cause | Fix | Checked |
|---|---|---|---|
| « Spécialité » select wider than the card at 320 | `SelectTrigger` is `w-fit`, so it took the width of its long placeholder | `className="w-full"` on the wizard's four triggers (`setup-wizard.tsx`, shared with LAN `/setup`) | 320 + 390: select right edge 263/296 and 333/366 px, no page overflow |
| `/pc-de-secours` code ask shown as a red error | the `totp_required` refusal lands on the install hook's `idle` phase with its sentence as `error` | `askingCode` quiets the banner for that refusal only; the code field carries a neutral hint | 390: no banner + hint shown; a wrong code still shows the red banner |
| « Rester connecté » line contradicted the default tick | wording written for an unticked box | « … Décochez sur un ordinateur partagé ou public. » (first sentence kept: `idle-limit.ts` and N15 quote it) | 320: text + ticked by default, no overflow |

Driven on a production build (`:3093`) with the API faked by route intercepts. Gates: check:responsive 93/93 ✅ ·
tsc ✅ · build ✅.
