# Run 1 — the PC de secours after « Désactiver le second facteur » (plan: optout-relay-plan.md)

**Build:** API image `clinic-api-relay-siwa` built from worktree `siwa-test` @ `09b36055` (opt-out asks no code).
**Stack:** `e2e/relay-roundtrip/run.sh` with `RT_PREFIX=rso RT_STOP_AFTER=paired RT_KEEP=1` — cloud
(`HostedMultiTenant`) + PC (`ClinicRelay`), each with its own Postgres, paired and caught up. Account
`rt.admin@cabinet-roundtrip.tn` (the harness's admin). Removed afterwards.
**Driver:** `optout-relay.sh` (cut, SQL, waits) + `optout-relay.mjs` (HTTP, inside `rso-driver`).

## Drives

- Drive 1: 2 ✅ · 5 ❌ — all probe. `docker cp` was handed a `/c/…` path (MSYS conversion off), so the driver
  never got the script and every crash was swallowed; and a helper named `cut` shadowed coreutils, so each
  `user_row | cut` cut the network instead. Fixed: `pwd -W`, `net_cut` / `net_back`, a crash with no OK/FAIL line
  now counts as ❌, a start guard (cabinet joined, PC in standby, caught up), and R6 waits for a **new** return
  rather than reading the one left by drive 1.
- Drive 2 (same plan, probe fixes only): **29 ✅ · 0 ❌ · 0 ⏭**.

## Scenarios

| ID | Result | Evidence |
|---|---|---|
| R1 | ✅ | code turned on (cloud); the PC's copy `true\|true\|8` (enrolled, sealed secret, 8 codes) |
| R2 | ✅ | PC sign-in → `totp_required`; the authenticator's code opens the session (the re-sealed secret works on the PC) |
| R3 | ✅ | cloud « Désactiver » → 200, same session still works; cloud `false\|false\|0`, TokenVersion 2 → 2; **PC copy `false\|false\|0`** |
| R4 | ✅ | PC: e-mail + password → session, no code; step-up (export) with the password alone |
| R5 | ✅ | network cut: PC sign-in, no code; « Travailler sur le PC de secours » taken; sign-in + step-up again, no code |
| R6 | ✅ | « Désactiver » on the PC while it holds → 423 « Possible uniquement quand internet est revenu au cabinet. »; network back → the cut returned to the cloud |
| R7 | ✅ | code turned on again; the PC gets the new factor (`true\|true\|8`), asks the code, and the **new** code works |
| R8 | ✅ | cut, then « Désactiver » on the cloud → 200; the PC still asks the code (cannot know yet) and the code works; network back → PC copy `false\|false\|0`, PC and cloud sign in with no code |

## Findings

None.

## Note (not a finding)

- Turning the code **on** bumps TokenVersion (1 → 2, 2 → 3): other devices are signed out at enrolment. That is
  the existing enrolment rule, unchanged by this branch; turning it **off** never bumps it (R3, R8).
- R8 is the one window where the PC still asks a code after the opt-out: an opt-out made on the cloud **during** a
  cut reaches the PC only when the network is back. The code keeps working meanwhile, so nobody is locked out.

**Status: GREEN (29/29)**
