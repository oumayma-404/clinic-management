# QA plan — console « Utilisation » (console-usage-live)

**Surface:** console page `/utilisation` + `GET /api/platform/usage?day=` (console listener), nav link on `/cabinets`.
**Stack:** isolated — API from the worktree build on its own ports, on a **copy** of the dev database
(`clinic_usage_qa`) with a throwaway MinIO bucket; console `next start` from the worktree build; own Chrome
(playwright-core). The shared stack, the shared DB and prod are not touched.
**Data:** D = the busiest Tunisian day of the copy's last 30 days (picked by SQL before the run).
**Account:** a console account created on the copy with `platform-account create`, TOTP enrolled during the run.

| ID | Tier | Layer | Scenario | Observable expected result |
|---|---|---|---|---|
| A1 | A | api | `GET /api/platform/usage?day=D` with a console token | 200; `day` = D; `cabinets`, `week`, `lastDays` (8 rows), `totals` present |
| A2 | A | sql+api | Per-cabinet actions for D | each cabinet's `actions` = SQL count of D's audit rows (Tunis day) whose actor is not `job|`/`console|`/`restore|` and whose type is not automatic / legacy history |
| A3 | A | sql+api | Last 8 days across Tunis midnight | `lastDays[i].actions` = the same SQL rule grouped by `(OccurredAt + 1 h)::date` for all 8 days |
| A4 | A | api | AC-1 freshness: record one patient through the clinic API (copy DB, `qa.secretary`), read usage for today again | that cabinet's `actions` today goes up by ≥ 1; `computedAt` moves |
| A5 | A | browser | `/utilisation?jour=D` at 1440 | « Utilisation » heading; day label for D; 6 figure tiles; hour strip rows; ≥ 1 cabinet card with a staff name, a role and « Application … » or « Navigateur »; week, salle d'attente and totals tables; no `undefined` / `NaN` / `null` in the text |
| A6 | A | browser | `/cabinets` → click « Utilisation » | lands on `/utilisation`; the link carries `aria-current="page"` |
| A7 | A | browser | « ‹ Jour précédent », then the date field + « Afficher » | URL `jour=D-1` and the day label changes; picking D again shows D |
| B1 | B | api+browser | `?jour=2099-01-01` | API 400 `usage_day_in_future`; page « Jour impossible à afficher » + « Voir aujourd'hui » |
| B2 | B | api+browser | `?jour=abc` | API 400 `usage_day_invalid`; page shows the refusal sentence, never zeros |
| B3 | B | api | no token | 401 |
| B4 | B | browser | a day with no activity (2025-01-01) | « Aucune action enregistrée ce jour-là. », « Aucun cabinet n'a rien enregistré ce jour-là. », every cabinet under « Pas ouverts » |
| B5 | B | browser | today vs a past day | today: no « Jour suivant », no « Aujourd'hui »; past day: both present |
| C1 | C | browser | 320 px on D | no horizontal page scroll; staff shown as cards (table hidden); hour strip scrolls inside its own box; nav wraps; date field ≥ 16 px |
| C2 | C | browser | 390 / 820 / 1180 / 1536×730 screenshots on D | read each PNG: nothing cut, tables at ≥ 768 px, cards below |
| C3 | C | browser | AC-4 no money: page text on D | no « DT », « encaiss », « paiement », « montant » except the footer's « aucun montant » |
| D1 | D | unit | #1 read-shape names | `PlatformReadShapeTests` green in the unfiltered suite (both directions) |
| D2 | D | api | #5 public port | `GET <public port>/api/platform/usage` → 404 |
| D3 | D | browser | #8 `/cabinets` header at 320 px | « Utilisation » visible; every nav link inside the viewport; no horizontal scroll |
| D4 | D | browser | #2 portfolio unaffected | `/cabinets` still lists cabinets (≥ 1 row/card) |
