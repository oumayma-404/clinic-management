# Run 2 — the PC de secours switched off, the update window, and a take-over on a stale copy (plan: optout-relay-plan.md)

**Why a run 2:** the owner asked « what if the PC de secours is off? ». Run 1 never switched the PC off, never crossed a
deploy, and never took over with a copy that still held the factor. Main (`343189b5`, PR #132's relay fixes) had also
been merged in since run 1 (`f82d61f1`), so R1–R8 run again on the merged build.

**Builds:** `clinic-api-relay-old` = main `343189b5` (before this branch, `SOURCE_REVISION=before-pr131`) ·
`clinic-api-relay-siwa` = this branch at `f82d61f1` (`SOURCE_REVISION=pr131`). Different revisions, so the cloud tells
an old PC to update.
**Stack:** main's own harness (`RT_PREFIX=rsu RT_STOP_AFTER=paired`) on the old image — the admin enrolled at
bootstrap, as in production today. `optout-relay-off.sh` (U, P) then `optout-relay.sh` (R1–R9) on the same stack.
A « deploy » = the cloud's container replaced on the same database and key ring; the PC's « update » = its container
replaced on the same disk and database (what its installer does). Removed afterwards.

## Drives

- Drive 1: 36 ✅ · 0 ❌ · 1 ⏭ (P3) + R1–R8 29 ✅.
- Drive 2: 35 ✅ · 1 ❌ (U1) · 1 ⏭ (P3) + R1–R8 29 ✅. Both were the probe:
  - **U1** — the right code refused `invalid_credentials`: the harness's last setup step had signed in on the PC
    with the same 30 s window, and a replay is refused exactly like a wrong code (`LoginCommand`, RFC 6238 § 5.2).
    Fixed: `seed` skips the current window.
  - **P3** — no take-over offered after the PC was switched back on during the cut. **Deliberate**: a PC stopped
    properly stands down first (`RelayFeedJob.StopAsync`, AC-6.1 / D14), its lease then reads `lastAckArmed: false`,
    and the take-over is offered only on an armed last answer (`RelayLease`, line ~857) — it cannot know what the
    cloud recorded while it was off. P3's expectation corrected to « not offered »; the stale-copy take-over it was
    meant to exercise moved to **R9** (PC on and « Prêt », cut, opt-out on the cloud, take-over).
- Drive 3 (fresh old stack, whole plan): **79 ✅ · 0 ❌ · 0 ⏭**.

## Scenarios (drive 3)

| ID | Result | Evidence |
|---|---|---|
| U1 | ✅ | old build: factor on both sides (`true\|true\|8`); PC asks the code, it works; PC off; cloud moved to this branch; « Désactiver » → 200, cloud `false\|false\|0` |
| U2 | ✅ | old PC back on with internet: told to update; **its copy waits** — still `true\|true\|8` after 45 s; asks the code (`totp_required`, never « enrolment required ») and the code works |
| U3 | ✅ | the update lands: the PC catches up, `false\|false\|0`, no code asked |
| P1 | ✅ | PC « Prêt » then off; opt-out on the cloud; PC back on with internet → catches up, `false\|false\|0`, no code |
| P2 | ✅ | PC off; opt-out; cut; PC back on: stale `true\|true\|8` (expected), asks the code and the code works; a recovery code → 423 in standby |
| P3 | ✅ | take-over **not** offered after a restart during a cut (`lastAckArmed: false`) — as designed |
| P4 | ✅ | internet back: the PC drops the factor; cloud still `false\|false\|0`; no code on either side |
| R1–R8 | ✅ | all 29 checks as in run 1, now on the merged build |
| R9 | ✅ | PC « Prêt »; cut; opt-out on the cloud; take-over with the stale copy (`true\|true\|8`): the code **and** a recovery code open a session on the PC; internet back → the cut returns, **cloud still `false\|false\|0`** (nothing brought back by the PC), PC `false\|false\|0`, no code anywhere |

## Findings

None.

## Correction to run 1

Run 1's note said of R8 « the code keeps working meanwhile, so nobody is locked out ». Too strong: it holds only while
the person still has the authenticator entry. Someone who turns the code off **and** deletes the entry, while the PC's
copy is stale (switched off, or a cut), cannot sign in **as themselves** on the PC until internet returns — unless the
PC has taken over and they kept a recovery code (R9: accepted). The cabinet still works: staff without a code sign in,
and « Travailler sur le PC de secours » needs no account.

## Observation (off-plan, not this branch)

A PC de secours **switched off and switched back on during a cut** never offers « Travailler sur le PC de secours »
(P3). Deliberate in `RelayFeedJob.StopAsync` (stand-down, AC-6.1 / D14), but it means a cabinet whose PC was off when
the internet dropped cannot work on it until the internet returns. Worth knowing; not changed.

**Status: GREEN (79/79)**
