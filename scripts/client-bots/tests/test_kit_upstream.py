"""Pins for the upstreamed local-kit behaviour: profile-grounded
answers, ESCALATE / human-request handling, compose hardening,
env-configured intake + ops alert hooks, and the network watcher
exclusions. User-facing copy says "agent", never the other word.
"""
import json
import os
import shlex
import subprocess
import sys
import tempfile
import time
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
    "CLIENT_BOT_ALERT_CHAT_ID",
)


def clean_env(**overrides):
    env = {k: v for k, v in os.environ.items() if k not in ENV_KEYS}
    env.update(overrides)
    return mock.patch.dict(os.environ, env, clear=True)


class FakeSockets:
    """Dispatch bot.call_socket by socket name; record payloads."""

    def __init__(self, ai_answer="We open at nine.", escalate_ok=True):
        self.ai_answer = ai_answer
        self.escalate_ok = escalate_ok
        self.ai_payloads = []
        self.escalations = []

    def __call__(self, path, payload):
        name = Path(path).name
        if name == "ai.sock":
            self.ai_payloads.append(payload)
            if isinstance(self.ai_answer, Exception):
                raise self.ai_answer
            return {"ok": True, "answer": self.ai_answer}
        if name == "escalate.sock":
            self.escalations.append(payload)
            if self.escalate_ok:
                return {"ok": True, "id": "ESC-x", "delivered": True}
            raise ConnectionRefusedError("no sidecar")
        raise AssertionError(f"unexpected socket {name}")


class BotKitTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        botmod.DATA = self.root
        botmod.SOCK_DIR = self.root / "socks"
        self.fake = FakeSockets()
        self._orig_call = botmod.call_socket
        botmod.call_socket = self.fake

    def tearDown(self):
        botmod.call_socket = self._orig_call
        self.tmp.cleanup()

    def test_bind_default_and_env_override(self):
        with clean_env():
            self.assertEqual(botmod.bind_address(), "0.0.0.0")
        with clean_env(CLIENT_BOT_BIND="127.0.0.1"):
            self.assertEqual(botmod.bind_address(), "127.0.0.1")

    def test_profile_loaded_into_system_prompt(self):
        profile = self.root / "profile.md"
        profile.write_text("Plans: Basic $10. Hours: 9-5 weekdays.")
        with clean_env(BUSINESS_NAME="Acme Studio",
                       PROFILE_PATH=str(profile)):
            reply = botmod.answer("What are your hours?")
        self.assertEqual(reply, "We open at nine.")
        messages = self.fake.ai_payloads[0]["messages"]
        self.assertEqual(messages[0]["role"], "system")
        system = messages[0]["content"]
        self.assertIn("Acme Studio", system)
        self.assertIn("Plans: Basic $10. Hours: 9-5 weekdays.", system)
        self.assertIn("only from the profile", system)
        self.assertIn("never invent", system.lower())
        self.assertIn("exactly ESCALATE", system)
        self.assertEqual(messages[-1],
                         {"role": "user", "content": "What are your hours?"})

    def test_profile_default_path_and_missing_profile(self):
        (self.root / "profile.md").write_text("Default profile text.")
        with clean_env(BUSINESS_NAME="Acme"):
            self.assertEqual(botmod.profile_path(),
                             self.root / "profile.md")
            botmod.answer("hi there")
        system = self.fake.ai_payloads[0]["messages"][0]["content"]
        self.assertIn("Default profile text.", system)
        (self.root / "profile.md").unlink()
        with clean_env(BUSINESS_NAME="Acme"):
            botmod.answer("hi again")  # missing profile: no crash
        system = self.fake.ai_payloads[1]["messages"][0]["content"]
        self.assertIn("no profile", system.lower())

    def test_history_last_10_turns_capped_malformed_skipped(self):
        lines = ["not json", json.dumps({"role": "system", "text": "x"}),
                 json.dumps({"role": "user", "text": 42}),
                 json.dumps(["nope"])]
        for i in range(14):
            role = "user" if i % 2 == 0 else "assistant"
            lines.append(json.dumps({"role": role, "text": f"turn{i}"}))
        lines.append(json.dumps({"role": "user", "text": "y" * 5000}))
        (self.root / "history.jsonl").write_text("\n".join(lines) + "\n")
        with clean_env(BUSINESS_NAME="Acme"):
            botmod.answer("z" * 5000)
        messages = self.fake.ai_payloads[0]["messages"]
        prior = messages[1:-1]
        self.assertEqual(len(prior), 10)
        self.assertTrue(all(m["role"] in ("user", "assistant")
                            for m in prior))
        self.assertEqual(prior[0]["content"], "turn5")
        self.assertLessEqual(len(prior[-1]["content"]),
                             botmod.HISTORY_CONTEXT_CHARS)
        self.assertEqual(len(messages[-1]["content"]),
                         botmod.USER_MESSAGE_CAP)

    def test_escalate_exact_word_escalates_cannot_answer(self):
        self.fake.ai_answer = "  ESCALATE  "
        with clean_env(BUSINESS_NAME="Acme Studio"):
            reply = botmod.answer("Do you offer refunds?")
        self.assertNotIn("ESCALATE", reply)
        self.assertEqual(len(self.fake.escalations), 1)
        esc = self.fake.escalations[0]
        self.assertIn("[cannot_answer]", esc["message"])
        self.assertIn("Do you offer refunds?", esc["message"])
        self.assertEqual(esc["business"], "Acme Studio")
        # Sidecar accepted it: a follow-up promise is honest here.
        self.assertIn("follow up", reply)

    def test_escalate_queued_wording_makes_no_promise(self):
        self.fake.ai_answer = "ESCALATE"
        self.fake.escalate_ok = False
        with clean_env(BUSINESS_NAME="Acme Studio"):
            reply = botmod.answer("Do you offer refunds?")
        self.assertIn("queued", reply.lower())
        self.assertNotIn("will follow up", reply)
        self.assertNotIn("will get back", reply)
        outbox = (self.root / "escalation-outbox.jsonl").read_text()
        self.assertIn("[cannot_answer]", outbox)

    def test_escalate_leading_prose_escalates_never_leaks(self):
        # Send-back cure: a leading ESCALATE token escalates even
        # with trailing prose; the token never reaches the customer.
        self.fake.ai_answer = "ESCALATE is not needed; we open at nine."
        with clean_env(BUSINESS_NAME="Acme"):
            reply = botmod.answer("hours?")
        self.assertNotIn("ESCALATE", reply)
        self.assertEqual(len(self.fake.escalations), 1)

    def test_human_request_variants_escalate_without_ai(self):
        phrases = [
            "Can I talk to a human?", "I want a real person",
            "live agent please", "a representative, please",
            "speak to someone", "talk to someone about this",
            "operator", "get me a manager", "customer service",
        ]
        for phrase in phrases:
            self.fake.escalations.clear()
            with clean_env(BUSINESS_NAME="Acme Studio"):
                reply = botmod.answer(phrase)
            self.assertEqual(len(self.fake.escalations), 1, phrase)
            self.assertIn("[human_requested]",
                          self.fake.escalations[0]["message"], phrase)
            self.assertIn("follow up", reply, phrase)
        self.assertEqual(self.fake.ai_payloads, [])

    def test_human_request_queued_wording_makes_no_promise(self):
        self.fake.escalate_ok = False
        with clean_env(BUSINESS_NAME="Acme Studio"):
            reply = botmod.answer("human please")
        self.assertIn("queued", reply.lower())
        self.assertNotIn("will follow up", reply)
        self.assertNotIn("will get back", reply)

    def test_non_human_phrases_do_not_escalate(self):
        for phrase in ("What are your opening hours?",
                       "Do you sell humane traps?"):
            with clean_env(BUSINESS_NAME="Acme"):
                botmod.answer(phrase)
        self.assertEqual(self.fake.escalations, [])
        self.assertEqual(len(self.fake.ai_payloads), 2)

    def test_greeting_start_and_help(self):
        for cmd in ("/start", "/help", "/start@AcmeAgent"):
            with clean_env(BUSINESS_NAME="Acme Studio"):
                reply = botmod.answer(cmd)
            self.assertIn("Acme Studio", reply, cmd)
            for word in ("plans", "prices", "hours", "booking"):
                self.assertIn(word, reply.lower(), cmd)
            self.assertIn("human", reply.lower(), cmd)
            self.assertNotIn("bot", reply.lower(), cmd)
        self.assertEqual(self.fake.ai_payloads, [])
        self.assertEqual(self.fake.escalations, [])


class ComposeKitTest(unittest.TestCase):
    def test_compose_kit_fields_and_kept_hardening(self):
        yaml = client_ops.compose_yaml("acme", 18001)
        for needle in (
                "image: client-bot-base:latest",
                'user: "${CLIENT_BOT_UID:-1000}:${CLIENT_BOT_UID:-1000}"',
                "working_dir: /app",
                'command: ["python", "-u", "bot.py"]',
                "dns:",
                "- ${CLIENT_BOT_DNS:-1.1.1.1}",
                "- ${CLIENT_BOT_DNS_SECONDARY:-8.8.8.8}",
                "tmpfs:",
                "- /tmp:size=32m,noexec,nosuid",
                "healthcheck:",
                "/health",
                "interval: 30s",
                "timeout: 5s",
                "retries: 3",
                "start_period: 20s",
                "- ./app:/app:ro",
                # kept from the existing compose:
                'concord.client: "true"',
                "clients/acme:/run/concord",
                "read_only: true",
                'cap_drop: ["ALL"]',
                "no-new-privileges:true",
                "mem_limit: 256m",
                "pids_limit: 128",
                '"127.0.0.1:18001:8080"',
        ):
            self.assertIn(needle, yaml, needle)

    def test_provision_copies_runtime_into_app_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            client_dir = client_ops.provision(tmp, "acme", 18001,
                                              profile_text="Profile.")
            for name in ("bot.py", "sidecar.py"):
                copied = client_dir / "app" / name
                self.assertTrue(copied.exists(), name)
                self.assertEqual(copied.read_bytes(),
                                 (KIT / name).read_bytes(), name)
            self.assertEqual(
                (client_dir / "data" / "profile.md").read_text(),
                "Profile.")


def py_cmd(code, *extra):
    return shlex.join([sys.executable, "-c", code, *extra])


class SidecarHooksTest(unittest.TestCase):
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

    def test_intake_off_by_default(self):
        marker = self.root / "ran"
        cmd = py_cmd(f"open({str(marker)!r}, 'w').write('x')")
        with clean_env(CLIENT_BOT_INTAKE_CMD=cmd):
            self.assertIsNone(sidecar.intake_ticket(self._event()))
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1"):
            self.assertIsNone(sidecar.intake_ticket(self._event()))
        self.assertFalse(marker.exists())

    def test_intake_on_passes_fields_and_returns_id(self):
        seen = self.root / "seen.json"
        code = ("import json,os,sys;"
                f"open({str(seen)!r},'w').write(json.dumps("
                "{'argv':sys.argv[1:],'env':{k:v for k,v in "
                "os.environ.items() if k.startswith('CLIENT_BOT_INTAKE_')}}));"
                "print(json.dumps({'id':'T-123'}))")
        cmd = py_cmd(code, "{type}", "{source}", "{from}", "{summary}")
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_CMD=cmd):
            ticket = sidecar.intake_ticket(self._event())
        self.assertEqual(ticket, "T-123")
        data = json.loads(seen.read_text())
        self.assertEqual(data["argv"][:3],
                         ["cannot_answer", "acme", "Acme Studio"])
        self.assertIn("refunds?", data["argv"][3])
        self.assertEqual(data["env"]["CLIENT_BOT_INTAKE_TYPE"],
                         "cannot_answer")
        self.assertEqual(data["env"]["CLIENT_BOT_INTAKE_SOURCE"], "acme")

    def test_intake_no_shell_injection(self):
        marker = self.root / "pwned"
        cmd = py_cmd("import json;print(json.dumps({'id':'T-1'}))",
                     "{summary}")
        evil = f"; touch {marker} # $(touch {marker})"
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_CMD=cmd):
            self.assertEqual(
                sidecar.intake_ticket(self._event(message=evil)), "T-1")
        self.assertFalse(marker.exists())

    def test_intake_failure_and_timeout_return_none(self):
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_CMD=py_cmd("raise SystemExit(3)")):
            self.assertIsNone(sidecar.intake_ticket(self._event()))
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_TIMEOUT_S="0.2",
                       CLIENT_BOT_INTAKE_CMD=py_cmd(
                           "import time;time.sleep(5)")):
            start = time.time()
            self.assertIsNone(sidecar.intake_ticket(self._event()))
            self.assertLess(time.time() - start, 3)

    def test_intake_per_escalation_and_failure_never_loses_it(self):
        cmd = py_cmd("import json;print(json.dumps({'id':'T-9'}))")
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_CMD=cmd):
            store = sidecar.EscalationStore(self.root)
            event = store.create("acme", {
                "business": "Acme", "type": "human_requested",
                "message": "[human_requested] human please"})
        self.assertEqual(event["intake_id"], "T-9")
        saved = json.loads((self.root / "escalations" / "acme"
                            / (event["id"] + ".json")).read_text())
        self.assertEqual(saved["intake_id"], "T-9")
        self.assertEqual(saved["type"], "human_requested")
        with clean_env(CLIENT_BOT_INTAKE_TICKETS="1",
                       CLIENT_BOT_INTAKE_CMD=py_cmd("raise SystemExit(1)")):
            event2 = store.create("acme", {"message": "again"})
        self.assertNotIn("intake_id", event2)
        self.assertTrue((self.root / "escalations" / "acme"
                         / (event2["id"] + ".json")).exists())

    def test_ops_alert_off_by_default(self):
        with clean_env():
            self.assertIsNone(sidecar.ops_alert_sender())

    def test_ops_alert_parses_message_id_and_payload(self):
        seen = self.root / "seen.json"
        code = ("import json,sys;"
                f"open({str(seen)!r},'w').write(sys.stdin.read());"
                "print(json.dumps({'message_id': 99}))")
        with clean_env(CLIENT_BOT_ALERT_VIA_OPS_CMD=py_cmd(code)):
            sender = sidecar.ops_alert_sender()
            self.assertEqual(sender(self._event()), 99)
        payload = json.loads(seen.read_text())
        self.assertEqual(payload["client_id"], "acme")
        self.assertIn("refunds?", payload["message"])

    def test_ops_alert_plain_success_failure_timeout(self):
        with clean_env(CLIENT_BOT_ALERT_VIA_OPS_CMD=py_cmd(
                "print('sent')")):
            self.assertIsNotNone(sidecar.ops_alert_sender()(self._event()))
        with clean_env(CLIENT_BOT_ALERT_VIA_OPS_CMD=py_cmd(
                "raise SystemExit(2)")):
            self.assertIsNone(sidecar.ops_alert_sender()(self._event()))
        with clean_env(CLIENT_BOT_ALERT_TIMEOUT_S="0.2",
                       CLIENT_BOT_ALERT_VIA_OPS_CMD=py_cmd(
                           "import time;time.sleep(5)")):
            start = time.time()
            self.assertIsNone(sidecar.ops_alert_sender()(self._event()))
            self.assertLess(time.time() - start, 3)

    def test_ops_alert_no_shell_injection(self):
        marker = self.root / "pwned"
        cmd = py_cmd("import json;print(json.dumps({'message_id':5}))",
                     "{message}")
        evil = f"; touch {marker} # $(touch {marker})"
        with clean_env(CLIENT_BOT_ALERT_VIA_OPS_CMD=cmd):
            sender = sidecar.ops_alert_sender()
            self.assertEqual(sender(self._event(message=evil)), 5)
        self.assertFalse(marker.exists())

    def test_alert_sender_precedence_telegram_first(self):
        with mock.patch.object(sidecar, "telegram_sender",
                               return_value="tg"), \
                mock.patch.object(sidecar, "ops_alert_sender",
                                  return_value="ops"):
            self.assertEqual(sidecar.alert_sender(), "tg")
        with mock.patch.object(sidecar, "telegram_sender",
                               return_value=None), \
                mock.patch.object(sidecar, "ops_alert_sender",
                                  return_value="ops"):
            self.assertEqual(sidecar.alert_sender(), "ops")


class WatchNetworkTest(unittest.TestCase):
    SCRIPT = KIT / "watch-network.sh"

    def test_script_exists_and_bash_syntax_clean(self):
        self.assertTrue(self.SCRIPT.exists())
        res = subprocess.run(["bash", "-n", str(self.SCRIPT)],
                             capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)

    def test_filter_excludes_container_interfaces_and_ranges(self):
        fixture = "\n".join([
            "192.168.1.5 dev eth0 lladdr aa:bb:cc:dd:ee:01 REACHABLE",
            "10.0.0.5 dev eth0 lladdr aa:bb:cc:dd:ee:02 REACHABLE",
            "172.15.0.1 dev eth0 lladdr aa:bb:cc:dd:ee:03 REACHABLE",
            "172.32.0.1 dev eth0 lladdr aa:bb:cc:dd:ee:04 REACHABLE",
            "10.244.0.1 dev eth0 lladdr aa:bb:cc:dd:ee:05 REACHABLE",
            "172.17.0.2 dev docker0 lladdr aa:bb:cc:dd:ee:06 REACHABLE",
            "172.18.0.3 dev br-abc123 lladdr aa:bb:cc:dd:ee:07 REACHABLE",
            "10.240.1.4 dev veth9f8e lladdr aa:bb:cc:dd:ee:08 REACHABLE",
            "172.31.255.9 dev eth0 lladdr aa:bb:cc:dd:ee:09 REACHABLE",
            "10.243.255.9 dev eth0 lladdr aa:bb:cc:dd:ee:0a REACHABLE",
            "192.168.1.6 dev veth1234 lladdr aa:bb:cc:dd:ee:0b REACHABLE",
            "192.168.1.7 dev br-deadbeef lladdr aa:bb:cc:dd:ee:0c REACHABLE",
            "192.168.1.8 dev docker0 lladdr aa:bb:cc:dd:ee:0d REACHABLE",
            "not a device line",
        ]) + "\n"
        res = subprocess.run(["bash", str(self.SCRIPT), "filter"],
                             input=fixture, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        kept = res.stdout
        for ip in ("192.168.1.5", "10.0.0.5", "172.15.0.1",
                   "172.32.0.1", "10.244.0.1"):
            self.assertIn(ip, kept, ip)
        for ip in ("172.17.0.2", "172.18.0.3", "10.240.1.4",
                   "172.31.255.9", "10.243.255.9", "192.168.1.6",
                   "192.168.1.7", "192.168.1.8", "not a device"):
            self.assertNotIn(ip, kept, ip)


if __name__ == "__main__":
    unittest.main()
