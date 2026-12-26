#!/bin/sh
# Split Wild Sweep archive into feature commits in stack order.
# Usage: split-archive.sh [--dry-run]   (run inside a clean worktree at base main 312a512727)
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
for f in f1 f2 f3 f4 f5 f6 f7; do
  echo "$f  $DIR/patches/$f.patch"
  if [ "${1:-}" != "--dry-run" ]; then git apply --check "$DIR/patches/$f.patch" && git apply "$DIR/patches/$f.patch"; fi
done
[ "${1:-}" = "--dry-run" ] && echo "dry-run: 7 feature patches listed, nothing applied"
