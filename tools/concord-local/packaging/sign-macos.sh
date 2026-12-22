#!/bin/sh
# Sign + notarize a macOS bundle. ENV-GATED: without real Apple credentials
# this exits with instructions and signs NOTHING. There is no fake signing.
#
# Required env:
#   APPLE_SIGNING_IDENTITY  e.g. "Developer ID Application: Name (TEAMID)"
#   APPLE_NOTARY_PROFILE    notarytool keychain profile name, created once via:
#     xcrun notarytool store-credentials <profile> \
#       --apple-id <id> --team-id <TEAMID> --password <app-specific-password>
# Usage: packaging/sign-macos.sh dist/concord-local-<version>-darwin.tar.gz
# Note: the bundle is Node ESM + launcher script. codesign applies to the
# launcher; a future single-binary build signs the binary the same way.
# Gatekeeper on a tarball-extracted script bundle is limited — the signed,
# notarized artifact that matters long-term is a .pkg/.app (docs/SIGNING.md).
set -eu
ARTIFACT="${1:-}"
if [ -z "$ARTIFACT" ] || [ ! -f "$ARTIFACT" ]; then
  echo "usage: packaging/sign-macos.sh <bundle.tar.gz>" >&2; exit 2
fi
if [ -z "${APPLE_SIGNING_IDENTITY:-}" ] || [ -z "${APPLE_NOTARY_PROFILE:-}" ]; then
  echo "NOT SIGNED: set APPLE_SIGNING_IDENTITY and APPLE_NOTARY_PROFILE (see docs/SIGNING.md)." >&2
  echo "This build remains unsigned; label it as such wherever it is published." >&2
  exit 3
fi
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
tar -xzf "$ARTIFACT" -C "$WORK"
BUNDLE=$(find "$WORK" -maxdepth 1 -type d -name 'concord-local-*' | head -1)
codesign --force --options runtime --timestamp \
  --sign "$APPLE_SIGNING_IDENTITY" "$BUNDLE/concord-local"
codesign --verify --strict "$BUNDLE/concord-local"
# Notarize a zip of the signed bundle, then staple is not applicable to
# tarballs/scripts — the notary ticket is checked online by Gatekeeper for
# quarantined downloads. Keep the submission id in the release notes.
ditto -c -k --keepParent "$BUNDLE" "$WORK/bundle.zip"
xcrun notarytool submit "$WORK/bundle.zip" \
  --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
tar -czf "$ARTIFACT" -C "$WORK" "$(basename "$BUNDLE")"
echo "signed + notarized: $ARTIFACT"
echo "recompute the .sha256 sidecar before publishing the update manifest"
