#!/usr/bin/env bash
# Split the redesign archive into one branch per product.
# Run from a clean checkout that contains archive/redesign-20261224/
# (e.g. a checkout of redesign/all-lenses-archive-20261224), inside the
# concord-cognitive-engine repo. Creates local branches redesign/<slug>
# from current main and applies each patch with git apply --3way.
# Never force-pushes, never overwrites an existing branch, does not push
# and does not open PRs. Review before running.
set -u
ARCHIVE_DIR="$(cd "$(dirname "$0")" && pwd)"
TABLE="$ARCHIVE_DIR/TABLE.json"
MODE="run"
case "${1:-}" in
  --list) MODE="list"; shift ;;
  --dry-run) MODE="dry"; shift ;;
esac
slugs() {
  python3 - "$TABLE" "$@" <<'PY'
import json,sys
rows=json.load(open(sys.argv[1]))["products"]
want=sys.argv[2:]
for r in rows:
    if not want or r["slug"] in want:
        print(r["slug"])
PY
}
if [ "$MODE" = "list" ]; then slugs "$@"; exit 0; fi
if [ "$MODE" = "run" ]; then
  if [ -n "$(git status --porcelain)" ]; then
    echo "REFUSING: dirty working tree. Commit/stash first." >&2; exit 1
  fi
  git fetch origin main || { echo "fetch origin main failed" >&2; exit 1; }
fi
for slug in $(slugs "$@"); do
  branch="redesign/$slug"
  patch="$ARCHIVE_DIR/$slug/$slug.patch"
  if [ "$MODE" = "dry" ]; then
    echo "DRY-RUN $slug: would create $branch from origin/main, git apply --3way $patch, commit"
    continue
  fi
  if git show-ref --verify --quiet "refs/heads/$branch" || \
     git ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1; then
    echo "SKIP $slug: $branch already exists (local or origin); not overwriting"
    continue
  fi
  git checkout -b "$branch" origin/main || { echo "FAIL $slug: checkout"; continue; }
  if git apply --3way "$patch"; then
    git add -A
    git commit -m "Redesign $slug: lens + handoff (split from redesign archive 20261224)

Handoff: docs/lens-handoffs/$slug-handoff.md (also archive/redesign-20261224/$slug/$slug-handoff.md).
Money off. Not ready until merge/deploy + independent live second walk.
Concept picture, manifest/Home/font held items, unbuilt list: see handoff." \
      && echo "OK $slug: $branch $(git rev-parse --short HEAD)" \
      || echo "FAIL $slug: commit"
  else
    echo "CONFLICT $slug: patch did not apply cleanly onto origin/main."
    echo "  Resolve preserving main's newer work (overlap files flagged in TABLE.json),"
    echo "  or: git checkout origin/main -- <file> then re-apply the redesign hunks by hand."
    echo "  Manual route: git checkout -b $branch origin/main && git apply --3way $patch"
    echo "  then resolve, rerun affected tests/walk, commit. Cleaning up failed attempt:"
    git reset --hard HEAD >/dev/null 2>&1; git clean -fd >/dev/null 2>&1
    git checkout -q --detach origin/main && git branch -D "$branch" >/dev/null 2>&1
    echo "  Deleted incomplete $branch so a rerun retries it."
  fi
  git checkout -q origin/main --detach 2>/dev/null || git checkout -q main
done
echo "Done. Push each redesign/<slug> and open PRs in cadence (one app per PR, 3-4 open)."
