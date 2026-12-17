#!/usr/bin/env bash
# Replace a running service with its new version without a single moment where nothing answers it.
#
#   swap-service.sh "<compose command>" <service>...
#   swap-service.sh "docker compose -f docker-compose.hosted.yml -f docker-compose.registry.yml" api web console
#
# ⚠️ **Why this exists.** `container_name:` pins ONE container per service, so `docker compose up -d` can only stop
# the old container and then start the new one — and between the two, nothing answers. Caddy's `lb_try_duration`
# holds requests through that gap instead of 502ing, which turned the errors into a frozen screen: ~31 s on
# 2026-11-30 (API stopped 09:39:53, new one answering 09:40:24), on every deploy.
#
# The swap keeps an answer at every moment:
#   1. start a STAND-IN: the same service on its new version, through `compose run`, so it carries the service's
#      exact environment, volumes, secrets and network — and `--use-aliases`, so it answers to the service's own name
#   2. wait until the stand-in reports HEALTHY (its own healthcheck; a service without one is refused)
#   3. `up -d --no-deps <service>`: the real container is stopped and recreated exactly as before, while the
#      stand-in serves — a dial to the stopping container is refused, and the proxy's dialer moves to the next address
#   4. once the real one is healthy again, stop the stand-in gracefully and remove it
#
# ⚠️ Old and new versions answer side by side for the seconds between steps 2 and 3, and the new one has already
# migrated the database. A release whose migration renames or drops something must not overlap like that, which is
# why deploy-hosted.yml skips this script for it (stop-first) — see `.github/scripts/breaking-migrations.sh`.
#
# A service that is not running, or that compose would not recreate, is left alone: the caller's ordinary `up` that
# follows creates or keeps it. The container names never change — the stand-in is `<name>-standin`, and it is gone
# when this exits 0.
#
# Exit: 0 swapped or nothing to swap · 1 a service could not be swapped (the message says what is still serving).

set -euo pipefail

if [ $# -lt 2 ]; then
  echo "usage: $0 \"<compose command>\" <service>..." >&2
  exit 2
fi
read -r -a compose <<< "$1"
shift

WAIT=${SWAP_WAIT_SECONDS:-180}

# 0 = running and healthy. Anything else is reported and returns 1.
wait_healthy() {
  local container=$1 deadline=$((SECONDS + WAIT)) state
  while [ "$SECONDS" -lt "$deadline" ]; do
    state=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' \
              "$container" 2>/dev/null || echo "gone -")
    case "$state" in
      "running healthy")   return 0 ;;
      *" none")            echo "$container has no healthcheck — nothing says when it can serve." >&2; return 1 ;;
      "running unhealthy") echo "$container reports unhealthy." >&2; return 1 ;;
      running*)            ;;
      *)                   echo "$container is not running ($state)." >&2; return 1 ;;
    esac
    sleep 1
  done
  echo "$container did not turn healthy within ${WAIT}s." >&2
  return 1
}

retire() {
  docker stop "$1" >/dev/null 2>&1 || true
  docker rm "$1" >/dev/null 2>&1 || true
}

for svc in "$@"; do
  real=$("${compose[@]}" ps -q "$svc" | head -n1)
  if [ -z "$real" ]; then
    echo "$svc: not running — left to the ordinary up."
    continue
  fi

  # Compose decides what « changed » means, so this never second-guesses its config hash or image check. A dry run
  # that cannot answer is treated as « swap »: a swap with nothing to change costs a boot; a skipped one costs a gap.
  if plan=$("${compose[@]}" up -d --no-build --no-deps --dry-run "$svc" 2>&1); then
    if ! grep -qE 'Container .+ +Recreate' <<< "$plan"; then
      echo "$svc: unchanged — nothing to swap."
      continue
    fi
  else
    echo "$svc: the dry run could not say whether it changes — swapping to be safe."
  fi

  name=$(docker inspect -f '{{.Name}}' "$real" | tr -d /)
  standin="$name-standin"

  if docker container inspect "$standin" >/dev/null 2>&1; then
    echo "::warning::$standin was left over by an earlier deploy — stopping it before starting a new one."
    retire "$standin"
  fi

  echo "$svc: starting the stand-in $standin on the new version"
  "${compose[@]}" run -d --no-deps --use-aliases --name "$standin" "$svc" >/dev/null

  if ! wait_healthy "$standin"; then
    docker logs --tail 60 "$standin" >&2 2>&1 || true
    retire "$standin"
    echo "::error::$svc: the new version never became healthy beside the old one. Nothing was swapped — $name still serves the previous version." >&2
    exit 1
  fi

  echo "$svc: stand-in healthy — recreating $name behind it"
  if ! "${compose[@]}" up -d --no-build --no-deps --wait --wait-timeout "$WAIT" "$svc"; then
    echo "::error::$svc: $name did not come back healthy. $standin is LEFT RUNNING so $svc keeps answering; once $name is healthy, remove it with: docker stop $standin && docker rm $standin" >&2
    exit 1
  fi

  echo "$svc: $name healthy — retiring the stand-in"
  retire "$standin"
done
