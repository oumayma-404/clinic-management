#!/usr/bin/env bash
# Does a release carry a migration the version still RUNNING cannot survive?
#
#   breaking-migrations.sh <live-commit> <new-commit>
#
# A zero-downtime deploy (deploy/swap-service.sh) starts the new API beside the old one, and the new one migrates
# the database on startup — so for a few seconds the OLD code runs against the NEW schema. Adding a table or a
# column is harmless to it. Two things are not:
#   - schema the old code reads: a dropped, renamed or retyped column or table fails every query that names it;
#   - data the migration rewrites: a backfill (UPDATE / INSERT / DELETE, InsertData…) passes over the rows that
#     exist when it runs, while the old code keeps writing rows for those seconds — rows the backfill never saw,
#     left wrong with no error anywhere.
# This lists the migrations, added between the two commits, whose Up() does either, so the deploy can fall back
# to stop-first (a short freeze) for that one release.
#
# Deliberately coarse: an `AlterColumn` that only RELAXES a column, or a seed InsertData, is flagged too. A false
# alarm costs one deploy a short freeze; a miss costs errors, or silently wrong rows.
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

# Schema the old code reads.
schema='migrationBuilder\.(DropColumn|DropTable|RenameColumn|RenameTable|AlterColumn)|\b(DROP (TABLE|COLUMN)|RENAME (TO|COLUMN)|ALTER COLUMN)\b'
# Data the migration rewrites. Case-SENSITIVE: the SQL in these files is upper-case, and « update » in a C# comment
# is not a statement. `["{A-Za-z_]` after UPDATE also catches `UPDATE "{table}"` inside an interpolated loop.
data='migrationBuilder\.(InsertData|UpdateData|DeleteData)|\bUPDATE\s+["{A-Za-z_]|\bINSERT\s+INTO\b|\bDELETE\s+FROM\b|\bTRUNCATE\b'

found=0
while IFS= read -r file; do
  case "$file" in
    ""|*.Designer.cs|*ModelSnapshot.cs) continue ;;
    *.cs) ;;
    *) continue ;;
  esac
  # Only Up() runs on deploy; Down() of an additive migration is full of DropColumn and means nothing here.
  up=$(git show "$to:$file" | awk '/void Up\(/ { on = 1 } /void Down\(/ { on = 0 } on')
  hits=$( { grep -oiE "$schema" <<< "$up"; grep -oE "$data" <<< "$up" | sed -E 's/^UPDATE.*/UPDATE/'; } \
         | sort | uniq -c | awk '{ $1 = $1; print }' | paste -sd ',' -)
  if [ -n "$hits" ]; then
    echo "$(basename "$file"): $hits"
    found=1
  fi
done <<< "$added"

exit "$found"
