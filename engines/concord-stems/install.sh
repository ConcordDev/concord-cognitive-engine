#!/usr/bin/env bash
# Install Concord's stem splitter (Spleeter 2.4.2, MIT code and weights).
#
#   engines/concord-stems/install.sh [VENV_DIR]
#
# VENV_DIR defaults to ~/.concord/venvs/stems, which the server finds by
# itself. Anywhere else: set CONCORD_STEMS_PYTHON=<VENV_DIR>/bin/python for
# the backend. Needs Python 3.8 to 3.11 (TensorFlow 2.12, which Spleeter
# pins, has no wheels for 3.12+). Runs on CPU; no GPU or ffmpeg needed.
# Downloads ~2 GB of wheels and the 4stems-16kHz weights (~200 MB).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV="${1:-$HOME/.concord/venvs/stems}"

PY=""
for c in python3.11 python3.10 python3.9 python3.8 python3; do
  if command -v "$c" >/dev/null 2>&1; then
    v="$("$c" -c 'import sys; print("%d.%d" % sys.version_info[:2])')"
    case "$v" in 3.8|3.9|3.10|3.11) PY="$c"; break;; esac
  fi
done
if [ -z "$PY" ]; then
  echo "Spleeter needs Python 3.8 to 3.11; none found. Install python3.11 and python3.11-venv." >&2
  exit 1
fi

echo "Creating $VENV with $PY"
"$PY" -m venv "$VENV"
"$VENV/bin/pip" install --no-cache-dir --upgrade pip
"$VENV/bin/pip" install --no-cache-dir "spleeter==2.4.2"

# Fetch the weights now so the first split doesn't wait on a download.
# They land in $VENV/pretrained_models, where the server points MODEL_PATH.
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
"$VENV/bin/python" -I - "$TMP/silence.wav" <<'PY'
import struct, sys
rate, frames = 44100, 44100
data = b"\x00\x00" * frames * 2
hdr = b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVE"
hdr += b"fmt " + struct.pack("<IHHIIHH", 16, 1, 2, rate, rate * 4, 4, 16)
hdr += b"data" + struct.pack("<I", len(data))
open(sys.argv[1], "wb").write(hdr + data)
PY
MODEL_PATH="$VENV/pretrained_models" TF_CPP_MIN_LOG_LEVEL=3 \
  "$VENV/bin/python" -I "$HERE/separate.py" "$TMP/silence.wav" "$TMP/out" 2>/dev/null | tail -1

echo
if [ "$VENV" = "$HOME/.concord/venvs/stems" ]; then
  echo "Installed. The backend finds it on its own; restart the backend to pick it up."
else
  echo "Installed. Start the backend with CONCORD_STEMS_PYTHON=$VENV/bin/python"
fi
