#!/usr/bin/env python3
"""Managed client-bot runtime (one container per client).

- HTTP /health + POST /chat on loopback; optional per-bot token.
- AI + escalations go through this client's private sidecar sockets.
- Escalations that cannot be delivered are persisted to an outbox
  in /data and retried; the customer is never promised a follow-up
  that was silently dropped.
- Telegram long-polling when a token is configured; a missing token
  means HTTP-only mode (no crash loop). Poll offset persists in
  /data; repeated auth failures raise an escalation alert.
- Conversation history is per-bot in /data (capped), never shared.
"""
import json
import os
import threading
import time
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from sidecar import FALLBACK_TEXT, call_socket

DATA = Path(os.environ.get("CLIENT_BOT_DATA", "/data"))
SOCK_DIR = Path(os.environ.get("CLIENT_BOT_SOCK_DIR", "/run/concord"))
HISTORY_CAP = 200
_OUTBOX_LOCK = threading.Lock()


def _append_jsonl(path, obj, cap=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as fh:
        fh.write(json.dumps(obj) + "\n")
    os.chmod(path, 0o600)
    if cap:
        lines = path.read_text().splitlines()
        if len(lines) > cap:
            path.write_text("\n".join(lines[-cap:]) + "\n")
            os.chmod(path, 0o600)


def record_history(role, text):
    _append_jsonl(DATA / "history.jsonl",
                  {"role": role, "text": str(text)[:4000], "at": int(time.time())},
                  cap=HISTORY_CAP)


def escalate(message, business=""):
    """Deliver via sidecar; persist to outbox on failure. Returns bool."""
    payload = {"message": message, "business": business}
    try:
        res = call_socket(SOCK_DIR / "escalate.sock", payload)
        if res.get("ok"):
            return True
    except Exception:
        pass
    with _OUTBOX_LOCK:
        _append_jsonl(DATA / "escalation-outbox.jsonl",
                      {"id": uuid.uuid4().hex, "at": int(time.time()), **payload})
    return False



def flush_outbox():
    with _OUTBOX_LOCK:
        return _flush_outbox_locked()


def _flush_outbox_locked():
    path = DATA / "escalation-outbox.jsonl"
    if not path.exists():
        return 0
    sent, keep = 0, []
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        try:
            item = json.loads(line)
            if not isinstance(item, dict):
                continue  # poison line dropped like a corrupt one
        except Exception:
            continue  # corrupt line never kills the retry loop
        try:
            res = call_socket(SOCK_DIR / "escalate.sock", item)
            if res.get("ok"):
                sent += 1
                continue
        except Exception:
            pass
        keep.append(line)
    path.write_text(("\n".join(keep) + "\n") if keep else "")
    os.chmod(path, 0o600)
    return sent


def answer(message):
    record_history("user", message)
    try:
        res = call_socket(SOCK_DIR / "ai.sock", {"message": message})
        text = res.get("answer") or FALLBACK_TEXT
    except Exception:
        escalate(f"AI unavailable for customer message: {message[:500]}")
        text = FALLBACK_TEXT
    record_history("assistant", text)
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
                    escalate("Telegram token rejected repeatedly; "
                             "channel needs operator attention.")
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
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
