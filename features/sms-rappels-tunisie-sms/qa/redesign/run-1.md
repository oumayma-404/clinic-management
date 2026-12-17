# QA run 1 — « Rappels », option A

**Date:** 2026-12-01 · plan `plan.md`, driver `walk.mjs` (one launch per drive).
**Environment:** API :5099 on `clinic_sms_qa` (copy of `clinic_management`, migrated to the branch), SMS to a dead
port, bucket `clinic-sms-qa`; `next dev` :3099; headless Chrome. Peers: `role-gestionnaire` owns the shared docker
tier; nothing of theirs was touched. Arrangement (SQL, copy only): 26 appointments via the API, 26 reminder rows
(10 sent · 12 pending · 3 failed · 1 held), a December forfait row, the vendor switch.

| Gate | Result |
|---|---|
| `check:responsive` · `tsc` · `build` | ✅ 93/93 · ✅ · ✅ |
| `dotnet test` (unfiltered) | ✅ 7 742 passed, 0 failed, 6 skipped |

## Drives

| Drive | Result | Triage |
|---|---|---|
| 1 | 4 ❌ | all probe / environment — see below |
| 1b (probe fixes) | 2 ❌ | leftover state from drive 1's crash (SMS left off) |
| 1c (arrangement resets the copy first) | **60 ✅ · 0 ❌ · 0 ⏭** | — |

| Finding | Verdict | Cause |
|---|---|---|
| « 1 bloqué » lists no rows, « 3 échecs » lists 4 | environment | the dispatcher expired the held row mid-walk (« Rendez-vous déjà passé »). A2 now compares a chip with the list from the SAME read |
| « Continuer la saisie » keeps the text | probe | typed text landed at the caret start; the check now looks for the word anywhere |
| D2 threw | probe | `getByLabel('Du')` also matched « Ré**du**ire la barre latérale »; now `exact` |

## Eye pass (screenshots in `shots/`)

| Width | Seen | Finding |
|---|---|---|
| 1440 · 1280 · 1180 | band 3 cells, chips + period one row, 5-column table | — |
| 1536 × 730 | sheet footer at 714 px | — |
| 820 | band stacked, cards | chips wrapped, « 4 échecs » alone on a line (minor) |
| 390 · 320 | band stacked, « Modifier » in the band, cards | date pair wrapped with « au » dangling (minor) |
| secretary 1440 | status + forfait | « Activés » alone, empty space under it (minor) |

**Status: RED (3 minor, layout)** → fixed, see `run-2.md`.
