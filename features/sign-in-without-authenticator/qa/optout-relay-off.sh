#!/usr/bin/env bash
# The PC de secours SWITCHED OFF × « Désactiver le second facteur » (optout-relay-plan.md, U1–U3 and P1–P4).
# Needs a harness stack whose cloud and PC both run the build BEFORE this branch, paired — the old tree's own run.sh:
#   RT_PREFIX=rsu RT_IMAGE=clinic-api-relay-old RT_SKIP_BUILD=1 RT_STOP_AFTER=paired RT_KEEP=1 bash <old tree>/e2e/relay-roundtrip/run.sh
# plus this branch's image (RT_NEW_IMAGE, default clinic-api-relay-siwa) built with ANOTHER SOURCE_REVISION, so the
# cloud tells the old PC to update. RT_OUT = that run's .out-rsu folder (its bootstrap.txt holds the admin's secret).
# Ends with the cloud and the PC both on this branch, in standby, caught up — ready for optout-relay.sh.
P=${RT_PREFIX:-rsu}
NEW_IMAGE=${RT_NEW_IMAGE:-clinic-api-relay-siwa}
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${RT_OUT:?RT_OUT = the .out-$P folder of the old tree}
source "$HERE/optout-relay-lib.sh"
copy_driver_script
docker exec $P-driver rm -f /tmp/optout-state.json
[ -n "$CLINIC_TOTP_SECRET" ] || { echo "no CLINIC_TOTP_SECRET in $OUT/bootstrap.txt — not an old-build bootstrap"; exit 1; }
api U1 seed "$CLINIC_TOTP_SECRET"

echo "account: $CLINIC_EMAIL"
cloud_joined || net_back
wait_until 120 pc_not_holding && wait_until 180 caught_up || { echo "the stack is not in standby + caught up; stopping"; exit 1; }
echo "start (old build): cloud $(user_row cloud) · pc $(user_row pc)"

# ── U1 — the day this version goes live, with the PC switched off ─────────────────────────────────────────────────
[ "$(row3 cloud | cut -d'|' -f1-2)" = "true|true" ] && [ "$(row3 pc | cut -d'|' -f1-2)" = "true|true" ] \
  && ok U1 "old build: the admin holds a factor on both sides, as in production today" \
  || bad U1 "old build: the admin should hold a factor on both sides" "cloud=$(user_row cloud) pc=$(user_row pc)"
api U1 login pc code
pc_off
cloud_replace "$NEW_IMAGE" && ok U1 "the PC is off; the cloud now runs this branch (the deploy)" \
  || bad U1 "the cloud did not come back on this branch" "$(docker logs --tail 5 $P-cloud 2>&1 | tr '\n' ' ')"
api U1 disable cloud 200
[ "$(row3 cloud)" = "false|false|0" ] && ok U1 "cloud: factor cleared ($(user_row cloud))" || bad U1 "cloud row after the opt-out" "$(user_row cloud)"

# ── U2 — the PC comes back on, still the OLD build, internet up ──────────────────────────────────────────────────
pc_on && ok U2 "the PC is back on (old build), internet up" || bad U2 "the PC did not start" "$(docker logs --tail 5 $P-pc 2>&1 | tr '\n' ' ')"
if wait_until 180 pc_update_needed; then
  ok U2 "the cloud tells the PC to update (« Mise à jour »)"
else
  bad U2 "the PC was never told to update" "$(pc_state | tr -d '\r\n' | cut -c1-240)"
fi
sleep 45   # time enough for a copy that does NOT wait to apply the opt-out
[ "$(row3 pc | cut -d'|' -f1-2)" = "true|true" ] \
  && ok U2 "the copy waits for the update: the old PC still holds the factor ($(user_row pc))" \
  || bad U2 "the old PC applied the cloud's change before updating" "pc=$(user_row pc)"
api U2 login pc code    # an old PC must ask the code (totp_required) — never « enrolment required », never a refusal

# ── U3 — the PC's update lands (what its installer does: same disk, same database, the new build) ─────────────────
pc_replace "$NEW_IMAGE" && ok U3 "the PC's update landed (same disk and database, this branch)" \
  || bad U3 "the PC did not start on this branch" "$(docker logs --tail 5 $P-pc 2>&1 | tr '\n' ' ')"
if wait_until 300 caught_up && wait_until 60 pc_row_is "false|false|0"; then
  ok U3 "the updated PC caught up and dropped the factor: $(user_row pc)"
else
  bad U3 "the updated PC still holds the factor" "pc=$(user_row pc) update=$(pc_state | tr -d '\r\n' | cut -c1-200)"
fi
api U3 login pc nocode

# ── P1 — PC off; « Désactiver » on the cloud; PC back on with internet ──────────────────────────────────────────
api P1 enrol
wait_until 180 caught_up && wait_until 60 pc_row_is "true|true|8" \
  && ok P1 "the PC holds the factor before being switched off" || bad P1 "the PC never received the factor" "pc=$(user_row pc)"
T=$(date -u +%s)   # a PC that was ready (« Prêt ») when switched off — the take-over is offered only then
wait_until 120 pc_armed_after "$T" || bad P1 "the PC never said « Prêt » before being switched off" "$(lease | tr -d '\r\n' | cut -c1-120)"
pc_off
api P1 disable cloud 200
pc_on && ok P1 "the PC is back on, internet up" || bad P1 "the PC did not start"
if wait_until 240 caught_up && wait_until 60 pc_row_is "false|false|0"; then
  ok P1 "the PC caught up on what happened while it was off: factor dropped ($(user_row pc))"
else
  bad P1 "the PC kept the factor after being switched back on" "pc=$(user_row pc)"
fi
api P1 login pc nocode

# ── P2 — PC off; « Désactiver » on the cloud; the PC comes back on DURING an internet cut ─────────────────────────
api P2 enrol
wait_until 180 caught_up && wait_until 60 pc_row_is "true|true|8" \
  && ok P2 "the PC holds the factor before being switched off" || bad P2 "the PC never received the factor" "pc=$(user_row pc)"
T=$(date -u +%s)   # a PC that was ready (« Prêt ») when switched off — the take-over is offered only then
wait_until 120 pc_armed_after "$T" || bad P2 "the PC never said « Prêt » before being switched off" "$(lease | tr -d '\r\n' | cut -c1-120)"
pc_off
api P2 disable cloud 200
RETURNED_BEFORE=$(returned_at)
net_cut
pc_on && ok P2 "the PC is back on during the cut" || bad P2 "the PC did not start during the cut"
[ "$(row3 pc)" = "true|true|8" ] && ok P2 "its copy is stale, as expected: it cannot know ($(user_row pc))" \
  || bad P2 "unexpected PC row during the cut" "pc=$(user_row pc)"
api P2 login pc code        # the stale copy asks the code, and the authenticator's code still works
api P2 recovery pc 423      # in standby, a recovery code waits for « Travailler sur le PC de secours »

# ── P3 — no take-over after a restart during a cut: a PC switched off stood down (AC-6.1 / D14) and cannot know
#        what the cloud recorded while it was off. Deliberate; the take-over with a stale factor is R9's.
if drive offered 60 >/dev/null 2>&1; then
  bad P3 "the PC offered the take-over although it stood down when switched off" "$(lease | tr -d '\r\n' | cut -c1-160)"
else
  ok P3 "not offered, as designed: the PC stood down when switched off ($(lease | tr -d '\r\n ' | grep -o '"lastAckArmed":[a-z]*'))"
fi

# ── P4 — internet back: the PC learns the opt-out; nothing it did during the cut turns the factor back on ─────────
net_back
if pc_holding; then
  wait_until 480 returned_since "$RETURNED_BEFORE" && wait_until 120 pc_not_holding \
    && ok P4 "the cut returned to the cloud" \
    || bad P4 "the cut did not return to the cloud within 10 min" "lease=$(lease | tr -d '\r\n' | cut -c1-160)"
fi
wait_until 240 caught_up || bad P4 "the PC did not catch up after the cut"
[ "$(row3 cloud)" = "false|false|0" ] \
  && ok P4 "cloud: still off after the return — no secret, no recovery code came back ($(user_row cloud))" \
  || bad P4 "the return changed the cloud's factor" "cloud=$(user_row cloud)"
if wait_until 60 pc_row_is "false|false|0"; then ok P4 "the PC dropped the factor: $(user_row pc)"; else bad P4 "the PC kept the factor" "pc=$(user_row pc)"; fi
api P4 login pc nocode
api P4 login cloud nocode

summary
