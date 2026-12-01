# QA plan — the PC de secours after « Désactiver le second facteur »

**Question:** the PC de secours keeps its own copy of every account (`ClinicRelayScope.Added[User]`, the TOTP secret
re-sealed for the PC's key, the recovery codes too). Once someone turns the code off on the cloud, does the PC stop
asking for it — online, during a cut, and after a cut?

## Environment (throwaway, containers only)

`e2e/relay-roundtrip/run.sh` with `RT_PREFIX=rso RT_STOP_AFTER=paired RT_KEEP=1`: the API image built from this
branch (`clinic-api-relay-siwa`), a cloud (`HostedMultiTenant`) and a PC (`ClinicRelay`) each with its own Postgres,
MinIO beside the cloud, the PC paired and caught up. The cut is `docker network disconnect rso-cabinet rso-cloud`,
exactly as the harness does it. Driven over HTTP from the harness's driver container (`optout-relay.mjs`),
orchestrated by `optout-relay.sh`. Removed afterwards (containers, networks, volumes, image, build cache).

Why HTTP and not a browser: the PC is only reachable inside Docker's networks (the harness records that Docker Desktop
cannot publish a port of a two-network container), and what is under test is the **server's** decision on the PC — the
sign-in screen asks a code if and only if the API answers `totp_required`, which the browser pass already covered.

## Scenarios

| ID | Setup | Action | Expected | Layer |
|---|---|---|---|---|
| R1 | paired, admin without code | turn the code on (cloud) | the PC's copy: enrolled, sealed secret, 8 codes | api + sql (pc) |
| R2 | R1 | sign in on the PC | code asked; the authenticator's code opens the session (the re-sealed secret works) | api |
| R3 | R2 | « Désactiver » on the cloud | 200, session kept; cloud row cleared, TokenVersion unchanged; **the PC's copy cleared** | api + sql (both) |
| R4 | R3 | sign in on the PC; a step-up there | no code asked; step-up confirmed with the password | api |
| R5 | R4 | cut the network; sign in on the PC; « Travailler sur le PC de secours »; sign in + step-up again | no code at any point | api |
| R6 | R5 | « Désactiver » on the PC itself; network back | 423 « Possible uniquement quand internet est revenu au cabinet. »; the cut returns to the cloud | api + harness |
| R7 | R6 | turn the code on again (cloud) | the PC gets the NEW factor; sign-in there asks the code and the new code works | api + sql |
| R8 | R7 | cut, then « Désactiver » on the cloud (from a phone, say) | cloud 200; the PC still asks the code (it cannot know yet — expected) and the code still works; network back → the PC drops the factor and asks no code | api + sql |

## The PC switched off (added 2026-11-30, `optout-relay-off.sh`)

Run first, on a stack whose cloud and PC start on the build **before** this branch (main `343189b5`, built with another
`SOURCE_REVISION` so the cloud tells the PC to update); it ends with both on this branch, and R1–R8 then run again on
the same stack. A « deploy » is the cloud's container replaced on the same database and key ring; the PC's « update »
is its container replaced on the same disk and database — what its installer does.

| ID | Setup | Action | Expected | Layer |
|---|---|---|---|---|
| U1 | old cloud + old PC paired, the admin enrolled (forced, as in production today) | PC switched off; the cloud moves to this branch; « Désactiver » on the cloud | cloud 200, factor cleared | api + sql |
| U2 | U1 | PC switched back on, still the OLD build, internet up | told to update; its copy **waits** (still holds the factor); sign-in asks the code and the code works — never « enrolment required » | api + sql + PC state |
| U3 | U2 | the PC's update lands | it catches up, drops the factor, asks no code | api + sql |
| P1 | code on, the PC holds it | PC off; « Désactiver » on the cloud; PC back on with internet | it catches up on what happened while off; no code | api + sql |
| P2 | code on, the PC holds it | PC off; « Désactiver » on the cloud; internet cut; PC back on | its copy is stale: it asks the code and the code works; a recovery code waits for the take-over (423) | api + sql |
| P3 | P2 | wait for « Travailler sur le PC de secours » | **not offered** — deliberate: a PC switched off stands down (AC-6.1 / D14) and cannot know what the cloud recorded while it was off. *(Run 1 expected a take-over here; the stale-copy take-over moved to R9.)* | api |
| P4 | P3 | internet back | the PC learns the opt-out and drops the factor; the cloud stays off; PC + cloud ask no code | api + sql |

| R9 | R8, PC on and « Prêt » | code on; cut; « Désactiver » on the cloud; the PC takes over with its stale copy | the code **and** a recovery code open a session on the PC; internet back → the cut returns and the **cloud stays off** (no secret, no recovery code brought back — `User` and `UserRecoveryCode` are handed back); the PC drops the factor; no code anywhere | api + sql |
