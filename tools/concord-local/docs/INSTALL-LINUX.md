# Concord Local on Linux — install

Requirements: Node.js ≥ 20. Optional but recommended: `secret-tool`
(libsecret) with a running secret service (GNOME Keyring / KWallet) for
OS-store key storage.

```sh
# Debian/Ubuntu
sudo apt install nodejs libsecret-tools   # nodejs must be >= 20; see nodejs.org if distro is older
# Fedora
sudo dnf install nodejs libsecret
```

## Install

```sh
tar -xzf concord-local-<version>-linux.tar.gz
cd concord-local-<version>-linux
./packaging/install.sh
concord-local status
```

Installs to `~/.local/share/concord-local`, launcher symlink in
`~/.local/bin` (the script tells you if that is not on your PATH).

## Pair and run

```sh
# In Concord: Settings -> Devices -> pair a device, get a code.
concord-local pair <code> --server https://your-concord.example
concord-local grant add ~/my-project                 # read+propose default
concord-local grant add ~/my-project --mode read+write --exec
concord-local run
```

State lives in `~/.concord-local`. The device private key + token go to the
**libsecret** store via `secret-tool` when a secret service answers
(`storageKind: linux-libsecret`). Headless/no D-Bus session = encrypted-file
fallback, labelled `encrypted-file-*` in `concord-local status` — never
dressed up as the keyring. On a headless box, set
`CONCORD_LOCAL_PASSPHRASE` in the daemon's environment so the fallback does
not rely on the generated keyfile beside it.

## Run as a user service (optional)

```ini
# ~/.config/systemd/user/concord-local.service
[Unit]
Description=Concord Local daemon
After=network-online.target

[Service]
ExecStart=%h/.local/bin/concord-local run
Restart=on-failure

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now concord-local
```

Note: libsecret needs your login session's D-Bus/keyring; a user service
started at login has it, a lingering service may not — check
`concord-local status` for the storage label you actually got.

## Uninstall

```sh
./packaging/uninstall.sh           # program only, keeps state
./packaging/uninstall.sh --purge   # also removes key + grants + libsecret entry
```

Revoke the device in Concord Settings → Devices as well.
