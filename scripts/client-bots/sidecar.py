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

Optional operator hooks, both off by default and env-configured
only: an intake ticket per escalation, and an ops-chat alert
sender. Each runs an operator-supplied command as an argv array
(never a shell), with a timeout; failure never loses or blocks
the persisted escalation.
"""
import json
import math
import os
import re
import select
import shlex
import socket
import socketserver
import subprocess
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
# No follow-up promise here: a promise is only honest once an
# escalation is actually delivered (see bot wording by state).
FALLBACK_TEXT = ("Thanks for your message \u2014 I cannot answer that "
                 "right now. If it is urgent, please contact us "
                 "directly.")
INTAKE_MAX_ATTEMPTS = 5
HOOK_STDOUT_CAP = 65536
RETRY_INTAKE_PER_RUN = 50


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


def valid_message_id(value):
    """A delivery receipt: positive bounded int, or a nonempty
    bounded string without control characters. Anything else
    (empty, bool, list, huge) is not proof of delivery."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if 1 <= value <= 10 ** 15 else None
    if isinstance(value, str):
        text = value.strip()
        if text and len(text) <= 200 and all(
                ord(c) >= 32 and ord(c) != 127 for c in text):
            return text
    return None


_IDEMPOTENCY_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
_EVENT_ID_RE = re.compile(r"ESC-[0-9]{8}-[0-9]{6}-[0-9a-f]{12}")


def _idempotency_key(payload):
    """Key from the bot outbox/payload: explicit idempotency_key,
    or the legacy outbox item id. Invalid keys are ignored."""
    for field in ("idempotency_key", "id"):
        value = payload.get(field)
        if isinstance(value, str) and _IDEMPOTENCY_RE.fullmatch(value):
            return value
    return None


class EscalationStore:
    """Persisted escalations + retry queue (0600 files, 0700 dirs).

    Intake state lives on the event (intake_status pending/done/
    failed/off + intake_attempts), so retry_pending re-attempts a
    failed intake a bounded number of times; legacy events without
    the fields are treated as pending when intake is configured.
    Idempotency: the key is stored on the event and looked up by
    scanning the client's directory (no index migration); a
    duplicate create returns the same event and the claim sets
    keep alert/ticket to once. Every post-hook write merges under
    the lock against the current file, so a concurrent delivery
    or intake is never resurrected/overwritten by a stale copy.
    """

    def __init__(self, root, sender=None, intake=None):
        self.root = Path(root)
        self.sender = sender  # callable(event) -> message_id or None
        # callable(event) -> ticket id or None; None = env default.
        self.intake = intake
        self.lock = threading.Lock()
        self._claimed = set()
        self._intake_claimed = set()

    def _dir(self, client_id):
        d = self.root / "escalations" / client_id
        d.mkdir(parents=True, exist_ok=True)
        os.chmod(d.parent, 0o700)
        os.chmod(d, 0o700)
        return d

    def _intake_configured(self):
        if self.intake is not None:
            return True
        return (os.environ.get("CLIENT_BOT_INTAKE_TICKETS") == "1"
                and bool(os.environ.get(
                    "CLIENT_BOT_INTAKE_CMD", "").strip()))

    def _write_event(self, event):
        path = self._dir(event["client_id"]) / (event["id"] + ".json")
        tmp = path.with_name(
            f".{event['id']}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
        tmp.write_text(json.dumps(event))
        os.chmod(tmp, 0o600)
        tmp.replace(path)
        return path

    def _merge(self, event, updates):
        """Apply updates to the CURRENT on-disk event under lock."""
        with self.lock:
            path = self._dir(event["client_id"]) / (event["id"] + ".json")
            current = None
            try:
                loaded = json.loads(path.read_text())
                if isinstance(loaded, dict) \
                        and loaded.get("id") == event["id"] \
                        and loaded.get("client_id") == event["client_id"]:
                    current = loaded
            except Exception:
                current = None
            if current is None:
                current = dict(event)
            current.update(updates)
            self._write_event(current)
            event.clear()
            event.update(current)
            return event

    def _find_by_key(self, client_id, key):
        """Caller holds the lock (scan+create must be atomic)."""
        d = self._dir(client_id)
        for path in sorted(d.glob("*.json")):
            try:
                event = json.loads(path.read_text())
            except Exception:
                continue
            if not isinstance(event, dict):
                continue
            if event.get("client_id") != client_id \
                    or path.name != str(event.get("id")) + ".json" \
                    or not _EVENT_ID_RE.fullmatch(str(event.get("id"))):
                continue
            if event.get("idempotency_key") == key:
                return event
        return None

    def create(self, client_id, payload):
        key = _idempotency_key(payload)
        with self.lock:
            event = self._find_by_key(client_id, key) if key else None
            if event is None:
                event = {
                    "id": "ESC-" + time.strftime(
                        "%Y%m%d-%H%M%S", time.gmtime())
                          + "-" + uuid.uuid4().hex[:12],
                    # Identity from the socket, never the payload.
                    "client_id": client_id,
                    "business": str(payload.get("business", ""))[:200],
                    "type": _escalation_type(payload),
                    "message": str(payload.get("message", ""))[:4000],
                    "created_at": int(time.time()),
                    "delivered": False,
                    "message_id": None,
                    "idempotency_key": key,
                    "intake_status": ("pending"
                                      if self._intake_configured()
                                      else "off"),
                    "intake_attempts": 0,
                }
                self._write_event(event)
        # Persisted first: hooks below can fail or time out
        # without losing the escalation. A duplicate create lands
        # here too; claims + done/delivered state keep it once.
        self.deliver(event)
        self._intake(event)
        # Return the merged current state, not a stale copy.
        self._merge(event, {})
        return event

    def _intake(self, event):
        """One intake ticket per escalation, when configured.

        Claim pattern like deliver(); bounded attempts; the write
        merges against current state (never resurrects delivered).
        """
        if event.get("intake_id") \
                or event.get("intake_status") in ("done", "off"):
            return False
        if not self._intake_configured():
            return False
        attempts = event.get("intake_attempts")
        attempts = attempts if isinstance(attempts, int) \
            and not isinstance(attempts, bool) and attempts >= 0 else 0
        if attempts >= INTAKE_MAX_ATTEMPTS:
            self._merge(event, {"intake_status": "failed",
                                "intake_attempts": attempts})
            return False
        with self.lock:
            if event["id"] in self._intake_claimed:
                return False
            self._intake_claimed.add(event["id"])
        try:
            # Refresh inside the claim: a stale copy must not
            # re-ticket an event another pass already completed.
            self._merge(event, {})
            if event.get("intake_id") \
                    or event.get("intake_status") in ("done", "off"):
                return False
            attempts = event.get("intake_attempts")
            attempts = attempts if isinstance(attempts, int) \
                and not isinstance(attempts, bool) \
                and attempts >= 0 else 0
            if attempts >= INTAKE_MAX_ATTEMPTS:
                self._merge(event, {"intake_status": "failed",
                                    "intake_attempts": attempts})
                return False
            try:
                ticket = (self.intake(dict(event))
                          if self.intake is not None
                          else intake_ticket(event))
            except Exception:
                ticket = None
            ticket = valid_message_id(ticket)
            attempts += 1
            if ticket is not None:
                self._merge(event, {
                    "intake_id": str(ticket)[:200],
                    "intake_status": "done",
                    "intake_attempts": attempts})
                return True
            self._merge(event, {
                "intake_status": ("failed"
                                  if attempts >= INTAKE_MAX_ATTEMPTS
                                  else "pending"),
                "intake_attempts": attempts})
            return False
        finally:
            with self.lock:
                self._intake_claimed.discard(event["id"])

    def deliver(self, event):
        if not self.sender or event.get("delivered"):
            return False
        with self.lock:
            if event["id"] in self._claimed:
                return False
            self._claimed.add(event["id"])
        try:
            self._merge(event, {})
            if event.get("delivered"):
                return False
            return self._deliver_claimed(event)
        finally:
            with self.lock:
                self._claimed.discard(event["id"])

    def _deliver_claimed(self, event):
        try:
            message_id = valid_message_id(self.sender(dict(event)))
        except Exception:
            return False  # stays queued on disk for retry
        if message_id is None:
            return False
        self._merge(event, {"delivered": True,
                            "message_id": message_id})
        return True

    def retry_pending(self):
        """Retry undelivered alerts and pending intakes (bounded
        intake attempts per event and per run). Returns the
        number of alerts delivered this run."""
        sent = 0
        intake_budget = RETRY_INTAKE_PER_RUN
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
                if not isinstance(event.get("id"), str) \
                        or not _EVENT_ID_RE.fullmatch(event["id"]):
                    continue
            except Exception:
                continue
            if not event.get("delivered") and self.deliver(event):
                sent += 1
            status = event.get("intake_status")  # None = legacy
            if intake_budget > 0 and not event.get("intake_id") \
                    and status in (None, "pending") \
                    and self._intake_configured():
                intake_budget -= 1
                self._intake(event)
        return sent



# ── Optional operator hooks (env-configured, off by default) ────
#
# Both hooks run an operator-supplied command template as an argv
# array via subprocess with shell=False. Placeholders in the
# template are substituted as single argv elements, and the same
# fields are passed in the child environment, so customer text can
# never become shell syntax. A timeout bounds each call; any
# failure returns None and the persisted escalation stands.

def _escalation_type(payload):
    kind = str(payload.get("type", "") or "")
    if kind and all(c.islower() or c == "_" for c in kind) \
            and len(kind) <= 40:
        return kind
    message = str(payload.get("message", ""))
    if message.startswith("[") and "]" in message[:42]:
        tag = message[1:message.index("]")]
        if tag and all(c.islower() or c == "_" for c in tag):
            return tag
    return "escalation"


def _hook_timeout(name, default=5.0):
    try:
        value = float(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default
    return value if 0 < value <= 60 else default


def _run_hook(template, fields, env_prefix, timeout, stdin_text=None):
    """Run a hook command; return stdout text or None on failure.

    Environment is scrubbed to a minimal allowlist (PATH, HOME,
    LANG, LC_ALL, TZ) plus the hook fields: upstream keys,
    Telegram tokens, and every other operator secret in the
    sidecar environment never reach the hook. Stdout is capped;
    exceeding the cap or the timeout kills the hook and fails.
    """
    try:
        argv = shlex.split(template)
    except ValueError:
        return None
    if not argv:
        return None
    built = []
    guarded = "--" in argv
    for arg in argv:
        substituted = _substitute(arg, fields)
        # A customer value starting with "-" must not be eaten as
        # a flag by the hook command: insert an end-of-options
        # marker before the first such value. Operators can also
        # use the --flag={field} form or the env vars, which are
        # never flag-parsed.
        if not guarded and substituted != arg \
                and substituted.startswith("-") \
                and substituted != "-" \
                and not arg.startswith("-"):
            built.append("--")
            guarded = True
        built.append(substituted)
    env = {k: os.environ[k] for k in
           ("PATH", "HOME", "LANG", "LC_ALL", "LC_CTYPE", "TZ") if k in os.environ}
    env.setdefault("PATH", "/usr/local/bin:/usr/bin:/bin")
    for key, value in fields.items():
        env[f"{env_prefix}_{key.upper()}"] = value
    try:
        proc = subprocess.Popen(
            built, shell=False,
            stdin=subprocess.PIPE if stdin_text is not None
            else subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env=env)
    except OSError:
        return None
    if stdin_text is not None:
        try:
            proc.stdin.write(stdin_text.encode())
        except (BrokenPipeError, OSError):
            pass
        try:
            proc.stdin.close()
        except OSError:
            pass
    chunks, total = [], 0
    deadline = time.monotonic() + timeout
    fd = proc.stdout.fileno()
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            proc.kill()
            proc.wait()
            return None
        ready, _, _ = select.select([fd], [], [], remaining)
        if not ready:
            proc.kill()
            proc.wait()
            return None
        chunk = os.read(fd, 8192)
        if not chunk:
            break
        total += len(chunk)
        if total > HOOK_STDOUT_CAP:
            proc.kill()
            proc.wait()
            return None
        chunks.append(chunk)
    try:
        returncode = proc.wait(timeout=max(0.1, deadline
                                           - time.monotonic()))
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        return None
    proc.stdout.close()
    if returncode != 0:
        return None
    return b"".join(chunks).decode(errors="replace")


def _substitute(arg, fields):
    """Single-pass placeholder substitution: a substituted value
    containing {field} text is never re-expanded."""
    return re.sub(r"\{([a-z_]+)\}",
                  lambda m: fields.get(m.group(1), m.group(0)), arg)


_MISSING = object()


def _hook_json_value(stdout, key):
    """Value of key from hook stdout JSON, tolerating log lines
    around the JSON (whole output first, then JSON lines from
    last to first). _MISSING when no such JSON is present."""
    text = (stdout or "").strip()
    candidates = [text] + [line.strip() for line
                           in reversed(text.splitlines())]
    for candidate in candidates:
        if not candidate.startswith("{"):
            continue
        try:
            data = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(data, dict) and key in data:
            return data[key]
    return _MISSING


def _hook_fields(event):
    return {
        "id": str(event.get("id", "")),
        "type": str(event.get("type") or "escalation"),
        "source": str(event.get("client_id", "")),
        "client_id": str(event.get("client_id", "")),
        "from": str(event.get("business") or event.get("client_id", "")),
        "business": str(event.get("business", "")),
        "summary": str(event.get("message", ""))[:500],
        "message": str(event.get("message", ""))[:2000],
    }


def intake_ticket(event):
    """Create one intake ticket for an escalation, if configured.

    Off unless CLIENT_BOT_INTAKE_TICKETS=1 and
    CLIENT_BOT_INTAKE_CMD is set. The command template may use
    {type} {source} {from} {summary} {id} placeholders; the same
    fields arrive as CLIENT_BOT_INTAKE_* environment variables.
    Prints either JSON with an "id" or the ticket id as plain
    text. Returns the ticket id, or None when off or on failure.
    """
    if os.environ.get("CLIENT_BOT_INTAKE_TICKETS") != "1":
        return None
    template = os.environ.get("CLIENT_BOT_INTAKE_CMD", "").strip()
    if not template:
        return None
    stdout = _run_hook(
        template, _hook_fields(event), "CLIENT_BOT_INTAKE",
        _hook_timeout("CLIENT_BOT_INTAKE_TIMEOUT_S"))
    if stdout is None:
        return None
    value = _hook_json_value(stdout, "id")
    if value is not _MISSING:
        ticket = valid_message_id(value)
        return str(ticket) if ticket is not None else None
    # Plain-text ticket id only when it is the whole output; log
    # lines around a bare id would be ambiguous.
    lines = [line.strip() for line in stdout.splitlines()
             if line.strip()]
    if len(lines) == 1:
        ticket = valid_message_id(lines[0])
        return str(ticket) if ticket is not None else None
    return None


def ops_alert_sender():
    """Alert sender via an operator ops-chat command, if set.

    Off unless CLIENT_BOT_ALERT_VIA_OPS_CMD is set. The command
    template may use {id} {client_id} {business} {message}
    placeholders, receives the escalation as JSON on stdin, and
    the fields as CLIENT_BOT_ALERT_* environment variables. If it
    prints JSON with a message_id, that id is recorded; plain
    success records the escalation id as the delivery receipt.
    Failure or timeout returns None so the escalation stays
    queued for retry.
    """
    template = os.environ.get("CLIENT_BOT_ALERT_VIA_OPS_CMD", "").strip()
    if not template:
        return None

    def send(event):
        payload = json.dumps({
            "id": event.get("id"),
            "client_id": event.get("client_id"),
            "business": event.get("business", ""),
            "type": event.get("type", "escalation"),
            "message": event.get("message", ""),
            "text": (f"Client agent escalation {event.get('id')} "
                     f"({event.get('client_id')}): "
                     f"{event.get('message', '')}"),
        })
        stdout = _run_hook(
            template, _hook_fields(event), "CLIENT_BOT_ALERT",
            _hook_timeout("CLIENT_BOT_ALERT_TIMEOUT_S"),
            stdin_text=payload)
        if stdout is None:
            return None
        value = _hook_json_value(stdout, "message_id")
        if value is not _MISSING:
            # An explicit but invalid receipt is a failed
            # delivery, never a fabricated one.
            return valid_message_id(value)
        return event.get("id")

    return send


def alert_sender():
    """Configured alert sender. Order: the Telegram token sender
    first when configured, otherwise the ops-chat command sender,
    otherwise None (escalations persist and retry)."""
    return telegram_sender() or ops_alert_sender()


def telegram_sender(token=None, chat_id=None):
    """Sender recording the delivered message_id; None if unconfigured."""
    token = token or os.environ.get("CLIENT_BOT_ALERT_TELEGRAM_TOKEN", "")
    chat_id = chat_id or os.environ.get("CLIENT_BOT_ALERT_CHAT_ID", "")
    if not token or not chat_id:
        return None

    def send(event):
        text = (f"Client agent escalation {event['id']} "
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
                                "delivered": bool(event["delivered"]),
                                "message_id": event.get("message_id"),
                                "intake_id": event.get("intake_id")})
        # AI chat: serialized per client so check+record cannot race
        # past the cap; unmetered rates fail closed unless explicitly
        # allowed by the operator.
        if estimate_cents(1000, 1000) == 0 and \
                os.environ.get("CLIENT_BOT_ALLOW_UNMETERED") != "1":
            return self._ai_unavailable(payload,
                                        "metering_unconfigured")
        with _client_lock(self.client_id):
            return self._chat_locked(payload)

    def _chat_locked(self, payload):
        allowed, reason = self.meter.check(self.client_id)
        if not allowed:
            return self._ai_unavailable(payload, reason)
        messages = payload.get("messages")
        if messages is not None and not isinstance(messages, list):
            return self._reply({"ok": False, "error": "bad_messages"})
        if not messages:
            messages = [{"role": "user",
                         "content": str(payload.get("message", ""))[:8000]}]
        try:
            text, ptok, ctok = self.upstream.chat(messages)
        except Exception:
            return self._ai_unavailable(payload,
                                        "upstream_unavailable")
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
        if isinstance(text, (int, float)) \
                and not isinstance(text, bool):
            text = str(text)
        if not isinstance(text, str) or not text.strip():
            return self._ai_unavailable(payload, "empty_answer")
        return self._reply({"ok": True, "answer": text[:8000]})

    def _ai_unavailable(self, payload, reason):
        """Persist an ai_unavailable escalation BEFORE any reply
        that could promise a follow-up, and report its delivered
        state so the agent wording matches reality. The request
        idempotency key is shared with the agent fallback path,
        so the same failure never escalates twice. If persisting
        fails, the fallback text itself makes no promise."""
        user_text = ""
        messages = payload.get("messages")
        if isinstance(messages, list):
            for item in reversed(messages):
                if isinstance(item, dict) \
                        and item.get("role") == "user" \
                        and isinstance(item.get("content"), str):
                    user_text = item["content"]
                    break
        if not user_text:
            user_text = str(payload.get("message", ""))
        reply = {"ok": True, "answer": FALLBACK_TEXT,
                 "paused": reason}
        try:
            event = self.store.create(self.client_id, {
                "business": str(payload.get("business", ""))[:200],
                "type": "ai_unavailable",
                "message": f"[ai_unavailable] {reason} for customer "
                           f"message: {user_text[:500]}",
                "idempotency_key": payload.get("idempotency_key"),
            })
        except Exception:
            reply["escalation_failed"] = True
            return self._reply(reply)
        reply["escalation_id"] = event["id"]
        reply["delivered"] = bool(event.get("delivered"))
        reply["message_id"] = event.get("message_id")
        return self._reply(reply)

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
    store = EscalationStore(root, sender=alert_sender())
    clients = [c.strip() for c in
               os.environ.get("CLIENT_BOT_CLIENTS", "").split(",") if c.strip()]
    for client_id in clients:
        serve_client(root, client_id, meter, upstream, store)
    while True:
        store.retry_pending()
        time.sleep(60)


if __name__ == "__main__":
    main()
