# QA run 3 — Rappels : ce qui a été promis (re-run after cycle-2 fixes)

**Date:** 2026-11-30
**Plan:** `plan.md` + « Run 2 additions » · driver `walk.mjs` (same file; rows added: E13 ×2, E18 ×1) · shots `shots/`
**Code under test:** `feature/sms-rappels` ff8d9dea + the cycle-2 fixes (uncommitted at the time of the run): the
re-sync of booked visits (`ResyncUpcomingForClinicAsync`, skipping visits already reminded), the bell / console
wording, and the run-2 preview fix
**Environment:** isolated — API `:5099` (console site `:5444`) rebuilt and restarted on `clinic_sms_qa`, Tunisie SMS
pointed at the fake gateway `127.0.0.1:5959`; web `:3099` (unchanged); console `:3444` rebuilt and restarted. Shared
stack and `clinic_management` untouched. Peers live: `clinic-management-d2`, `-bf` (shell), `-df` (busy), `-ac`, `-41`,
`anakin-c8` (idle) — none on these ports or this DB.

## Outside the browser

| Check | Result |
|---|---|
| unit suite, unfiltered | 7 731 ✅ (+8: 4 re-sync — upcoming visits, skipped visits, old send times replaced, already-reminded untouched; 3 settings-save; switch on/off/repeat verify the re-sync) |
| console `check:responsive` · `tsc` · `build` | ✅ · ✅ · ✅ |
| web gates | not re-run — no web file changed in cycle 2 |

## Probe fix made during the run (not a source change)

| Symptom | Cause | Fix |
|---|---|---|
| E18 threw on its first wait (switch never found) | the walk's start-up init script **overwrote** the « Séance terminée » snooze map on every page load with the setup-time list, wiping what `resnooze()` had written — so reviews falling due mid-walk raised the popup again (same row failed the same way in run 2) | the init script now **merges**; E18 also screenshots + logs the screen if the switch never comes. E18 re-driven alone (a one-off scratch script with the same assertions): 4/4 ✅ |

## Scenarios

96 checks ✅ · 1 ⏭ · 1 ❌ (E18, probe — re-driven green). Rows the fixes reach:

| ID | Outcome | Evidence |
|----|---------|----------|
| G1 | ✅ | « 2 visit(s) booked while off now have their SMS » — was ❌ in run 2 (F1) |
| E13 | ✅ | new: a visit booked before « 12 h avant » goes 1 → 2 SMS rows; the two-send-time visit goes back to 1 when unticked; plus the run-2 checks |
| E18 | ✅ (re-drive) | pause → « Désactivés », no SMS for a new booking; resume → « Activés », **and the visit booked during the pause now has its SMS** (new) |
| E7 | ✅ | dialog: « ses rappels SMS et WhatsApp seront mis en attente … Son agenda et ses dossiers continuent normalement » — `E7-cancel-preview.png` (F2) |
| D1 / D2 | ✅ | legend « Rappels » (was « Rappels WhatsApp ») — `D2-portfolio-near.png` (F4) |
| E1 | ✅ / ⏭ | gate let it through; gateway half unreachable here (egress guard, by design) |
| D4 | ✅ | `monthly-allowance-matches-ledger`, `carried-in-matches-chain` green |
| all other run-1 / run-2 rows | ✅ | unchanged |

F3 (bell wording) is unit-held: `MessagingAllowanceWarningTests` asserts « SMS et WhatsApp » and refuses « SMS ne sont
pas concernés ».

**Widths looked at:** 1440×900 (console dialog, portfolio); E15 rows at 390×844, 820×1180, 1180×820; E19 / C1 at 320.

## Findings

None.

## Observations (off-plan)

| # | What | Note |
|---|---|---|
| O1 | console « 1 Issue » | React dev `eval` warning under the console CSP — dev only, pre-existing |
| O2 | switch entries read « · offert » | carried from run 2 |
| O3 | a real send cannot be exercised on this machine | the egress guard refusing 127.0.0.1, by design |

**Status: GREEN**
