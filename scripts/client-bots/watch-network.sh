#!/usr/bin/env bash
# watch-network.sh — list LAN devices and report changes.
#
# Container plumbing is not a LAN device: lines on docker0,
# docker_gwbridge, br-*, br0, virbr*, or veth* interfaces, and
# addresses in the container ranges 172.16.0.0/12 and
# 10.240.0.0/14, are excluded from listings and from change
# alerts. Loopback (127.0.0.0/8, ::1) is excluded too. IPv6
# LAN devices are kept.
#
# Usage:
#   watch-network.sh            compare against saved state,
#                               print NEW/GONE devices, save state
#   watch-network.sh --list     print current filtered devices
#   watch-network.sh --loop [seconds]
#                               repeat the comparison (default 300,
#                               positive integer, max 86400)
#   watch-network.sh filter     read device lines on stdin and
#                               print only the kept lines
#                               (fixture/test mode)
#
# State file: $WATCH_NETWORK_STATE, defaulting to
# ${XDG_STATE_HOME:-$HOME/.local/state}/watch-network/devices.txt
# State writes are atomic (temp file in the same directory +
# rename), so a crash never leaves a torn baseline and a
# symlinked state path is replaced, not followed.
set -euo pipefail

# is_excluded_ip <ipv4> — container ranges and loopback.
is_excluded_ip() {
  local ip="$1" a b
  a="${ip%%.*}"
  b="${ip#*.}"; b="${b%%.*}"
  case "$a" in
    127) return 0 ;;
    172) [ "$b" -ge 16 ] && [ "$b" -le 31 ] && return 0 ;;
    10)  [ "$b" -ge 240 ] && [ "$b" -le 243 ] && return 0 ;;
  esac
  return 1
}

# is_excluded_iface <name> — container bridge / veth interfaces.
is_excluded_iface() {
  case "$1" in
    docker0|docker_gwbridge|br-*|br0|virbr*|veth*) return 0 ;;
    *) return 1 ;;
  esac
}

# filter_lines — stdin device lines (e.g. `ip neigh` output) to
# stdout, dropping container interfaces/ranges, loopback, and
# lines with no IPv4 or IPv6 address.
filter_lines() {
  local line ip iface
  while IFS= read -r line || [ -n "$line" ]; do
    ip=""
    if [[ "$line" =~ ^[[:space:]]*(([0-9]{1,3}\.){3}[0-9]{1,3}) ]]; then
      ip="${BASH_REMATCH[1]}"
      if is_excluded_ip "$ip"; then
        continue
      fi
    elif [[ "$line" =~ ^[[:space:]]*([0-9a-fA-F]*:[0-9a-fA-F:]*:[0-9a-fA-F]*) ]]; then
      ip="${BASH_REMATCH[1]}"
      case "$ip" in
        ::1|::) continue ;;
      esac
    fi
    [ -n "$ip" ] || continue
    iface=""
    if [[ "$line" =~ dev[[:space:]]+([^[:space:]]+) ]]; then
      iface="${BASH_REMATCH[1]}"
    fi
    if [ -n "$iface" ] && is_excluded_iface "$iface"; then
      continue
    fi
    printf '%s\n' "$line"
  done
}

# current_devices — normalized "<ip> <mac>" lines, sorted unique.
current_devices() {
  ip neigh show 2>/dev/null | filter_lines | awk '
    {
      mac = "-"
      for (i = 1; i < NF; i++) if ($i == "lladdr") mac = $(i + 1)
      print $1, mac
    }' | sort -u
}

state_file() {
  if [ -n "${WATCH_NETWORK_STATE:-}" ]; then
    printf '%s\n' "$WATCH_NETWORK_STATE"
  else
    printf '%s\n' "${XDG_STATE_HOME:-$HOME/.local/state}/watch-network/devices.txt"
  fi
}

# save_state <file> <content> — atomic replace.
save_state() {
  local state="$1" content="$2" dir tmp
  dir="$(dirname "$state")"
  mkdir -p "$dir"
  tmp="$(mktemp "$dir/.devices.XXXXXX")"
  if [ -n "$content" ]; then
    printf '%s\n' "$content" > "$tmp"
  else
    : > "$tmp"
  fi
  mv -f "$tmp" "$state"
}

# normalize — drop blank lines, sort unique (empty stays empty,
# so an empty baseline never yields a spurious GONE blank line).
normalize() {
  printf '%s\n' "$1" | grep -v '^[[:space:]]*$' | sort -u || true
}

check_once() {
  local state current previous
  state="$(state_file)"
  current="$(normalize "$(current_devices)")"
  if [ ! -f "$state" ] || [ -L "$state" ]; then
    save_state "$state" "$current"
    printf 'watch-network: baseline recorded (%s device(s))\n' \
      "$(printf '%s' "$current" | grep -c . || true)"
    [ -n "$current" ] && printf '%s\n' "$current"
    return 0
  fi
  previous="$(normalize "$(cat "$state")")"
  if [ "$current" != "$previous" ]; then
    comm -13 <(printf '%s\n' "$previous" | grep -v '^$' || true) \
             <(printf '%s\n' "$current" | grep -v '^$' || true) \
      | sed 's/^/NEW /'
    comm -23 <(printf '%s\n' "$previous" | grep -v '^$' || true) \
             <(printf '%s\n' "$current" | grep -v '^$' || true) \
      | sed 's/^/GONE /'
    save_state "$state" "$current"
  fi
}

usage() {
  printf 'usage: %s [--list|--loop [seconds]|filter]\n' "$0" >&2
  return 2
}

main() {
  case "${1:-}" in
    filter)
      [ "$#" -eq 1 ] || { usage; return 2; }
      filter_lines
      ;;
    --list)
      [ "$#" -eq 1 ] || { usage; return 2; }
      current_devices
      ;;
    --loop)
      [ "$#" -le 2 ] || { usage; return 2; }
      local interval="${2:-300}"
      case "$interval" in
        ''|*[!0-9]*) usage; return 2 ;;
      esac
      if [ "$interval" -lt 1 ] || [ "$interval" -gt 86400 ]; then
        usage
        return 2
      fi
      while true; do
        check_once
        sleep "$interval"
      done
      ;;
    "")
      check_once
      ;;
    *)
      usage
      return 2
      ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
