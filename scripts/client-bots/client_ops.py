#!/usr/bin/env python3
"""Operator tooling for hosted client bots: provision, watch,
backup, setup-call booking, and the manual hosting ledger.

Money note: the ledger records manual payments only (rate +
paid-through + overdue list). It takes no payment; checkout stays
off until the platform money gate is explicitly enabled upstream.
"""
import argparse
import json
import os
import re
import fcntl
import subprocess
import tarfile
import time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
BOOKING_START_HOUR = 16   # 4 PM ET
BOOKING_END_HOUR = 22     # last slot starts 9 PM ET, ends 10 PM


def validate_slug(slug):
    if not isinstance(slug, str) or not re.fullmatch(
            r"[a-z0-9][a-z0-9-]{0,62}", slug):
        raise ValueError("invalid_slug")
    return slug


def container_name(slug):
    slug = validate_slug(slug)
    return slug if slug.startswith("client-") else f"client-{slug}"


def compose_yaml(slug, port):
    slug = validate_slug(slug)
    if isinstance(port, bool) or not str(port).isdigit() \
            or not 1024 <= int(port) <= 65535:
        raise ValueError("invalid_port")
    port = int(port)
    name = container_name(slug)
    return f"""services:
  {name}:
    image: concord-client-bot:latest
    container_name: {name}
    restart: unless-stopped
    labels:
      concord.client: "true"
      concord.client_id: "{slug}"
    environment:
      CLIENT_BOT_DATA: /data
      CLIENT_BOT_SOCK_DIR: /run/concord
      CLIENT_BOT_PORT: "8080"
    env_file:
      - .env
    ports:
      - "127.0.0.1:{port}:8080"
    volumes:
      - ./data:/data
      # ONLY this client's private socket directory is mounted.
      - ${{CLIENT_BOT_STATE:?set CLIENT_BOT_STATE}}/clients/{slug}:/run/concord
    read_only: true
    cap_drop: ["ALL"]
    security_opt: ["no-new-privileges:true"]
    mem_limit: 256m
    pids_limit: 128
    networks:
      - client-net
networks:
  client-net:
    driver: bridge
    driver_opts:
      com.docker.network.bridge.enable_icc: "false"
"""


def provision(root, slug, port, profile_text=""):
    slug = validate_slug(slug)
    if isinstance(port, bool) or not str(port).isdigit():
        raise ValueError("invalid_port")
    port = int(port)
    if not 1024 <= port <= 65535:
        raise ValueError("invalid_port")
    root = Path(root)
    client_dir = root / slug
    (client_dir / "data").mkdir(parents=True, exist_ok=True)
    (client_dir / "docker-compose.yml").write_text(compose_yaml(slug, port))
    env_path = client_dir / ".env"
    if not env_path.exists():
        env_path.write_text("# TELEGRAM_BOT_TOKEN=  (empty = HTTP-only mode)\n")
        os.chmod(env_path, 0o600)
    if profile_text:
        (client_dir / "data" / "profile.md").write_text(profile_text)
    return client_dir


def watch_command():
    """Watch by label, not name prefix, so every client bot is seen."""
    return ["docker", "ps", "-a", "--filter", "label=concord.client=true",
            "--format", "{{.Names}} {{.State}}"]


def watch(runner=subprocess.run):
    try:
        out = runner(watch_command(), capture_output=True, text=True)
    except OSError as exc:
        return [f"WATCHER ALERT docker check failed: {exc.__class__.__name__}"]
    if out.returncode != 0:
        return [f"WATCHER ALERT docker check failed rc={out.returncode}"]
    alerts = []
    for line in out.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[1] != "running":
            alerts.append(f"WATCHER ALERT {parts[0]} state={parts[1]}")
    return alerts


def backup(state_root, clients_root, dest, offhost_cmd=None):
    """Tar client data + escalations + intake; optional off-host copy."""
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    archive = dest / f"client-bots-{stamp}.tgz"
    with tarfile.open(archive, "w:gz") as tar:
        for base in (Path(clients_root), Path(state_root) / "escalations",
                     Path(state_root) / "intake"):
            if base.exists():
                tar.add(base, arcname=base.name, filter=lambda i: None if Path(i.name).name.startswith(".env") else i)
    os.chmod(archive, 0o600)
    if offhost_cmd:
        subprocess.run(offhost_cmd + [str(archive)], check=True)
    return archive


# ── Setup-call booking: validated window, slot holds, no doubles ──

def valid_slot(start_iso):
    try:
        start = datetime.fromisoformat(start_iso)
    except ValueError:
        return False
    if start.tzinfo is None:
        start = start.replace(tzinfo=ET)
    local = start.astimezone(ET)
    return (local.minute == 0 and local.second == 0 and local.microsecond == 0
            and BOOKING_START_HOUR <= local.hour < BOOKING_END_HOUR)


def book_slot(store_path, start_iso, who):
    if not valid_slot(start_iso):
        return {"ok": False, "error": "outside_booking_window"}
    _start = datetime.fromisoformat(start_iso)
    if _start.tzinfo is None:
        _start = _start.replace(tzinfo=ET)
    if _start <= datetime.now(ET):
        return {"ok": False, "error": "slot_in_past"}
    store_path = Path(store_path)
    store_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = store_path.with_suffix(".lock")
    with lock_path.open("a+") as lock_fh:
        fcntl.flock(lock_fh, fcntl.LOCK_EX)
        return _book_slot_locked(store_path, start_iso, who)


def _book_slot_locked(store_path, start_iso, who):
    store_path = Path(store_path)
    bookings = []
    if store_path.exists():
        bookings = json.loads(store_path.read_text())
    start = datetime.fromisoformat(start_iso)
    if start.tzinfo is None:
        start = start.replace(tzinfo=ET)
    key = start.astimezone(ET).isoformat()
    if any(b["start"] == key for b in bookings):
        return {"ok": False, "error": "slot_taken"}
    bookings.append({"start": key, "who": str(who)[:120],
                     "booked_at": int(time.time())})
    store_path.parent.mkdir(parents=True, exist_ok=True)
    store_path.write_text(json.dumps(bookings, indent=2))
    os.chmod(store_path, 0o600)
    return {"ok": True, "start": key,
            "ends": (start + timedelta(hours=1)).astimezone(ET).isoformat()}


def open_slots(store_path, date_iso):
    day = datetime.fromisoformat(date_iso).date()
    taken = set()
    if Path(store_path).exists():
        taken = {b["start"] for b in json.loads(Path(store_path).read_text())}
    slots = []
    for hour in range(BOOKING_START_HOUR, BOOKING_END_HOUR):
        start = datetime(day.year, day.month, day.day, hour, tzinfo=ET)
        if start.isoformat() not in taken:
            slots.append(start.isoformat())
    return slots


# ── Manual hosting ledger (records only; takes no payment) ────────

class Ledger:
    def __init__(self, path):
        self.path = Path(path)
        self.clients = (json.loads(self.path.read_text())
                        if self.path.exists() else {})

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.clients, indent=2, sort_keys=True))
        os.chmod(self.path, 0o600)

    def upsert(self, slug, monthly_rate_cents, paid_through, ref=None):
        entry = self.clients.get(slug, {})
        entry.update({"monthly_rate_cents": int(monthly_rate_cents),
                      "paid_through": paid_through})
        if ref and not entry.get("ref"):
            entry["ref"] = ref  # first-touch, permanent
        self.clients[slug] = entry
        self.save()
        return entry

    def overdue(self, today_iso=None):
        today = today_iso or datetime.now(ET).date().isoformat()
        return sorted(slug for slug, e in self.clients.items()
                      if e.get("paid_through", "") < today)


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("provision")
    p.add_argument("slug")
    p.add_argument("--root", default="./clients")
    p.add_argument("--port", type=int, required=True)
    sub.add_parser("watch")
    b = sub.add_parser("backup")
    b.add_argument("--state", required=True)
    b.add_argument("--clients", required=True)
    b.add_argument("--dest", required=True)
    args = parser.parse_args()
    if args.cmd == "provision":
        print(provision(args.root, args.slug, args.port))
    elif args.cmd == "watch":
        alerts = watch()
        print("\n".join(alerts) if alerts else "all client bots running")
        raise SystemExit(1 if alerts else 0)
    elif args.cmd == "backup":
        print(backup(args.state, args.clients, args.dest,
                     offhost_cmd=(os.environ.get("CLIENT_BOT_BACKUP_OFFHOST_CMD")
                                  or "").split() or None))


if __name__ == "__main__":
    main()
