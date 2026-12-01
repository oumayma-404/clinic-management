#!/usr/bin/env bash
# Shared by optout-relay.sh and optout-relay-off.sh — sourced, never run. Needs P (the harness's RT_PREFIX) and OUT
# (the folder holding the harness's bootstrap.txt). Collects results; never exits on a failed check.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
QA_HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -W)   # C:/… — docker.exe cannot read a /c/… path
CLINIC_EMAIL=$(sed -n 's/^CLINIC_EMAIL=//p' "$OUT/bootstrap.txt" | tail -1)
CLINIC_PASSWORD=$(sed -n 's/^CLINIC_PASSWORD=//p' "$OUT/bootstrap.txt" | tail -1)
CLINIC_TOTP_SECRET=$(sed -n 's/^CLINIC_TOTP_SECRET=//p' "$OUT/bootstrap.txt" | tail -1)   # only an old-build bootstrap has one
PASS=0; FAILS=(); SKIPS=()

ok()   { echo "  ✅ [$1] $2"; PASS=$((PASS+1)); }
bad()  { echo "  ❌ [$1] $2 $3"; FAILS+=("$1 — $2 $3"); }
skip() { echo "  ⏭  [$1] not exercised — $2"; SKIPS+=("$1 — $2"); }

copy_driver_script() {
  docker cp "$QA_HERE/optout-relay.mjs" $P-driver:/tmp/optout-relay.mjs >/dev/null \
    || { echo "cannot copy optout-relay.mjs into $P-driver"; exit 1; }
}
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
drive() { # the harness's own driver: offered / take-over need no session
  docker exec -e CLOUD_API=http://$P-cloud:5000/api -e PC_API=https://$P-pc:5096/api \
    -e RT_STATE=/e2e/relay-roundtrip/.out-$P/state.json -e NODE_TLS_REJECT_UNAUTHORIZED=0 -e NODE_NO_WARNINGS=1 \
    -e CLINIC_EMAIL="$CLINIC_EMAIL" -e CLINIC_PASSWORD="$CLINIC_PASSWORD" $P-driver node /e2e/relay-roundtrip/drive.mjs "$@"
}
sql() { docker exec $P-pg-$1 psql -U clinic -d "$1" -tAc "$2"; }
user_row() { # user_row <cloud|pc> → enrolled|secret|codes|tokenversion
  sql "$1" "SELECT (u.\"TotpEnrolledAt\" IS NOT NULL)::text||'|'||(u.\"ProtectedTotpSecret\" IS NOT NULL)::text||'|'||(SELECT count(*) FROM \"UserRecoveryCodes\" c WHERE c.\"UserId\"=u.\"Id\")||'|'||u.\"TokenVersion\" FROM \"Users\" u WHERE lower(u.\"Email\")=lower('$CLINIC_EMAIL')"
}
row3() { user_row "$1" | cut -d'|' -f1-3; }
caught_up() {
  [ "$(sql cloud 'SELECT (r."AppliedSeq" >= c."LastSeq")::text FROM "ClinicRelays" r JOIN "ClinicChangeCursors" c USING ("ClinicId") WHERE r."Status" = 2')" = "true" ]
}
wait_until() { # wait_until <seconds> <command…>
  local until=$(( $(date +%s) + $1 )); shift
  while [ "$(date +%s)" -lt "$until" ]; do "$@" >/dev/null 2>&1 && return 0; sleep 3; done
  return 1
}
pc_row_is() { [ "$(row3 pc)" = "$1" ]; }
lease() { docker exec $P-pc cat /app/.local/relay-lease.json 2>/dev/null; }
pc_state() { docker exec $P-pc cat /app/.local/relay-state.json 2>/dev/null; }
pc_holding() { lease | grep -q '"holdingSinceUtc": "'; }
pc_not_holding() { lease | grep -q '"holdingSinceUtc": null'; }
pc_armed_after() { # pc_armed_after <epoch> — the cloud answered after it, and said the copy is complete (« Prêt »)
  local l at; l=$(lease | tr -d '\r\n ')
  grep -q '"lastAckArmed":true' <<< "$l" || return 1
  at=$(sed -n 's/.*"lastAckReceivedAtUtc":"\([^"]*\)".*/\1/p' <<< "$l")
  [ -n "$at" ] && [ "$(date -d "$at" +%s)" -gt "$1" ]
}
pc_update_needed() { pc_state | tr -d ' \r\n' | grep -qi '"updateNeeded":true'; }
returned_at() { sql cloud 'SELECT coalesce("ReturnedAtUtc"::text, '"''"') FROM "ClinicRelays" WHERE "Status" = 2'; }
returned_since() { local now; now=$(returned_at); [ -n "$now" ] && [ "$now" != "$1" ]; }   # a NEW return, not an old one
net_cut()  { docker network disconnect $P-cabinet $P-cloud; }   # never name this `cut`: it shadows coreutils
net_back() { docker network connect --alias $P-cloud $P-cabinet $P-cloud; }
cloud_joined() { docker inspect $P-cloud --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' | grep -q "$P-cabinet"; }

# ── switching a box off and on, and replacing its build — the harness's own commands (run.sh) ────────────────────
pc_link() { # the PC reaches the cloud through a socat sidecar in its namespace; re-made on every PC start
  docker rm -f $P-link >/dev/null 2>&1 || true
  docker run -d --name $P-link --network container:$P-pc alpine/socat:1.8.0.1 \
    TCP-LISTEN:5000,fork,reuseaddr TCP:$P-cloud:5000 >/dev/null
}
pc_ready_since() { # pc_ready_since <docker timestamp> — « API fully ready » printed by THIS start
  [ "$(docker inspect -f '{{.State.Running}}' $P-pc 2>/dev/null)" = "true" ] \
    && docker logs --since "$1" $P-pc 2>&1 | grep -q "API fully ready"
}
pc_off() { docker stop $P-pc >/dev/null; docker rm -f $P-link >/dev/null 2>&1 || true; }
pc_on() { # starts the stopped PC and waits for it to serve
  local since; since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  docker start $P-pc >/dev/null && pc_link && wait_until 240 pc_ready_since "$since"
}
PC_ENV=(-e ASPNETCORE_ENVIRONMENT=Production -e Deployment__Profile=ClinicRelay -e Auth__Mode=Local
  -e "ConnectionStrings__DefaultConnection=Host=$P-pg-pc;Port=5432;Database=pc;Username=clinic;Password=clinic"
  -e Hosting__HttpPort=5097 -e Hosting__HttpsPort=5096 -e Hosting__TrustPort=0 -e Hosting__WebPort=3097
  -e Console__Port=0 -e "FrontendUrl=https://$P-pc:5096"
  -e RateLimiting__Auth__PermitLimit=2000 -e RateLimiting__Auth__AddressPermitLimit=5000 -e RateLimiting__Api__PermitLimit=5000)
pc_replace() { # pc_replace <image> — what the PC's installer does: the same disk and database, another build
  local since; since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  docker rm -f $P-pc $P-link >/dev/null 2>&1 || true
  docker run -d --name $P-pc --network $P-cabinet -v $P-pc-local:/app/.local -v $P-pc-files:/app/Files \
    "${PC_ENV[@]}" "$1" >/dev/null && pc_link && wait_until 300 pc_ready_since "$since"
}
cloud_healthy() { docker exec $P-cloud curl -sf http://127.0.0.1:5000/health >/dev/null; }
cloud_replace() { # cloud_replace <image> — a deploy: same database and key ring, another build
  docker rm -f $P-cloud >/dev/null
  docker run -d --name $P-cloud --network $P-cloudnet -v $P-cloud-local:/app/.local \
    -e ASPNETCORE_ENVIRONMENT=Development -e Deployment__Profile=HostedMultiTenant -e Auth__Mode=Local \
    -e DataProtection__KeyRingPath=/app/.local/dataprotection-keys -e MinIO__AccessKey=minioadmin -e MinIO__SecretKey=minioadmin \
    -e "ConnectionStrings__DefaultConnection=Host=$P-pg-cloud;Port=5432;Database=cloud;Username=clinic;Password=clinic" \
    -e MinIO__Endpoint=$P-minio:9000 -e Console__Port=0 -e Hosting__Urls=http://0.0.0.0:5000 -e "FrontendUrl=http://localhost:3000" \
    -e RateLimiting__Auth__PermitLimit=2000 -e RateLimiting__Auth__AddressPermitLimit=5000 -e RateLimiting__Api__PermitLimit=5000 \
    "$1" >/dev/null
  docker network connect --alias $P-cloud $P-cabinet $P-cloud
  wait_until 240 cloud_healthy
}

summary() {
  echo
  echo "──────── summary ────────"
  echo "$PASS passed · ${#FAILS[@]} failed · ${#SKIPS[@]} not exercised"
  for f in "${FAILS[@]}"; do echo "FAIL $f"; done
  for s in "${SKIPS[@]}"; do echo "SKIP $s"; done
  [ ${#FAILS[@]} -eq 0 ] && echo GREEN || echo RED
}
