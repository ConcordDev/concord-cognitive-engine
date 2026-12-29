# Client hosting ops kit

Templates and dry-run tooling only — nothing here installs or runs
itself. An operator reviews, copies to the node, and applies.

Deployed layout (what the systemd units expect): copy this whole
directory to `/opt/client-hosting/` on the node — `watchdog.mjs` plus
its vendored sibling validator `client-registry.mjs` must stay beside
each other; the watchdog has no repo imports and runs from that bare
copy alone. Create `/opt/client-hosting/clients.json` from the
example, copy `systemd/*.service`/`*.timer` to `/etc/systemd/system/`,
and let `bootstrap-node.sh --apply` provision
`/opt/client-hosting/state` (its self-check imports each installed
unit's ExecStart script as the ops user and verifies the
`--registry`/`--status-file` paths, so a partial copy fails loudly
instead of crash-looping).

- `clients.schema.json` / `clients.example.json` — registry shape.
  Copy the example to `clients.json` on the node; keep real client
  entries out of the public repo.
- `client-registry.mjs` — vendored registry validator (verbatim
  copy of the server validator, parity-pinned in tests) so the
  deployed watchdog is self-contained.
- `watchdog.mjs` — 60s container watchdog. Dry-run unless `--apply`
  (restarts/alerts only; the status snapshot is always written).
  A running container with a registry `port` is also probed at
  `http://127.0.0.1:<port><healthPath>`; inspect failures read as
  unknown, never as a crash. Checks run with bounded concurrency
  (default 8); the snapshot is stamped at tick completion. Failed
  restarts enter crash history like successful ones. Repeat-crash
  alert via `$WATCHDOG_ALERT_WEBHOOK`, suppressed for 10 minutes
  after a delivered alert.
- Status wire: the watchdog writes `--status-file`
  (or `$CLIENT_HOSTING_STATUS_FILE`, e.g.
  `/opt/client-hosting/state/status.json`) atomically each tick.
  Point the server's `CLIENT_HOSTING_STATUS_FILE` at the same file;
  the public status page then aggregates it (identities stay on
  disk; snapshots older than 5 minutes decay to unknown).
- `systemd/` — watchdog service, uptime check service+timer, support
  placeholder (disabled template). Review paths/users before enabling.
- `bootstrap-node.sh` — node hardening. Dry-run by default; `--apply`
  requires root plus a tailnet interface or `--ssh-from CIDR`.
  Zero public inbound ports, key-only SSH, non-root ops user,
  chmod-600 secrets, unattended upgrades, encrypted backup hook
  template (never overwrites operator edits). `--ssh-from` must be a
  real non-world CIDR, and `--apply` refuses if it would cut the
  operator's live SSH session. It provisions the state directory
  (`/opt/client-hosting/state`, 0700, ops-owned — the units'
  `ReadWritePaths`), the `docker` group, and the ops user's membership
  in it (the units carry `SupplementaryGroups=docker`; docker group
  membership is root-equivalent via the socket, accepted for the
  watchdog's inspect/restart job). Pre-existing broad UFW allows
  (Anywhere/world inbound or forwarded, including interface-form
  route rules like `Anywhere on eth0` and commented rules — the
  trailing `# <comment>` suffix is stripped before the audit, so
  comment text cannot hide a broad source or spoof an exemption —
  unless the ingress interface
  is `tailscale0`) are audited and deleted after the restricted SSH
  rule lands. With `--clients <registry>` it also
  creates each enabled client's `--internal` Docker network
  (`client-<id>`) and applies memory/CPU caps via `docker update`;
  an existing non-internal network is recreated when empty and fails
  the self-check when containers are attached (never yanked);
  moving a running container onto its network is a recreate the
  operator does explicitly. The registry is validated strictly
  (types, unknown keys, duplicate ids/containers/ports — parity with
  `server/lib/client-registry.js`) before any mutation. `--apply`
  ends with a self-check of the effective state — `sshd -T` key-only
  (drop-in is `10-` prefixed so it wins first-value semantics), UFW
  active/default-deny incoming+routed/no broad inbound or forwarded allows, state/secrets dirs, docker
  access as the ops user, installed units' `SupplementaryGroups` and ExecStart load/paths,
  every client network `Internal=true` — and exits nonzero on any
  FAIL. Re-running is idempotent.
