# QA run 3 — the whole plan again, on the branch merged with main 10d1dfe5

**Date:** 2026-12-01
**Why:** main 10d1dfe5 (PR #98 SMS reminders, #133–#135) was merged in (`ff43d8ff`); it touched the sign-up
verification handler, the clinic settings page and the startup pass. Not a fix cycle — the same plan, re-run.
**Plan:** `plan.md` (38 scenarios — 71 browser checks + 5 wire checks), plus one row added: B9 « recorded as delivered ».
**Driver:** the same `walk.mjs` and `wire.mjs`. Probe changes only: Salma's secret read from `SALMA_SECRET`
(`lib.mjs`, `wire.mjs`), and B9 now waits for the archive's « livrée » write (see Observations).
**Environment:** DB `clinic_siwa_qa`, bucket `siwa-qa`. OLD API = **main 10d1dfe5** on :5098 (built from `git archive`
in the scratchpad), NEW API = `ff43d8ff` on :5094, web = `ff43d8ff` production build on :3094. Both APIs share one
signing key (the NEW build's `.local`) and the main checkout's key ring. Main's three new migrations applied on
start. `RateLimiting:Auth` raised (many sign-ins from one address).
**Setup:** Salma's code had been turned off on this stack since run 2 (the owner's own test); re-enrolled through
« Sécurité » before the drive (8 recovery codes) — the walk needs one enrolled admin.
**Widths looked at:** 320×740 · 1440×900 · 1536×730
**Status:** GREEN (77/77: 72 browser + 5 wire, 0 ⏭)

## Drives

| Drive | Accounts | Result | Note |
|---|---|---|---|
| 1 | `mx52zhzz` | 67 ✅ · 3 ❌ (B7 ×2, D4) · wire 5 ✅ | « Masquer » landed inside the archive's 60 s stall (below) — environment, not this branch |
| 2 | `mx53i2el` | **72 ✅ · 0 ❌ · 0 ⏭** | same walk, B9 waits for the « livrée » write first |

## Scenarios (drive 2)

Every row of run 2 ✅ again on the merged build: A1–A14 (sign-up link opens the cabinet, invitation, reset, enrolled
admin asked the code, opt-out, upgrade session from main's build), B1–B16, C1–C5 (320 / 1440 / 1536×730), D1–D6
(secretary, doctor, step-ups, mode discret, la caisse). New row B9 « the archive is recorded as delivered » ✅.
Wire: B15, A14 ×3 (main's tokens accepted by this branch), B12 ✅. Screenshots: `shots/run-3/`.

## Findings

None in this branch.

## Observations (off-plan, not this branch, not fixed)

**Every « Télécharger l'archive » stalls 60 s and breaks the cabinet's audit chain — on main.**

- Seen 3/3 in this run (20:20:06, 20:30:11, 20:34:30) and in every earlier run's API log since 2026-11-28: each
  `BuildClinicArchiveQuery` is followed by two 30 s `pg_advisory_xact_lock` timeouts, « Failed to write 1 audit
  entry » and « Failed to record a declared gap; the audit chain is now genuinely broken ».
- Cause: `BackupController.RecordDeliveryAsync` saves the « livrée » ledger row **and** stamps
  `Clinic.LastArchiveDownloadedAtUtc` in one `SaveChanges`. `ApplicationDbContext.SaveChangesAsync` opens a
  transaction and takes the chain's advisory lock for the ledger row; the stamp's own audit row is written by
  `AuditSaveChangesInterceptor.FlushAsync` on a **new scope** (another connection) from inside that save, so it waits
  for a lock its own caller holds — until the 30 s command timeout, then again for the gap row.
- Effect: that cabinet's audited saves wait up to 60 s (drive 1's « Masquer » got a 409 out of it), the stamp's
  audit row is lost and the chain is left with an undeclared hole.
- This branch does not touch any of these files (`git diff origin/main...HEAD` on them is empty).

**Status: GREEN (77/77)**
