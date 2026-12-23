#!/bin/sh
# Build a Concord Local release bundle (macOS/Linux).
#
# Honest shape: zero-dependency Node ESM, so the bundle is the source tree
# plus a launcher. It requires Node >= 20 on the target machine — no bundled
# runtime is faked. Output: dist/concord-local-<version>-<platform>.tar.gz
# plus a .sha256 sidecar (the hash that goes in the signed update manifest).
set -eu
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
PLATFORM=$(node -p "process.platform")
NAME="concord-local-${VERSION}-${PLATFORM}"
DIST="dist"
STAGE="${DIST}/${NAME}"
rm -rf "${STAGE}"
mkdir -p "${STAGE}"
cp -R bin lib docs packaging README.md package.json "${STAGE}/"
# Tests and build output do not ship.
rm -rf "${STAGE}/dist"
cat > "${STAGE}/concord-local" <<'LAUNCHER'
#!/bin/sh
# Resolve symlinks (install.sh links this into ~/.local/bin).
SELF="$0"
while [ -L "$SELF" ]; do
  DIR=$(cd "$(dirname "$SELF")" && pwd)
  SELF=$(readlink "$SELF")
  case "$SELF" in /*) ;; *) SELF="$DIR/$SELF" ;; esac
done
exec node "$(cd "$(dirname "$SELF")" && pwd)/bin/concord-local.mjs" "$@"
LAUNCHER
chmod +x "${STAGE}/concord-local" "${STAGE}/bin/concord-local.mjs"
tar -czf "${DIST}/${NAME}.tar.gz" -C "${DIST}" "${NAME}"
if command -v sha256sum >/dev/null 2>&1; then
  (cd "${DIST}" && sha256sum "${NAME}.tar.gz" > "${NAME}.tar.gz.sha256")
else
  (cd "${DIST}" && shasum -a 256 "${NAME}.tar.gz" > "${NAME}.tar.gz.sha256")
fi
echo "built ${DIST}/${NAME}.tar.gz"
cat "${DIST}/${NAME}.tar.gz.sha256"
echo "unsigned build — sign per docs/SIGNING.md before publishing"
