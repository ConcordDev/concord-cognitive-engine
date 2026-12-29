#!/usr/bin/env python3
"""Hosted client-bot sidecar.

Security model: each client gets its OWN socket directory
(<root>/clients/<client_id>/{ai,escalate}.sock, mode 0700/0600) and
only that directory is mounted into the client container. The
client identity is taken from the socket the request arrived on;
any client/bot id in the payload is ignored, so one tenant cannot
forge escalations or spend another tenant's budget.

AI metering: per-client monthly budget (default 500 cents) plus a
surge allowance (default 300 cents). At 80% of budget an alert file
is written; past budget the friendly fallback is returned unless
surge is enabled; past budget+surge AI pauses with the fallback.
Upstream keys live only here (primary + fallback, env-configured,
OpenAI-compatible chat-completions shape).
"""
import json
import math
import os
import socket
import socketserver
import threading
import time
import urllib.request
import uuid
from pathlib import Path

BACKLOG = 128


def _finite_number(v, cap):
    """True only for real numbers within cap; huge ints never reach
    float conversion (math.isfinite raises OverflowError on them)."""
    return (isinstance(v, (int, float)) and not isinstance(v, bool)
            and abs(v) <= cap and math.isfinite(v))
FALLBACK_TEXT = ("Thanks for your message — the team will get back to "
                 "you during opening hours.")


def _env_int(name, default):
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


class Meter:
    """Per-client monthly spend, persisted as JSON (0600)."""

    def __init__(self, root, budget_cents=None, surge_cents=None,
                 surge_enabled=None):
        self.root = Path(root)
        self.budget = budget_cents if budget_cents is not None else _env_int(
            "CLIENT_BOT_BUDGET_CENTS", 500)
        self.surge = surge_cents if surge_cents is not None else _env_int(
            "CLIENT_BOT_SURGE_CENTS", 300)
        self.surge_enabled = (os.environ.get("CLIENT_BOT_SURGE_ENABLED") == "1"
                              if surge_enabled is None else surge_enabled)
        self.lock = threading.Lock()
        self.path = self.root / "meter.json"
        self.state = self._load()

    def _load(self):
        try:
            state = json.loads(self.path.read_text())
        except Exception:
            return {}
        if not isinstance(state, dict):
            return {}
        clean = {}
        for key, entry in state.items():
            if not isinstance(entry, dict):
                continue
            cents = entry.get("cents")
            entry["cents"] = max(0, int(cents)) if _finite_number(
                cents, 10_000_000) else 0
            entry["alerted80"] = bool(entry.get("alerted80"))
            clean[key] = entry
        return clean

    def _save(self):
        self.root.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, sort_keys=True))
        os.chmod(tmp, 0o600)
        tmp.replace(self.path)

    @staticmethod
    def _month():
        return time.strftime("%Y-%m", time.gmtime())

    def spent(self, client_id):
        entry = self.state.get(client_id, {})
        if not isinstance(entry, dict) or entry.get("month") != self._month():
            return 0
        cents = entry.get("cents", 0)
        return max(0, int(cents)) if _finite_number(cents, 10_000_000) else 0

    def check(self, client_id):
        """Return (allowed, reason)."""
        spent = self.spent(client_id)
        cap = self.budget + (self.surge if self.surge_enabled else 0)
        if spent >= cap:
            return False, "budget_exhausted"
        return True, "ok"

    def record(self, client_id, cents):
        with self.lock:
            month = self._month()
            entry = self.state.get(client_id, {})
            if entry.get("month") != month:
                entry = {"month": month, "cents": 0, "alerted80": False}
            entry.setdefault("alerted80", False)
            entry["cents"] = entry.get("cents") if isinstance(entry.get("cents"), (int, float)) else 0
            entry["cents"] += max(0, int(cents))
            self.state[client_id] = entry
            self._save()
            alert = (not entry["alerted80"]
                     and entry["cents"] >= int(self.budget * 0.8))
            if alert:
                entry["alerted80"] = True
                self._save()
            return entry["cents"], alert


def estimate_cents(prompt_tokens, completion_tokens):
    """Cost estimate from env rates (cents per 1k tokens)."""
    pin = _env_int("CLIENT_BOT_PRICE_IN_CENTS_PER_1K", 0)
    pout = _env_int("CLIENT_BOT_PRICE_OUT_CENTS_PER_1K", 0)
    return int((prompt_tokens * pin + completion_tokens * pout + 999) // 1000) \
        if (pin or pout) else 0


class Upstream:
    """Primary/fallback OpenAI-compatible upstream; keys stay here."""

    def __init__(self, primary=None, fallback=None):
        self.endpoints = [e for e in (primary, fallback) if e and e.get("url")]
        if not self.endpoints:
            for prefix in ("CLIENT_BOT_UPSTREAM_PRIMARY", "CLIENT_BOT_UPSTREAM_FALLBACK"):
                url = os.environ.get(prefix + "_URL")
                if url:
                    self.endpoints.append({
                        "url": url,
                        "key": os.environ.get(prefix + "_KEY", ""),
                        "model": os.environ.get(prefix + "_MODEL", ""),
                    })

    def chat(self, messages):
        last = None
        for ep in self.endpoints:
            try:
                body = json.dumps({"model": ep.get("model") or "default",
                                   "max_tokens": 1000,
                                   "messages": messages}).encode()
                req = urllib.request.Request(
                    ep["url"], data=body,
                    headers={"Content-Type": "application/json",
                             **({"Authorization": "Bearer " + ep["key"]}
                                if ep.get("key") else {})})
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = json.loads(resp.read().decode())
                text = data["choices"][0]["message"]["content"]
                usage = data.get("usage") or {}
                return text, usage.get("prompt_tokens", 0), \
                    usage.get("completion_tokens", 0)
            except Exception as exc:  # try fallback endpoint
                last = exc
        raise RuntimeError(f"upstream_unavailable: {last}")


class EscalationStore:
    """Persisted escalations + retry queue (0600 files, 0700 dirs)."""

    def __init__(self, root, sender=None):
        self.root = Path(root)
        self.sender = sender  # callable(event) -> message_id or None
        self.lock = threading.Lock()
        self._claimed = set()

    def _dir(self, client_id):
        d = self.root / "escalations" / client_id
        d.mkdir(parents=True, exist_ok=True)
        os.chmod(d.parent, 0o700)
        os.chmod(d, 0o700)
        return d

    def create(self, client_id, payload):
        event = {
            "id": "ESC-" + time.strftime("%Y%m%d-%H%M%S", time.gmtime())
                  + "-" + uuid.uuid4().hex[:12],
            # Identity from the socket, never the payload.
            "client_id": client_id,
            "business": str(payload.get("business", ""))[:200],
            "message": str(payload.get("message", ""))[:4000],
            "created_at": int(time.time()),
            "delivered": False,
            "message_id": None,
        }
        with self.lock:
            path = self._dir(client_id) / (event["id"] + ".json")
            path.write_text(json.dumps(event))
            os.chmod(path, 0o600)
        self.deliver(event)
        return event

    def deliver(self, event):
        if not self.sender or event.get("delivered"):
            return False
        with self.lock:
            if event["id"] in self._claimed:
                return False
            self._claimed.add(event["id"])
        try:
            return self._deliver_claimed(event)
        finally:
            with self.lock:
                self._claimed.discard(event["id"])

    def _deliver_claimed(self, event):
        try:
            message_id = self.sender(event)
        except Exception:
            return False  # stays queued on disk for retry
        if message_id is None:
            return False
        event["delivered"] = True
        event["message_id"] = message_id
        path = self._dir(event["client_id"]) / (event["id"] + ".json")
        with self.lock:
            path.write_text(json.dumps(event))
            os.chmod(path, 0o600)
        return True

    def retry_pending(self):
        sent = 0
        base = self.root / "escalations"
        if not base.exists():
            return 0
        for path in sorted(base.glob("*/*.json")):
            try:
                event = json.loads(path.read_text())
                if not isinstance(event, dict):
                    continue
                validate_client_id(event.get("client_id"))
                if event["client_id"] != path.parent.name \
                        or path.name != event["id"] + ".json":
                    continue
                import re as _re
                if not isinstance(event.get("id"), str) or not _re.fullmatch(
                        r"ESC-[0-9]{8}-[0-9]{6}-[0-9a-f]{12}", event["id"]):
                    continue
            except Exception:
                continue
            if not event.get("delivered") and self.deliver(event):
                sent += 1
        return sent


def telegram_sender(token=None, chat_id=None):
    """Sender recording the delivered message_id; None if unconfigured."""
    token = token or os.environ.get("CLIENT_BOT_ALERT_TELEGRAM_TOKEN", "")
    chat_id = chat_id or os.environ.get("CLIENT_BOT_ALERT_CHAT_ID", "")
    if not token or not chat_id:
        return None

    def send(event):
        text = (f"Client bot escalation {event['id']} "
                f"({event['client_id']}): {event['message']}")
        body = json.dumps({"chat_id": chat_id, "text": text}).encode()
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{token}/sendMessage", data=body,
            headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode())
        if not data.get("ok"):
            return None
        return data["result"]["message_id"]

    return send


_CLIENT_LOCKS = {}
_CLIENT_LOCKS_GUARD = threading.Lock()


def _client_lock(client_id):
    with _CLIENT_LOCKS_GUARD:
        return _CLIENT_LOCKS.setdefault(client_id, threading.Lock())


class _Handler(socketserver.StreamRequestHandler):
    client_id = None
    kind = None
    meter = None
    upstream = None
    store = None

    def handle(self):
        try:
            raw = self.rfile.readline(65536)
            payload = json.loads(raw.decode() or "{}")
            if not isinstance(payload, dict):
                raise ValueError("payload_not_object")
        except Exception:
            return self._reply({"ok": False, "error": "bad_request"})
        if self.kind == "escalate":
            event = self.store.create(self.client_id, payload)
            return self._reply({"ok": True, "id": event["id"],
                                "delivered": event["delivered"]})
        # AI chat: serialized per client so check+record cannot race
        # past the cap; unmetered rates fail closed unless explicitly
        # allowed by the operator.
        if estimate_cents(1000, 1000) == 0 and \
                os.environ.get("CLIENT_BOT_ALLOW_UNMETERED") != "1":
            return self._reply({"ok": True, "answer": FALLBACK_TEXT,
                                "paused": "metering_unconfigured"})
        with _client_lock(self.client_id):
            return self._chat_locked(payload)

    def _chat_locked(self, payload):
        allowed, reason = self.meter.check(self.client_id)
        if not allowed:
            return self._reply({"ok": True, "answer": FALLBACK_TEXT,
                                "paused": reason})
        messages = payload.get("messages")
        if messages is not None and not isinstance(messages, list):
            return self._reply({"ok": False, "error": "bad_messages"})
        if not messages:
            messages = [{"role": "user",
                         "content": str(payload.get("message", ""))[:8000]}]
        try:
            text, ptok, ctok = self.upstream.chat(messages)
        except Exception:
            return self._reply({"ok": True, "answer": FALLBACK_TEXT,
                                "paused": "upstream_unavailable"})
        ptok = ptok if _finite_number(ptok, 10_000_000) else 0
        ctok = ctok if _finite_number(ctok, 10_000_000) else 0
        # Per-field fallback when upstream omits usage: conservative
        # estimate (input chars/4, max_tokens output bound), never zero.
        if not ptok or ptok <= 0:
            chars = sum(len(str(m.get("content", "")))
                        for m in messages if isinstance(m, dict))
            ptok = max(1, chars // 4)
        if not ctok or ctok <= 0:
            ctok = 1000
        spent, alert = self.meter.record(
            self.client_id, estimate_cents(ptok, ctok))
        if alert:
            self.store.create(self.client_id, {
                "business": "budget",
                "message": f"AI spend reached 80% of monthly budget "
                           f"({spent} cents)."})
        return self._reply({"ok": True, "answer": text})

    def _reply(self, obj):
        self.wfile.write((json.dumps(obj) + "\n").encode())


class _UnixServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    request_queue_size = BACKLOG  # burst headroom; default 5 drops calls


def validate_client_id(client_id):
    import re
    if not isinstance(client_id, str) or not re.fullmatch(
            r"[a-z0-9][a-z0-9-]{0,62}", client_id):
        raise ValueError("invalid_client_id")
    return client_id


def client_socket_dir(root, client_id):
    client_id = validate_client_id(client_id)
    d = Path(root) / "clients" / client_id
    d.mkdir(parents=True, exist_ok=True)
    os.chmod(d.parent, 0o700)
    os.chmod(d, 0o700)
    return d


def serve_client(root, client_id, meter, upstream, store):
    client_id = validate_client_id(client_id)
    """Bind this client's private ai/escalate sockets; return servers."""
    servers = []
    sock_dir = client_socket_dir(root, client_id)
    for kind in ("ai", "escalate"):
        path = sock_dir / f"{kind}.sock"
        if path.exists():
            path.unlink()
        handler = type(f"H_{client_id}_{kind}", (_Handler,),
                       {"client_id": client_id, "kind": kind,
                        "meter": meter, "upstream": upstream, "store": store})
        server = _UnixServer(str(path), handler)
        os.chmod(path, 0o600)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
    return servers


def call_socket(path, payload, retries=3):
    """Client-side call with retry on transient connect refusal."""
    last = None
    for attempt in range(retries):
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
                s.settimeout(65)
                s.connect(str(path))
                s.sendall((json.dumps(payload) + "\n").encode())
                data = b""
                while not data.endswith(b"\n"):
                    chunk = s.recv(65536)
                    if not chunk:
                        break
                    data += chunk
                return json.loads(data.decode() or "{}")
        except (BlockingIOError, ConnectionRefusedError, OSError) as exc:
            last = exc
            time.sleep(0.2 * (attempt + 1))
    raise RuntimeError(f"socket_call_failed: {last}")


def main():
    root = Path(os.environ.get("CLIENT_BOT_ROOT", "./client-bots-state"))
    root.mkdir(parents=True, exist_ok=True)
    os.chmod(root, 0o700)
    meter = Meter(root)
    upstream = Upstream()
    store = EscalationStore(root, sender=telegram_sender())
    clients = [c.strip() for c in
               os.environ.get("CLIENT_BOT_CLIENTS", "").split(",") if c.strip()]
    for client_id in clients:
        serve_client(root, client_id, meter, upstream, store)
    while True:
        store.retry_pending()
        time.sleep(60)


if __name__ == "__main__":
    main()
