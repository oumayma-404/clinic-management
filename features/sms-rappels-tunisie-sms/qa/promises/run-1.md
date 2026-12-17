# QA run 1 — Rappels : ce qui a été promis

**Date:** 2026-11-30
**Plan:** `plan.md` (23 scenarios, tiers A–D) · driver `walk.mjs` · shots `shots/`
**Code under test:** `feature/sms-rappels` 5368a5a3 + 7d072056 (API built from the worktree, web + console `next dev` on the worktree)
**Environment:** isolated stack — API `http://localhost:5099` (console site `:5444`) on the DB copy `clinic_sms_qa`
(migrated to `20261130093306`), throwaway bucket `clinic-sms-qa`, Tunisie SMS pointed at a dead URL; web `:3099`;
console `:3444`. ⚠️ The plan said :5098/:3098 — the worktree's `.env.local` already pointed at :5099/:3099 and both
were free, so those were used. Shared stack (`:5000`/`:3000`) untouched; shared `clinic_management` untouched.
Peers live: `clinic-management-d2` (busy), `-ac`, `-bf`, `-41`, `anakin-cc` (idle) — none on these ports or this DB.
Accounts: web `salma.benyoussef@…` (admin, Ibn Khaldoun); console `qa.sms@editeur.tn`, created on the copy for this walk.

## Probe fixes made during the run (not source changes)

| Symptom | Probe cause | Fix |
|---|---|---|
| every row red, console « J'ai noté » timed out | enrolment reply slower than a fixed 2,5 s wait on a cold dev compile; the web sign-in sat behind it in the same step | sign-ins split in two steps; waits on states, not timers |
| `mkdir EPERM … Oumayma%20Benkhalifa` | URL-encoded path | `fileURLToPath` |
| A6 « send time » red | `+00` is not an ISO offset for `Date` | parse `+00` as `+00:00` |
| B2 « Activés » after « Couper » | `goto` to the same `/settings#…` URL is a hash-only navigation — no reload. The API answered `remindersIncluded:false` (checked directly) | `gotoFresh` via `about:blank` |
| A8 click timeout | « Séance terminée » queue covering the page + `.first()` picked « La veille » (already ticked) | snooze `clinic:pvr-snooze`; target « 12 h avant » exactly |
| D3 counters « missing » | counter labels are CSS-uppercased; `innerText` returns « ENVOYÉS » | case-insensitive match |

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | « Rappels inclus : non », note, « Activer les rappels » — `A1-fiche-off.png` |
| A2 | ✅ | « Forfait mensuel » 200, entry « Rappels inclus : 200 messages par mois. » |
| A3 | ✅ | `RemindersIncluded = t`; entry `200|2026-11`; journal action 11 present |
| A4 | ✅ | « Ajouter chaque mois » checked by default; label « Rappels à ajouter chaque mois » — `A4-sheet.png` |
| A5 | ✅ | « Forfait mensuel » 400; note « Ajout de 200 par mois (200 → 400). » |
| A6 | ✅ | one SMS row at `2026-12-02 09:00+00` for an appointment `2026-12-03 09:00Z` (24 h before) |
| A7 | ✅ | badge « Activés », switch on with `SmsEnabled` null — `A7-settings-included-1440.png` |
| A8 | ✅ | « 2 envois : chaque rendez-vous compte pour 2 messages. » — `A8-two-sends-1440.png` |
| A9 | ✅ | « 540 restants sur 540 », « dont 140 reportés », « nouveau forfait le 01/12/2026 », roll-over sentence — `A9-rappels-strip-1440.png` (carry arranged by SQL, display only) |
| A10 | ✅ | history « 540 (dont 140 reportés) » |
| B1 | ✅ | after confirm: « non », note back, « Forfait mensuel » 0 |
| B2 | ✅ | badge « Non inclus », link « Abonnement », no switch — `B2-settings-not-included-1440.png` |
| B3 | ✅ | « Les rappels ne sont pas inclus dans votre abonnement », no « restants sur » — `B3-rappels-not-included-1440.png` |
| B4 | ✅ | booking while off → no SMS row (also before the first « Activer », B4a) |
| B5 | ✅ | re-enabled at 400, not the default 200 |
| B6 | ✅ | `messaging-grant --add 50` → `450|2026-11|Ajout de 50 par mois (400 → 450).`, month row refolded to 450 |
| B7 | ✅ | dismissed confirm → still « oui » |
| C1 | ✅ | console fiche + sheet at 320: no overflow, button inside — `C1-console-fiche-320.png`, `C1-console-sheet-320.png` |
| C2 | ✅ | `/rappels` and `/settings` at 320×740 and 1536×730, included and not: no overflow — `C2a-*`, `C2b-*`, `C2c-*` |
| D1 | ✅ | portfolio: « Non inclus » before, Ibn Khaldoun's figures after — `D1a-portfolio-before.png`, `D1-portfolio-after.png` |
| D2 | ✅ | `?messaging=near` loads, no error |
| D3 | ✅ | counters and log render on `/rappels` |
| D4 | ✅ | verify-schema after the walk: `monthly-allowance-matches-ledger` ok (24 rows), `carried-in-matches-chain` ok (7 rows) |

**Widths looked at:** 320×740, 1440×900, 1536×730 (web); 320×740, 1440×900 (console). Screenshots opened:
`A2`, `A4`, `A7`, `A9`, `B2`, `C1-fiche-320`, `C2a-320`.

## Findings

None.

## Observations (off-plan)

| # | What | Note |
|---|---|---|
| O1 | console dev overlay « 1 Issue » | React's dev-only `eval` warning under the console's CSP — on every console page, `/login` included. Pre-existing, dev only |
| O2 | the switch's ledger entries read « · offert » in « Historique des allocations » | the history prints « offert » for any entry with no amount — the system-provisioned entry already reads the same way. Wording only |
| O3 | sheet description starts with « · » | this DB's cabinet has an empty name (settings show the placeholder) — data, not code |

**Status: GREEN**
