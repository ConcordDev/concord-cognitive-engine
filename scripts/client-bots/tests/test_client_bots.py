import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bot as botmod
import client_ops
import sidecar


class FakeUpstream:
    def chat(self, messages):
        return "hello", 1000, 1000


class SidecarTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        os.environ["CLIENT_BOT_PRICE_IN_CENTS_PER_1K"] = "100"
        os.environ["CLIENT_BOT_PRICE_OUT_CENTS_PER_1K"] = "100"

    def tearDown(self):
        self.tmp.cleanup()

    def test_impersonation_ignored_identity_from_socket(self):
        store = sidecar.EscalationStore(self.root)
        meter = sidecar.Meter(self.root)
        servers = sidecar.serve_client(
            self.root, "alpha", meter, FakeUpstream(), store)
        try:
            sock = self.root / "clients" / "alpha" / "escalate.sock"
            res = sidecar.call_socket(sock, {
                "client_id": "beta", "bot_id": "beta",
                "business": "Forged", "message": "hi"})
            self.assertTrue(res["ok"])
            files = list((self.root / "escalations").glob("*/*.json"))
            self.assertEqual(len(files), 1)
            event = json.loads(files[0].read_text())
            self.assertEqual(event["client_id"], "alpha")
            self.assertEqual(files[0].parent.name, "alpha")
            self.assertEqual(oct(files[0].stat().st_mode)[-3:], "600")
        finally:
            for s in servers:
                s.shutdown()

    def test_backlog_and_metering_cutoff(self):
        self.assertEqual(sidecar._UnixServer.request_queue_size, 128)
        meter = sidecar.Meter(self.root, budget_cents=500, surge_cents=300,
                              surge_enabled=False)
        meter.record("alpha", 499)
        self.assertTrue(meter.check("alpha")[0])
        meter.record("alpha", 1)
        self.assertEqual(meter.check("alpha"), (False, "budget_exhausted"))
        surge = sidecar.Meter(self.root, budget_cents=500, surge_cents=300,
                              surge_enabled=True)
        self.assertTrue(surge.check("alpha")[0])
        surge.record("alpha", 300)
        self.assertFalse(surge.check("alpha")[0])

    def test_escalation_persist_and_retry_message_id(self):
        sent = []
        store = sidecar.EscalationStore(self.root, sender=None)
        event = store.create("alpha", {"message": "help"})
        self.assertFalse(event["delivered"])
        store.sender = lambda e: sent.append(e["id"]) or 4242
        self.assertEqual(store.retry_pending(), 1)
        saved = json.loads((self.root / "escalations" / "alpha"
                            / (event["id"] + ".json")).read_text())
        self.assertTrue(saved["delivered"])
        self.assertEqual(saved["message_id"], 4242)


class BotTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        botmod.DATA = Path(self.tmp.name)
        botmod.SOCK_DIR = Path(self.tmp.name) / "no-sockets"

    def tearDown(self):
        self.tmp.cleanup()

    def test_escalation_outbox_persisted_on_failure(self):
        self.assertFalse(botmod.escalate("customer needs help"))
        outbox = (botmod.DATA / "escalation-outbox.jsonl").read_text()
        self.assertIn("customer needs help", outbox)

    def test_telegram_offset_persists(self):
        botmod.save_offset(123)
        self.assertEqual(botmod.load_offset(), 123)

    def test_history_capped_per_bot(self):
        for i in range(botmod.HISTORY_CAP + 5):
            botmod.record_history("user", str(i))
        lines = (botmod.DATA / "history.jsonl").read_text().splitlines()
        self.assertEqual(len(lines), botmod.HISTORY_CAP)


class OpsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_container_prefix_not_doubled_and_label_watch(self):
        self.assertEqual(client_ops.container_name("acme"), "client-acme")
        self.assertEqual(client_ops.container_name("client-acme"),
                         "client-acme")
        self.assertIn("label=concord.client=true",
                      client_ops.watch_command())
        yaml = client_ops.compose_yaml("acme", 18001)
        self.assertIn('concord.client: "true"', yaml)
        self.assertIn("clients/acme:/run/concord", yaml)

    def test_booking_window_and_double_book(self):
        store = self.root / "bookings.json"
        self.assertFalse(client_ops.book_slot(
            store, "2027-01-05T02:00:00", "x")["ok"])
        ok = client_ops.book_slot(store, "2027-01-05T18:00:00", "x")
        self.assertTrue(ok["ok"])
        self.assertEqual(client_ops.book_slot(
            store, "2027-01-05T18:00:00", "y")["error"], "slot_taken")
        self.assertNotIn(ok["start"],
                         client_ops.open_slots(store, "2027-01-05"))

    def test_ledger_overdue_and_first_touch_ref(self):
        ledger = client_ops.Ledger(self.root / "ledger.json")
        ledger.upsert("acme", 2000, "2027-01-01", ref="alpha")
        ledger.upsert("acme", 2000, "2027-02-01", ref="beta")
        self.assertEqual(ledger.clients["acme"]["ref"], "alpha")
        self.assertEqual(ledger.overdue("2027-02-02"), ["acme"])
        self.assertEqual(ledger.overdue("2027-01-15"), [])

    def test_backup_includes_escalations_and_intake(self):
        (self.root / "clients" / "acme" / "data").mkdir(parents=True)
        (self.root / "state" / "escalations").mkdir(parents=True)
        (self.root / "state" / "intake").mkdir(parents=True)
        (self.root / "state" / "escalations" / "e.json").write_text("{}")
        archive = client_ops.backup(self.root / "state",
                                    self.root / "clients",
                                    self.root / "backups")
        import tarfile
        names = tarfile.open(archive).getnames()
        self.assertTrue(any("escalations/e.json" in n for n in names))
        self.assertTrue(any(n.startswith("intake") for n in names))


if __name__ == "__main__":
    unittest.main()


class AuditRegressionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        botmod.DATA = self.root
        botmod.SOCK_DIR = self.root / "no-sockets"

    def tearDown(self):
        self.tmp.cleanup()

    def test_slug_traversal_and_injection_refused(self):
        for bad in ("../escape", "a\nprivileged: true", "A B", ""):
            with self.assertRaises(ValueError):
                client_ops.provision(self.root, bad, 18001)
            with self.assertRaises(ValueError):
                sidecar.client_socket_dir(self.root, bad)

    def test_booking_past_and_microseconds_refused(self):
        store = self.root / "bookings.json"
        self.assertEqual(client_ops.book_slot(
            store, "2020-01-01T16:00:00", "x")["error"], "slot_in_past")
        self.assertFalse(client_ops.valid_slot("2027-01-05T16:00:00.500000"))

    def test_watcher_docker_failure_alerts(self):
        class R:
            returncode = 1
            stdout = ""
        alerts = client_ops.watch(runner=lambda *a, **k: R())
        self.assertEqual(len(alerts), 1)
        self.assertIn("docker check failed", alerts[0])

    def test_outbox_corrupt_line_does_not_kill_retry(self):
        (botmod.DATA / "escalation-outbox.jsonl").write_text(
            "not json\n" + json.dumps({"message": "hi"}) + "\n")
        self.assertEqual(botmod.flush_outbox(), 0)  # no socket; no raise
        keep = (botmod.DATA / "escalation-outbox.jsonl").read_text()
        self.assertIn("hi", keep)
        self.assertNotIn("not json", keep)


class DeltaRegressionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_escalation_claim_excludes_retry_duplicate(self):
        import threading, time as _t
        calls = []
        def slow_sender(event):
            calls.append(event["id"])
            _t.sleep(0.3)
            return 7
        store = sidecar.EscalationStore(self.root, sender=slow_sender)
        t = threading.Thread(
            target=lambda: store.create("alpha", {"message": "hi"}))
        t.start()
        _t.sleep(0.05)
        store.retry_pending()
        t.join()
        self.assertEqual(len(calls), 1)


class MeteringFallbackTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        os.environ["CLIENT_BOT_PRICE_IN_CENTS_PER_1K"] = "100"
        os.environ["CLIENT_BOT_PRICE_OUT_CENTS_PER_1K"] = "100"

    def tearDown(self):
        self.tmp.cleanup()

    def _chat(self, upstream, payload):
        store = sidecar.EscalationStore(self.root)
        meter = sidecar.Meter(self.root)
        servers = sidecar.serve_client(
            self.root, "alpha", meter, upstream, store)
        try:
            return sidecar.call_socket(
                self.root / "clients" / "alpha" / "ai.sock", payload), meter
        finally:
            for s in servers:
                s.shutdown()

    def test_usage_omitted_both_fields_estimated(self):
        class U:
            def chat(self, messages):
                return "hi", 0, 0
        res, meter = self._chat(U(), {"message": "x" * 4000})
        self.assertEqual(res["answer"], "hi")
        self.assertEqual(meter.spent("alpha"), 200)

    def test_usage_partial_omission_estimated_per_field(self):
        class U:
            def chat(self, messages):
                return "hi", 0, 1
        res, meter = self._chat(U(), {"message": "x" * 4000})
        self.assertGreaterEqual(meter.spent("alpha"), 100)

    def test_non_dict_messages_do_not_crash_or_skip_metering(self):
        class U:
            def chat(self, messages):
                return "hi", 0, 0
        res, meter = self._chat(U(), {"messages": ["hello"]})
        self.assertEqual(res["answer"], "hi")
        self.assertGreater(meter.spent("alpha"), 0)


class PoisonRegressionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        os.environ["CLIENT_BOT_PRICE_IN_CENTS_PER_1K"] = "100"
        os.environ["CLIENT_BOT_PRICE_OUT_CENTS_PER_1K"] = "100"

    def tearDown(self):
        self.tmp.cleanup()

    def test_meter_poison_state_sanitized(self):
        (self.root / "meter.json").write_text(json.dumps({
            "alpha": {"month": sidecar.Meter._month(), "cents": "9999"},
            "beta": {"month": sidecar.Meter._month(), "cents": -100000},
            "gamma": "junk"}))
        meter = sidecar.Meter(self.root)
        self.assertEqual(meter.spent("alpha"), 0)
        self.assertEqual(meter.spent("beta"), 0)
        self.assertTrue(meter.check("beta")[0])
        (self.root / "meter.json").write_text("[1,2]")
        self.assertEqual(sidecar.Meter(self.root).spent("alpha"), 0)

    def test_retry_poison_files_skipped_nothing_escapes(self):
        store = sidecar.EscalationStore(self.root, sender=lambda e: 1)
        d = self.root / "escalations" / "alpha"
        d.mkdir(parents=True)
        (d / "a.json").write_text(json.dumps(
            {"id": ["x"], "client_id": "alpha"}))
        (d / "b.json").write_text(json.dumps(
            {"id": "../../pwn", "client_id": "alpha"}))
        (d / "c.json").write_text(json.dumps(
            {"id": "ESC-20260101-000000-abcdef012345",
             "client_id": ["alpha"]}))
        self.assertEqual(store.retry_pending(), 0)
        self.assertFalse((self.root / "pwn.json").exists())

    def test_string_usage_and_bad_payload(self):
        class U:
            def chat(self, messages):
                return "hi", "500", "500"
        store = sidecar.EscalationStore(self.root)
        meter = sidecar.Meter(self.root)
        servers = sidecar.serve_client(
            self.root, "alpha", meter, U(), store)
        try:
            sock = self.root / "clients" / "alpha" / "ai.sock"
            res = sidecar.call_socket(sock, {"message": "x" * 400})
            self.assertEqual(res["answer"], "hi")
            self.assertGreater(meter.spent("alpha"), 0)
            bad = sidecar.call_socket(sock, {"messages": 123})
            self.assertEqual(bad["error"], "bad_messages")
        finally:
            for s in servers:
                s.shutdown()

    def test_watcher_oserror_and_port_pin(self):
        def boom(*a, **k):
            raise PermissionError("nope")
        self.assertIn("WATCHER ALERT",
                      client_ops.watch(runner=boom)[0])
        with self.assertRaises(ValueError):
            client_ops.compose_yaml("acme", "8080; privileged")


class FinitePoisonTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        os.environ["CLIENT_BOT_PRICE_IN_CENTS_PER_1K"] = "100"
        os.environ["CLIENT_BOT_PRICE_OUT_CENTS_PER_1K"] = "100"

    def tearDown(self):
        self.tmp.cleanup()

    def test_nan_infinity_meter_and_usage(self):
        month = sidecar.Meter._month()
        (self.root / "meter.json").write_text(
            '{"alpha":{"month":"%s","cents":NaN},'
            '"beta":{"month":"%s","cents":Infinity}}' % (month, month))
        meter = sidecar.Meter(self.root)
        self.assertEqual(meter.spent("alpha"), 0)
        self.assertEqual(meter.spent("beta"), 0)
        class U:
            def chat(self, messages):
                return "hi", float("nan"), float("inf")
        store = sidecar.EscalationStore(self.root)
        servers = sidecar.serve_client(
            self.root, "alpha", meter, U(), store)
        try:
            res = sidecar.call_socket(
                self.root / "clients" / "alpha" / "ai.sock",
                {"message": "x" * 400})
            self.assertEqual(res["answer"], "hi")
            self.assertGreater(meter.spent("alpha"), 0)
        finally:
            for s in servers:
                s.shutdown()

    def test_retry_int_and_cross_client_skipped(self):
        sent = []
        store = sidecar.EscalationStore(
            self.root, sender=lambda e: sent.append(e) or 1)
        d = self.root / "escalations" / "alpha"
        d.mkdir(parents=True)
        (d / "a.json").write_text(json.dumps(
            {"id": "ESC-20260101-000000-abcdef012345", "client_id": 123}))
        (d / "b.json").write_text(json.dumps(
            {"id": "ESC-20260101-000001-abcdef012345",
             "client_id": "beta"}))
        self.assertEqual(store.retry_pending(), 0)
        self.assertEqual(sent, [])

    def test_watcher_generic_oserror_pin(self):
        def boom(*a, **k):
            raise IsADirectoryError("nope")
        self.assertIn("IsADirectoryError",
                      client_ops.watch(runner=boom)[0])


class HugeIntPoisonTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        os.environ["CLIENT_BOT_PRICE_IN_CENTS_PER_1K"] = "100"
        os.environ["CLIENT_BOT_PRICE_OUT_CENTS_PER_1K"] = "100"

    def tearDown(self):
        self.tmp.cleanup()

    def test_huge_int_meter_and_usage(self):
        month = sidecar.Meter._month()
        (self.root / "meter.json").write_text(json.dumps(
            {"alpha": {"month": month, "cents": 10 ** 400}}))
        meter = sidecar.Meter(self.root)
        self.assertEqual(meter.spent("alpha"), 0)
        class U:
            def chat(self, messages):
                return "hi", 10 ** 400, 10 ** 400
        store = sidecar.EscalationStore(self.root)
        servers = sidecar.serve_client(
            self.root, "alpha", meter, U(), store)
        try:
            res = sidecar.call_socket(
                self.root / "clients" / "alpha" / "ai.sock",
                {"message": "x" * 400})
            self.assertEqual(res["answer"], "hi")
            self.assertGreater(meter.spent("alpha"), 0)
        finally:
            for s in servers:
                s.shutdown()
