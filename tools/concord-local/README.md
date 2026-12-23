# Concord Local — Tier 2 daemon

Paired local companion: Concord works on real files in folders you grant,
under the autonomy doctrine — diff-before-write, local approval gates,
snapshots/rollback, never-list, device-signed receipts. Outbound-only:
the daemon dials the server, it never listens on a port.

Zero dependencies, Node ≥ 20 ESM. macOS / Windows / Linux
(docs/INSTALL-WINDOWS.md, docs/INSTALL-LINUX.md, packaging/).

## Quick start

```sh
# 1. In Concord: Settings → Devices → pair a device, get a code.
node bin/concord-local.mjs pair <code> --server https://your-concord.example

# 2. Grant a folder (default mode read+propose: diffs only, never applies).
node bin/concord-local.mjs grant add ~/my-project
node bin/concord-local.mjs grant add ~/my-project --mode read+write --exec

# 3. Run the daemon.
node bin/concord-local.mjs run

# Any time, locally, even offline:
node bin/concord-local.mjs pause        # instant kill switch
node bin/concord-local.mjs approvals list
node bin/concord-local.mjs approvals approve <id>
node bin/concord-local.mjs status
```

State lives in `~/.concord-local/` (override `CONCORD_LOCAL_HOME` or
`--config-dir`). The device private key + token live in the OS credential
store when its CLI answers — macOS Keychain (`security`), Windows DPAPI
(PowerShell `ConvertFrom-SecureString`, CurrentUser scope), Linux libsecret
(`secret-tool`) — else an encrypted file (scrypt + AES-256-GCM; passphrase
from `CONCORD_LOCAL_PASSPHRASE` or a generated 0600 keyfile). `status`
reports which as `storageKind` (`macos-keychain` / `windows-dpapi` /
`linux-libsecret` / `encrypted-file-*`) — the fallback is never dressed up
as an OS store.

## 3D printers

A part you designed in ConKay can go to your own printer. Concord Local slices it
with your slicer and your settings, asks you, and only then sends it.

```sh
# 1. Add the printer. It must answer before it is saved. The size is the plate: width x depth x height in mm.
concord-local printer add klipper 192.168.1.50 --size 235x235x250 --name "Ender"

# 2. Point it at your slicer.
concord-local printer slicer "Ender" /usr/bin/prusa-slicer

# 3. For each material you use, give it the settings file you saved from your slicer.
concord-local printer material "Ender" PLA ~/slicer/ender-pla.ini

concord-local printer status "Ender"
concord-local            # keep the daemon running to print from Concord
```

| Family | Works with | Where the code comes from |
|---|---|---|
| `klipper` | Any printer running Klipper with Moonraker | Moonraker's API key, only if yours asks for one |
| `octoprint` | Any printer plugged into OctoPrint | OctoPrint: Settings, Application Keys |
| `prusalink` | Prusa printers with PrusaLink | The API key in PrusaLink's settings |
| `flashforge` | FlashForge printers in LAN-only mode | The check code and serial number on the printer's screen |

Any other printer: download the design's files in ConKay and open them in your slicer.

**Getting the settings files.** In PrusaSlicer, pick your printer, filament and print
settings, then File, Export, Export Config (one `.ini`). In OrcaSlicer, export the
machine, process and filament presets and give all three `.json` files.

**What has been tried.** Every family is tested against a stand-in that answers the way
the family's documentation says. None has been tried on a real printer yet. PrusaSlicer has
been run for real; OrcaSlicer's command line has not. Stay with the first print.

**What keeps it safe.**

- Starting or resuming a print always needs your yes, on this computer or in Concord. One yes is one print.
  A yes given in Concord needs a signing key on the server (`node scripts/generate-receipt-signing-key.mjs <file>`,
  once, by whoever runs it). Without one, approve here: `concord-local approvals list`, then `approve <id>`.
- Pausing and stopping happen at once.
- It refuses a print that would run off the plate, a busy printer, and, where the
  printer can tell, the wrong material in its first slot. It looks again after your yes.
- It reports what the printer says, not what it was told. If the printer does not confirm, you are told to go and look.
- The printer's code and address never leave this computer.
- It cannot see the plate. Check it is empty before you say yes.

## Safety model (enforced on-device)

- **Grants**: named folders, mode `read` / `read+propose` (default) /
  `read+write`, plus a separate `exec` boolean. Nothing outside a grant is
  visible; realpath containment refuses symlink escapes.
- **Never-list**: `.env*`, `*.pem`/`*.key`, `.ssh`/`.aws`/`.gnupg`, `.git`
  internals, `credentials*`, `secrets/` — refused indistinguishably from
  "not found", hidden from listings/search/watch.
- **Approvals**: applying a write and running a command ALWAYS need an
  approval: local (`approvals approve <id>` at this machine) or a phone
  approval token — Ed25519-signed by a locally pinned approver key, bound to
  the exact args hash + device + workspace, single-use, ≤10-min expiry,
  delivered only via the server call context (docs/APPROVAL-TOKEN.md). A
  token only satisfies the gate; grant mode, never-list and the exec
  allowlist are checked first, so it cannot widen any of them. Invalid
  tokens are recorded and the local wait continues. Approval-shaped fields
  in tool input are stripped unread — the model cannot approve its own
  actions. Pin the approver key at pairing or via
  `approvals trust-key <base64-pubkey>`; no pinned key = remote approval
  refused.
- **Writes**: diff first (`propose`), pre-write snapshot, conflict-stop if
  the file moved, atomic rename, verify-after-write with rollback.
  `rollback <snapshotId>` restores. Binary content uses chunked
  transfers: `propose-binary-chunk` stages base64 chunks (≤512 KiB
  decoded, ≤128 chunks, ≤32 MiB total) under the config dir — never the
  workspace — bound to one grant+path+sha256, each chunk hash-verified,
  expiring after 24 h; `write-binary` assembles and verifies the whole
  sha256 before approval, then applies under the same rules as a text
  write (approval shows a name/size/hash manifest, no fabricated diff).
  Executable extensions (`.exe .dll .so .dylib .sh .bat .cmd .ps1 .msi
  .com .scr`) are refused (`executable_refused`).
- **Patch ops**: `propose-patch` / `apply-patch` edit one existing text
  file from structured hunks `{startLine, deleteCount, insertLines,
  contextBefore?, contextAfter?}` or strict single-file unified diff
  text (`patchText`). `baseHash` (sha256 read) is required; context and
  deleted lines must match exactly — stale patches conflict-stop, never
  fuzzy-apply. Apply rides the same approval/snapshot/rollback gate as
  a full-content write, with `patchHash` bound into the approval args.
  Create/delete/rename diffs are refused.
- **Binary read-back**: `read-binary-open` always asks local approval
  bound to `{path, totalBytes, sha256}` (≤32 MiB), then mints a 1-hour
  read token (stored hashed, bound to grant+path+sha256);
  `read-binary-chunk` serves ≤256 KiB hash-verified chunks and dies
  with `conflict` if the file changed since approval.
- **Data analyze**: `data_analyze` profiles CSV/JSON, SQLite
  (read-only via `node:sqlite` when present, else honest
  `NOT_COMPUTED`), and Parquet (footer metadata only — data pages
  never decoded, column min/max statistics withheld as raw values)
  on-device and returns aggregates ONLY —
  objects or `{rows:[...]}`) on-device and returns aggregates ONLY —
  per column `{name, type, nulls, distinct, distinctCapped, numeric?,
  piiWarning?}`, never a raw value or sample (`egress:
  'aggregates-only'`, `rawRowsReturned: false`). Read-class: no
  approval, allowed in `read` mode. Caps: file ≤8 MiB, rows ≤100,000 /
  columns ≤100 (profiled prefix, `truncated:true`), distinct capped at
  1000. Numeric min/max/mean are suppressed below 5 non-null values
  (small-n), and PII-ish column names (email/phone/ssn/name/address/
  dob/passport/card/account/password/token/…) carry a `piiWarning`.
- **Hardlinks**: a hardlink inside a grant can alias a file outside it
  (same inode; path containment cannot see the other name). Read/list/
  search flag hardlinked files (`hardlink:true`, `nlink`, warning —
  content may alias outside the grant). Applying a write to one needs
  an explicit **local** approval whose detail carries the warning
  (phone tokens cannot satisfy it; a link-count change during the
  approval wait stops the write). `grant add --strict-hardlink`
  refuses even reading hardlinked files.
- **Exec**: argv only, no shell. Per-workspace allowlist (default
  `git status|diff|log`, `npm test`, `node <script-in-workspace>`;
  `node -e` and git config/dir escapes refused), cwd containment,
  scrubbed environment, timeout + output caps. When an OS sandbox
  wrapper is present the command runs through it — `prlimit` (Linux:
  CPU/address-space/file-size/process/open-file limits), else
  `firejail` (Linux: rlimits + no-new-privs + caps dropped), else
  `sandbox-exec` (macOS profile: no reads under `$HOME` outside the
  grant, no writes outside grant/tmp). The approval detail, result,
  and signed receipt label `sandbox:{kind, applied}` — a wrapper that
  is present but broken refuses the exec rather than downgrading, and
  `grant add --no-sandbox` is the explicit per-workspace opt-out
  (labelled `workspace_opt_out`). Resource limits are not filesystem
  isolation on Linux; approval + allowlist remain the gate there.
- **Receipts**: every call, executed or refused, returns a
  `concord-local-tier2-receipt/1` signed with the device Ed25519 key
  (canonical `sorted-json-v1`): tool, args hash, workspace, before/after
  hashes, exit code, snapshot id. No file content, ever.
- **Pause/revoke**: pause is a local file flag, instant and offline.
  Server-side revoke (401) stops the daemon and wipes the token.

## Protocol (pinned with the server/UI lanes)

```
POST {server}/api/local/pair/claim   {code, deviceName, platform, publicKeyB64}
                                     -> {deviceId, deviceToken, userId}
     publicKeyB64 = raw 32-byte Ed25519 public key, base64
Auth: Authorization: Bearer <deviceToken>  +  x-device-id: <deviceId>
POST /api/local/device/heartbeat     {grants:[{id,name,mode,exec}], paused, version, watchEvents}
GET  /api/local/device/poll?wait=20000
                                     -> {call: null | {id, tool, input, context, expiresAt}}
POST /api/local/device/result        {callId, result}   // result.receipt attached
```

Tools: `file_read {op:list|read|search|read-binary-open|read-binary-chunk, path, query, workspaceId?}`,
`file_write {op:propose-patch|apply-patch, path, baseHash, patch|patchText, workspaceId?}`,
`data_analyze {path, workspaceId?}` → aggregates-only profile (above),
`file_write {op:propose|write, path, content, workspaceId?}`,
`file_write {op:propose-binary-chunk, path, transferId, chunkIndex,
chunkCount, totalBytes, sha256, chunkSha256, dataBase64, workspaceId?}`
→ `{complete, applied:false, path, totalBytes, sha256, …}` once the
assembled bytes verify, and `file_write {op:write-binary, path,
transferId, sha256, totalBytes, workspaceId?}` to apply behind approval,
`code_execute {command:[argv...], cwd?, timeoutMs?, workspaceId?}`,
`local.challenge {nonce, workspaceId}` → `{workspaceId, rootHash:
sha256(realpath of grant root), nonce}` + device-signed receipt
binding all three (root path itself never sent; server root
spot-check).
Results are `{ok:true, ...}` or `{ok:false, errorCode, message}` plus the
signed `receipt`. File-watch events (`{workspaceId, path, kind, hash, at}` — kind derived
from disk truth, hash for ≤1 MiB contained non-symlink files,
debounced, no content) ride the heartbeat body as `watchEvents` (also the
poll query and result body when pending).

## Packaging, signing, updates

`packaging/build.sh` / `build.ps1` produce a bundle + `.sha256` sidecar;
`install.sh` / `install.ps1` and matching uninstallers are in `packaging/`.
Signing/notarization scripts are env-gated and sign nothing without real
credentials — current builds are **unsigned**, labelled as such
(docs/SIGNING.md). `concord-local update check --manifest <https-url>`
verifies a signed update manifest against a locally pinned key and reports;
it never downloads-and-runs anything.

## Tests

```sh
node --test tests/*.test.mjs
```

Pairing/heartbeat/poll/result run against a mock server implementing the
pinned protocol; the e2e suite approves writes/exec through the real CLI.
