import sys
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import gateway  # noqa: E402


class FakeApi:
    """In-memory stand-in for the server gateway API. Tenant identity
    is stamped from start_business_id / binding, like the real one."""

    def __init__(self):
        self.bindings = {}
        self.businesses = {}
        self.escalations = []
        self.replies = []
        self.lock = threading.Lock()

    def add(self, business_id, name="Biz", profile=None):
        self.businesses[business_id] = {
            "id": business_id, "displayName": name,
            "profile": profile or {}, "status": "active"}

    def message(self, channel, user_id, text, start_business_id=None, branded_business_id=None):
        with self.lock:
            if branded_business_id:
                start_business_id = branded_business_id
            if start_business_id:
                biz = self.businesses.get(start_business_id)
                if not biz:
                    return {"kind": "inactive", "reply": "link isn't active"}
                self.bindings[(channel, str(user_id))] = start_business_id
                if text.startswith("/start"):
                    return {"kind": "customer", "business": biz,
                            "greeting": f"Hi from {biz['displayName']}",
                            "prompt": "p", "history": [],
                            "escalate": False, "lead": False}
            biz_id = self.bindings.get((channel, str(user_id)))
            if not biz_id:
                return {"kind": "inactive", "reply": "link isn't active"}
            biz = self.businesses[biz_id]
            return {"kind": "customer", "business": biz, "prompt": "p",
                    "history": [],
                    "escalate": "manager" in text, "lead": False}

    def reply(self, channel, user_id, business_id, text):
        with self.lock:
            self.replies.append((business_id, text))
        return {"ok": True}

    def escalation(self, channel, user_id, business_id, message):
        with self.lock:
            self.escalations.append((business_id, message))
        return {"ok": True, "id": "ESC-1", "persisted": True}


def fake_ai(business_id, messages):
    return {"answer": f"answer from {business_id}"}


class GatewayTests(unittest.TestCase):
    def test_start_binds_and_greets_by_id_not_name(self):
        api = FakeApi()
        api.add("aa-111111", "Same Name")
        api.add("bb-222222", "Same Name")
        sent = []
        gateway.handle_update(
            {"message": {"text": "/start bb-222222",
                         "chat": {"id": 5}, "from": {"id": 9}}},
            api, fake_ai, lambda c, t: sent.append(t))
        self.assertEqual(api.bindings[("telegram", "9")], "bb-222222")
        reply = gateway.handle_message(api, fake_ai, "telegram", 9, "hello")
        self.assertEqual(reply, "answer from bb-222222")

    def test_unknown_start_no_leak(self):
        api = FakeApi()
        reply = gateway.handle_message(
            api, fake_ai, "telegram", 9, "/start zz-nope", "zz-nope")
        self.assertIn("isn't active", reply)

    def test_escalation_persisted_before_promise(self):
        api = FakeApi()
        api.add("aa-111111")
        gateway.handle_message(api, fake_ai, "telegram", 9,
                               "/start aa-111111", "aa-111111")
        reply = gateway.handle_message(
            api, fake_ai, "telegram", 9, "get me a manager")
        self.assertEqual(len(api.escalations), 1)
        self.assertIn("passed this to the team", reply)

        class BrokenApi(FakeApi):
            def escalation(self, *a):
                raise RuntimeError("down")
        api2 = BrokenApi()
        api2.add("aa-111111")
        gateway.handle_message(api2, fake_ai, "telegram", 9,
                               "/start aa-111111", "aa-111111")
        reply2 = gateway.handle_message(
            api2, fake_ai, "telegram", 9, "get me a manager")
        self.assertNotIn("passed this to the team", reply2)

    def test_allowance_pause_degrades_to_faq(self):
        api = FakeApi()
        api.add("aa-111111", profile={
            "faq": [{"q": "opening hours saturday", "a": "Sat 9-2"}]})
        gateway.handle_message(api, fake_ai, "telegram", 9,
                               "/start aa-111111", "aa-111111")

        def paused_ai(business_id, messages):
            return {"answer": "fallback", "paused": "budget_exhausted"}
        reply = gateway.handle_message(
            api, paused_ai, "telegram", 9, "opening hours saturday?")
        self.assertEqual(reply, "Sat 9-2")

    def test_branded_ignores_start_payload(self):
        api = FakeApi()
        api.add("aa-111111", "Branded")
        api.add("bb-222222", "Other")
        sent = []
        gateway.handle_update(
            {"message": {"text": "/start bb-222222",
                         "chat": {"id": 5}, "from": {"id": 9}}},
            api, fake_ai, lambda c, t: sent.append(t),
            branded_business_id="aa-111111")
        self.assertEqual(api.bindings[("telegram", "9")], "aa-111111")

    def test_load_100_businesses_50_concurrent_zero_drops(self):
        api = FakeApi()
        for i in range(100):
            api.add(f"biz-{i:03d}", f"Biz {i}")
        pool = gateway.WorkerPool(workers=16, max_queue=1000)
        dones = []
        for i in range(100):
            for j in range(5):  # 500 chats, well past 50 concurrent
                user = i * 10 + j
                dones.append(pool.submit(lambda i=i, user=user: (
                    gateway.handle_message(
                        api, fake_ai, "telegram", user,
                        f"/start biz-{i:03d}", f"biz-{i:03d}"),
                    gateway.handle_message(
                        api, fake_ai, "telegram", user,
                        "get me a manager" if user % 7 == 0 else "hello"),
                )))
        pool.join()
        for done in dones:
            self.assertIsNone(done["error"])
            self.assertIsNotNone(done["result"])
        # Every escalation request persisted exactly once; none lost.
        expected = sum(1 for i in range(100) for j in range(5)
                       if (i * 10 + j) % 7 == 0)
        self.assertEqual(len(api.escalations), expected)
        self.assertEqual(pool.errors, [])


    def test_group_chat_ignored(self):
        api = FakeApi()
        api.add("aa-111111")
        sent = []
        result = gateway.handle_update(
            {"message": {"text": "/start aa-111111",
                         "chat": {"id": 5, "type": "group"},
                         "from": {"id": 9}}},
            api, fake_ai, lambda c, t: sent.append(t))
        self.assertIsNone(result)
        self.assertEqual(sent, [])

    def test_per_user_ordering_no_cross_tenant_race(self):
        import time as _time
        api = FakeApi()
        api.add("aa-111111", "A")
        api.add("bb-222222", "B")
        gateway.handle_message(api, fake_ai, "telegram", 9,
                               "/start aa-111111", "aa-111111")
        pool = gateway.WorkerPool(workers=8)
        orig = api.message
        def slow(channel, user_id, text, start_business_id=None,
                 branded_business_id=None):
            if start_business_id == "bb-222222":
                _time.sleep(0.2)
            return orig(channel, user_id, text, start_business_id)
        api.message = slow
        d1 = pool.submit(lambda: gateway.handle_message(
            api, fake_ai, "telegram", 9, "/start bb-222222", "bb-222222"),
            key=("telegram", 9))
        d2 = pool.submit(lambda: gateway.handle_message(
            api, fake_ai, "telegram", 9, "hello"), key=("telegram", 9))
        pool.join()
        self.assertEqual(d2["result"], "answer from bb-222222")


if __name__ == "__main__":
    unittest.main()
