#!/usr/bin/env bash
# PC de secours × « Désactiver le second facteur » (optout-relay-plan.md, R1–R8). Needs a harness stack whose cloud
# and PC both run this branch, left up by:
#   RT_PREFIX=rso RT_IMAGE=clinic-api-relay-siwa RT_STOP_AFTER=paired RT_KEEP=1 bash e2e/relay-roundtrip/run.sh
# (or by optout-relay-off.sh, which ends with both on this branch). RT_OUT = the folder holding that run's
# bootstrap.txt when it is not this tree's. Collects every result and keeps going; mutates only the throwaway stack.
P=${RT_PREFIX:-rso}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
OUT=${RT_OUT:-$ROOT/e2e/relay-roundtrip/.out-$P}
source "$HERE/optout-relay-lib.sh"
copy_driver_script
docker exec $P-driver rm -f /tmp/optout-state.json

echo "account: $CLINIC_EMAIL"
# start from a joined cabinet, the PC in standby and caught up — whatever an earlier run left
cloud_joined || net_back
wait_until 120 pc_not_holding && wait_until 180 caught_up || { echo "the stack is not in standby + caught up; stopping"; exit 1; }
echo "start: cloud $(user_row cloud) · pc $(user_row pc)"

# ── R1 · R2 — turn the code on (cloud); the PC learns it and asks it ─────────────────────────────────────────────
api R1 enrol
if wait_until 180 caught_up && wait_until 60 pc_row_is "true|true|8"; then
  ok R1 "the PC's copy holds the factor (enrolled, sealed secret, 8 codes): $(user_row pc)"
else
  bad R1 "the PC never received the factor" "pc=$(user_row pc) cloud=$(user_row cloud)"
fi
api R2 login pc code

# ── R3 · R4 — opt out on the cloud; the PC learns it; the PC asks no code ────────────────────────────────────────
TV_BEFORE=$(user_row cloud | cut -d'|' -f4)
api R3 disable cloud 200
CLOUD=$(user_row cloud)
[ "$(echo "$CLOUD" | cut -d'|' -f1-3)" = "false|false|0" ] && [ "$(echo "$CLOUD" | cut -d'|' -f4)" = "$TV_BEFORE" ] \
  && ok R3 "cloud: factor cleared, TokenVersion unchanged ($CLOUD)" || bad R3 "cloud row after the opt-out" "$CLOUD (TokenVersion was $TV_BEFORE)"
if wait_until 180 caught_up && wait_until 60 pc_row_is "false|false|0"; then
  ok R3 "the PC's copy dropped the factor: $(user_row pc)"
else
  bad R3 "the PC still holds the factor after the opt-out" "pc=$(user_row pc)"
fi
api R4 login pc nocode
api R4 stepup pc

# ── R5 · R6 — internet cut, the PC takes over: still no code; « Désactiver » there is online-only ────────────────
RETURNED_BEFORE=$(returned_at)
net_cut
api R5 login pc nocode
if drive offered 120 >/dev/null 2>&1 && drive take-over >/dev/null 2>&1 && pc_holding; then   # both anonymous
  ok R5 "the PC took over the cabinet's saves (« Travailler sur le PC de secours »)"
  api R5 login pc nocode
  api R5 stepup pc
  api R6 disable pc 423
else
  skip R5 "the PC did not offer / accept the take-over in 120 s — PC-holding checks not run"
fi
net_back
if pc_holding; then
  wait_until 480 returned_since "$RETURNED_BEFORE" && wait_until 120 pc_not_holding && ok R6 "the network is back and the cut returned to the cloud" \
    || bad R6 "the cut did not return to the cloud within 10 min" "lease=$(lease | tr -d '\n' | cut -c1-160)"
fi
wait_until 180 caught_up || bad R6 "the PC did not catch up after the return"

# ── R7 — turn it back on (cloud): the PC asks the code again, and the new secret works there ─────────────────────
api R7 enrol
if wait_until 180 caught_up && wait_until 60 pc_row_is "true|true|8"; then
  ok R7 "the PC's copy holds the NEW factor: $(user_row pc)"
else
  bad R7 "the PC did not receive the re-enrolment" "pc=$(user_row pc)"
fi
api R7 login pc code

# ── R8 — opt out on the cloud DURING a cut (no take-over): the PC cannot know until the network is back ──────────
net_cut
api R8 disable cloud 200
api R8 login pc code     # expected: the PC's copy is stale, and the authenticator's code still works there
net_back
if wait_until 180 caught_up && wait_until 60 pc_row_is "false|false|0"; then
  ok R8 "network back: the PC dropped the factor: $(user_row pc)"
else
  bad R8 "the PC kept the factor after the network came back" "pc=$(user_row pc)"
fi
api R8 login pc nocode
api R8 login cloud nocode

# ── R9 — opt out on the cloud DURING a cut, then the PC takes over with its stale copy: the code and a recovery code
#        work there, and the return must NOT bring the factor back to the cloud (User + UserRecoveryCode are handed back)
api R9 enrol
wait_until 180 caught_up && wait_until 60 pc_row_is "true|true|8" \
  && ok R9 "the PC holds the factor" || bad R9 "the PC never received the factor" "pc=$(user_row pc)"
T=$(date -u +%s)
wait_until 120 pc_armed_after "$T" || bad R9 "the PC never said « Prêt » before the cut" "$(lease | tr -d '\r\n' | cut -c1-120)"
RETURNED_BEFORE=$(returned_at)
net_cut
api R9 disable cloud 200
if drive offered 120 >/dev/null 2>&1 && drive take-over >/dev/null 2>&1 && pc_holding; then
  ok R9 "the PC took over with its stale copy ($(user_row pc))"
  api R9 login pc code
  api R9 recovery pc 200
else
  skip R9 "the PC did not offer / accept the take-over in 120 s — stale-copy session checks not run"
fi
net_back
if pc_holding; then
  wait_until 480 returned_since "$RETURNED_BEFORE" && wait_until 120 pc_not_holding && ok R9 "the cut returned to the cloud" \
    || bad R9 "the cut did not return to the cloud within 10 min" "lease=$(lease | tr -d '\r\n' | cut -c1-160)"
fi
wait_until 240 caught_up || bad R9 "the PC did not catch up after the return"
[ "$(row3 cloud)" = "false|false|0" ] \
  && ok R9 "cloud: still off after the return — no secret, no recovery code brought back by the PC ($(user_row cloud))" \
  || bad R9 "the return brought the factor back to the cloud" "cloud=$(user_row cloud)"
if wait_until 60 pc_row_is "false|false|0"; then ok R9 "the PC dropped the factor: $(user_row pc)"; else bad R9 "the PC kept the factor" "pc=$(user_row pc)"; fi
api R9 login pc nocode
api R9 login cloud nocode

summary
