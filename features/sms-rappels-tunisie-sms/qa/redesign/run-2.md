# QA run 2 — after the three layout fixes

**Date:** 2026-12-01 · same plan, same `walk.mjs`, same stack.

## Fixes applied (cycle 1)

| Finding | Verdict | Fix | Files |
|---|---|---|---|
| 820: « échecs » alone on a second line | confirmed | chips scroll sideways until `lg:`; period left-aligned below `lg:` | `reminder-status-chips.tsx`, `rappels-screen.tsx` |
| phone: « au » dangling | confirmed | date pair = one row of two equal tracks; `px-2` below `sm:` so the year fits at 320 | `rappels-screen.tsx` |
| secretary: lone « Activés » | confirmed | « Un SMS part avant chaque rendez-vous. » where the send time cannot be read | `reminder-band.tsx` |

| Gate | Result |
|---|---|
| `check:responsive` · `tsc` | ✅ 93/93 · ✅ |
| walk | **60 ✅ · 0 ❌ · 0 ⏭** |
| eye pass | 320 (dates 133 px, no clip, no overflow) · 390 (168 px) · 820 (chips one scrolling row) · secretary 1440 (status line present) |

**Status: GREEN**
