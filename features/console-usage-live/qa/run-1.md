# QA run 1 — console « Utilisation »

**Date:** 2026-12-17 · **Branch:** feature/console-usage (worktree) · **Plan:** `plan.md` · **Driver:** `walk.mjs` (one launch per layer)
**Environment:** QA API from the worktree Release build — public :5096, console listener :5446 — on `clinic_usage_qa`
(a copy of the dev DB, migrated to the branch), MinIO bucket `clinic-usage-qa`; console `.next/standalone` on :3096;
headless Chrome (playwright-core). Shared stack: docker UP (owned by a peer, only read for `pg_dump`), api/web/console
down, browser profile unused. Peers live: 5 (none touching these ports or this DB). D = 2026-09-08.

## Scenarios

| ID | Layer | Result | Evidence |
|---|---|---|---|
| A1 | api | ✅ | 200, day 2026-09-08, 1 cabinet, 4 325 actions |
| A2 | sql+api | ✅ | per-cabinet actions = SQL (f64a8a75… = 4 325) |
| A3 | sql+api | ✅ | 8 days = SQL per Tunis day: 236 · 147 · 249 · 144 · 0 · 18 · 96 · 4 325 |
| A4 | api | ✅ | patient created through the clinic API (qa.secretary, copy DB) → today 0 → 1 on the next read, `computedAt` moved (first attempt was a probe bug: the token is at `value.accessToken`) |
| A5 | browser | ✅ | D renders: 6 tiles, hour strip, card with Dr Salma Ben Youssef · Administrateur, week / salle / totals; no undefined/NaN/null |
| A6 | browser | ✅ | /cabinets → « Utilisation » → /utilisation, `aria-current` on it |
| A7 | browser | ✅ | « Jour précédent » → lundi 7 ; date field + « Afficher » → mardi 8 |
| B1 | api+browser | ✅ | 400 `usage_day_in_future` « Ce jour n'est pas encore arrivé. » ; page « Jour impossible à afficher » + « Voir aujourd'hui » |
| B2 | api+browser | ✅ | 400 `usage_day_invalid` « …(AAAA-MM-JJ). » ; no figures |
| B3 | api | ✅ | no token → 401 |
| B4 | browser | ✅ | 2025-01-01: both empty sentences, every cabinet under « Pas ouverts » |
| B5 | browser | ✅ | today: neither link ; past day: both |
| C1 | browser | ✅ | 320 px: doc overflow 0, staff as cards, strip scrolls in its box, date field 16 px |
| C2 | browser | ✅ (see F2, F3) | read: `A5-1440`, `C1-320`, `C2-390x844`, `C2-820x1180`, `D3-cabinets-320` |
| C3 | api+browser | ✅ | no money word in the payload or the page |
| D1 | unit | ✅ | `PlatformReadShapeTests` green in the unfiltered suite (8113/0) |
| D2 | api | ✅ | public port → 404 |
| D3 | browser | ✅ | /cabinets at 320: « Utilisation » present, nothing outside the viewport, no overflow |
| D4 | browser | ✅ | /cabinets lists 8 |

Widths looked at: 320×730, 390×844, 820×1180, 1440×900 (1180×820 and 1536×730 captured).

## Findings

| # | Severity | What | Expected | Observed | Suspected owner |
|---|---|---|---|---|---|
| F1 | minor | A cabinet whose stored name is blank (dev data `f64a8a75…`) has no title anywhere | « Cabinet sans nom » on the card, the hour row, the week and totals rows | card header starts with « Tunis », hour row and table rows unnamed (`A5-1440.png`) | `PlatformUsageReport.cs` — names taken verbatim from `PlatformClinicRow.Name` |
| F2 | minor | Day label capitalises every word | « Mardi 8 septembre 2026 » | « Mardi 8 Septembre 2026 » (`A5-1440.png`) | `console/app/utilisation/page.tsx` — `capitalize` class on the label |
| F3 | minor | On a phone the hour strip opens on empty hours | first column = first hour with activity (spec: « for the hours that have activity ») | starts at 7h; at 320–390 px the bars (10h–18h) are off-screen to the right (`C1-320.png`, `C2-390x844.png`) | `console/components/usage-charts.tsx` — range forced to 7…19 |

## Observations (off-plan)
- The same blank-named cabinet is also nameless on `/cabinets` (pre-existing, not this change).

**Status: RED (3 findings — 3 minor)**

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---|---|---|---|---|
| F1 | confirmed | the builder used `PlatformClinicRow.Name` verbatim in six places | `PlatformUsageReport.cs` (rows normalised once to « Cabinet sans nom »), `PlatformUsageRules.UnnamedClinic` | this builder only; `/cabinets`' own blank name is pre-existing and left alone (observation) |
| F2 | confirmed | a CSS `capitalize` on the label upper-cased every word | `PlatformUsageRules.DayLabel` capitalises the weekday only; class removed in `app/utilisation/page.tsx` | `DayLabel` has one reader |
| F3 | confirmed | the strip's range was forced to 7…19 and its width to 40 rem | `components/usage-charts.tsx` — first…last active hour, width sized to the hours | one component |

**Gates after the last edit:** console tsc ✅ · check:responsive 18/18 ✅ · console build ✅ · API Release build 0 errors ✅ · dotnet test 8113 passed / 0 failed ✅
**Re-run:** run-2.md
