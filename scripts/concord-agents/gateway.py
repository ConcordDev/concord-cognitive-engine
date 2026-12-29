#!/usr/bin/env python3
"""Concord Agents shared gateway.

One shared channel agent serves every hosted business. The gateway
is the ONLY authority on tenant identity: it stamps business_id from
the /start payload or the server-side chat binding, and never trusts
a tenant id inside a message. The channel token lives only here,
never in client containers. Branded agents run this same runtime
with a per-business token and a fixed business id (the /start
payload is then ignored).

Requests run through a queue + worker pool so bursts do not drop
chats. Escalations are persisted through the API before the customer
is told the team will follow up — never promise what was not saved.
AI calls go through the per-business side-car socket, so metering,
budget caps, and upstream keys stay server-side.
"""
import json
import os
import queue
import sys
import threading
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "client-bots"))
from sidecar import call_socket  # noqa: E402

FOLLOW_UP = " I've passed this to the team and they'll follow up."
PAUSED_FALLBACK = ("Thanks for your message — the team will get back "
                   "to you during opening hours.")


class ApiClient:
    """Server API client; the gateway secret never leaves this host."""

    def __init__(self, base=None, secret=None, opener=None):
        self.base = (base or os.environ.get(
            "CONCORD_AGENT_API_BASE", "http://127.0.0.1:3000")).rstrip("/")
        self.secret = secret if secret is not None else os.environ.get(
            "CONCORD_AGENT_GATEWAY_SECRET", "")
        self.opener = opener or (lambda req: urllib.request.urlopen(req, timeout=30))

    def _post(self, path, payload):
        body = json.dumps(payload).encode()
        req = urllib.request.Request(
            self.base + path, data=body,
            headers={"Content-Type": "application/json",
                     "X-Concord-Agent-Gateway": self.secret})
        with self.opener(req) as resp:
            return json.loads(resp.read().decode() or "{}")

    def message(self, channel, user_id, text, start_business_id=None, branded_business_id=None):
        return self._post("/api/concord-agents/gateway/message", {
            "channel": channel, "channelUserId": str(user_id),
            "text": text, "startBusinessId": start_business_id,
            "brandedBusinessId": branded_business_id})

    def reply(self, channel, user_id, business_id, text):
        return self._post("/api/concord-agents/gateway/reply", {
            "channel": channel, "channelUserId": str(user_id),
            "businessId": business_id, "text": text})

    def escalation(self, channel, user_id, business_id, message):
        return self._post("/api/concord-agents/gateway/escalation", {
            "channel": channel, "channelUserId": str(user_id),
            "businessId": business_id, "message": message})


def sidecar_ai(root=None):
    """AI caller bound to the per-business side-car socket. Identity
    comes from the socket directory, so one business cannot spend
    another's allowance."""
    root = Path(root or os.environ.get("CLIENT_BOT_ROOT", "./client-bots-state"))

    def call(business_id, messages):
        import re as _re
        if not _re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", str(business_id)):
            raise ValueError("invalid_business_id")
        sock = root / "clients" / business_id / "ai.sock"
        return call_socket(sock, {"messages": messages})

    return call


def faq_match(profile, text):
    words = set(w for w in "".join(
        c if c.isalnum() else " " for c in text.lower()).split() if w)
    best, best_score = None, 0
    for item in (profile or {}).get("faq") or []:
        if not isinstance(item, dict):
            continue
        q_words = set(str(item.get("q", "")).lower().split())
        score = len(words & {w.strip("?.!,") for w in q_words})
        if score > best_score and item.get("a"):
            best, best_score = item, score
    return str(best["a"]) if best_score >= 2 else None


def handle_message(api, ai, channel, user_id, text, start_business_id=None, branded_business_id=None):
    """Resolve one inbound message to a reply string. Pure routing:
    tenant identity comes only from start_business_id / server binding."""
    result = api.message(channel, user_id, text, start_business_id,
                         branded_business_id=branded_business_id)
    kind = result.get("kind")
    if kind in ("paired", "owner", "owner_ambiguous", "inactive", "paused"):
        return result.get("reply") or PAUSED_FALLBACK
    if kind != "customer":
        return PAUSED_FALLBACK
    business = result.get("business") or {}
    business_id = business.get("id")
    if result.get("reply") and not text.strip().lstrip("/").startswith("start") \
            and result.get("greeting") and text.strip() == "":
        return result["reply"]
    if text.strip().startswith("/start"):
        return result.get("greeting") or result.get("reply") or PAUSED_FALLBACK

    history = [{"role": "system", "content": result.get("prompt", "")}]
    for item in result.get("history") or []:
        role = "assistant" if item.get("role") == "agent" else "user"
        history.append({"role": role, "content": str(item.get("text", ""))})
    if not history or history[-1]["content"] != text:
        history.append({"role": "user", "content": text})

    answer = None
    paused = None
    try:
        ai_result = ai(business_id, history)
        answer = ai_result.get("answer")
        paused = ai_result.get("paused")
    except Exception:
        paused = "unavailable"
    if paused or not answer:
        # Allowance exhausted / upstream down: FAQ-only degrade.
        answer = faq_match(business.get("profile"), text) or PAUSED_FALLBACK

    if result.get("escalate"):
        # Persist BEFORE promising follow-up. If persistence fails,
        # do not claim the team was notified.
        try:
            saved = api.escalation(channel, user_id, business_id, text)
            if saved.get("persisted"):
                answer = answer.rstrip() + FOLLOW_UP
        except Exception:
            pass
    try:
        api.reply(channel, user_id, business_id, answer)
    except Exception:
        pass  # reply still reaches the customer; history is best-effort
    return answer


class WorkerPool:
    """Bounded queue + workers. submit() blocks rather than dropping
    when the queue is full, so bursts queue instead of failing."""

    def __init__(self, workers=16, max_queue=1000):
        self.queue = queue.Queue(maxsize=max_queue)
        self.errors = []
        self._threads = []
        for _ in range(workers):
            t = threading.Thread(target=self._run, daemon=True)
            t.start()
            self._threads.append(t)

    def _run(self):
        while True:
            item = self.queue.get()
            if item is None:
                self.queue.task_done()
                return
            fn, done = item
            try:
                done["result"] = fn()
            except Exception as exc:  # never lose the slot silently
                done["error"] = exc
                self.errors.append(exc)
            finally:
                done["event"].set()
                self.queue.task_done()

    _key_locks = {}
    _key_guard = threading.Lock()

    def submit(self, fn, key=None):
        done = {"event": threading.Event(), "result": None, "error": None}
        if key is not None:
            # Per-(channel,user) ordering: /start, pairing, confirm
            # sequences can never race across workers.
            with WorkerPool._key_guard:
                lock = WorkerPool._key_locks.setdefault(key, threading.Lock())
            inner = fn
            def fn(inner=inner, lock=lock):
                with lock:
                    return inner()
        self.queue.put((fn, done))  # blocks under burst; never drops
        return done

    def join(self):
        self.queue.join()


def parse_start(text):
    """'/start <business_id>' -> business_id or None."""
    parts = str(text or "").strip().split()
    if len(parts) >= 2 and parts[0].startswith("/start"):
        candidate = parts[1].strip()
        if 3 <= len(candidate) <= 64 and all(
                c.isalnum() or c in "-_" for c in candidate):
            return candidate
    return None


def handle_update(update, api, ai, sender, branded_business_id=None):
    msg = (update or {}).get("message") or {}
    if (msg.get("chat") or {}).get("type") not in (None, "private"):
        return None  # DM only: owner data never lands in a group
    text = msg.get("text")
    chat_id = (msg.get("chat") or {}).get("id")
    user_id = (msg.get("from") or {}).get("id", chat_id)
    if not text or chat_id is None:
        return None
    # Branded agents are bound to one business; /start payload ignored.
    start_id = branded_business_id or parse_start(text)
    reply = handle_message(api, ai, "telegram", user_id, text, start_id,
                           branded_business_id=branded_business_id)
    sender(chat_id, reply)
    return reply


def telegram_sender(token):
    def send(chat_id, text):
        body = json.dumps({"chat_id": chat_id, "text": text}).encode()
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{token}/sendMessage", data=body,
            headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            resp.read()
    return send


def poll_loop(token, api, ai, branded_business_id=None, pool=None):
    pool = pool or WorkerPool()
    sender = telegram_sender(token)
    offset = 0
    auth_failures = 0
    while True:
        try:
            url = (f"https://api.telegram.org/bot{token}/getUpdates"
                   f"?timeout=25&offset={offset}")
            with urllib.request.urlopen(
                    urllib.request.Request(url), timeout=35) as resp:
                data = json.loads(resp.read().decode())
            if not data.get("ok"):
                raise RuntimeError("channel_not_ok")
            auth_failures = 0
            for update in data.get("result", []):
                offset = max(offset, int(update["update_id"]) + 1)
                uid = ((update.get("message") or {}).get("from") or {}).get("id")
                pool.submit(lambda u=update: handle_update(
                    u, api, ai, sender, branded_business_id),
                    key=("telegram", uid))
        except Exception as exc:
            if "401" in str(exc) or "Unauthorized" in str(exc):
                auth_failures += 1
                if auth_failures >= 5:
                    print("gateway: channel token rejected repeatedly",
                          file=sys.stderr)
                    auth_failures = 0
            time.sleep(5)


def main():
    # SMS is behind a flag and not part of the base offering.
    branded_id = os.environ.get("CONCORD_AGENT_BRANDED_BUSINESS_ID") or None
    token = os.environ.get("CONCORD_AGENT_TELEGRAM_TOKEN", "")
    if not token:
        print("gateway: CONCORD_AGENT_TELEGRAM_TOKEN is required",
              file=sys.stderr)
        return 2
    if not os.environ.get("CONCORD_AGENT_GATEWAY_SECRET"):
        print("gateway: CONCORD_AGENT_GATEWAY_SECRET is required",
              file=sys.stderr)
        return 2
    poll_loop(token, ApiClient(), sidecar_ai(), branded_id)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
