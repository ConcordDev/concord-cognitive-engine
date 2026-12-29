#!/usr/bin/env python3
"""Managed client agent runtime (one container per client).

- HTTP /health + POST /chat; binds CLIENT_BOT_BIND (default
  0.0.0.0 inside the container so Docker can publish the port;
  compose publishes it on host loopback only). Optional token.
- Answers only from the business profile (PROFILE_PATH, default
  DATA/profile.md) for BUSINESS_NAME; unknown questions and
  human requests escalate instead of inventing an answer.
- AI + escalations go through this client's private sidecar sockets.
- Escalations that cannot be delivered are persisted to an outbox
  in /data and retried; the customer is never promised a follow-up
  that was silently dropped.
- Telegram long-polling when a token is configured; a missing token
  means HTTP-only mode (no crash loop). Poll offset persists in
  /data; repeated auth failures raise an escalation alert.
- Conversation history is per-bot in /data (capped), never shared.
"""
import ipaddress
import json
import os
import re
import sys
import threading
import time
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from sidecar import call_socket

DATA = Path(os.environ.get("CLIENT_BOT_DATA", "/data"))
SOCK_DIR = Path(os.environ.get("CLIENT_BOT_SOCK_DIR", "/run/concord"))
HISTORY_CAP = 200
HISTORY_CONTEXT_TURNS = 10
HISTORY_CONTEXT_CHARS = 1000
USER_MESSAGE_CAP = 4000
PROFILE_CHARS = 8000
_OUTBOX_LOCK = threading.Lock()

# Human-request detection: plurals and hyphenated forms count;
# manager/operator/agent only with request context (or bare), so
# "manager's hours" / "operator hours" are questions, not requests.
_HUMAN_RE = re.compile(
    r"\b(humans?|real (person|people)|live[- ]agents?|"
    r"representatives?|customer[- ]service)\b(?!\s+resources)"
    r"|\b(agent|person|human|representative|manager|operator) please\b"
    r"|\b(speak|talk|chat) to (someone|somebody|a person|a human|"
    r"an agent|a representative|a manager|an operator)\b"
    r"|\b(connect|transfer) me to (a |an |the )?"
    r"(human|person|agent|representative|manager|operator|someone)\b"
    r"|\b(get me|ask for|i want|i need|want|need) (a |an |the )?"
    r"(human|person|agent|representative|manager|operator|"
    r"someone|somebody)\b"
    r"|^\s*(operator|manager|human|agent|representative)[.!?]*\s*$",
    re.IGNORECASE)
_GREETING_RE = re.compile(
    r"^/(start|help)(@\S+)?(\s+.*)?$", re.IGNORECASE | re.DOTALL)
# ESCALATE signal: a leading token in any case/markdown dress, or
# the uppercase token anywhere. Lowercase "escalate" mid-prose is
# ordinary English and passes through.
_ESCALATE_LEADING_RE = re.compile(
    r"^[\s`*_#>\[(]*escalate\b", re.IGNORECASE)
_ESCALATE_TOKEN_RE = re.compile(r"\bESCALATE\b")


def _is_escalate_signal(text):
    return bool(_ESCALATE_LEADING_RE.match(text)
                or _ESCALATE_TOKEN_RE.search(text))


def bind_address():
    """Validated bind address; an invalid CLIENT_BOT_BIND falls
    back to loopback with a warning instead of crashing or
    binding somewhere unintended."""
    configured = os.environ.get("CLIENT_BOT_BIND", "0.0.0.0").strip()
    if configured == "localhost":
        return configured
    try:
        ipaddress.ip_address(configured)
        return configured
    except ValueError:
        print(f"warning: invalid CLIENT_BOT_BIND {configured!r}; "
              "falling back to 127.0.0.1", file=sys.stderr)
        return "127.0.0.1"


def business_name():
    return os.environ.get("BUSINESS_NAME", "").strip()[:200]


def profile_path():
    configured = os.environ.get("PROFILE_PATH", "").strip()
    return Path(configured) if configured else DATA / "profile.md"


def load_profile():
    """Bounded read: never slurp an unbounded profile file."""
    try:
        with profile_path().open(errors="replace") as fh:
            return fh.read(PROFILE_CHARS)
    except OSError:
        return ""


def system_prompt():
    business = business_name() or "this business"
    profile = load_profile().strip()
    profile_block = profile if profile else \
        "(no profile is configured yet)"
    return (
        f"You are the friendly assistant for {business}. "
        "Answer only from the profile below, briefly and in a "
        "friendly tone. Never invent prices, hours, policies, or "
        "anything else that is not in the profile. If the profile "
        "does not answer the question, or you are unsure, reply "
        "with exactly ESCALATE and nothing else.\n\n"
        f"Profile for {business}:\n{profile_block}")


def _tail_text(path, max_bytes=262144):
    """Last max_bytes of a file as text (seek, never whole-file);
    a partial first line from the seek is dropped."""
    with path.open("rb") as fh:
        fh.seek(0, os.SEEK_END)
        size = fh.tell()
        start = max(0, size - max_bytes)
        fh.seek(start)
        data = fh.read(max_bytes)
    text = data.decode(errors="replace")
    if start:
        newline = text.find("\n")
        text = text[newline + 1:] if newline >= 0 else ""
    return text


def recent_history(limit=HISTORY_CONTEXT_TURNS):
    """Last turns from history.jsonl as chat messages.

    Bounded tail read; malformed lines, unknown roles, and
    non-text entries are skipped; each turn is length-capped.
    """
    try:
        lines = _tail_text(DATA / "history.jsonl").splitlines()
    except OSError:
        return []
    turns = []
    for line in lines[-500:]:
        try:
            item = json.loads(line)
        except Exception:
            continue
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        text = item.get("text", item.get("content"))
        if role not in ("user", "assistant") \
                or not isinstance(text, str) or not text.strip():
            continue
        turns.append({"role": role,
                      "content": text[:HISTORY_CONTEXT_CHARS]})
    return turns[-limit:]


def greeting():
    business = business_name()
    hello = f"Hi, welcome to {business}!" if business else "Hi there!"
    return (f"{hello} Ask me about our plans, prices, hours, or "
            "booking, and I will help from what I know. "
            "Say \u201chuman\u201d any time to reach a person.")


def _follow_up_text(state, what, prefix="Thanks"):
    """Honest wording by persisted/delivered state: promise a
    follow-up only when delivered; queued when persisted but not
    yet delivered; neither claim when nothing was persisted.
    Accepts the legacy bool (True=delivered, False=queued)."""
    if state is True:
        state = "delivered"
    elif state is False:
        state = "queued"
    if state == "delivered":
        return (f"{prefix} \u2014 I have passed {what} to the team, "
                "and a person will follow up with you.")
    if state == "queued":
        return (f"{prefix} \u2014 {what} has been queued for the team. "
                "If it is urgent, please contact us directly.")
    return (f"{prefix} \u2014 I could not pass {what} to the team "
            "just now. If it is urgent, please contact us directly.")

def _append_jsonl(path, obj, cap=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as fh:
        fh.write(json.dumps(obj) + "\n")
    os.chmod(path, 0o600)
    if cap:
        lines = _tail_text(path).splitlines()
        if len(lines) > cap:
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_text("\n".join(lines[-cap:]) + "\n")
            os.chmod(tmp, 0o600)
            tmp.replace(path)


def record_history(role, text):
    """Best-effort: a history failure must never kill an answer."""
    try:
        _append_jsonl(DATA / "history.jsonl",
                      {"role": role, "text": str(text)[:4000],
                       "at": int(time.time())},
                      cap=HISTORY_CAP)
    except Exception:
        pass


def _escalate_state(message, business="", kind="",
                    idempotency_key=None):
    """Escalate and report the persisted state:
    "delivered" (sidecar delivered it; a follow-up promise is
    honest), "queued" (persisted in the sidecar or the local
    outbox, not yet delivered; no promise), or "failed"
    (nothing persisted; claim neither). The idempotency key is
    generated once and kept in the outbox item, so a retry after
    a lost response resolves to the same sidecar event."""
    key = idempotency_key or uuid.uuid4().hex
    payload = {"message": message,
               "business": business or business_name(),
               "type": kind,
               "idempotency_key": key}
    try:
        res = call_socket(SOCK_DIR / "escalate.sock", payload)
        if isinstance(res, dict) and res.get("ok"):
            # ok + undelivered = persisted/queued in the sidecar;
            # an outbox copy here would double-alert on retry.
            return "delivered" if res.get("delivered") else "queued"
    except Exception:
        pass
    try:
        with _OUTBOX_LOCK:
            _append_jsonl(DATA / "escalation-outbox.jsonl",
                          {"id": key, "at": int(time.time()),
                           **payload})
    except Exception:
        return "failed"
    return "queued"


def escalate(message, business="", kind=""):
    """True only when delivered; False when queued or failed."""
    return _escalate_state(message, business, kind) == "delivered"


def flush_outbox():
    with _OUTBOX_LOCK:
        return _flush_outbox_locked()


def _flush_outbox_locked():
    path = DATA / "escalation-outbox.jsonl"
    if not path.exists():
        return 0
    sent, keep = 0, []
    for line in _tail_text(path, max_bytes=1048576).splitlines():
        if not line.strip():
            continue
        try:
            item = json.loads(line)
            if not isinstance(item, dict):
                continue  # poison line dropped like a corrupt one
        except Exception:
            continue  # corrupt line never kills the retry loop
        try:
            # The item carries its idempotency key (or legacy id),
            # so re-sending after a lost response is the same
            # sidecar event, alerted/ticketed once.
            res = call_socket(SOCK_DIR / "escalate.sock", item)
            if isinstance(res, dict) and res.get("ok"):
                sent += 1
                continue
        except Exception:
            pass
        keep.append(line)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(("\n".join(keep) + "\n") if keep else "")
    os.chmod(tmp, 0o600)
    tmp.replace(path)
    return sent


def answer(message):
    message = str(message)
    prior = recent_history()
    record_history("user", message)
    if _GREETING_RE.match(message.strip()):
        text = greeting()
    elif _HUMAN_RE.search(message):
        state = _escalate_state(
            f"[human_requested] Customer asked for a person: "
            f"{message[:500]}", kind="human_requested")
        text = _follow_up_text(state, "your request")
    else:
        text = _ai_answer(message, prior)
    record_history("assistant", text)
    return text


def _ai_answer(message, prior):
    messages = ([{"role": "system", "content": system_prompt()}]
                + prior
                + [{"role": "user",
                    "content": message[:USER_MESSAGE_CAP]}])
    # One key for this request: the sidecar's ai_unavailable
    # escalation and any agent-side fallback share it, so the
    # same failure never escalates twice.
    key = uuid.uuid4().hex
    try:
        res = call_socket(SOCK_DIR / "ai.sock", {
            "messages": messages,
            "business": business_name(),
            "idempotency_key": key})
        if not isinstance(res, dict):
            raise ValueError("bad_ai_response")
    except Exception:
        state = _escalate_state(
            f"[ai_unavailable] AI unavailable for customer "
            f"message: {message[:500]}", kind="ai_unavailable",
            idempotency_key=key)
        return _follow_up_text(state, "your message")
    if res.get("escalation_id"):
        # Sidecar already persisted the escalation; wording by
        # its delivered state, never a second escalation.
        state = "delivered" if res.get("delivered") else "queued"
        return _follow_up_text(state, "your message")
    text = res.get("answer")
    if isinstance(text, (int, float)) \
            and not isinstance(text, bool):
        text = str(text)
    if res.get("paused") or not res.get("ok") \
            or not isinstance(text, str) or not text.strip():
        # Upstream/budget/metering/empty: escalate before any
        # follow-up wording; if that cannot persist, the
        # wording claims neither queued nor follow-up.
        state = _escalate_state(
            f"[ai_unavailable] AI unavailable for customer "
            f"message: {message[:500]}", kind="ai_unavailable",
            idempotency_key=key)
        return _follow_up_text(state, "your message")
    if _is_escalate_signal(text):
        state = _escalate_state(
            f"[cannot_answer] Customer asked: {message[:500]}",
            kind="cannot_answer", idempotency_key=key)
        return _follow_up_text(
            state, "your question",
            prefix="Thanks \u2014 I do not have that answer here")
    return text


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True})
        return self._json(404, {"ok": False})

    def do_POST(self):
        if self.path != "/chat":
            return self._json(404, {"ok": False})
        token = os.environ.get("CLIENT_BOT_HTTP_TOKEN", "")
        if token and self.headers.get("X-Client-Bot-Token") != token:
            return self._json(401, {"ok": False, "error": "unauthorized"})
        try:
            length = min(int(self.headers.get("Content-Length", 0)), 65536)
            payload = json.loads(self.rfile.read(length).decode() or "{}")
        except Exception:
            return self._json(400, {"ok": False, "error": "bad_request"})
        return self._json(200, {"ok": True,
                                "answer": answer(str(payload.get("message", "")))})


def _offset_path():
    return DATA / "telegram-offset.json"


def load_offset():
    try:
        return int(json.loads(_offset_path().read_text())["offset"])
    except Exception:
        return 0


def save_offset(offset):
    DATA.mkdir(parents=True, exist_ok=True)
    _offset_path().write_text(json.dumps({"offset": int(offset)}))
    os.chmod(_offset_path(), 0o600)


def telegram_loop(token, opener=None):
    """Long-poll; persists offset; alerts after repeated 401s."""
    opener = opener or (lambda req: urllib.request.urlopen(req, timeout=35))
    offset = load_offset()
    auth_failures = 0
    alerted = False
    while True:
        try:
            url = (f"https://api.telegram.org/bot{token}/getUpdates"
                   f"?timeout=25&offset={offset}")
            with opener(urllib.request.Request(url)) as resp:
                data = json.loads(resp.read().decode())
            if not data.get("ok"):
                raise RuntimeError("telegram_not_ok")
            auth_failures = 0
            alerted = False
            for update in data.get("result", []):
                msg = update.get("message") or {}
                text = msg.get("text")
                chat_id = (msg.get("chat") or {}).get("id")
                if text and chat_id:
                    reply = answer(text)
                    body = json.dumps({"chat_id": chat_id,
                                       "text": reply}).encode()
                    req = urllib.request.Request(
                        f"https://api.telegram.org/bot{token}/sendMessage",
                        data=body,
                        headers={"Content-Type": "application/json"})
                    with opener(req) as resp:
                        resp.read()
                # Offset persists only after the update is handled,
                # so a failure redelivers instead of losing it.
                offset = max(offset, int(update["update_id"]) + 1)
                save_offset(offset)
        except Exception as exc:
            if "401" in str(exc) or "Unauthorized" in str(exc):
                auth_failures += 1
                if auth_failures >= 5 and not alerted:
                    alerted = True
                    escalate("[channel_auth] Telegram token rejected "
                             "repeatedly; channel needs operator "
                             "attention.", kind="channel_auth")
            time.sleep(5)


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "")
    if token:
        threading.Thread(target=telegram_loop, args=(token,),
                         daemon=True).start()
    # Missing token = HTTP-only mode, never a crash loop.
    threading.Thread(target=lambda: [flush_outbox() or time.sleep(60)
                                     for _ in iter(int, 1)],
                     daemon=True).start()
    port = int(os.environ.get("CLIENT_BOT_PORT", "8080"))
    ThreadingHTTPServer((bind_address(), port), Handler).serve_forever()


if __name__ == "__main__":
    main()
