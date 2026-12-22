#!/bin/sh
# Install Concord Local from an extracted bundle (macOS/Linux).
# Installs to ~/.local/share/concord-local, launcher symlink in ~/.local/bin.
# Config/state (~/.concord-local) is created by the daemon, not here.
set -eu
SRC=$(cd "$(dirname "$0")/.." && pwd)
DEST="${CONCORD_LOCAL_INSTALL_DIR:-$HOME/.local/share/concord-local}"
BIN_DIR="${CONCORD_LOCAL_BIN_DIR:-$HOME/.local/bin}"

if ! command -v node >/dev/null 2>&1; then
  echo "error: Node.js >= 20 is required and was not found on PATH." >&2
  echo "Install it from https://nodejs.org then re-run." >&2
  exit 1
fi
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "error: Node >= 20 required, found $(node --version)." >&2
  exit 1
fi

mkdir -p "$DEST" "$BIN_DIR"
# Copy the bundle (not dist/, not this installer's own leftovers).
for item in bin lib docs packaging README.md package.json concord-local; do
  if [ -e "$SRC/$item" ]; then cp -R "$SRC/$item" "$DEST/"; fi
done
chmod +x "$DEST/concord-local" "$DEST/bin/concord-local.mjs" 2>/dev/null || true
ln -sf "$DEST/concord-local" "$BIN_DIR/concord-local"
echo "installed: $BIN_DIR/concord-local -> $DEST"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "note: $BIN_DIR is not on your PATH; add it or call $BIN_DIR/concord-local directly." ;;
esac
echo "next: in Concord, Settings -> Devices -> pair, then:"
echo "  concord-local pair <code> --server https://your-concord.example"
echo "  concord-local grant add ~/my-project"
echo "  concord-local run"
