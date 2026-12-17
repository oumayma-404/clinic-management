# QA run 2 — clinic-referral (parrainage)

**Date:** 2026-11-19 · **Plan:** `plan.md` · **Driver:** `walk.mjs` (same file, + C2 step-2 row) · **Log:** `run-2.log`
**After:** cycle-1 fixes in `run-1.md` (F1: wizard grids `grid-cols-1`, Select triggers `w-full`).

**Environment:** same isolated stack as run 1 — API `:5196`/`:5499` (not restarted: its only change is a doc
comment), DB `clinic_referral_qa`, web `next dev :3196` (hot-reloaded `setup-wizard.tsx`), console `next dev :3197`.
Peers live, none on these ports or this DB: `anakin-9c`, `anakin-89` (idle), `clinic-management-13`,
`clinic-management-f7` (shell). My run-1 fixture rows on the parrain (2 `Referrals`, 2 bell rows) reverted by SQL
before the drive.

**Probe fix inside run 2:** B6 and D3 clicked a console page before React hydrated it (`domcontentloaded`), so the
click did nothing — D3 had passed in run 1 on unchanged console code. Every console navigation now goes through
`conGoto` (`networkidle` + 1 s). Both rows re-driven read-only / as written (`redrive2.mjs`, scratchpad): green.

## Scenarios

| ID | Tier | Outcome | Evidence |
|----|------|---------|----------|
| P1, P2 | A/B | ✅ | lookup names the parrain · unknown = 404 `referral_code_unknown` |
| A1–A5 | A | ✅ | card, WhatsApp link, « 0 remise gagnée sur 5 », prefill + « Invité par », sign-up row, verify → `Referrals` row + own code, « En essai » |
| A6–A12 | A | ✅ | « Parrainé par », first-payment line, 1 admin bell (cat. 31), « s'est abonné », « 1 remise gagnée sur 5 » / « −20 % », console « 1 sur 5 », sheet ticked + `559,200`, history « 699,000 DT − 20 % parrainage → 559,200 DT », referral → that period (`ListAmount` 699, `Amount` 559.2), « Remise utilisée le … » |
| B1–B5 | B | ✅ | « Suivant » disabled (unknown / 4 chars), filleul has no code form, own code refused + parrain's accepted (`Source=2`), « 1 remise parrainage redeviendra disponible. » |
| B6 | B | ✅ (re-driven) | filleul's 699 DT cancel preview has no « perdra » line — `B6-cancel-preview.png` |
| B7, B8 | B | ⏭ | unchanged reasons (two racing writers · no doctor password) — held by unit tests |
| C1 | C | ✅ | `/abonnement` overflow 0 at 320 / 390 / 820 / 1440 |
| C2 | C | ✅ | step 1 page overflow 0; **every field inside its card on step 1 and step 2 at 320 px** — `C2-signup-320.png`, `C2-signup-step2-320.png` read |
| C3 | C | ✅ | « Enregistrer le paiement » inside 1536 × 730, measured settled |
| D1 | D | ⏭ | `/setup` unreachable on a hosted profile with users; shares the fixed component |
| D2, D4, D5, D6 | D | ✅ | abonnement cards · sign-up without code stores none · bell renders · plain cancel preview |
| D3 | D | ✅ (re-driven) | no remises block for « Sans Code », 120 DT recorded, parrain's 2nd bell row |

**Widths looked at:** 320 (steps 1 and 2), 390, 820, 1440 (`/abonnement`); 1536 × 730 (console sheet).

## Findings

None.

## Observations (off-plan)

- Wizard step nav (« Précédent » / « Suivant ») at 320 px runs ~26 px past the fields' column, still inside the card
  border. Pre-existing, not in this plan.
- `setup-wizard.tsx:275` still says « Continuer » in a comment (not mine; left alone).

**Status: GREEN**
