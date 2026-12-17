#!/usr/bin/env bash
# Build the images this deployment builds ON THE SERVER — and only the ones whose source changed.
#
#   build-local-images.sh "<compose command>" <service>...
#   build-local-images.sh "docker compose -f docker-compose.hosted.yml -f docker-compose.registry.yml" certs postgres backup pitr
#
# ⚠️ **Rebuilding an unchanged image restarts the database.** Compose recreates a container whenever the image ID
# behind its tag moves, and a rebuild moves it even when nothing changed: BuildKit attaches a provenance record that
# carries the build's own time, so two builds of byte-identical layers get two IDs. Measured on every deploy from
# 2026-10-27 to 2026-11-30: `clinic-internal-certs:1` kept image config sha256:1e40e059… while its ID went
# b06121dc… → c447a4a4…, and compose answered « Recreate » for certs, postgres, pitr and backup — the database, and
# the API with it, restarted under EVERY deploy (~31 s of a frozen app on 2026-11-30, for a release that touched
# none of them).
#
# Asking the builder for a reproducible ID would not be enough: the deploy's weekly `docker builder prune` drops the
# cache, and the rebuild after it downloads packages into new layers. So this asks a different question — did the
# SOURCE change? The service's build section and every byte of its context are hashed; the image built from them is
# also tagged `<repo>:src-<hash>`; and a service whose current image already carries that tag is not built at all.
# A change under deploy/postgres/ still rebuilds, and still restarts the database — then that is the point.
#
# ⚠️ Services that share one image (postgres and pitr both run clinic-postgres-pitr:16) are built ONCE. Building
# both names the tag twice with two IDs (compose labels each image with its own service) and the last one wins.
#
# A first run finds no `src-` tag anywhere and builds everything once; every run after it builds only what changed.
# Needs jq (installed on the VPS) and GNU tar.

set -euo pipefail

if [ $# -lt 2 ]; then
  echo "usage: $0 \"<compose command>\" <service>..." >&2
  exit 2
fi
read -r -a compose <<< "$1"
shift

command -v jq >/dev/null || { echo "build-local-images: jq is required and is not installed." >&2; exit 1; }

config=$("${compose[@]}" config --format json)
project=$(jq -r '.name' <<< "$config")

declare -A src_tag_of=()   # image -> the src- tag its current source should carry
declare -A image_of=()     # service -> image
to_build=()

for svc in "$@"; do
  image=$(jq -r --arg s "$svc" '.services[$s].image // empty' <<< "$config")
  [ -n "$image" ] || image="$project-$svc"          # compose's own default name for a build-only service

  if [ -n "${src_tag_of[$image]+set}" ]; then
    echo "$svc: runs $image, already handled — not built twice"
    continue
  fi

  build=$(jq -c --arg s "$svc" '.services[$s].build // empty' <<< "$config")
  if [ -z "$build" ]; then
    echo "build-local-images: service '$svc' has no build section." >&2
    exit 1
  fi
  context=$(jq -r '.context' <<< "$build")
  [ -d "$context" ] || { echo "build-local-images: build context '$context' of '$svc' is not a directory." >&2; exit 1; }

  # What the build never sees is not source: a model fetched into the context must neither rebuild nor be read.
  # Plain .dockerignore entries only — a glob or a « ! » line is left in the hash, which can only over-build.
  excludes=()
  if [ -f "$context/.dockerignore" ]; then
    while IFS= read -r entry || [ -n "$entry" ]; do
      entry=${entry%$'\r'}
      case "$entry" in ''|'#'*|'!'*|*'*'*|*'?'*|*'['*) continue ;; esac
      excludes+=("--exclude=./${entry#/}")
    done < "$context/.dockerignore"
  fi

  # Content only: names sorted, times and owners zeroed, so a re-shipped deploy/ with fresh mtimes hashes the same.
  hash=$( { printf '%s\n' "$build"; tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
              ${excludes[@]+"${excludes[@]}"} -cf - -C "$context" .; } \
          | sha256sum | cut -c1-16)

  # Strip the tag, never a registry port: the tag is after the last ':' only when that ':' follows the last '/'.
  last=${image##*/}
  if [[ $last == *:* ]]; then repo=${image%:*}; else repo=$image; fi
  src_tag_of[$image]="$repo:src-$hash"
  image_of[$svc]=$image

  current=$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null || true)
  stamped=$(docker image inspect -f '{{.Id}}' "${src_tag_of[$image]}" 2>/dev/null || true)
  if [ -n "$current" ] && [ "$current" = "$stamped" ]; then
    echo "$svc: $image is already built from this source ($hash) — not rebuilt"
  else
    echo "$svc: $image — source $hash not built yet — building"
    to_build+=("$svc")
  fi
done

if [ ${#to_build[@]} -eq 0 ]; then
  echo "Nothing to build."
  exit 0
fi

"${compose[@]}" build "${to_build[@]}"

for svc in "${to_build[@]}"; do
  image=${image_of[$svc]}
  docker tag "$image" "${src_tag_of[$image]}"
  echo "$svc: tagged ${src_tag_of[$image]}"
done
