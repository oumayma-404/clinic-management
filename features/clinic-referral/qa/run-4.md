# QA run 4 — clinic-referral (parrainage)

**Date:** 2026-11-19 · **Plan:** `plan.md` (all rows, incl. « Added for run 3 ») · **Driver:** `walk.mjs` · **Log:** `run-4.log`
**After:** cycle-2 fixes in `run-3.md` (F2 stale sheet re-reads in place · F3 history line · U1 racing replay) and the
probe fixes (cancel dialog unmount, secretary page, coarse emulation).

**Environment:** isolated stack, **fresh** DB copy (`clinic_referral_qa` re-copied from the dev DB, migrated on boot by
the rebuilt API), API `:5196`/`:5499`, web `next dev :3196`, console `next dev :3197`, new console account, shared
mailpit. Peers live, none on these ports or this DB.

**Result: 102 ✅ · 0 ❌ · 0 ⏭** — every row of the plan driven, including the three that were ⏭ in runs 1–2 (B7 → E1/E2,
B8 → E11/E12, D1).

| Rows | Outcome | Evidence |
|---|---|---|
| P1–P2, A1–A12, B1–B6, C1–C3, D2–D6 | ✅ | as run 2 |
| E0 | ✅ | friends #3–#6 + a second unreferred cabinet signed up and verified |
| E1 | ✅ | stale sheet refused « … ont changé pendant la saisie. Le formulaire est à jour … »; nothing written |
| E2 | ✅ | the open sheet re-reads: « 2 × 20 % = −40 % », 419,400; the next press records it with both remises; cancelling it says « 2 remises … redeviendront disponibles » — `E1-stale-refusal.png` |
| E3 | ✅ | « Cabinet Dentaire Ibn Khaldoun perdra la remise que ce premier paiement lui a fait gagner »; #3 back to « En essai »; « −20 % » |
| E4 | ✅ | re-recorded: no second bell row; « Abonné · remise gagnée »; « −40 % » |
| E5 | ✅ | « 3 × 20 % = −60 % », 279,600; two clicks in one task → one payment, 3 remises linked |
| E6 / E7 | ✅ | « 3 remises … redeviendront disponibles » → « −60 % »; « 1 remise … redeviendra disponible » → « −80 % » |
| E8 | ✅ | `subscription-grant` for #5 → bell row; « 5 remises gagnées sur 5 », « −100 % » |
| C4 | ✅ | console sheet at 390 × 844 and 820 × 1180: nothing past the edge, button on screen |
| E9 | ✅ | « 5 × 20 % = −100 % », 0,000, recorded; « 699,000 DT − 100 % parrainage → 0,000 DT »; 5 linked; 5 « Remise utilisée » — `E9-free-year.png` |
| E10 | ✅ | #6 past the limit: no bell row, « Abonné » |
| E11 / E12 | ✅ | secretary: « Accès restreint », no card · doctor: page, no card |
| D1 | ✅ | `/setup` wizard: no code field; fields inside the card at 320 px |
| C5 | ✅ | `/signup` step 1 at 390 and 820: fields inside the card |
| C6 | ✅ | `matchMedia('(pointer: coarse)')` true; Copier / WhatsApp / Copier le lien / sign-up field / « Vous avez un code ? » field / Valider all ≥ 44 px — `C6-*.png` |
| D7 | ✅ | clipboard: the code, then `…/signup?parrain=<code>` |
| C7 | ✅ | dark mode read: web card and sign-up fine; the console has no dark theme (unchanged from main) |

**Widths / modes:** 320, 390, 820, 1440, 1536 × 730, coarse pointer at 390, dark mode.

## Observations (off-plan, not fixed)

- A confirmed cancellation's « Période annulée » outcome unmounts at once (the dialog renders only for live entries,
  `page.tsx:303`) — pre-existing, `platform-console` Part 5.
- A cancelled discounted payment whose remises were re-spent reads « Paiement · 419,400 DT » without its
  « − 40 % parrainage » (the percentage is derived from the referrals pointing at it, by design).
- A cabinet whose only live payment is a 0 DT free year is still offered « Vous avez un code ? » (a 0 DT payment is
  not a first payment — the rule chosen in the blueprint).
- `e2e/scripts/check-coverage.mjs` exits 1 on 64 untested tier-0 + 18 wire-only rows that pre-date this branch; none
  is parrainage.

**Status: GREEN**
