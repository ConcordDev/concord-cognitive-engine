#!/bin/sh
# Pre-bundle the two models Concord would otherwise download at runtime,
# so an air-gap image (CONCORD_AIRGAP=1) never needs the network:
#
#   1. Xenova/all-MiniLM-L6-v2 embeddings (@huggingface/transformers,
#      localModelPath layout: <dir>/Xenova/all-MiniLM-L6-v2/...)
#   2. Demucs stem-separation ONNX (<dir>/htdemucs.onnx), pinned to the
#      same revision + SHA-256 as server/lib/studio-stems.js DEMUCS_FILE.
#
# Run at image-build time only (server/Dockerfile, CONCORD_PREBUNDLE_MODELS=1)
# or by hand while connected:
#   sh server/scripts/prebundle-models.sh [target-dir]   # default /opt/concord-models
# Then point CONCORD_MODELS_DIR at that directory.
set -eu

TARGET="${1:-/opt/concord-models}"
EMBED_DIR="$TARGET/Xenova/all-MiniLM-L6-v2"
HF="https://huggingface.co"

mkdir -p "$EMBED_DIR/onnx"

echo "[prebundle] embeddings model -> $EMBED_DIR"
for f in config.json tokenizer.json tokenizer_config.json special_tokens_map.json vocab.txt; do
  curl -fL --retry 3 -o "$EMBED_DIR/$f" "$HF/Xenova/all-MiniLM-L6-v2/resolve/main/$f"
done
# Both precisions: transformers.js picks quantized by default, full
# precision when a caller asks for it. Shipping both keeps the offline
# behaviour identical to the connected one.
for f in onnx/model.onnx onnx/model_quantized.onnx; do
  curl -fL --retry 3 -o "$EMBED_DIR/$f" "$HF/Xenova/all-MiniLM-L6-v2/resolve/main/$f"
done

echo "[prebundle] demucs model -> $TARGET/htdemucs.onnx"
DEMUCS_URL="$HF/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx"
DEMUCS_SHA256="d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"
curl -fL --retry 3 -o "$TARGET/htdemucs.onnx.part" "$DEMUCS_URL"
echo "$DEMUCS_SHA256  $TARGET/htdemucs.onnx.part" | sha256sum -c -
mv "$TARGET/htdemucs.onnx.part" "$TARGET/htdemucs.onnx"

echo "[prebundle] done: $(du -sh "$TARGET" | cut -f1) in $TARGET"
