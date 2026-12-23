#!/bin/sh
# Uninstall Concord Local (macOS/Linux). Removes the program + launcher.
# State (~/.concord-local: grants, approvals, snapshots, device key) is kept
# unless --purge is given; purge also tries to delete the OS-store secret.
set -eu
DEST="${CONCORD_LOCAL_INSTALL_DIR:-$HOME/.local/share/concord-local}"
BIN_DIR="${CONCORD_LOCAL_BIN_DIR:-$HOME/.local/bin}"
rm -f "$BIN_DIR/concord-local"
rm -rf "$DEST"
echo "removed program: $DEST"
if [ "${1:-}" = "--purge" ]; then
  if [ -x "$DEST/concord-local" ]; then :; fi
  # Best-effort OS-store cleanup (macOS keychain / Linux libsecret).
  security delete-generic-password -a concord-local -s com.concord.local.device 2>/dev/null || true
  secret-tool clear service com.concord.local.device account concord-local 2>/dev/null || true
  rm -rf "${CONCORD_LOCAL_HOME:-$HOME/.concord-local}"
  echo "purged state: ${CONCORD_LOCAL_HOME:-$HOME/.concord-local} (device key + grants gone; re-pair to use again)"
else
  echo "kept state: ${CONCORD_LOCAL_HOME:-$HOME/.concord-local} (use --purge to remove key + grants too)"
fi
