#!/bin/bash
# Concord Restore Script
# Restores from a backup snapshot:
#   - SQLite database (supports both .db and .db.gz formats)
#   - Artifacts directory (optional)
#
# Usage:
#   ./restore.sh                              # Restore latest backup
#   ./restore.sh concord-20240101.db          # Restore specific DB backup
#   ./restore.sh concord-20240101.db.gz       # Restore specific compressed backup

set -euo pipefail

DATA_DIR="${DATA_DIR:-/data}"
DB_PATH="${DB_PATH:-$DATA_DIR/db/concord.db}"
ARTIFACTS_DIR="$DATA_DIR/artifacts"
BACKUP_DIR="$DATA_DIR/backups"

mkdir -p "$(dirname "$DB_PATH")"
mkdir -p "$ARTIFACTS_DIR"

echo "[Restore] Starting restore..."

# Determine which backup to restore. A named backup must be a plain
# filename inside the backup directory — no path traversal.
if [ "${1:-}" != "" ]; then
  case "$1" in
    */*|*\\*|..|.)
      echo "[Restore] ERROR: backup name must be a plain filename: $1"
      exit 1
      ;;
  esac
  BACKUP_FILE="$BACKUP_DIR/$1"
else
  # Find latest DB backup (prefer compressed)
  BACKUP_FILE=$(ls -t "$BACKUP_DIR"/concord-*.db.gz 2>/dev/null | head -1 || echo "")
  if [ -z "$BACKUP_FILE" ]; then
    BACKUP_FILE=$(ls -t "$BACKUP_DIR"/concord-*.db 2>/dev/null | head -1 || echo "")
  fi
fi

if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
  echo "[Restore] ERROR: No backup found. Available backups:"
  ls -lh "$BACKUP_DIR" 2>/dev/null || echo "  (none)"
  exit 1
fi

echo "[Restore] Using backup: $BACKUP_FILE"

# Decompress if needed
CLEANUP_TEMP=false
if [[ "$BACKUP_FILE" == *.gz ]]; then
  echo "[Restore] Decompressing backup..."
  RESTORE_DB="${BACKUP_FILE%.gz}"
  gunzip -k "$BACKUP_FILE"
  CLEANUP_TEMP=true
else
  RESTORE_DB="$BACKUP_FILE"
fi

# Verify integrity before replacing. Without sqlite3 the backup cannot
# be verified, so refuse unless the operator explicitly accepts the risk.
if [ "${ALLOW_UNVERIFIED_RESTORE:-}" = "1" ]; then
  echo "[Restore] WARNING: restoring UNVERIFIED backup (ALLOW_UNVERIFIED_RESTORE=1)."
elif command -v sqlite3 &>/dev/null; then
  echo "[Restore] Running integrity check..."
  RESULT=$(sqlite3 "$RESTORE_DB" "PRAGMA integrity_check;" 2>&1)
  FK_RESULT=$(sqlite3 "$RESTORE_DB" "PRAGMA foreign_key_check;" 2>&1)
  if [ "$RESULT" = "ok" ] && [ -z "$FK_RESULT" ]; then
    echo "[Restore] Integrity check: OK"
  else
    echo "[Restore] INTEGRITY CHECK FAILED: $RESULT $FK_RESULT"
    echo "[Restore] Aborting restore."
    if [ "$CLEANUP_TEMP" = true ]; then rm -f "$RESTORE_DB"; fi
    exit 1
  fi
else
  echo "[Restore] ERROR: sqlite3 not found; cannot verify backup integrity."
  echo "[Restore] Install sqlite3, or set ALLOW_UNVERIFIED_RESTORE=1 to accept the risk."
  if [ "$CLEANUP_TEMP" = true ]; then rm -f "$RESTORE_DB"; fi
  exit 1
fi

# Stage the restored database beside the target, then swap. The old
# database's -wal/-shm sidecars must move with it: leaving them beside
# the restored file would replay stale WAL frames into the restore.
STAGED_DB="$DB_PATH.restore-staged"
cp "$RESTORE_DB" "$STAGED_DB"

# Backup current before replacing (including its WAL sidecars)
if [ -f "$DB_PATH" ]; then
  echo "[Restore] Moving current DB to $DB_PATH.pre-restore"
  mv "$DB_PATH" "$DB_PATH.pre-restore"
  for suffix in wal shm; do
    if [ -f "$DB_PATH-$suffix" ]; then
      mv "$DB_PATH-$suffix" "$DB_PATH.pre-restore-$suffix"
    fi
  done
fi
# No stale sidecars may remain beside the restored database.
rm -f "$DB_PATH-wal" "$DB_PATH-shm"

mv "$STAGED_DB" "$DB_PATH"
echo "[Restore] Database restored"

# Clean up temp decompressed file
if [ "$CLEANUP_TEMP" = true ]; then
  rm -f "$RESTORE_DB"
fi

# Restore artifacts (find matching timestamp)
BACKUP_BASENAME=$(basename "$BACKUP_FILE")
BACKUP_TIMESTAMP=$(echo "$BACKUP_BASENAME" | sed 's/concord-\(.*\)\.db\(\.gz\)\?/\1/')
BACKUP_TAR="$BACKUP_DIR/artifacts-$BACKUP_TIMESTAMP.tar.gz"

if [ -f "$BACKUP_TAR" ]; then
  echo "[Restore] Restoring artifacts from $BACKUP_TAR..."
  tar -xzf "$BACKUP_TAR" -C "$DATA_DIR"
  echo "[Restore] Artifacts restored"
else
  echo "[Restore] No matching artifact archive found for timestamp $BACKUP_TIMESTAMP — skipping"
fi

echo "[Restore] Done."
