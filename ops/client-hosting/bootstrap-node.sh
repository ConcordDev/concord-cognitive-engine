#!/usr/bin/env bash
# bootstrap-node.sh — idempotent client-hosting node hardening.
#
# DRY-RUN BY DEFAULT: prints every step, changes nothing.
# Real changes require BOTH --apply and root, run by the operator
# on the target node. Never run --apply from automation.
#
#   ./bootstrap-node.sh [--dry-run]          # print plan (default)
#   sudo ./bootstrap-node.sh --apply         # operator only
#   sudo ./bootstrap-node.sh --apply --ssh-from 203.0.113.0/24
#   ./bootstrap-node.sh --clients /opt/client-hosting/clients.json
#
# Zero public ports: UFW default-denies inbound; SSH is allowed only
# on the tailscale0 interface when present, or from an explicit
# --ssh-from CIDR. With neither, --apply refuses (no lockout, no
# silently-open SSH). --ssh-from is validated as a real, non-world
# CIDR. If the operator's live SSH session would fall outside the
# new rule, --apply refuses before touching anything (dry-run warns).
# All inputs are validated before the first mutation. Pre-existing
# broad UFW allows (Anywhere/world) are audited and deleted; per-client
# Docker networks are verified Internal=true (recreated when empty,
# never yanked from attached containers). --apply ends with a
# self-check of the EFFECTIVE state (sshd -T, UFW, networks, state
# dir, docker access, installed units) and exits nonzero on any FAIL.
set -euo pipefail

APPLY=0
SSH_FROM=""
CLIENTS_FILE="${CLIENTS_FILE:-/opt/client-hosting/clients.json}"
CLIENTS_EXPLICIT=0
OPS_USER="${OPS_USER:-concord-ops}"
SECRETS_DIR="${SECRETS_DIR:-/opt/client-hosting/secrets}"
STATE_DIR="${STATE_DIR:-/opt/client-hosting/state}"
BACKUP_HOOK="${BACKUP_HOOK:-/opt/client-hosting/backup-hook.sh}"
# 10- prefix: sshd uses the FIRST obtained value, so the drop-in must
# sort before vendor/cloud drop-ins (50-*) to actually take effect.
SSHD_DROPIN="${SSHD_DROPIN:-/etc/ssh/sshd_config.d/10-client-hosting.conf}"
AUTO_UPGRADES_FILE="${AUTO_UPGRADES_FILE:-/etc/apt/apt.conf.d/20auto-upgrades}"
SYSTEMD_UNIT_DIR="${SYSTEMD_UNIT_DIR:-/etc/systemd/system}"
UFW_BIN="${UFW_BIN:-ufw}"
DOCKER_BIN="${DOCKER_BIN:-docker}"
SSHD_BIN="${SSHD_BIN:-sshd}"
SYSTEMCTL_BIN="${SYSTEMCTL_BIN:-systemctl}"
SELF_CHECK_FAILURES=()

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) APPLY=0 ;;
    --apply) APPLY=1 ;;
    --ssh-from)
      if [ $# -lt 2 ] || [ -z "${2:-}" ]; then
        echo "--ssh-from requires a CIDR argument" >&2; exit 2
      fi
      shift; SSH_FROM="$1" ;;
    --clients)
      if [ $# -lt 2 ] || [ -z "${2:-}" ]; then
        echo "--clients requires a path argument" >&2; exit 2
      fi
      shift; CLIENTS_FILE="$1"; CLIENTS_EXPLICIT=1 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

run() {
  if [ "$APPLY" -eq 1 ]; then
    echo "+ $*"
    "$@"
  else
    echo "[dry-run] $*"
  fi
}
write_file() { # path mode ; content on stdin
  local path="$1" mode="$2"
  run mkdir -p "$(dirname "$path")"
  if [ "$APPLY" -eq 1 ]; then
    install -m "$mode" /dev/stdin "$path"
    echo "+ wrote $path ($mode)"
  else
    echo "[dry-run] write $path ($mode):"
    sed 's/^/    /'
  fi
}

# Broad inbound/forwarded allows: ALLOW/LIMIT IN or FWD from
# Anywhere/world (or a very wide source network) whose INGRESS is not
# the tailnet interface and not the operator's explicit --ssh-from.
# Forwarded (routed) allows count: a broad FWD rule exposes whatever
# sits behind this node even with inbound locked down. OUT rules are
# the node's own egress and are left alone. Route rules use the
# interface form — ingress interface in the From column, egress in
# To ("Anywhere on eth1  ALLOW FWD  Anywhere on eth0") — so
# " on <iface>" and " (v6)" are stripped from the source before the
# broad check, or "Anywhere on eth0" reads as a specific source and
# survives. The tailscale0 exemption is ingress-only: an IN rule
# bound to tailscale0 in To (the intended SSH path) or a FWD rule
# arriving on tailscale0 in From. A FWD rule merely LEAVING via
# tailscale0 (eth0 -> tailscale0, public ingress) is broad and is
# deleted. A rule comment renders as a trailing "  # <comment>"
# suffix after the From column and is stripped before parsing, or
# "Anywhere  # world ssh" reads as a specific source and survives,
# comment text like "# on tailscale0" spoofs the tailnet exemption,
# and a DENY rule whose comment mentions an allow reads as one.
# Prints "num<TAB>description" in DESCENDING number order
# so deletions don't renumber pending rules.
broad_ufw_rules() {
  "$UFW_BIN" status numbered 2>/dev/null | python3 -c '
import ipaddress, re, sys
ssh_from = sys.argv[1]
rule = re.compile(r"^\[\s*(\d+)\]\s+(.*?)\s{2,}(ALLOW|LIMIT)( IN| OUT| FWD)?\s{2,}(.+?)\s*$")
def split_field(field):
    # "Anywhere (v6) on eth0" -> ("Anywhere", "eth0");
    # "10.0.0.0/8 on eth0" -> ("10.0.0.0/8", "eth0"); "Anywhere (v6)"
    # -> ("Anywhere", None). (v6) may sit before or after the iface.
    iface = None
    m = re.search(r"\s+on\s+(\S+?)(?:\s+\(v6\))?$", field)
    if m:
        iface = m.group(1)
        field = field[:m.start()]
    return re.sub(r"\s+\(v6\)$", "", field).strip(), iface
broad = []
for line in sys.stdin:
    # Strip the "  # <comment>" suffix before parsing: no UFW field
    # (port, CIDR, interface, Anywhere) contains "#", so the first
    # whitespace-# is always the comment delimiter.
    line = re.split(r"\s+#", line.rstrip("\n"), maxsplit=1)[0]
    m = rule.match(line)
    if not m:
        continue
    num, to, action, direction, frm = m.groups()
    if direction == " OUT":
        continue
    _, to_iface = split_field(to)
    src, from_iface = split_field(frm)
    if from_iface == "tailscale0":
        continue  # tailnet ingress (FWD From side), not public
    if direction != " FWD" and to_iface == "tailscale0":
        continue  # inbound bound to tailnet: the intended SSH path
    if ssh_from and src == ssh_from:
        continue  # exactly what the operator asked for
    is_broad = src in ("Anywhere", "0.0.0.0/0", "::/0")
    if not is_broad:
        try:
            net = ipaddress.ip_network(src, strict=False)
            is_broad = net.prefixlen <= (8 if net.version == 4 else 16)
        except ValueError:
            is_broad = False
    if is_broad:
        dirn = direction if direction else " IN"
        broad.append((int(num), f"{to} {action}{dirn} {frm}"))
for num, desc in sorted(broad, reverse=True):
    print(f"{num}\t{desc}")
' "$SSH_FROM"
}

# ---- Validate everything before any mutation. ----
if ! printf '%s' "$OPS_USER" | grep -Eq '^[a-z_][a-z0-9_-]*$'; then
  echo "invalid OPS_USER: $OPS_USER" >&2; exit 2
fi
if [ -n "$SSH_FROM" ]; then
  if ! python3 -c '
import ipaddress, sys
try:
    net = ipaddress.ip_network(sys.argv[1], strict=False)
except ValueError:
    sys.exit(1)
sys.exit(0 if net.prefixlen > 0 else 1)  # never world-open
' "$SSH_FROM"; then
    echo "invalid --ssh-from CIDR (must be a real, non-world network): $SSH_FROM" >&2
    exit 2
  fi
fi
# Live SSH session safety: would the new UFW rule cut this session?
if [ -n "${SSH_CONNECTION:-}" ]; then
  SESSION_IP="${SSH_CONNECTION%% *}"
  if ! python3 -c '
import ipaddress, sys
ip = ipaddress.ip_address(sys.argv[1])
allowed = (ipaddress.ip_network(sys.argv[2], strict=False) if sys.argv[2]
           else ipaddress.ip_network("100.64.0.0/10"))  # tailnet range
sys.exit(0 if ip in allowed else 1)
' "$SESSION_IP" "$SSH_FROM" 2>/dev/null; then
    if [ "$APPLY" -eq 1 ]; then
      echo "refusing: your SSH session from $SESSION_IP would be cut by the new firewall rule; reconnect via the allowed path first" >&2
      exit 2
    fi
    echo "WARNING: SSH session from $SESSION_IP would be cut by --apply with this SSH rule"
  fi
fi
# Client registry (per-client networks/caps): parse + validate up front,
# STRICTLY and in parity with server/lib/client-registry.js — wrong types,
# unknown keys, duplicate ids/containers (duplicate ports among enabled)
# refuse here, before the first mutation, never silently clamp/coerce.
# Disabled clients are validated too; only enabled rows are emitted.
CLIENT_ROWS=""
if [ -f "$CLIENTS_FILE" ]; then
  if ! CLIENT_ROWS="$(python3 -c '
import json, math, re, sys
def fail(msg):
    print(f"invalid clients registry: {msg}", file=sys.stderr); sys.exit(1)
def integral(v):
    # JS parity for Number.isInteger: JSON 18080.0 / 1.808e4 parse
    # to the integer 18080 in JS but to a float here, so an integral
    # float is the same value, normalised to int (rows emit
    # --memory=1024m, never 1024.0m). bool is an int subclass
    # (True == 1) and is never an integer field, as in JS.
    if isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v
    if isinstance(v, float) and math.isfinite(v) and v.is_integer():
        return int(v)
    return None
try:
    with open(sys.argv[1]) as fh:
        data = json.load(fh)
except Exception as e:
    fail(str(e))
if not isinstance(data, dict) or not isinstance(data.get("clients"), list):
    fail("clients_array_required")
for key in data:
    if key != "clients":
        fail(f"unknown_key:{key}")
# fullmatch, not ^...$ match: Python $ also matches before a trailing
# newline, JS $ does not — "a-shop\n" must refuse here exactly as the
# JS validators refuse it.
ident = re.compile(r"[a-z0-9][a-z0-9-]{1,62}")
keys = {"id", "container", "port", "enabled", "memoryMb", "cpus", "healthPath"}
seen_ids, seen_containers, seen_ports = set(), set(), set()
rows = []
for i, c in enumerate(data["clients"]):
    at = f"clients[{i}]"
    if not isinstance(c, dict):
        fail(f"{at}.not_an_object")
    for key in c:
        if key not in keys:
            fail(f"{at}.unknown_key:{key}")
    cid, container = c.get("id"), c.get("container")
    if not isinstance(cid, str) or not ident.fullmatch(cid):
        fail(f"{at}.id_invalid")
    if cid in seen_ids:
        fail(f"{at}.id_duplicate")
    seen_ids.add(cid)
    if not isinstance(container, str) or not ident.fullmatch(container):
        fail(f"{at}.container_invalid")
    if container in seen_containers:
        fail(f"{at}.container_duplicate")
    seen_containers.add(container)
    enabled = c.get("enabled", True)
    if not isinstance(enabled, bool):
        fail(f"{at}.enabled_not_boolean")
    port = c.get("port")
    if port is not None:
        port = integral(port)
        if port is None or not 1024 <= port <= 65535:
            fail(f"{at}.port_invalid")
        if enabled:
            if port in seen_ports:
                fail(f"{at}.port_duplicate")
            seen_ports.add(port)
    mem = integral(c.get("memoryMb", 1024))
    if mem is None or not 128 <= mem <= 65536:
        fail(f"{at}.memoryMb_invalid")
    cpus = c.get("cpus", 1)
    if isinstance(cpus, bool) or not isinstance(cpus, (int, float)) \
            or not math.isfinite(cpus) or not 0.1 <= cpus <= 64:
        fail(f"{at}.cpus_invalid")
    health = c.get("healthPath", "/health")
    # JS parity for /^\/\S*$/ + length<=200: the whitespace class is
    # the JS \s set explicitly (Python \s differs both ways — it
    # misses U+FEFF BOM, which JS refuses, and adds U+001C-U+001F /
    # U+0085, which JS accepts), and the length cap counts UTF-16
    # code units like JS .length (astral chars count 2, not 1).
    if not isinstance(health, str) \
            or sum(2 if ord(ch) > 0xFFFF else 1 for ch in health) > 200 \
            or not re.fullmatch(
                r"/[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029"
                r"\u202f\u205f\u3000\ufeff]*", health):
        fail(f"{at}.healthPath_invalid")
    if enabled:
        rows.append(f"{cid}\t{container}\t{mem}\t{cpus}")
print("\n".join(rows))
' "$CLIENTS_FILE")"; then
    exit 2
  fi
elif [ "$CLIENTS_EXPLICIT" -eq 1 ]; then
  echo "clients registry not found: $CLIENTS_FILE" >&2; exit 2
fi

if [ "$APPLY" -eq 1 ] && [ "$(id -u)" -ne 0 ]; then
  echo "--apply must run as root on the target node" >&2; exit 2
fi
if [ "$APPLY" -eq 1 ] && [ -z "$SSH_FROM" ] && ! ip link show tailscale0 >/dev/null 2>&1; then
  echo "refusing: no tailscale0 interface and no --ssh-from CIDR (would lock out SSH or open it publicly)" >&2
  exit 2
fi

# 1. Non-root ops user (idempotent).
if id "$OPS_USER" >/dev/null 2>&1; then
  echo "user $OPS_USER exists"
else
  run useradd --system --create-home --shell /usr/sbin/nologin "$OPS_USER"
fi

# 1b. Docker access for the ops user: the watchdog/uptime units run as
#     $OPS_USER with SupplementaryGroups=docker, and systemd does not
#     inherit the user's groups — both halves must exist. The group is
#     provisioned even before Docker itself is installed (a unit naming
#     a nonexistent group refuses to start). NOTE: docker group
#     membership is root-equivalent via the socket; that is the
#     watchdog's job (inspect/restart), accepted deliberately.
if getent group docker >/dev/null 2>&1; then
  echo "group docker exists"
else
  run groupadd --system docker
fi
run usermod -aG docker "$OPS_USER"

# 1c. State directory: the watchdog writes status.json here and the
#     units name it in ReadWritePaths (ProtectSystem=strict fails to
#     start when the path does not exist). Owner-only, ops-owned.
run install -d -m 0700 -o "$OPS_USER" "$STATE_DIR"

# 2. Firewall: zero public inbound ports. The SSH allow rule lands
#    BEFORE default-deny + enable, so enabling never races the rule
#    that keeps the operator connected.
if [ -n "$SSH_FROM" ]; then
  run "$UFW_BIN" allow from "$SSH_FROM" to any port 22 proto tcp comment 'ssh restricted'
else
  run "$UFW_BIN" allow in on tailscale0 to any port 22 proto tcp comment 'ssh via tailnet only'
fi
run "$UFW_BIN" default deny incoming
run "$UFW_BIN" default deny routed
run "$UFW_BIN" default allow outgoing
run "$UFW_BIN" --force enable
# Adding the restricted rule is not enough: a pre-existing broad allow
# (the classic world-open SSH rule from image setup, or a broad
# forwarded rule) would keep SSH — or anything behind this node —
# public. Audit and delete broad inbound/forwarded allows. The
# restricted rule is already in place and the live-session check above
# proved this session survives, so deletion cannot lock the operator out.
echo "auditing UFW for broad inbound/forwarded allows..."
if BROAD_RULES="$(broad_ufw_rules)"; then
  if [ -n "$BROAD_RULES" ]; then
    while IFS="$(printf '\t')" read -r rule_num rule_desc; do
      if [ "$APPLY" -eq 1 ]; then
        echo "deleting broad UFW rule [$rule_num] $rule_desc"
        run "$UFW_BIN" --force delete "$rule_num"
      else
        echo "[dry-run] would delete broad UFW rule [$rule_num] $rule_desc"
      fi
    done <<EOF
$BROAD_RULES
EOF
  else
    echo "no broad UFW inbound/forwarded allows found"
  fi
elif [ "$APPLY" -eq 1 ]; then
  SELF_CHECK_FAILURES+=("ufw broad-allow audit: ufw status unreadable")
else
  echo "[dry-run] ufw status unavailable here; broad-allow audit runs on the node"
fi

# 3. Key-only SSH, no root login (drop-in, idempotent overwrite).
write_file "$SSHD_DROPIN" 0644 <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
EOF
# Remove the legacy 60- drop-in from earlier bootstraps: two drop-ins
# with first-value-wins semantics is exactly how hardening silently
# stops applying.
LEGACY_DROPIN="$(dirname "$SSHD_DROPIN")/60-client-hosting.conf"
if [ "$LEGACY_DROPIN" != "$SSHD_DROPIN" ] && [ -e "$LEGACY_DROPIN" ]; then
  run rm -f "$LEGACY_DROPIN"
fi
run "$SSHD_BIN" -t
run "$SYSTEMCTL_BIN" reload ssh || run "$SYSTEMCTL_BIN" reload sshd

# 4. Secrets directory: owner-only.
run install -d -m 0700 -o "$OPS_USER" "$SECRETS_DIR"
if [ "$APPLY" -eq 1 ]; then
  find "$SECRETS_DIR" -type f -exec chmod 600 {} +
else
  echo "[dry-run] chmod 600 every file under $SECRETS_DIR"
fi

# 5. Unattended security upgrades.
run apt-get update
run apt-get install -y unattended-upgrades
write_file "$AUTO_UPGRADES_FILE" 0644 <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
run "$SYSTEMCTL_BIN" enable --now unattended-upgrades

# 6. Per-client isolated Docker networks + resource caps, from the
#    registry. Networks are created (--internal: no outbound either);
#    caps are applied live with docker update. Bootstrap does NOT
#    move a running container onto its network — (re)create it with
#    --network client-<id> --read-only --cap-drop=ALL
#    --security-opt=no-new-privileges (see README).
if [ -n "$CLIENT_ROWS" ]; then
  while IFS="$(printf '\t')" read -r cid container mem cpus; do
    if [ "$APPLY" -eq 1 ] && "$DOCKER_BIN" network inspect "client-$cid" >/dev/null 2>&1; then
      # Exists is not enough: a network created without --internal has
      # outbound access. Internal cannot be flipped in place.
      net_internal="$("$DOCKER_BIN" network inspect -f '{{.Internal}}' "client-$cid" 2>/dev/null || echo unknown)"
      if [ "$net_internal" = "true" ]; then
        echo "network client-$cid exists and is internal"
      else
        attached="$("$DOCKER_BIN" network inspect -f '{{len .Containers}}' "client-$cid" 2>/dev/null || echo unknown)"
        if [ "$attached" = "0" ]; then
          echo "network client-$cid is not internal and has no containers: recreating"
          run "$DOCKER_BIN" network rm "client-$cid"
          run "$DOCKER_BIN" network create --internal "client-$cid"
        else
          echo "network client-$cid is NOT internal and has $attached container(s) attached: recreate the container(s) on an --internal network manually" >&2
          SELF_CHECK_FAILURES+=("network client-$cid not internal (attached=$attached)")
        fi
      fi
    else
      run "$DOCKER_BIN" network create --internal "client-$cid"
      if [ "$APPLY" -eq 0 ]; then
        echo "[dry-run] verify network client-$cid Internal=true (recreate if non-internal and empty; fail if attached)"
      fi
    fi
    if [ "$APPLY" -eq 1 ] && ! "$DOCKER_BIN" inspect "$container" >/dev/null 2>&1; then
      echo "container $container absent: caps --memory=${mem}m --cpus=$cpus apply at creation on network client-$cid"
    else
      run "$DOCKER_BIN" update "--memory=${mem}m" "--cpus=$cpus" "--memory-swap=${mem}m" "$container"
    fi
  done <<EOF
$CLIENT_ROWS
EOF
else
  echo "per-client networks/caps: no registry at $CLIENTS_FILE — skipped (pass --clients)"
fi

# 7. Encrypted backup hook (env-configured; no credentials in this
#    file). Operator edits are never overwritten.
if [ -e "$BACKUP_HOOK" ]; then
  echo "backup hook $BACKUP_HOOK exists — not overwriting operator edits"
else
  write_file "$BACKUP_HOOK" 0700 <<'EOF'
#!/usr/bin/env bash
# Encrypted backup hook template. Configure via environment in a
# chmod-600 env file; never hard-code credentials here.
#   RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE (chmod 600)
set -euo pipefail
: "${RESTIC_REPOSITORY:?set RESTIC_REPOSITORY}"
: "${RESTIC_PASSWORD_FILE:?set RESTIC_PASSWORD_FILE}"
restic backup /opt/client-hosting/clients.json /opt/client-hosting/state
restic forget --keep-daily 7 --keep-weekly 4 --prune
EOF
  run chown "$OPS_USER" "$BACKUP_HOOK"
fi

# 8. Post-apply self-check: verify the EFFECTIVE state, not the plan.
#    A drop-in that loses to an earlier config file, a broad UFW rule
#    that survived, a non-internal network, a missing state dir, or an
#    installed unit without the docker group must fail loudly here —
#    each is a silent no-op hardening otherwise. Dry-run prints the
#    checks it would run.
self_check() {
  if [ "$APPLY" -eq 0 ]; then
    echo "[dry-run] post-apply self-check would verify:"
    echo "[dry-run]   self-check sshd effective config via sshd -T (password/kbdinteractive off, root login off, pubkey on)"
    echo "[dry-run]   self-check ufw active, default deny incoming + deny routed, no broad inbound/forwarded allows"
    echo "[dry-run]   self-check state/secrets dirs mode 0700 and writable by $OPS_USER"
    echo "[dry-run]   self-check $OPS_USER in docker group and docker socket reachable as $OPS_USER"
    echo "[dry-run]   self-check installed units carry SupplementaryGroups=docker and their ExecStart loads as $OPS_USER (script + vendored siblings present, --registry/--status-file paths exist)"
    echo "[dry-run]   self-check every client network Internal=true"
    return 0
  fi
  local failures=0
  pass() { echo "self-check PASS: $1"; }
  fail() { echo "self-check FAIL: $1" >&2; failures=$((failures + 1)); }

  # Effective sshd config (first-value-wins across all drop-ins).
  local sshd_t
  if sshd_t="$("$SSHD_BIN" -T 2>/dev/null)" \
      && printf '%s\n' "$sshd_t" | grep -qi '^passwordauthentication no$' \
      && printf '%s\n' "$sshd_t" | grep -qi '^kbdinteractiveauthentication no$' \
      && printf '%s\n' "$sshd_t" | grep -qi '^permitrootlogin no$' \
      && printf '%s\n' "$sshd_t" | grep -qi '^pubkeyauthentication yes$'; then
    pass "sshd effective config (sshd -T): key-only, no root login"
  else
    fail "sshd effective config via sshd -T is not key-only/no-root (an earlier drop-in may win; check $SSHD_DROPIN ordering)"
  fi

  # Firewall state after remediation.
  local ufw_status
  if ufw_status="$("$UFW_BIN" status 2>/dev/null)" \
      && printf '%s\n' "$ufw_status" | grep -q '^Status: active' \
      && printf '%s\n' "$ufw_status" | grep -q '^Default: deny (incoming)' \
      && printf '%s\n' "$ufw_status" | grep -q 'deny (routed)'; then
    pass "ufw active with default deny incoming + deny routed"
  else
    fail "ufw not active with default deny incoming + deny routed (routed forwarding must be denied by default, not disabled/allowed)"
  fi
  local broad_left
  if broad_left="$(broad_ufw_rules)" && [ -z "$broad_left" ]; then
    pass "ufw no broad inbound/forwarded allows remain"
  else
    fail "ufw broad inbound/forwarded allows remain: ${broad_left:-status unreadable}"
  fi

  # State + secrets directories.
  local dir
  for dir in "$STATE_DIR" "$SECRETS_DIR"; do
    if [ -d "$dir" ] && [ "$(stat -c %a "$dir")" = "700" ] \
        && runuser -u "$OPS_USER" -- test -w "$dir" 2>/dev/null; then
      pass "directory $dir mode 0700, writable by $OPS_USER"
    else
      fail "directory $dir missing, not mode 0700, or not writable by $OPS_USER"
    fi
  done

  # Docker access as the ops user (group + live socket when present).
  if id -nG "$OPS_USER" 2>/dev/null | grep -qw docker; then
    pass "docker group membership for $OPS_USER"
  else
    fail "$OPS_USER is not in the docker group"
  fi
  if command -v "$DOCKER_BIN" >/dev/null 2>&1; then
    if runuser -u "$OPS_USER" -- "$DOCKER_BIN" version --format '{{.Server.Version}}' >/dev/null 2>&1; then
      pass "docker socket reachable as $OPS_USER"
    else
      fail "docker socket not reachable as $OPS_USER (daemon down or group not effective)"
    fi
  else
    echo "self-check NOTE: docker not installed yet; socket check skipped"
  fi

  # Installed units must carry the docker supplementary group AND an
  # ExecStart that actually loads from the deployed layout: a unit
  # pointing at a watchdog whose vendored sibling validator was not
  # copied (or at a registry path that does not exist) crash-loops
  # silently otherwise. Units not yet installed are the operator's
  # copy step, not a failure.
  local unit
  for unit in client-watchdog.service uptime-check.service; do
    if [ ! -f "$SYSTEMD_UNIT_DIR/$unit" ]; then
      echo "self-check NOTE: unit $unit not installed in $SYSTEMD_UNIT_DIR yet"
      continue
    fi
    if grep -Eq '^SupplementaryGroups=.*\bdocker\b' "$SYSTEMD_UNIT_DIR/$unit"; then
      pass "unit $unit carries SupplementaryGroups=docker"
    else
      fail "unit $unit installed without SupplementaryGroups=docker (watchdog would lose docker access)"
    fi
    local exec_cmd
    exec_cmd="$(grep -E '^ExecStart=' "$SYSTEMD_UNIT_DIR/$unit" | head -n 1 || true)"
    exec_cmd="${exec_cmd#ExecStart=}"
    while case "$exec_cmd" in [-@+!:]*) true ;; *) false ;; esac; do
      exec_cmd="${exec_cmd#?}"  # systemd ExecStart prefixes (-, @, +, !, :)
    done
    local -a exec_argv=()
    read -ra exec_argv <<<"$exec_cmd"
    if [ "${#exec_argv[@]}" -eq 0 ] || [ ! -x "${exec_argv[0]}" ]; then
      fail "unit $unit ExecStart executable missing or not executable: ${exec_argv[0]:-<none>}"
      continue
    fi
    local script="${exec_argv[1]:-}"
    case "$script" in
      *.mjs|*.js)
        if [ ! -f "$script" ]; then
          fail "unit $unit ExecStart script missing: $script (deployed layout not copied?)"
        else
          # Load (import) the script as the ops user without running
          # main: the watchdog's entry guard keeps import side-effect
          # free, and a missing vendored sibling fails here, loudly,
          # instead of crash-looping under systemd.
          local -a load_cmd=("${exec_argv[0]}" --input-type=module
            -e 'await import(process.argv[1])' "file://$script")
          if command -v timeout >/dev/null 2>&1; then
            load_cmd=(timeout 15 "${load_cmd[@]}")
          fi
          if runuser -u "$OPS_USER" -- "${load_cmd[@]}" >/dev/null 2>&1; then
            pass "unit $unit ExecStart loads as $OPS_USER ($script)"
          else
            fail "unit $unit ExecStart does not load as $OPS_USER ($script; vendored sibling files copied beside it?)"
          fi
        fi
        ;;
      *)
        pass "unit $unit ExecStart executable present (${exec_argv[0]})"
        ;;
    esac
    local i
    for ((i = 2; i < ${#exec_argv[@]}; i++)); do
      case "${exec_argv[i]}" in
        --registry)
          [ -f "${exec_argv[i + 1]:-}" ] \
            || fail "unit $unit ExecStart --registry path missing: ${exec_argv[i + 1]:-<none>}" ;;
        --status-file)
          [ -d "$(dirname "${exec_argv[i + 1]:-}")" ] \
            || fail "unit $unit ExecStart --status-file directory missing: ${exec_argv[i + 1]:-<none>}" ;;
      esac
    done
  done

  # Per-client networks actually internal.
  if [ -n "$CLIENT_ROWS" ]; then
    local cid container mem cpus internal
    while IFS="$(printf '\t')" read -r cid container mem cpus; do
      internal="$("$DOCKER_BIN" network inspect -f '{{.Internal}}' "client-$cid" 2>/dev/null || echo missing)"
      if [ "$internal" = "true" ]; then
        pass "network client-$cid Internal=true"
      else
        fail "network client-$cid Internal=$internal (expected true)"
      fi
    done <<EOF
$CLIENT_ROWS
EOF
  fi

  if [ -f "$BACKUP_HOOK" ]; then
    pass "backup hook present at $BACKUP_HOOK"
  else
    fail "backup hook missing at $BACKUP_HOOK"
  fi

  local recorded
  for recorded in ${SELF_CHECK_FAILURES[@]+"${SELF_CHECK_FAILURES[@]}"}; do
    fail "$recorded"
  done

  if [ "$failures" -gt 0 ]; then
    echo "bootstrap self-check FAILED ($failures failure(s)): the node is NOT hardened as planned; fix the FAIL lines and re-run (idempotent)" >&2
    return 1
  fi
  echo "bootstrap self-check: all checks passed"
}
self_check

echo "bootstrap plan complete (apply=$APPLY). Nothing was changed unless --apply ran as root."
