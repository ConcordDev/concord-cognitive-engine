#!/usr/bin/env bash
# Set up a spare Ubuntu machine to run ConKay's engines for a Concord server.
#
#   sudo bash server/scripts/conkay-engine-host-setup.sh
#
# Installs CalculiX, PyBaMM, PHREEQC and RDKit, starts the engine host now and
# at every boot, and prints the two settings for the Concord server. Safe to
# run again: the token is kept, the engines are brought up to date.
#
#   CONKAY_HOST_ADDRESS  address to listen on (default: Tailscale if it is on, else this machine's private address)
#   CONKAY_ENGINES_DIR   where the engines go (default /opt/concord-engines)
#   CONKAY_ENV_FILE      where the settings go (default /etc/conkay-engine-host.env)
#   CONKAY_NO_SERVICE=1  install only, no service
set -euo pipefail

ENGINES=${CONKAY_ENGINES_DIR:-/opt/concord-engines}
ENV_FILE=${CONKAY_ENV_FILE:-/etc/conkay-engine-host.env}
SERVER=$(cd "$(dirname "$0")/.." && pwd)
PORT=5077
NODE_VERSION=22.22.0

say() { printf '\n== %s\n' "$*"; }
die() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run it with sudo"
command -v apt-get >/dev/null || die "this script is for Ubuntu or Debian"

private_address() {
  if command -v tailscale >/dev/null && tailscale ip -4 >/dev/null 2>&1; then tailscale ip -4 | head -1; return; fi
  hostname -I | tr ' ' '\n' | grep -E '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' | head -1 || true
}
ADDRESS=${CONKAY_HOST_ADDRESS:-$(private_address)}
[ -n "$ADDRESS" ] || die "no private address found. Connect the network cable, or set CONKAY_HOST_ADDRESS."

say "System packages"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq calculix-ccx libglu1-mesa libgl1 libxrender1 python3-venv curl xz-utils openssl >/dev/null

say "Node"
NODE=$(command -v node || true)
if [ -z "$NODE" ] || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  case $(uname -m) in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "no Node build for $(uname -m)" ;; esac
  NAME=node-v$NODE_VERSION-linux-$ARCH
  TMP=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/$NAME.tar.xz" -o "$TMP/$NAME.tar.xz"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" -o "$TMP/sums"
  (cd "$TMP" && grep " $NAME.tar.xz\$" sums | sha256sum -c --quiet -) || die "the Node download does not match its checksum"
  mkdir -p "$ENGINES/node" && tar -xJf "$TMP/$NAME.tar.xz" -C "$ENGINES/node" --strip-components=1
  NODE=$ENGINES/node/bin/node
fi
"$NODE" --version

install_engine() { # name, packages...
  local name=$1; shift
  say "Engine: $name"
  [ -x "$ENGINES/$name/bin/python" ] || python3 -m venv "$ENGINES/$name"
  "$ENGINES/$name/bin/pip" install --quiet --disable-pip-version-check --upgrade "$@"
}
mkdir -p "$ENGINES"
install_engine calculix cadquery-ocp gmsh numpy
install_engine pybamm pybamm
install_engine phreeqc phreeqpython
install_engine rdkit rdkit

say "Settings"
TOKEN=$(sed -n 's/^CONKAY_ENGINE_RPC_TOKEN=//p' "$ENV_FILE" 2>/dev/null || true)
[ -n "$TOKEN" ] || TOKEN=$(openssl rand -hex 32)
(umask 077; cat > "$ENV_FILE" <<ENV
CONKAY_ENGINE_RPC_TOKEN=$TOKEN
CONKAY_ENGINE_HOST_BIND=$ADDRESS
CONKAY_ENGINE_HOST_PORT=$PORT
CONKAY_ENGINE_CALCULIX_BIN=$ENGINES/calculix/bin/python
CONKAY_ENGINE_PYBAMM_BIN=$ENGINES/pybamm/bin/python
CONKAY_ENGINE_PHREEQC_BIN=$ENGINES/phreeqc/bin/python
CONKAY_ENGINE_RDKIT_BIN=$ENGINES/rdkit/bin/python
ENV
)
chmod 600 "$ENV_FILE"

say "Checking each engine on a known answer"
# The service runs its own copy, so the clone can sit in a private home folder.
rm -rf "$ENGINES/host.new" && mkdir -p "$ENGINES/host.new/scripts" "$ENGINES/host.new/lib/conkay"
cp "$SERVER/package.json" "$ENGINES/host.new/"
cp "$SERVER/scripts/conkay-engine-host.mjs" "$ENGINES/host.new/scripts/"
cp -r "$SERVER/lib/conkay/engines" "$ENGINES/host.new/lib/conkay/"
cp -r "$SERVER/lib/conkay/chem" "$ENGINES/host.new/lib/conkay/"
rm -rf "$ENGINES/host" && mv "$ENGINES/host.new" "$ENGINES/host"
set -a; . "$ENV_FILE"; set +a
(cd "$ENGINES/host" && "$NODE" --input-type=module -e '
import { engineHealth } from "./lib/conkay/engines/index.js";
let bad = 0;
for (const id of ["calculix", "pybamm", "phreeqc", "rdkit"]) {
  const h = await engineHealth(id);
  if (!h.healthy) bad++;
  console.log(`  ${id}: ${h.healthy ? "works" : `NOT WORKING (${h.reason || (h.failures || []).join("; ") || "no answer"})`}`);
}
process.exit(bad ? 1 : 0);') || die "an engine did not give the right answer. Send the lines above to whoever set this up."

if [ -z "${CONKAY_NO_SERVICE:-}" ]; then
  say "Service"
  id conkay >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin conkay
  cat > /etc/systemd/system/conkay-engine-host.service <<UNIT
[Unit]
Description=ConKay engine host
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
User=conkay
EnvironmentFile=$ENV_FILE
Environment=HOME=/tmp XDG_CACHE_HOME=/tmp/cache MPLCONFIGDIR=/tmp/mpl
WorkingDirectory=$ENGINES/host
ExecStart=$NODE scripts/conkay-engine-host.mjs
Restart=always
RestartSec=5
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --quiet conkay-engine-host
  systemctl restart conkay-engine-host
  sleep 3
  systemctl is-active --quiet conkay-engine-host || die "the service did not start: journalctl -u conkay-engine-host"
fi

cat <<DONE

Done. On the machine that runs Concord, add these two lines to its settings and restart it:

CONKAY_ENGINE_RPC_URL=http://$ADDRESS:$PORT/run
CONKAY_ENGINE_RPC_TOKEN=$TOKEN

The token is a password: keep it private. The connection is not encrypted, so use it only on
your home network or over Tailscale, and give this machine a fixed address in the router.
DONE
