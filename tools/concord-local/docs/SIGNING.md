# Signing, notarization, and updates — honest state

**Nothing is signed yet.** No Apple Developer ID, no Authenticode
certificate, and no update-signing key exist for Concord Local today. The
scripts in `packaging/` are env-gated: without real credentials they print
what is missing, exit non-zero, and sign nothing. Any published bundle must
be labelled **unsigned** until the relevant step below has actually run.
There is no fake signing anywhere in this tree.

## Build

```sh
packaging/build.sh        # macOS/Linux -> dist/*.tar.gz + .sha256
packaging\build.ps1       # Windows     -> dist/*.zip + .sha256
```

The bundle is zero-dependency Node ESM + launcher (Node ≥ 20 required on the
target). A single-binary build (Node SEA or similar) is future work; it
changes what gets signed, not the process below.

## macOS (Developer ID + notarization)

Needs: Apple Developer Program membership ($99/yr), a "Developer ID
Application" certificate in the build machine's keychain, and a notarytool
keychain profile:

```sh
xcrun notarytool store-credentials concord-local-notary \
  --apple-id <apple-id> --team-id <TEAMID> --password <app-specific-password>
APPLE_SIGNING_IDENTITY="Developer ID Application: <Name> (<TEAMID>)" \
APPLE_NOTARY_PROFILE=concord-local-notary \
  packaging/sign-macos.sh dist/concord-local-<version>-darwin.tar.gz
```

The script codesigns the launcher (hardened runtime + timestamp), verifies,
submits a zip to notarytool and waits. Limits, plainly: Gatekeeper treatment
of tarball-extracted script bundles is weak, and stapling does not apply to
tarballs. The artifact that earns full Gatekeeper trust is a signed +
notarized `.pkg`/`.app` around a real binary — do that when the binary build
lands; this script is the interim shape, not a substitute claim.

## Windows (Authenticode)

Needs: an OV/EV code-signing certificate (EV = hardware token or cloud HSM;
budget real money and identity vetting time), Windows SDK for `signtool.exe`.

```powershell
$env:WINDOWS_CERT_THUMBPRINT = '<thumbprint in CurrentUser\My>'
# or: $env:WINDOWS_PFX_PATH = 'C:\path\cert.pfx'; $env:WINDOWS_PFX_PASSWORD = '...'
packaging\sign-windows.ps1 -Files dist\concord-local.exe
```

`.zip`/`.cmd`/`.mjs` are not Authenticode-signable; the script skips them
plainly and signs `.exe`/`.msi`/`.dll` with SHA-256 + RFC3161 timestamp, then
verifies. Until a binary/.msi build exists, Windows bundles ship unsigned
and SmartScreen will say so — label them that way.

## Linux

No platform signing gate. Publish the `.sha256` sidecar and, once a release
key exists, a detached signature over the tarball; the update manifest
(below) is the integrity anchor either way.

## Updates (signed manifest, verify-only daemon)

The daemon never downloads-and-runs an update. `concord-local update check
--manifest <https-url>` fetches a manifest, verifies its Ed25519 signature
against a **locally pinned** update key (`updatePublicKeyB64` in
`device.json`, or `CONCORD_LOCAL_UPDATE_PUBKEY`), and reports whether a newer
version exists with the platform artifact's URL + sha256. No pinned key =
check refused. Installing is a deliberate local act (re-run the install
script); downloaded bytes must match the manifest sha256 first
(`verifyArtifactSha256` in `lib/update.mjs`).

Manifest (signature over `concord-local-update/1\n` + canonical JSON of the
manifest without `signature`; canonical = sorted-json-v1):

```json
{
  "schema": "concord-local-update/1",
  "version": "0.3.0",
  "releasedAt": "2026-12-21T00:00:00Z",
  "artifacts": [
    { "platform": "linux", "url": "https://…/concord-local-0.3.0-linux.tar.gz",
      "sha256": "<hex>", "size": 12345 }
  ],
  "signature": { "alg": "Ed25519", "canon": "sorted-json-v1", "signature": "<base64>" }
}
```

Release checklist: build → sign/notarize where credentials exist →
recompute `.sha256` sidecars **after** signing → write manifest with those
hashes → sign manifest with the offline update key → publish manifest +
artifacts over https. The update private key stays offline; the daemon only
ever pins the public half.
