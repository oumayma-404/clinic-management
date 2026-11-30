# QA plan — Rappels : ce qui a été promis (200 cumulables, « Rappels inclus », « Ajouter chaque mois »)

**Written:** 2026-11-30
**Change under test:** `feature/sms-rappels` 5368a5a3 + 7d072056 (worktree `.claude/worktrees/sms-rappels`)
**Rendering files in the diff:** 7 — console `messaging-section.tsx`, `record-allowance-sheet.tsx`, `reminders-switch.tsx`,
`clinic-portfolio.tsx`; web `messaging-allowance-card.tsx`, `messaging-allowance-history.tsx`, `reminder-sms-card.tsx`
**Blast-radius table:** `../../blast-radius.md` rows 29–39 (8 `must re-test`)
**Budget:** large (a metered ledger + the console) → tiers A, B, C, D · 23 scenarios
**Stack:** isolated — API :5098 (console site :5444) on the DB copy `clinic_sms_qa`, throwaway bucket; web :3098;
console :3444. Cabinet under test: « Ibn Khaldoun » (`f64a8a75-…`, admin Salma), which has no forfait ledger at all
before the walk.

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | console `/cabinets/<ibn>` | open the fiche | « Rappels (SMS et WhatsApp) », « Rappels inclus : non », note « Rappels non inclus », button « Activer les rappels » | browser | 1440 |
| A2 | same | « Activer les rappels » | « Rappels inclus : oui », « Forfait mensuel » 200, entry note « Rappels inclus : 200 messages par mois. » | browser | 1440 |
| A3 | — | after A2 | `ClinicSubscriptions.RemindersIncluded = true`; a Standing 200 entry for 2026-11; one `PlatformAccessEntries` row with action 11 | sql | — |
| A4 | console sheet « Enregistrer un forfait » | open | « Ajouter chaque mois » is the checked radio; label « Rappels à ajouter chaque mois » | browser | 1440 |
| A5 | same | type 200, « Forfait offert », Enregistrer | fiche « Forfait mensuel » 400; newest entry note « Ajout de 200 par mois (200 → 400). » | browser | 1440 |
| A6 | API `POST /appointments` (Salma) | book a consenting Tunisian-mobile patient 3 days ahead, 10:00 | exactly ONE SMS `Notifications` row, `ScheduledFor` = 24 h before | api + sql | — |
| A7 | web `/settings` « Rappels SMS » | open the card | badge « Activés »; switch on; no « Non inclus » | browser | 1440 |
| A8 | same | tick a second send time | « 2 envois : chaque rendez-vous compte pour 2 messages. » shown (not saved) | browser | 1440 |
| A9 | web `/rappels` | the 2026-11 row exists (daily pass) and its carried-in is set to 140 (arranged by SQL — no product path makes a carry inside one month) | « … restants sur 540 », « dont 140 reportés », « nouveau forfait le 01/12/2026 » | browser | 1440 |
| A10 | web `/rappels` history | same | the 2026-11 line reads « 540 (dont 140 reportés) » | browser | 1440 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | console fiche | « Couper les rappels », accept the confirm | « Rappels inclus : non », the note, « Forfait mensuel » 0 | browser | 1440 |
| B2 | web `/settings` card | after B1 | badge « Non inclus », sentence + link « Abonnement », no switch | browser | 1440 |
| B3 | web `/rappels` strip | after B1 | « Les rappels ne sont pas inclus dans votre abonnement », no « restants », no meter | browser | 1440 |
| B4 | API `POST /appointments` | book again while off | NO new SMS row for it | api + sql | — |
| B5 | console fiche | « Activer les rappels » again | « Forfait mensuel » 400 (the last figure, not the default 200) | browser | 1440 |
| B6 | CLI `messaging-grant --add 50` | run on the copy | standing 450 effective 2026-11, note « Ajout de 50 par mois (400 → 450). » | sql | — |
| B7 | console fiche | « Couper les rappels », dismiss the confirm | nothing changes, still « oui » | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px | console fiche messaging section + the sheet | no horizontal scroll in `main`; the switch button fully visible | browser | 320 |
| C2 | 320 px and 730 tall | web `/rappels` strip and `/settings` card (included and not) | no horizontal scroll; text wraps | browser | 320, 1536×730 |

## Tier D — regression sweep (blast-radius rows 30–39)

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #31, #36 | console portfolio | « Rappels (mois) » shows « Non inclus » for a cabinet without the option and « x / y » for Ibn Khaldoun once on | browser | 1440 |
| D2 | #31 | console « presque épuisé » filter | the filtered list loads (no error banner) | browser | 1440 |
| D3 | #30, #37 | web `/rappels` counters + log | still render | browser | 1440 |
| D4 | #39 | verify-schema after the walk | `monthly-allowance-matches-ledger` and `carried-in-matches-chain` green | cli | — |

## Not covered, and why

| Area | Why not |
|------|---------|
| a real SMS leaving | the Tunisie SMS request shape is still provisional; no gateway |
| roll-over across a real month end | cannot wait a month: the chain is unit-tested (`RemindersPromiseTests`, `carried-in-matches-chain`); A9 arranges the figure by SQL to check the display only |
| self-signup opening at 0 | unit-covered (`LocalClinicProvisioningTests`); signup needs e-mail |
