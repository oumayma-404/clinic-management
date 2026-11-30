#!/usr/bin/env bash
# PC de secours × « Désactiver le second facteur » (optout-relay-plan.md). Needs the harness stack left up by:
#   RT_PREFIX=rso RT_IMAGE=clinic-api-relay-siwa RT_STOP_AFTER=paired RT_KEEP=1 bash e2e/relay-roundtrip/run.sh
# Collects every result and keeps going; prints a summary. Mutates only the throwaway rso-* stack.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
P=${RT_PREFIX:-rso}
HERE=$(cd "$(dirname "$0")" && pwd -W)   # C:/… — docker.exe cannot read a /c/… path
ROOT=$(cd "$HERE/../../.." && pwd)
OUT=$ROOT/e2e/relay-roundtrip/.out-$P
CLINIC_EMAIL=$(sed -n 's/^CLINIC_EMAIL=//p' "$OUT/bootstrap.txt" | tail -1)
CLINIC_PASSWORD=$(sed -n 's/^CLINIC_PASSWORD=//p' "$OUT/bootstrap.txt" | tail -1)
PASS=0; FAILS=(); SKIPS=()

docker cp "$HERE/optout-relay.mjs" $P-driver:/tmp/optout-relay.mjs >/dev/null || { echo "cannot copy optout-relay.mjs into $P-driver"; exit 1; }
docker exec $P-driver rm -f /tmp/optout-state.json

ok()   { echo "  ✅ [$1] $2"; PASS=$((PASS+1)); }
bad()  { echo "  ❌ [$1] $2 $3"; FAILS+=("$1 — $2 $3"); }
skip() { echo "  ⏭  [$1] not exercised — $2"; SKIPS+=("$1 — $2"); }
api()  { # api <id> <args…> — one optout-relay.mjs command; every OK/FAIL line becomes a result
  local id=$1; shift
  local out rc
  out=$(docker exec -e CLOUD_API=http://$P-cloud:5000/api -e PC_API=https://$P-pc:5096/api \
    -e CLINIC_EMAIL="$CLINIC_EMAIL" -e CLINIC_PASSWORD="$CLINIC_PASSWORD" -e OPTOUT_STATE=/tmp/optout-state.json \
    -e NODE_TLS_REJECT_UNAUTHORIZED=0 -e NODE_NO_WARNINGS=1 $P-driver node /tmp/optout-relay.mjs "$@" 2>&1); rc=$?
  while IFS= read -r line; do
    case "$line" in
      "OK   "*) ok "$id" "${line#OK   }" ;;
      "FAIL "*) bad "$id" "${line#FAIL }" ;;
      "") ;;
      *) echo "     $line" ;;
    esac
  done <<< "$out"
  # a crash before any OK/FAIL line (module not found, a throw) is a failure too, never silence
  [ $rc -ne 0 ] && ! grep -q "^FAIL " <<< "$out" && bad "$id" "optout-relay.mjs $* exited $rc" "$(tail -3 <<< "$out" | tr '\n' ' ')"
  return 0
}
drive() {
  docker exec -e CLOUD_API=http://$P-cloud:5000/api -e PC_API=https://$P-pc:5096/api \
    -e RT_STATE=/e2e/relay-roundtrip/.out-$P/state.json -e NODE_TLS_REJECT_UNAUTHORIZED=0 -e NODE_NO_WARNINGS=1 \
    -e CLINIC_EMAIL="$CLINIC_EMAIL" -e CLINIC_PASSWORD="$CLINIC_PASSWORD" $P-driver node /e2e/relay-roundtrip/drive.mjs "$@"
}
sql() { docker exec $P-pg-$1 psql -U clinic -d "$1" -tAc "$2"; }
user_row() { # user_row <cloud|pc> → enrolled|secret|codes|tokenversion
  sql "$1" "SELECT (u.\"TotpEnrolledAt\" IS NOT NULL)::text||'|'||(u.\"ProtectedTotpSecret\" IS NOT NULL)::text||'|'||(SELECT count(*) FROM \"UserRecoveryCodes\" c WHERE c.\"UserId\"=u.\"Id\")||'|'||u.\"TokenVersion\" FROM \"Users\" u WHERE lower(u.\"Email\")=lower('$CLINIC_EMAIL')"
}
caught_up() {
  [ "$(sql cloud 'SELECT (r."AppliedSeq" >= c."LastSeq")::text FROM "ClinicRelays" r JOIN "ClinicChangeCursors" c USING ("ClinicId") WHERE r."Status" = 2')" = "true" ]
}
wait_until() { # wait_until <seconds> <command…>
  local until=$(( $(date +%s) + $1 )); shift
  while [ "$(date +%s)" -lt "$until" ]; do "$@" >/dev/null 2>&1 && return 0; sleep 3; done
  return 1
}
pc_row_is() { [ "$(user_row pc | cut -d'|' -f1-3)" = "$1" ]; }
lease() { docker exec $P-pc cat /app/.local/relay-lease.json 2>/dev/null; }
pc_holding() { lease | grep -q '"holdingSinceUtc": "'; }
pc_not_holding() { lease | grep -q '"holdingSinceUtc": null'; }
returned_at() { sql cloud 'SELECT coalesce("ReturnedAtUtc"::text, '"''"') FROM "ClinicRelays" WHERE "Status" = 2'; }
returned_since() { local now; now=$(returned_at); [ -n "$now" ] && [ "$now" != "$1" ]; }   # a NEW return, not an old one
net_cut()  { docker network disconnect $P-cabinet $P-cloud; }   # never name this `cut`: it shadows coreutils
net_back() { docker network connect --alias $P-cloud $P-cabinet $P-cloud; }

echo "account: $CLINIC_EMAIL"
# start from a joined cabinet, the PC in standby and caught up — whatever an earlier run left
docker inspect $P-cloud --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' | grep -q "$P-cabinet" || net_back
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
if drive login pc >/dev/null 2>&1 && drive offered 120 >/dev/null 2>&1 && drive take-over >/dev/null 2>&1 && pc_holding; then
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

echo
echo "──────── summary ────────"
echo "$PASS passed · ${#FAILS[@]} failed · ${#SKIPS[@]} not exercised"
for f in "${FAILS[@]}"; do echo "FAIL $f"; done
for s in "${SKIPS[@]}"; do echo "SKIP $s"; done
[ ${#FAILS[@]} -eq 0 ] && echo GREEN || echo RED
