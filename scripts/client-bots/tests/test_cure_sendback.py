"""Send-back cure pins: promise-vs-persisted, intake race/retry/
idempotency, hook env scrub, ESCALATE variants, provision runtime,
and the cheap minutiae. Each material pin fails on a7ec15fb1."""
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

KIT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(KIT))
import bot as botmod
import client_ops
import sidecar

ENV_KEYS = (
    "BUSINESS_NAME", "PROFILE_PATH", "CLIENT_BOT_BIND",
    "CLIENT_BOT_INTAKE_TICKETS", "CLIENT_BOT_INTAKE_CMD",
    "CLIENT_BOT_INTAKE_TIMEOUT_S", "CLIENT_BOT_ALERT_VIA_OPS_CMD",
    "CLIENT_BOT_ALERT_TIMEOUT_S", "CLIENT_BOT_ALERT_TELEGRAM_TOKEN",
    "CLIENT_BOT_ALERT_CHAT_ID", "CLIENT_BOT_UID",
    "CLIENT_BOT_ALLOW_UNMETERED",
)


def clean_env(**overrides):
    env = {k: v for k, v in os.environ.items() if k not in ENV_KEYS}
    env.update(overrides)
    return mock.patch.dict(os.environ, env, clear=True)


def py_cmd(code, *extra):
    return shlex.join([sys.executable, "-c", code, *extra])


class FakeSockets:
    def __init__(self, ai=None, escalate=None):
        self.ai = ai if ai is not None else {"ok": True,
                                             "answer": "We open at nine."}
        self.escalate_res = escalate if escalate is not None else {
            "ok": True, "id": "ESC-x", "delivered": True, "message_id": 7}
        self.ai_payloads = []
        self.escalations = []

    def __call__(self, path, payload):
        name = Path(path).name
        if name == "ai.sock":
            self.ai_payloads.append(payload)
            if isinstance(self.ai, Exception):
                raise self.ai
            return dict(self.ai)
        if name == "escalate.sock":
            self.escalations.append(payload)
            if isinstance(self.escalate_res, Exception):
                raise self.escalate_res
            return dict(self.escalate_res)
        raise AssertionError(name)


class BotBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        botmod.DATA = self.root
        botmod.SOCK_DIR = self.root / "socks"
        self.fake = FakeSockets()
        self._orig = botmod.call_socket
        botmod.call_socket = self.fake

    def tearDown(self):
        botmod.call_socket = self._orig
        self.tmp.cleanup()


class PromiseVsPersistedTest(BotBase):
    def test_ok_but_undelivered_is_queued_no_promise_no_outbox_dup(self):
        self.fake.escalate_res = {"ok": True, "id": "ESC-x",
                                  "delivered": False, "message_id": None}
        with clean_env(BUSINESS_NAME="Acme"):
            reply = botmod.answer("human please")
        self.assertIn("queued", reply.lower())
        self.assertNotIn("will follow up", reply)
        self.assertNotIn("will get back", reply)
        # Sidecar persisted it; a bot outbox copy would double-alert.
        self.assertFalse((self.root / "escalation-outbox.jsonl").exists())

    def test_delivered_true_promises(self):
        with clean_env(BUSINESS_NAME="Acme"):
            reply = botmod.answer("human please")
        self.assertIn("will follow up", reply)

    def test_paused_ai_escalates_once_ai_unavailable(self):
        for paused in ("upstream_unavailable", "budget_exhausted",
                       "metering_unconfigured"):
            self.fake.escalations.clear()
            self.fake.ai = {"ok": True, "answer": sidecar.FALLBACK_TEXT,
                            "paused": paused}
            with clean_env(BUSINESS_NAME="Acme"):
                reply = botmod.answer("hours?")
            self.assertEqual(len(self.fake.escalations), 1, paused)
            self.assertEqual(self.fake.escalations[0]["type"],
                             "ai_unavailable", paused)
            self.assertIn("will follow up", reply, paused)

    def test_paused_with_sidecar_escalation_no_double(self):
        self.fake.ai = {"ok": True, "answer": sidecar.FALLBACK_TEXT,
                        "paused": "budget_exhausted",
                        "escalation_id": "ESC-1", "delivered": False,
                        "message_id": None}
        with clean_env(BUSINESS_NAME="Acme"):
            reply = botmod.answer("hours?")
        self.assertEqual(self.fake.escalations, [])  # no double
        self.assertIn("queued", reply.lower())
        self.assertNotIn("will follow up", reply)

    def test_empty_and_nonstring_answers_escalate(self):
        for answer in ("", "   ", None, ["x"], {"x": 1}, True):
            self.fake.escalations.clear()
            self.fake.ai = {"ok": True, "answer": answer}
            with clean_env(BUSINESS_NAME="Acme"):
                reply = botmod.answer("hours?")
            self.assertEqual(len(self.fake.escalations), 1, repr(answer))
            self.assertEqual(self.fake.escalations[0]["type"],
                             "ai_unavailable")
            self.assertIn("will follow up", reply)
        # Numeric answers coerce instead of escalating.
        self.fake.escalations.clear()
        self.fake.ai = {"ok": True, "answer": 42}
        with clean_env(BUSINESS_NAME="Acme"):
            self.assertEqual(botmod.answer("how many?"), "42")
        self.assertEqual(self.fake.escalations, [])

    def test_escalation_failure_fallback_makes_no_promise(self):
        self.fake.ai = {"ok": True, "answer": "", "paused": "x"}
        self.fake.escalate_res = ConnectionRefusedError("down")
        with clean_env(BUSINESS_NAME="Acme"):
            reply = botmod.answer("hours?")
        self.assertNotIn("will follow up", reply)
        self.assertNotIn("will get back", reply)
        self.assertIn("queued", reply.lower())  # outbox persisted it
        self.assertNotIn("will get back", sidecar.FALLBACK_TEXT)
        self.assertNotIn("will follow up", sidecar.FALLBACK_TEXT)

    def test_outbox_write_failure_does_not_claim_queued(self):
        self.fake.escalate_res = ConnectionRefusedError("down")
        (self.root / "escalation-outbox.jsonl").mkdir()  # unwritable target
        with clean_env(BUSINESS_NAME="Acme"):
            reply = botmod.answer("human please")
        self.assertNotIn("queued", reply.lower())
        self.assertNotIn("will follow up", reply)
        self.assertIn("directly", reply.lower())

    def test_bot_sends_idempotency_key_and_outbox_keeps_it(self):
        self.fake.escalate_res = ConnectionRefusedError("down")
        with clean_env(BUSINESS_NAME="Acme"):
            botmod.answer("human please")
        key = self.fake.escalations[0].get("idempotency_key")
        self.assertTrue(key)
        outbox = json.loads(
            (self.root / "escalation-outbox.jsonl").read_text())
        self.assertEqual(outbox.get("idempotency_key"), key)


class EscalateVariantsTest(BotBase):
    def test_leading_variants_escalate_never_leak(self):
        variants = [
            "ESCALATE", "escalate", "Escalate.", "ESCALATE!",
            "**ESCALATE**", "`ESCALATE`", "[ESCALATE]",
            "ESCALATE: I do not know.", "ESCALATE - sorry",
            "escalate, please", "  **escalate**  ",
            "ESCALATE is not needed; we open at nine.",
            "I cannot answer. ESCALATE",
        ]
        for text in variants:
            self.fake.escalations.clear()
            self.fake.ai = {"ok": True, "answer": text}
            with clean_env(BUSINESS_NAME="Acme"):
                reply = botmod.answer("refunds?")
            self.assertEqual(len(self.fake.escalations), 1, text)
            self.assertEqual(self.fake.escalations[0]["type"],
                             "cannot_answer", text)
            self.assertNotIn("ESCALATE", reply, text)
            self.assertNotIn("escalate", reply.lower(), text)

    def test_prose_escalate_verb_passes_through(self):
        for text in ("We can escalate your ticket if needed; "
                     "we open at nine.",
                     "Escalating is possible at the desk."):
            self.fake.escalations.clear()
            self.fake.ai = {"ok": True, "answer": text}
            with clean_env(BUSINESS_NAME="Acme"):
                self.assertEqual(botmod.answer("hours?"), text)
            self.assertEqual(self.fake.escalations, [], text)


class HumanAndGreetingTest(BotBase):
    def test_human_variants(self):
        phrases = [
            "humans please", "live agents", "live-agent please",
            "customer-service please", "agent please", "person please",
            "representatives please", "talk to a manager",
            "connect me to an operator", "manager please",
            "I need a person", "get me an agent",
        ]
        for phrase in phrases:
            self.fake.escalations.clear()
            with clean_env(BUSINESS_NAME="Acme"):
                botmod.answer(phrase)
            self.assertEqual(len(self.fake.escalations), 1, phrase)
        self.assertEqual(self.fake.ai_payloads, [])

    def test_manager_operator_hours_not_false_positive(self):
        phrases = [
            "What are the manager's hours?",
            "Who is the store manager?",
            "What hours does the operator work?",
            "Do you sell humane traps?",
            "What are your opening hours?",
            "human resources department hours?",
            "Is the insurance agent in today?",
        ]
        for phrase in phrases:
            with clean_env(BUSINESS_NAME="Acme"):
                botmod.answer(phrase)
        self.assertEqual(self.fake.escalations, [], phrases)
        self.assertEqual(len(self.fake.ai_payloads), len(phrases))

    def test_greeting_with_args(self):
        for cmd in ("/start hello", "/help me please",
                    "/start@AcmeAgent ref123", "/help@AcmeAgent x"):
            with clean_env(BUSINESS_NAME="Acme Studio"):
                reply = botmod.answer(cmd)
            self.assertIn("Acme Studio", reply, cmd)
        self.assertEqual(self.fake.ai_payloads, [])
        with clean_env(BUSINESS_NAME="Acme"):
            botmod.answer("/startx")
        self.assertEqual(len(self.fake.ai_payloads), 1)


class BotRobustnessTest(BotBase):
    def test_record_history_failure_does_not_kill_answer(self):
        (self.root / "history.jsonl").mkdir()  # append will fail
        with clean_env(BUSINESS_NAME="Acme"):
            self.assertEqual(botmod.answer("hours?"),
                             "We open at nine.")

    def test_bind_validation_fallback_loopback_with_warning(self):
        import io
        from contextlib import redirect_stderr
        with clean_env(CLIENT_BOT_BIND="999.1.1.1; evil"):
            err = io.StringIO()
            with redirect_stderr(err):
                self.assertEqual(botmod.bind_address(), "127.0.0.1")
            self.assertIn("CLIENT_BOT_BIND", err.getvalue())
        with clean_env(CLIENT_BOT_BIND="::1"):
            self.assertEqual(botmod.bind_address(), "::1")
        with clean_env(CLIENT_BOT_BIND="localhost"):
            self.assertEqual(botmod.bind_address(), "localhost")

    def test_profile_and_history_bounded_reads(self):
        profile = self.root / "profile.md"
        profile.write_text("P" * 500_000)
        with clean_env(PROFILE_PATH=str(profile)):
            self.assertLessEqual(len(botmod.load_profile()),
                                 botmod.PROFILE_CHARS)
        lines = [json.dumps({"role": "user", "text": "old" * 400})] * 3000
        lines.append(json.dumps({"role": "user", "text": "latest"}))
        (self.root / "history.jsonl").write_text("\n".join(lines) + "\n")
        turns = botmod.recent_history()
        self.assertEqual(turns[-1]["content"], "latest")
        self.assertLessEqual(len(turns), botmod.HISTORY_CONTEXT_TURNS)


class SidecarStoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        os.environ["CLIENT_BOT_PRICE_IN_CENTS_PER_1K"] = "100"
        os.environ["CLIENT_BOT_PRICE_OUT_CENTS_PER_1K"] = "100"

    def tearDown(self):
        self.tmp.cleanup()

    def _saved(self, event):
        return json.loads((self.root / "escalations" / event["client_id"]
                           / (event["id"] + ".json")).read_text())

    def test_intake_write_merges_never_resurrects_delivered(self):
        def intake(event):
            # Concurrent delivery lands while intake hook runs.
            path = (self.root / "escalations" / "acme"
                    / (event["id"] + ".json"))
            cur = json.loads(path.read_text())
            cur["delivered"] = True
            cur["message_id"] = 999
            path.write_text(json.dumps(cur))
            return "T-1"
        store = sidecar.EscalationStore(self.root, sender=None,
                                        intake=intake)
        with clean_env():
            event = store.create("acme", {"message": "help"})
        saved = self._saved(event)
        self.assertTrue(saved["delivered"])
        self.assertEqual(saved["message_id"], 999)
        self.assertEqual(saved["intake_id"], "T-1")
        self.assertTrue(event["delivered"])

    def test_deliver_write_merges_keeps_intake(self):
        def sender(event):
            path = (self.root / "escalations" / "acme"
                    / (event["id"] + ".json"))
            cur = json.loads(path.read_text())
            cur["intake_id"] = "T-2"
            cur["intake_status"] = "done"
            path.write_text(json.dumps(cur))
            return 55
        store = sidecar.EscalationStore(self.root, sender=sender,
                                        intake=lambda e: "T-2")
        with clean_env():
            event = store.create("acme", {"message": "help"})
        saved = self._saved(event)
        self.assertTrue(saved["delivered"])
        self.assertEqual(saved["message_id"], 55)
        self.assertEqual(saved["intake_id"], "T-2")

    def test_intake_pending_retry_bounded(self):
        calls = []
        def flaky(event):
            calls.append(1)
            return "T-3" if len(calls) >= 3 else None
        store = sidecar.EscalationStore(self.root, intake=flaky)
        with clean_env():
            event = store.create("acme", {"message": "help"})
            self.assertEqual(event["intake_status"], "pending")
            self.assertEqual(event["intake_attempts"], 1)
            store.retry_pending()
            self.assertEqual(self._saved(event)["intake_status"],
                             "pending")
            store.retry_pending()
        saved = self._saved(event)
        self.assertEqual(saved["intake_status"], "done")
        self.assertEqual(saved["intake_id"], "T-3")
        self.assertEqual(len(calls), 3)
        with clean_env():
            store.retry_pending()
        self.assertEqual(len(calls), 3)  # done: never re-ticket

    def test_intake_retry_attempt_cap(self):
        calls = []
        store = sidecar.EscalationStore(
            self.root, intake=lambda e: calls.append(1) or None)
        with clean_env():
            event = store.create("acme", {"message": "help"})
            for _ in range(20):
                store.retry_pending()
        self.assertLessEqual(len(calls), sidecar.INTAKE_MAX_ATTEMPTS)
        self.assertEqual(self._saved(event)["intake_status"], "failed")

    def test_intake_legacy_event_retried_when_configured(self):
        d = self.root / "escalations" / "acme"
        d.mkdir(parents=True)
        legacy = {"id": "ESC-20260101-000000-abcdef012345",
                  "client_id": "acme", "business": "Acme",
                  "type": "escalation", "message": "old",
                  "created_at": 1, "delivered": True, "message_id": 1}
        (d / (legacy["id"] + ".json")).write_text(json.dumps(legacy))
        calls = []
        store = sidecar.EscalationStore(
            self.root, intake=lambda e: calls.append(e["id"]) or "T-old")
        with clean_env():
            store.retry_pending()
        self.assertEqual(calls, [legacy["id"]])
        saved = json.loads((d / (legacy["id"] + ".json")).read_text())
        self.assertEqual(saved["intake_id"], "T-old")
        self.assertTrue(saved["delivered"])

    def test_stale_copy_never_realerts_or_retickets(self):
        sent, tickets = [], []
        store = sidecar.EscalationStore(
            self.root,
            sender=lambda e: sent.append(1) or 42,
            intake=lambda e: tickets.append(1) or "T-1")
        with clean_env():
            event = store.create("acme", {"message": "help"})
            stale = dict(event, delivered=False, message_id=None)
            stale.pop("intake_id", None)
            stale["intake_status"] = "pending"
            stale["intake_attempts"] = 0
            self.assertFalse(store.deliver(stale))
            self.assertFalse(store._intake(stale))
        self.assertEqual(len(sent), 1)
        self.assertEqual(len(tickets), 1)

    def test_idempotent_duplicate_create_same_event_once(self):
        sent, tickets = [], []
        store = sidecar.EscalationStore(
            self.root,
            sender=lambda e: sent.append(e["id"]) or 42,
            intake=lambda e: tickets.append(e["id"]) or "T-1")
        payload = {"message": "help", "idempotency_key": "outbox-abc123"}
        with clean_env():
            first = store.create("acme", payload)
            second = store.create("acme", payload)
        self.assertEqual(first["id"], second["id"])
        self.assertTrue(second["delivered"])
        self.assertEqual(len(sent), 1)
        self.assertEqual(len(tickets), 1)
        files = list((self.root / "escalations").glob("*/*.json"))
        self.assertEqual(len(files), 1)
        self.assertEqual(self._saved(first)["idempotency_key"],
                         "outbox-abc123")

    def test_idempotent_legacy_payload_id_honored(self):
        sent = []
        store = sidecar.EscalationStore(
            self.root, sender=lambda e: sent.append(1) or 42)
        payload = {"message": "help", "id": "deadbeefcafe"}
        with clean_env():
            first = store.create("acme", payload)
            second = store.create("acme", payload)
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(len(sent), 1)

    def test_invalid_message_id_not_delivered(self):
        for bad in ("", "  ", [], {}, True, 0, -3, 10 ** 30, "x" * 500):
            store = sidecar.EscalationStore(
                self.root, sender=lambda e, b=bad: b)
            with clean_env():
                event = store.create("acme", {"message": "help"})
            self.assertFalse(event["delivered"], repr(bad))
            self.assertIsNone(self._saved(event)["message_id"])

    def test_escalate_socket_response_delivered_and_message_id(self):
        store = sidecar.EscalationStore(self.root, sender=lambda e: 4242)
        meter = sidecar.Meter(self.root)
        class U:
            def chat(self, messages):
                return "hi", 1000, 1000
        servers = sidecar.serve_client(self.root, "alpha", meter, U(),
                                       store)
        try:
            res = sidecar.call_socket(
                self.root / "clients" / "alpha" / "escalate.sock",
                {"message": "help", "idempotency_key": "k1"})
            res2 = sidecar.call_socket(
                self.root / "clients" / "alpha" / "escalate.sock",
                {"message": "help", "idempotency_key": "k1"})
        finally:
            for s in servers:
                s.shutdown()
        self.assertTrue(res["delivered"])
        self.assertEqual(res["message_id"], 4242)
        self.assertEqual(res["id"], res2["id"])

    def _ai_socket(self, upstream, meter=None, store=None):
        store = store or sidecar.EscalationStore(
            self.root, sender=lambda e: 99)
        meter = meter or sidecar.Meter(self.root)
        servers = sidecar.serve_client(self.root, "alpha", meter,
                                       upstream, store)
        try:
            return sidecar.call_socket(
                self.root / "clients" / "alpha" / "ai.sock",
                {"messages": [{"role": "user", "content": "hours?"}],
                 "idempotency_key": "req-1"}), store
        finally:
            for s in servers:
                s.shutdown()

    def test_ai_upstream_failure_creates_escalation(self):
        class U:
            def chat(self, messages):
                raise RuntimeError("down")
        with clean_env():
            res, store = self._ai_socket(U())
        self.assertEqual(res["paused"], "upstream_unavailable")
        self.assertTrue(res["escalation_id"])
        self.assertTrue(res["delivered"])
        self.assertEqual(res["message_id"], 99)
        files = list((self.root / "escalations").glob("*/*.json"))
        self.assertEqual(len(files), 1)
        event = json.loads(files[0].read_text())
        self.assertEqual(event["type"], "ai_unavailable")
        self.assertIn("hours?", event["message"])

    def test_ai_budget_and_metering_create_escalation(self):
        class U:
            def chat(self, messages):
                return "hi", 1000, 1000
        meter = sidecar.Meter(self.root, budget_cents=1,
                              surge_enabled=False)
        meter.record("alpha", 5)
        with clean_env():
            res, _ = self._ai_socket(U(), meter=meter)
        self.assertEqual(res["paused"], "budget_exhausted")
        self.assertTrue(res["escalation_id"])
        # Metering unconfigured: rates zero and not allowed.
        with mock.patch.dict(os.environ, {
                "CLIENT_BOT_PRICE_IN_CENTS_PER_1K": "0",
                "CLIENT_BOT_PRICE_OUT_CENTS_PER_1K": "0"}):
            with clean_env(CLIENT_BOT_PRICE_IN_CENTS_PER_1K="0",
                           CLIENT_BOT_PRICE_OUT_CENTS_PER_1K="0"):
                res2, _ = self._ai_socket(U())
        self.assertEqual(res2["paused"], "metering_unconfigured")
        self.assertTrue(res2["escalation_id"])

    def test_ai_empty_nonstring_answer_escalates(self):
        for answer in ("", None, ["x"], {"x": 1}):
            class U:
                def chat(self, messages, a=answer):
                    return a, 1000, 1000
            with clean_env():
                res, _ = self._ai_socket(
                    U(), meter=sidecar.Meter(self.root,
                                             budget_cents=100000))
            self.assertEqual(res["paused"], "empty_answer", repr(answer))
            self.assertTrue(res["escalation_id"], repr(answer))
            self.assertNotIn("will get back", res["answer"])


class HookHardeningTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def _event(self, **kw):
        event = {"id": "ESC-20260101-000000-abcdef012345",
                 "client_id": "acme", "business": "Acme Studio",
                 "type": "cannot_answer",
                 "message": "[cannot_answer] refunds?"}
        event.update(kw)
        return event

    def test_hook_env_scrubbed_allowlist_only(self):
        seen = self.root / "env.json"
        code = ("import json,os;"
                f"open({str(seen)!r},'w').write(json.dumps(dict(os.environ)));"
                "print(json.dumps({'id':'T-1'}))")
        with clean_env(
                CLIENT_BOT_INTAKE_TICKETS="1",
                CLIENT_BOT_INTAKE_CMD=py_cmd(code),
                CLIENT_BOT_UPSTREAM_PRIMARY_KEY="fake-upstream-value",
                CLIENT_BOT_ALERT_TELEGRAM_TOKEN="fake-telegram-value",
                SOME_API_SECRET="fake-other-value"):
            self.assertEqual(sidecar.intake_ticket(self._event()), "T-1")
        env = json.loads(seen.read_text())
        for key in ("CLIENT_BOT_UPSTREAM_PRIMARY_KEY",
                    "CLIENT_BOT_ALERT_TELEGRAM_TOKEN", "SOME_API_SECRET",
                    "CLIENT_BOT_INTAKE_CMD", "CLIENT_BOT_INTAKE_TICKETS"):
            self.assertNotIn(key, env, key)
        self.assertNotIn("fake-", json.dumps(env))
        self.assertIn("PATH", env)
        self.assertEqual(env["CLIENT_BOT_INTAKE_TYPE"], "cannot_answer")
        allowed = {"PATH", "HOME", "LANG", "LC_ALL", "LC_CTYPE", "TZ"}
        extra = {k for k in env if not k.startswith("CLIENT_BOT_INTAKE_")}
        self.assertLessEqual(extra, allowed)

    def test_placeholder_single_pass_no_reexpansion(self):
        seen = self.root / "argv.json"
        code = ("import json,sys;"
                f"open({str(seen)!r},'w').write(json.dumps(sys.argv[1:]));"
                "print(json.dumps({'id':'T-1'}))")
        cmd = py_cmd(code, "{summary}", "{type}")
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_CMD=cmd):
            sidecar.intake_ticket(self._event(message="{type} {id}"))
        self.assertEqual(json.loads(seen.read_text()),
                         ["{type} {id}", "cannot_answer"])

    def test_dash_value_guarded_argv(self):
        seen = self.root / "argv.json"
        code = ("import json,sys;"
                f"open({str(seen)!r},'w').write(json.dumps(sys.argv[1:]));"
                "print(json.dumps({'id':'T-1'}))")
        cmd = py_cmd(code, "{summary}")
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_CMD=cmd):
            sidecar.intake_ticket(self._event(message="--force-delete"))
        argv = json.loads(seen.read_text())
        # Value must not sit where a flag parser would eat it bare:
        # an end-of-options marker precedes it, value intact.
        self.assertEqual(argv, ["--", "--force-delete"])

    def test_hook_stdout_cap_and_log_line_json(self):
        with clean_env(
                CLIENT_BOT_INTAKE_TICKETS="1",
                CLIENT_BOT_INTAKE_CMD=py_cmd(
                    "print('log line');"
                    "print('{\"id\": \"T-log\"}');"
                    "print('trailing log')")):
            self.assertEqual(sidecar.intake_ticket(self._event()), "T-log")
        with clean_env(
                CLIENT_BOT_ALERT_VIA_OPS_CMD=py_cmd(
                    "print('starting');"
                    "print('{\"message_id\": 123}')")):
            sender = sidecar.ops_alert_sender()
            self.assertEqual(sender(self._event()), 123)
        with clean_env(
                CLIENT_BOT_INTAKE_TICKETS="1",
                CLIENT_BOT_INTAKE_CMD=py_cmd(
                    "import sys;sys.stdout.write('x'*500000)")):
            self.assertIsNone(sidecar.intake_ticket(self._event()))

    def test_hook_id_validation(self):
        for payload in ('{"id": ["x"]}', '{"id": ""}', '{"id": true}',
                        '{"id": 0}'):
            code = f"print({payload!r})"
            with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                           CLIENT_BOT_INTAKE_CMD=py_cmd(code)):
                self.assertIsNone(sidecar.intake_ticket(self._event()),
                                  payload)
        for payload in ('{"message_id": ""}', '{"message_id": []}',
                        '{"message_id": 0}', '{"message_id": -1}'):
            code = f"print({payload!r})"
            with clean_env(CLIENT_BOT_ALERT_VIA_OPS_CMD=py_cmd(code)):
                self.assertIsNone(
                    sidecar.ops_alert_sender()(self._event()), payload)

    def test_operator_alert_copy_says_agent_not_bot(self):
        captured = {}
        class Resp:
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return False
            def read(self):
                return json.dumps(
                    {"ok": True, "result": {"message_id": 5}}).encode()
        def fake_open(req, timeout=0):
            captured["body"] = json.loads(req.data.decode())
            return Resp()
        with mock.patch.object(sidecar.urllib.request, "urlopen",
                               fake_open):
            sender = sidecar.telegram_sender(token="t", chat_id="c")
            self.assertEqual(sender(self._event()), 5)
        text = captured["body"]["text"]
        self.assertIn("agent", text.lower())
        self.assertNotIn("bot", text.lower())


class ProvisionRuntimeTest(unittest.TestCase):
    def test_dockerfile_generic_nonroot_health(self):
        dockerfile = KIT / "Dockerfile"
        self.assertTrue(dockerfile.exists())
        text = dockerfile.read_text()
        self.assertRegex(text, r"(?m)^FROM python:3\.\d+-slim")
        self.assertRegex(text, r"(?m)^USER (?!root\b|0\b)\S+")
        self.assertIn("HEALTHCHECK", text)
        self.assertIn("/health", text)
        self.assertIn("bot.py", text)
        readme = (KIT / "README.md").read_text()
        self.assertIn("docker build", readme)
        self.assertIn("client-bot-base", readme)
        self.assertIn("CLIENT_BOT_UID", readme)

    def test_compose_uid_templated_and_render(self):
        yaml = client_ops.compose_yaml("acme", 18001)
        self.assertIn("${CLIENT_BOT_UID:-1000}", yaml)
        # Render simulation: substitute the uid env as compose would.
        rendered = yaml.replace("${CLIENT_BOT_UID:-1000}", "1001")
        self.assertIn('user: "1001:1001"', rendered)
        self.assertIn("${CLIENT_BOT_DNS:-1.1.1.1}", yaml)
        # Rendered compose must parse as YAML with the uid/dns
        # substitution applied (docker compose config equivalent
        # where docker is unavailable).
        try:
            import yaml as _yaml
        except ImportError:
            self.skipTest("pyyaml unavailable")
        rendered = (rendered
                    .replace("${CLIENT_BOT_DNS:-1.1.1.1}", "9.9.9.9")
                    .replace("${CLIENT_BOT_DNS_SECONDARY:-8.8.8.8}",
                             "8.8.8.8")
                    .replace("${CLIENT_BOT_STATE:?set "
                             "CLIENT_BOT_STATE}", "/srv/state"))
        svc = _yaml.safe_load(rendered)["services"]["client-acme"]
        self.assertEqual(svc["user"], "1001:1001")
        self.assertEqual(svc["dns"], ["9.9.9.9", "8.8.8.8"])

    def test_provision_symlink_refusal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            elsewhere = root / "elsewhere"
            elsewhere.mkdir()
            (root / "acme").symlink_to(elsewhere, target_is_directory=True)
            with self.assertRaises(ValueError):
                client_ops.provision(root, "acme", 18001)
            self.assertEqual(list(elsewhere.iterdir()), [])
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            client_dir = client_ops.provision(root, "acme", 18001)
            (client_dir / "app" / "bot.py").unlink()
            target = root / "target.py"
            target.write_text("original")
            (client_dir / "app" / "bot.py").symlink_to(target)
            with self.assertRaises(ValueError):
                client_ops.provision(root, "acme", 18001)
            self.assertEqual(target.read_text(), "original")

    def test_provision_atomic_and_perms_and_uid_attempt(self):
        with tempfile.TemporaryDirectory() as tmp:
            with clean_env(CLIENT_BOT_UID="1000"):
                client_dir = client_ops.provision(
                    tmp, "acme", 18001, profile_text="Profile.")
            self.assertEqual(
                oct((client_dir / "data").stat().st_mode)[-3:], "700")
            self.assertEqual(
                oct((client_dir / "data" / "profile.md")
                    .stat().st_mode)[-3:], "600")
            leftovers = [p for p in client_dir.rglob("*")
                         if ".tmp" in p.name]
            self.assertEqual(leftovers, [])


class WatchNetworkCureTest(unittest.TestCase):
    SCRIPT = KIT / "watch-network.sh"

    def _filter(self, fixture):
        res = subprocess.run(["bash", str(self.SCRIPT), "filter"],
                             input=fixture, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        return res.stdout

    def test_ipv6_kept_and_more_ifaces_excluded(self):
        kept = self._filter("\n".join([
            "2001:db8::5 dev eth0 lladdr aa:bb:cc:dd:ee:01 REACHABLE",
            "fe80::1 dev eth0 lladdr aa:bb:cc:dd:ee:02 REACHABLE",
            "::1 dev lo lladdr aa:bb:cc:dd:ee:03 REACHABLE",
            "192.168.1.9 dev docker_gwbridge lladdr aa:bb REACHABLE",
            "192.168.1.10 dev virbr0 lladdr aa:bb REACHABLE",
            "192.168.1.11 dev br0 lladdr aa:bb REACHABLE",
            "192.168.1.12 dev eth0 lladdr aa:bb REACHABLE",
        ]) + "\n")
        self.assertIn("2001:db8::5", kept)
        self.assertIn("fe80::1", kept)
        self.assertIn("192.168.1.12", kept)
        for gone in ("192.168.1.9", "192.168.1.10", "192.168.1.11"):
            self.assertNotIn(gone, kept, gone)
        self.assertFalse(any(line.startswith("::1 ")
                             for line in kept.splitlines()))

    def _run_with_fake_ip(self, tmp, ip_output, state_text=None):
        root = Path(tmp)
        bindir = root / "bin"
        bindir.mkdir(exist_ok=True)
        fake = bindir / "ip"
        fake.write_text("#!/bin/sh\ncat <<'EOF'\n" + ip_output + "EOF\n")
        fake.chmod(0o755)
        state = root / "state.txt"
        if state_text is not None:
            state.write_text(state_text)
        env = dict(os.environ)
        env["PATH"] = f"{bindir}:{env['PATH']}"
        env["WATCH_NETWORK_STATE"] = str(state)
        res = subprocess.run(["bash", str(self.SCRIPT)],
                             capture_output=True, text=True, env=env)
        return res, state

    def test_empty_state_no_spurious_gone_and_atomic(self):
        with tempfile.TemporaryDirectory() as tmp:
            res, state = self._run_with_fake_ip(tmp, "", state_text="\n")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertNotIn("GONE", res.stdout)
            self.assertNotIn("NEW", res.stdout)
            # Atomic replace: a symlinked state path is replaced,
            # its target untouched.
            target = Path(tmp) / "target.txt"
            target.write_text("192.168.1.5 aa:bb\n")
            state.unlink()
            state.symlink_to(target)
            res, state = self._run_with_fake_ip(
                tmp,
                "192.168.1.6 dev eth0 lladdr aa:bb:cc:dd:ee:01 "
                "REACHABLE\n")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertFalse(state.is_symlink())
            self.assertEqual(target.read_text(), "192.168.1.5 aa:bb\n")
            self.assertIn("192.168.1.6", state.read_text())

    def test_loop_arg_validation(self):
        for args in (["--loop", "abc"], ["--loop", "0"],
                     ["--loop", "-5"], ["--loop", "10", "extra"],
                     ["--list", "extra"], ["filter", "extra"]):
            res = subprocess.run(["bash", str(self.SCRIPT), *args],
                                 input="", capture_output=True, text=True,
                                 timeout=5)
            self.assertEqual(res.returncode, 2, args)


if __name__ == "__main__":
    unittest.main()
