# Concord Local on Windows — install

Requirements: Windows 10/11, Node.js ≥ 20 (https://nodejs.org). The daemon is
zero-dependency Node ESM; there is no bundled runtime and no installer .msi
yet — the bundle is a zip plus scripts, labelled unsigned until a real
Authenticode certificate signs a future binary build (docs/SIGNING.md).

## Install

```powershell
# 1. Extract the release zip, then from the extracted folder:
powershell -ExecutionPolicy Bypass -File packaging\install.ps1 -AddToPath
# 2. Open a new terminal.
concord-local status
```

Installs to `%LOCALAPPDATA%\ConcordLocal`. `-AddToPath` adds that folder to
your **user** PATH (reversible, no admin). Without it, call
`%LOCALAPPDATA%\ConcordLocal\concord-local.cmd` directly.

## Pair and run

```powershell
# In Concord: Settings -> Devices -> pair a device, get a code.
concord-local pair <code> --server https://your-concord.example
concord-local grant add C:\Users\you\my-project            # read+propose default
concord-local grant add C:\Users\you\my-project --mode read+write --exec
concord-local run
```

State lives in `%USERPROFILE%\.concord-local`. The device private key +
token are protected with **Windows DPAPI** (CurrentUser scope, via
PowerShell `ConvertFrom-SecureString`): the ciphertext blob
(`device-key.dpapi.txt`) only decrypts for your Windows user on this machine.
If PowerShell/DPAPI is unavailable the daemon falls back to an encrypted
file and `concord-local status` says so (`storageKind: encrypted-file-*`) —
it never dresses the fallback up as DPAPI.

## Day to day

```powershell
concord-local pause                 # instant local kill switch, works offline
concord-local approvals list
concord-local approvals approve <id>
concord-local update check --manifest https://your-concord.example/local/update.json
```

Run at logon (optional): Task Scheduler → Create Basic Task → At log on →
`%LOCALAPPDATA%\ConcordLocal\concord-local.cmd` with argument `run`.

## Uninstall

```powershell
powershell -ExecutionPolicy Bypass -File packaging\uninstall.ps1          # keeps state
powershell -ExecutionPolicy Bypass -File packaging\uninstall.ps1 -Purge   # also removes key + grants
```

Revoke the device in Concord Settings → Devices as well; server-side revoke
stops the daemon and wipes its token on next contact.
