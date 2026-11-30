#!/usr/bin/env bash
# Does a release carry a migration the version still RUNNING cannot survive?
#
#   breaking-migrations.sh <live-commit> <new-commit>
#
# A zero-downtime deploy (deploy/swap-service.sh) starts the new API beside the old one, and the new one migrates
# the database on startup — so for a few seconds the OLD code runs against the NEW schema. Adding a table or a
# column is harmless to it. Dropping, renaming or retyping one is not: every query of the old code that names it
# fails until the old container is gone. This lists the migrations, added between the two commits, whose Up()
# does any of that, so the deploy can fall back to stop-first (a short freeze) for that one release.
#
# Deliberately coarse: an `AlterColumn` that only RELAXES a column (nullable) is flagged too. A false alarm costs
# one deploy the old ~30 s freeze; a miss costs errors on every request the old version answers meanwhile.
#
# Exit: 0 none — the versions may overlap · 1 found (listed on stdout) · 2 cannot tell (a commit is unknown).

set -uo pipefail

if [ $# -ne 2 ]; then
  echo "usage: $0 <live-commit> <new-commit>" >&2
  exit 2
fi
from=$1
to=$2
dir=api/ClinicManagement.Infrastructure/Migrations

git cat-file -e "$from^{commit}" 2>/dev/null || { echo "unknown commit: $from" >&2; exit 2; }
git cat-file -e "$to^{commit}" 2>/dev/null || { echo "unknown commit: $to" >&2; exit 2; }

added=$(git diff --name-only --diff-filter=A "$from" "$to" -- "$dir") || exit 2

found=0
while IFS= read -r file; do
  case "$file" in
    ""|*.Designer.cs|*ModelSnapshot.cs) continue ;;
    *.cs) ;;
    *) continue ;;
  esac
  # Only Up() runs on deploy; Down() of an additive migration is full of DropColumn and means nothing here.
  up=$(git show "$to:$file" | awk '/void Up\(/ { on = 1 } /void Down\(/ { on = 0 } on')
  hits=$(grep -oiE 'migrationBuilder\.(DropColumn|DropTable|RenameColumn|RenameTable|AlterColumn)|\b(DROP (TABLE|COLUMN)|RENAME (TO|COLUMN)|ALTER COLUMN)\b' <<< "$up" \
         | sort | uniq -c | awk '{ $1 = $1; print }' | paste -sd ',' -)
  if [ -n "$hits" ]; then
    echo "$(basename "$file"): $hits"
    found=1
  fi
done <<< "$added"

exit "$found"
