// The founder's screens. Nobody else gets in, nothing changes without a fresh Touch ID for that
// exact thing, and every number matches the record it came from.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fingerprint, openFounder } from "./lib/founder-harness.js";
import { ACTIONS } from "../lib/founder/actions.js";
import { forgetMoney } from "../lib/founder/money.js";
import { openQuestion } from "../lib/ops-escalations.js";
import { customerFor } from "../lib/ops-client-records.js";
import { linkOperatorAccount, listOperatorSales, operatorShareCents } from "../economy/operator-sales.js";

const PRICES = { services: { assistant: { name: "Assistant setup", min_cents: 7000 }, site: { name: "Website", min_cents: 9000 } }, hosting: { name: "Hosting", cents: 1100 }, operator_share_bps: 3000 };
const SCREENS = ["/me", "/today", "/money", "/users", "/clients", "/services", "/operators", "/system", "/todos"];

describe("the founder's screens", () => {
  let f, boss, mac, n = 0;
  before(async () => {
    f = await openFounder({ env: { OPS_SALES_JSON: JSON.stringify(PRICES) } });
    boss = f.person("boss", "sovereign");
    f.as(boss);
    mac = await f.setUp(boss);
  });
  after(() => f.close());
  beforeEach(() => { n += 1; f.as(boss); f.clock.at = null; f.state.live = true; f.state.stripe = true; f.state.telegram = null; f.stripe.down = null; f.stripe.refundFails = null; forgetMoney(f.db); });

  const sale = (charge, business_id, operator, { plan = "service:assistant:20000", amount = charge.amount, refunded = 0, disputed = 0, bps = 3000 } = {}) => f.db.prepare(`INSERT INTO ops_sales (charge_id, business_id, operator_id, plan, currency, amount_cents, refunded_cents, disputed_cents, share_bps, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'usd', ?, ?, ?, ?, ?, ?)`).run(charge.id, business_id, operator, plan, amount, refunded, disputed, bps, charge.created, charge.created);
  const moved = () => JSON.stringify([f.stripe.refunds.length, f.stripe.transfers.length, f.db.prepare("SELECT COUNT(*) AS n FROM ops_operator_keys WHERE revoked_at IS NULL").get().n, f.sent.length, f.db.prepare("SELECT COUNT(*) AS n FROM founder_devices").get().n, f.db.prepare("SELECT COUNT(*) AS n FROM ops_businesses WHERE payment_override_by IS NOT NULL").get().n]);

  describe("the door", () => {
    it("turns away everyone but the named account, on every route there is", async () => {
      const routes = f.router.stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => [m.toUpperCase(), l.route.path]));
      assert.ok(routes.length >= 13, "the list of routes is read from the router itself");
      const others = [
        ["nobody", null], ["a member", f.person("mia")], ["an admin", f.person("ada", "admin")], ["another owner", f.person("olga", "owner")],
        ["a bot with the top role", f.person("helper", "sovereign")], ["another founder", f.person("fred", "founder")],
      ];
      for (const [who, user] of others) {
        for (const [method, path] of routes) {
          f.as(user);
          const r = await f.call(method, path, method === "POST" ? { action: "refund" } : undefined);
          assert.equal(r.status, 403, `${who}: ${method} ${path}`);
          assert.deepEqual(JSON.parse(r.text), { ok: false, error: "founder_only" });
        }
      }
    });

    it("checks again on every route that changes something, not only at the front", async () => {
      const posts = f.router.stack.filter((l) => l.route?.methods.post).map((l) => l.route);
      assert.ok(posts.length >= 7);
      const sly = f.person("sly", "admin");
      for (const r of posts) {
        const res = { code: 200, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; } };
        let through = false;
        r.stack[0].handle({ user: sly, authMethod: "cookie", body: {}, query: {}, params: {} }, res, () => { through = true; });
        assert.equal(through, false, r.path);
        assert.equal(res.code, 403, r.path);
      }
    });
    it("turns away the founder's own keys and tokens: only a person signed in on a page gets in", async () => {
      for (const [method, extra] of [["apiKey", {}], ["jwt", {}], ["writerKey", {}], ["cookie", { limitedKey: true }]]) {
        f.as(boss, method, extra);
        assert.equal((await f.get("/money")).status, 403, method);
      }
      f.as(boss);
      assert.equal((await f.get("/me")).status, 200);
    });

    it("looks the account up again each time, so losing the role or the account locks it at once", async () => {
      for (const [set, back] of [["role = 'member'", "role = 'sovereign'"], ["role = 'admin'", "role = 'sovereign'"], ["is_active = 0", "is_active = 1"], ["username = 'someone'", "username = 'boss'"]]) {
        f.db.prepare(`UPDATE users SET ${set} WHERE id = ?`).run(boss.id);
        assert.equal((await f.get("/today")).status, 403, set);
        f.db.prepare(`UPDATE users SET ${back} WHERE id = ?`).run(boss.id);
      }
      assert.equal((await f.get("/today")).status, 200);
    });

    it("stays shut for everyone when no founder is named on the server", async () => {
      f.routerEnv.SOVEREIGN_USERNAME = "";
      try { assert.equal((await f.get("/me")).status, 403); } finally { f.routerEnv.SOVEREIGN_USERNAME = "boss"; }
    });

    it("tells browsers and caches in between to keep nothing", async () => {
      assert.equal((await f.get("/money")).headers.get("cache-control"), "private, no-store");
    });
  });

  describe("Touch ID", () => {
    it("needs the password, a two-step code and two-step sign-in to set up the first device", async () => {
      const g = await openFounder();
      try {
        const own = g.person("boss", "owner");
        g.as(own);
        assert.equal((await g.ask("operator_add", { operator: "kay" })).error, "no_device");
        assert.match((await g.post("/device/start", { password: "boss-pass", code: "123456" })).message, /two-step sign-in first/);
        g.twoStep(own);
        assert.equal((await g.post("/device/start", { password: "wrong", code: g.code() })).ok, false);
        assert.equal((await g.post("/device/start", { password: "boss-pass", code: "000000" })).ok, false);
        assert.equal((await g.post("/device/start", {})).ok, false);
        const start = await g.post("/device/start", { password: "boss-pass", code: g.code() });
        assert.equal(start.ok, true);
        const d = fingerprint();
        for (const bend of [{ origin: "https://concord-os.org.evil.test" }, { host: "evil.test" }, { flags: 0x41 }, { type: "webauthn.get" }, { publicKeyDer: Buffer.from("junk") }]) {
          assert.equal((await g.post("/device/finish", { ask_id: start.ask_id, credential: d.create(start.challenge, bend) })).error, "touch_refused", JSON.stringify(bend));
        }
        assert.equal((await g.post("/device/finish", { ask_id: start.ask_id, credential: d.create("another-challenge") })).error, "touch_refused");
        assert.equal(g.db.prepare("SELECT COUNT(*) AS n FROM founder_devices").get().n, 0);
        assert.match((await g.post("/device/finish", { ask_id: start.ask_id, credential: d.create(start.challenge), name: "<b>My Mac</b>" })).message, /^bMy Macb can now approve/);
        assert.equal((await g.post("/device/finish", { ask_id: start.ask_id, credential: fingerprint().create(start.challenge) })).error, "ask_over", "one set-up adds one device");
      } finally { g.close(); }
    });

    it("stops guessing at five tries, even when they come all at once", async () => {
      const g = await openFounder();
      try {
        const own = g.person("boss", "owner"); g.as(own); g.twoStep(own);
        const tries = await Promise.all(Array.from({ length: 12 }, () => g.post("/device/start", { password: "guess", code: "111111" })));
        assert.equal(tries.filter((r) => r.error === "not_allowed").length, 5);
        assert.equal(tries.filter((r) => r.error === "slow_down").length, 7);
        assert.equal((await g.post("/device/start", { password: "boss-pass", code: g.code() })).error, "slow_down");
        g.clock.at = Date.now() + 16 * 60_000;
        assert.notEqual((await g.post("/device/start", { password: "nope", code: "1" })).error, "slow_down");
      } finally { g.close(); }
    });

    it("adds a second device only with a touch from the first, once, and removes one the same way", async () => {
      assert.equal((await f.post("/device/start", { password: "boss-pass", code: f.code() })).error, "not_allowed", "a password is not enough any more");
      const made = await f.act(mac, "device_add");
      assert.match(made.shown.value, /^\d{4} \d{4}$/);
      assert.equal(JSON.stringify(f.db.prepare("SELECT * FROM founder_asks").all()).includes(made.shown.value.replace(" ", "")), false, "the code itself is never kept");
      for (const wrong of [made.asked.ask_id, "", "00000000"]) assert.equal((await f.post("/device/start", { ticket: wrong })).error, "not_allowed", wrong);
      const start = await f.post("/device/start", { ticket: made.shown.value });
      assert.equal(start.ok, true);
      assert.equal((await f.post("/device/start", { ticket: made.shown.value })).error, "not_allowed", "a code works once");
      const phone = fingerprint();
      assert.equal((await f.post("/device/finish", { ask_id: start.ask_id, credential: phone.create(start.challenge), name: "Phone" })).ok, true);
      assert.equal((await f.get("/me")).devices.length, 2);
      assert.match((await f.act(phone, "device_remove", { device: phone.id })).message, /can't approve anything now/);
      f.clock.at = Date.now();
      const slow = await f.act(mac, "device_add");
      f.clock.at += 301_000;
      assert.equal((await f.post("/device/start", { ticket: slow.shown.value })).error, "not_allowed", "a code runs out after five minutes");
      const late = await f.ask("device_add");
      assert.equal((await f.post("/approve", { ask_id: late.ask_id, credential: phone.get(late.challenge) })).error, "unknown_device");
    });

    it("stops someone guessing a new device's code", async () => {
      const g = await openFounder();
      try {
        const me = g.person("boss", "sovereign"); g.as(me);
        const first = await g.setUp(me), made = await g.act(first, "device_add");
        for (let i = 0; i < 5; i += 1) assert.equal((await g.post("/device/start", { ticket: `${i}` })).error, "not_allowed");
        assert.equal((await g.post("/device/start", { ticket: made.shown.value })).error, "slow_down", "even the right one waits after five wrong ones");
      } finally { g.close(); }
    });

    it("refuses every touch that isn't this device, this page, this moment and this ask", async () => {
      const start = moved();
      const a = await f.ask("operator_add", { operator: `t${n}` }), other = await f.ask("operator_add", { operator: `t${n}b` });
      const bad = {
        "another site": mac.get(a.challenge, { origin: "https://concord-os.org.evil.test" }), "http": mac.get(a.challenge, { origin: "http://concord-os.org" }),
        "a local page": mac.get(a.challenge, { origin: "http://localhost:3000" }), "another host": mac.get(a.challenge, { host: "evil.test" }),
        "no fingerprint given": mac.get(a.challenge, { flags: 0x01 }), "nobody there": mac.get(a.challenge, { flags: 0x04 }),
        "another ask's touch": mac.get(other.challenge), "a set-up, not an approval": mac.get(a.challenge, { type: "webauthn.create" }),
        "someone else's key": { ...fingerprint().get(a.challenge), id: mac.id }, "nothing": {}, "no answer": null,
      };
      const good = mac.get(a.challenge);
      bad["a changed signature"] = { ...good, response: { ...good.response, signature: Buffer.from(Buffer.from(good.response.signature, "base64url").map((x, i, all) => (i === all.length - 1 ? x ^ 1 : x))).toString("base64url") } };
      bad["a changed device record"] = { ...good, response: { ...good.response, authenticatorData: mac.get(a.challenge, { flags: 0x1d }).response.authenticatorData } };
      bad["a strange device"] = fingerprint().get(a.challenge);
      for (const [what, credential] of Object.entries(bad)) assert.equal((await f.post("/approve", { ask_id: a.ask_id, credential })).ok, false, what);
      assert.equal(moved(), start, "nothing happened");
      assert.equal((await f.post("/approve", { ask_id: a.ask_id, credential: good })).ok, true, "the real one still works");
    });

    it("lets one touch do one thing once, even when it's sent ten times together", async () => {
      const a = await f.ask("operator_add", { operator: `once${n}` });
      const credential = mac.get(a.challenge);
      const all = await Promise.all(Array.from({ length: 10 }, () => f.post("/approve", { ask_id: a.ask_id, credential })));
      assert.equal(all.filter((r) => r.ok).length, 1);
      assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM ops_operator_keys WHERE operator_id = ?").get(`once${n}`).n, 1);
    });

    it("forgets an ask after two minutes, and when it's cancelled", async () => {
      const a = await f.ask("operator_add", { operator: `late${n}` });
      f.clock.at = Date.now() + 121_000;
      assert.equal((await f.post("/approve", { ask_id: a.ask_id, credential: mac.get(a.challenge) })).error, "ask_over");
      const b = await f.ask("operator_add", { operator: `late${n}` });
      await f.post("/cancel", { ask_id: b.ask_id });
      assert.equal((await f.post("/approve", { ask_id: b.ask_id, credential: mac.get(b.challenge) })).error, "ask_over");
    });

    it("does what was shown, whatever the browser sends with the touch", async () => {
      const a = await f.ask("operator_add", { operator: `real${n}` });
      await f.post("/approve", { ask_id: a.ask_id, credential: mac.get(a.challenge), action: "operators_pay", input: { operator: `fake${n}` }, lines: [] });
      const made = f.db.prepare("SELECT operator_id FROM ops_operator_keys WHERE operator_id IN (?, ?)").all(`real${n}`, `fake${n}`).map((r) => r.operator_id);
      assert.deepEqual(made, [`real${n}`]);
    });

    it("does nothing when what it said has changed since", async () => {
      const c = f.stripe.pay(5000);
      const a = await f.ask("refund", { charge: c.id, cents: 2000 });
      c.amount_refunded = 1000;
      const r = await f.post("/approve", { ask_id: a.ask_id, credential: mac.get(a.challenge) });
      assert.equal(r.error, "changed");
      assert.equal(f.stripe.refunds.filter((x) => x.charge === c.id).length, 0);
    });

    it("spots a copied device by its counter", async () => {
      const g = await openFounder();
      try {
        const own = g.person("boss", "owner"); g.as(own);
        const key = await g.setUp(own, fingerprint({ counts: true }));
        assert.equal((await g.act(key, "operator_add", { operator: "a" })).ok, true);
        key.set(0);
        assert.equal((await g.act(key, "operator_add", { operator: "b" })).error, "touch_refused");
      } finally { g.close(); }
    });

    it("is the only way in: every action refuses to run from an ask alone, and unknown ones don't exist", async () => {
      for (const name of ["__proto__", "constructor", "device_first", "deploy", "", "refund "]) assert.equal((await f.ask(name)).ok, false, name);
      for (const [name, action] of Object.entries(ACTIONS)) assert.deepEqual(Object.keys(action).filter((k) => typeof action[k] === "function").sort(), ["plan", "run"], name);
      const source = fs.readdirSync(new URL("../lib/founder/", import.meta.url)).concat("../../routes/founder.js").map((p) => [p, fs.readFileSync(new URL(`../lib/founder/${p}`, import.meta.url), "utf8")]);
      assert.deepEqual(source.filter(([, text]) => /\.run\(\{ \.\.\.ctx/.test(text)).map(([p]) => p), ["asks.js"], "only asks.js starts an action");
    });
  });

  describe("money", () => {
    const NY = "America/New_York";
    it("adds up to exactly what Stripe's own ledger says, through many pages and a new kind of line", async () => {
      // 10 in the morning on a winter day in New York.
      const ten = Date.parse("2027-02-10T15:00:00Z");
      f.clock.at = ten;
      const s = f.stripe, at = (days, hours = 0) => Math.floor(ten / 1000) - days * 86400 - hours * 3600;
      for (const k of ["charges", "ledger", "payouts", "disputes", "refunds"]) s[k].length = 0;
      for (let i = 0; i < 260; i += 1) s.pay(1000 + i * 7, { at: at(i % 35, i % 9) });
      const back = s.pay(9000, { at: at(0, 1) }); back.amount_refunded = 2500; s.ledger.push({ id: "txn_r", reporting_category: "refund", amount: -2500, fee: 0, net: -2500, currency: "usd", created: at(0), source: back.id });
      s.dispute(s.pay(4000, { at: at(3) }), at(2)); s.fee(199, at(1)); s.payout(50_000, { at: at(4) }); s.odd(321, at(5));
      s.ledger.push({ id: "txn_t", reporting_category: "transfer", amount: -1234, fee: 0, net: -1234, currency: "usd", created: at(6), source: "tr" });
      s.pay(7700, { at: at(0, 2), ok: false });
      const { money } = await f.get(`/money?tz=${NY}`);
      assert.equal(money.state, "on");
      assert.equal(money.complete, true);
      assert.equal(s.calls.filter(([, p]) => p.starting_after).length > 1, true, "it read past the first page");
      // Checked a second way: one pass over the ledger by New York calendar day.
      const day = (t) => new Date(t * 1000).toLocaleDateString("en-CA", { timeZone: NY });
      const firstDay = (back_) => day(at(back_));
      const check = (got, lines) => {
        const real = lines.filter((t) => t.reporting_category !== "payout"), total = (name) => real.filter((t) => t.reporting_category === name).reduce((x, t) => x + t.amount, 0);
        assert.equal(got.kept, real.reduce((x, t) => x + t.net, 0), "what was kept");
        assert.deepEqual([got.in, got.refunded, got.disputed, got.sent, got.other], [total("charge"), total("refund"), total("dispute"), total("transfer"), total("something_new")]);
        assert.equal(got.fees, total("fee") - real.reduce((x, t) => x + t.fee, 0));
        assert.equal(got.in + got.refunded + got.disputed + got.fees + got.sent + got.other, got.kept, "the parts make the whole");
      };
      check(money.today, s.ledger.filter((t) => day(t.created) === firstDay(0)));
      check(money.week, s.ledger.filter((t) => day(t.created) >= firstDay(6)));
      check(money.month, s.ledger.filter((t) => day(t.created) >= firstDay(29)));
      for (const d of money.days) check(d, s.ledger.filter((t) => day(t.created) === d.day));
      assert.equal(money.days.length, 30);
      assert.deepEqual(money.failed, { count: 1, cents: 7700 });
      assert.equal(money.disputes.length, 1);
      assert.equal(money.payouts[0].cents, 50_000);
      assert.equal(money.balance.available, s.ledger.reduce((x, t) => x + t.net, 0));
    });

    it("counts a day by the founder's clock, not the server's", async () => {
      for (const k of ["charges", "ledger"]) f.stripe[k].length = 0;
      f.clock.at = Date.parse("2027-02-11T04:30:00Z"); // 11:30 PM on the 10th in New York
      f.stripe.pay(1000, { at: Math.floor(Date.parse("2027-02-10T05:00:00Z") / 1000), fee: 0 });
      f.stripe.pay(500, { at: Math.floor(Date.parse("2027-02-10T04:59:59Z") / 1000), fee: 0 });
      assert.equal((await f.get(`/money?tz=${NY}`)).money.today.in, 1000);
      assert.equal((await f.get("/money?tz=UTC")).money.today.in, 0);
      assert.equal((await f.get("/money?tz=Not/AZone")).money.today.in, 1000, "a made-up zone falls back to New York");
    });

    it("gives no numbers at all when Stripe is off or silent", async () => {
      f.stripe.down = true;
      let { money } = await f.get("/money");
      assert.equal(money.state, "unreachable");
      assert.doesNotMatch(JSON.stringify(money), /\d{2,}|"today"/);
      assert.ok((await f.get("/today")).needs.some((x) => /Stripe can't be reached/.test(x.text)));
      f.stripe.down = null; f.state.stripe = false;
      ({ money } = await f.get("/money"));
      assert.equal(money.state, "off");
      assert.equal(money.today, undefined);
    });

    it("never passes on card details, addresses or email when there's a name", async () => {
      f.stripe.pay(4200, { name: "Pat Doe" });
      assert.doesNotMatch((await f.get("/money")).text, /4242|visa|cardprint|Secret St|pat@private/);
    });

    it("refunds exactly what was shown, once, and says what's left", async () => {
      const shop = await f.shop(`Refund ${n}`, { operator: `ro${n}` });
      const c = f.stripe.pay(20_000);
      sale(c, shop.business_id, `ro${n}`);
      const r = await f.act(mac, "refund", { charge: c.id, cents: 5000 });
      assert.equal(r.ok, true, r.text);
      assert.match(r.asked.title, new RegExp(`Refund Refund ${n} \\$50\\.00`));
      assert.match(r.asked.lines.join("\n"), /Assistant setup, paid .*\$150\.00 of it stays paid\.[\s\S]*Stripe keeps its fee[\s\S]*share of it is taken back too/);
      assert.equal(c.amount_refunded, 5000);
      const late = f.stripe.pay(4000, { at: Date.parse("2027-01-13T02:30:00Z") / 1000 });
      assert.match((await f.ask("refund", { charge: late.id, tz: "America/New_York" })).lines[0], /paid Jan 12\./, "the day is the founder's, not London's");
      assert.match((await f.ask("refund", { charge: late.id, tz: "Asia/Tokyo" })).lines[0], /paid Jan 13\./);
      assert.match((await f.ask("refund", { charge: c.id, cents: 15_001 })).message, /Only \$150\.00/);
      assert.match((await f.ask("refund", { charge: c.id })).title, /\$150\.00/, "no amount means the rest of it");
      for (const cents of [0, -5, 1.5, "abc", 1e12]) assert.equal((await f.ask("refund", { charge: c.id, cents })).ok, false, String(cents));
      for (const charge of ["", "ch_missing", "../refunds", "pi_1"]) assert.equal((await f.ask("refund", { charge })).error, "unknown_payment", charge);
    });

    it("won't refund what was never paid, already went back, or is being disputed", async () => {
      const failed = f.stripe.pay(1000, { ok: false }), gone = f.stripe.pay(1000), fought = f.stripe.pay(1000);
      gone.amount_refunded = 1000; fought.disputed = true;
      assert.deepEqual([await f.ask("refund", { charge: failed.id }), await f.ask("refund", { charge: gone.id }), await f.ask("refund", { charge: fought.id })].map((r) => r.error), ["not_paid", "already_refunded", "disputed"]);
    });

    it("says it doesn't know when the line drops mid-refund, and says no when Stripe says no", async () => {
      const c = f.stripe.pay(3000);
      f.stripe.refundFails = Object.assign(new Error("socket hang up"), { type: "StripeConnectionError" });
      assert.match((await f.act(mac, "refund", { charge: c.id })).message, /I don't know if the refund went through/);
      f.stripe.refundFails = Object.assign(new Error("Insufficient funds"), { type: "StripeInvalidRequestError" });
      assert.match((await f.act(mac, "refund", { charge: c.id })).message, /Stripe refused: Insufficient funds/);
    });
  });

  describe("people", () => {
    it("counts sign-ups by the founder's day, without agents, test accounts or closed ones", async () => {
      const g = await openFounder();
      try {
        g.clock.at = Date.parse("2027-02-11T04:30:00Z"); // still the 10th in New York
        g.as(g.person("boss", "owner", { created_at: "2026-01-01T00:00:00Z" }));
        g.person("today1", "member", { created_at: "2027-02-10T05:00:01.000Z" });
        g.person("today2", "member", { created_at: "2027-02-11 04:00:00" });
        g.person("week", "member", { created_at: "2027-02-05T12:00:00Z", last_login_at: "2027-02-09T12:00:00Z" });
        g.person("month", "member", { created_at: "2027-01-13T12:00:00Z" });
        g.person("old", "member", { created_at: "2026-06-01T12:00:00Z" });
        g.person("bot", "member", { created_at: "2027-02-10T12:00:00Z", is_agent: 1 });
        g.person("gone", "member", { created_at: "2027-02-10T12:00:00Z", is_active: 0 });
        g.person("tester", "member", { created_at: "2027-02-10T12:00:00Z", email: "x@example.com" });
        const { users } = await g.get("/users?tz=America/New_York");
        assert.deepEqual([users.today, users.week, users.month, users.all, users.returning, users.tests], [2, 3, 4, 6, 1, 1]);
        assert.equal(users.days.reduce((s, d) => s + d.count, 0), users.month);
        assert.deepEqual(users.days.at(-1), { day: "2027-02-10", count: 2 });
        assert.deepEqual(users.newest.slice(0, 2).map((u) => u.name), ["today2", "today1"]);
        assert.doesNotMatch((await g.get("/users")).text, /real-mail|hash:/, "no addresses, no password hashes");
      } finally { g.close(); }
    });
  });

  describe("operators", () => {
    it("adds one whose key works at once and is shown only once, then shuts it off", async () => {
      const kay = f.person(`kay${n}`);
      const r = await f.act(mac, "operator_add", { operator: `kay${n}`, label: "Kay's phone", username: `@kay${n}` });
      assert.equal(r.ok, true, r.text);
      assert.equal(r.shown.kind, "key");
      const key = r.shown.value;
      assert.equal(f.ops.validateOperatorKey(f.db, key)?.operatorId, `kay${n}`);
      assert.equal(f.db.prepare("SELECT user_id FROM ops_operator_accounts WHERE operator_id = ?").get(`kay${n}`).user_id, kay.id);
      // Nowhere else: not on the screens, not in the record of what was done.
      assert.doesNotMatch((await f.get("/system")).text + (await f.get("/operators")).text + JSON.stringify(f.db.prepare("SELECT * FROM founder_asks").all()) + JSON.stringify(f.said), new RegExp(key));
      const row = (await f.get("/operators")).operators.find((o) => o.id === `kay${n}`);
      assert.deepEqual([row.access, row.label, row.account.username, row.account.ready], [true, "Kay's phone", `kay${n}`, false]);
      const off = await f.act(mac, "operator_remove", { operator: `kay${n}` });
      assert.match(off.message, /access is off\. 1 key stopped/);
      assert.equal(f.ops.validateOperatorKey(f.db, key), null);
      assert.equal((await f.ask("operator_remove", { operator: `kay${n}` })).error, "no_access");
    });

    it("checks names and accounts before offering anything", async () => {
      for (const operator of ["", "two words", "a/b", "x".repeat(65), "'; DROP TABLE users"]) assert.equal((await f.ask("operator_add", { operator })).error, "bad_name", operator);
      assert.equal((await f.ask("operator_add", { operator: "new", username: "nobody-here" })).error, "no_account");
      f.person(`pay${n}`); await f.shop(`A${n}`, { operator: `a${n}` }); await f.shop(`B${n}`, { operator: `b${n}` });
      assert.equal((await f.act(mac, "operator_account", { operator: `a${n}`, username: `pay${n}` })).ok, true);
      assert.match((await f.ask("operator_account", { operator: `b${n}`, username: `pay${n}` })).message, new RegExp(`already gets a${n}'s share`));
      assert.equal((await f.ask("operator_account", { operator: "ghost", username: `pay${n}` })).error, "unknown_operator");
    });

    it("finds and removes an operator whose name has capitals", async () => {
      await f.shop(`Caps ${n}`, { operator: `Op_Caps${n}` });
      assert.equal((await f.act(mac, "operator_remove", { operator: `Op_Caps${n}` })).ok, true);
    });

    it("shows each share to the cent, the same as the payout works it out", async () => {
      const id = `sum${n}`, shop = await f.shop(`Sum ${n}`, { operator: id });
      for (const [amount, refunded, disputed, bps] of [[10_001, 0, 0, 3000], [3333, 1111, 0, 3333], [5000, 0, 5000, 5000], [999, 2000, 0, 5000], [1, 0, 0, 9999]]) sale(f.stripe.pay(amount), shop.business_id, id, { refunded, disputed, bps });
      const rows = listOperatorSales(f.db, { operatorId: id });
      const row = (await f.get("/operators")).operators.find((o) => o.id === id);
      assert.equal(row.sales, 5);
      assert.equal(row.share_cents, rows.reduce((s, r) => s + operatorShareCents(r), 0));
      assert.equal(row.share_cents, rows.reduce((s, r) => s + r.operator_owed_cents, 0));
      assert.equal(row.sold_cents, 10_001 + 2222 + 1);
    });

    it("sends waiting shares once, only to operators who can be paid, and says why others wait", async () => {
      const a = `pa${n}`, b = `pb${n}`, ua = f.person(a), ub = f.person(b);
      const sa = await f.shop(`PA ${n}`, { operator: a }), sb = await f.shop(`PB ${n}`, { operator: b });
      linkOperatorAccount(f.db, { operatorId: a, userId: ua.id, by: "t" }); linkOperatorAccount(f.db, { operatorId: b, userId: ub.id, by: "t" });
      f.db.prepare("INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete) VALUES (?, ?, 'acct_a', 1)").run(`c${n}`, ua.id);
      sale(f.stripe.pay(20_000), sa.business_id, a); sale(f.stripe.pay(10_000), sb.business_id, b);
      f.state.live = false;
      assert.equal((await f.ask("operators_pay")).error, "payments_off");
      assert.equal((await f.get("/operators")).operators.find((o) => o.id === a).held, "Payments are switched off.");
      f.state.live = true;
      process.env.CONCORD_MONEY_LIVE = "1";
      try {
        const sentBefore = f.stripe.transfers.length;
        const r = await f.act(mac, "operators_pay");
        assert.equal(r.ok, true, r.text);
        assert.match(r.asked.lines.join("\n"), new RegExp(`${a} gets \\$60\\.00\\.`));
        assert.match(r.asked.lines.join("\n"), new RegExp(`${b}'s \\$30\\.00 waits`));
        assert.deepEqual(f.stripe.transfers.slice(sentBefore).map((t) => [t.amount, t.destination]), [[6000, "acct_a"]]);
        const rows = (await f.get("/operators")).operators;
        assert.deepEqual([rows.find((o) => o.id === a).waiting_cents, rows.find((o) => o.id === a).sent_cents, rows.find((o) => o.id === b).waiting_cents], [0, 6000, 3000]);
        assert.match(rows.find((o) => o.id === b).held, /haven't finished Stripe's payout sign-up/);
        assert.equal((await f.ask("operators_pay")).error, "nobody_ready");
      } finally { delete process.env.CONCORD_MONEY_LIVE; }
    });
  });

  describe("clients", () => {
    it("lists every client with what's done and what's left", async () => {
      const g = await openFounder();
      try {
        g.as(g.person("boss", "owner"));
        const ready = await g.shop("Ready Co", { owner: 501 }), half = await g.shop("Half Co", { facts: [] }), cold = await g.shop("Cold Co", { paid: false, operator: "max" });
        const ana = customerFor(g.db, ready.business_id, "telegram:601", { name: "Ana" });
        openQuestion(g.db, { businessId: ready.business_id, operatorId: "kay", question: "Do you do boats?", customer: ana }, { now: () => g.now() - 7200_000 });
        g.db.prepare("INSERT INTO ops_messages (business_id, customer_id, role, body, created_at) VALUES (?, ?, 'customer', 'hi', ?)").run(ready.business_id, ana.customer_id, Math.floor(g.now() / 1000) - 60);
        const { clients, questions } = await g.get("/clients");
        const by = (id) => clients.find((c) => c.id === id);
        assert.equal(clients.length, g.db.prepare("SELECT COUNT(*) AS n FROM ops_businesses").get().n);
        assert.deepEqual([by(ready.business_id).ready, by(ready.business_id).waiting, by(ready.business_id).week.messages, by(ready.business_id).week.people], [true, 1, 1, 1]);
        assert.deepEqual(by(half.business_id).steps.filter((s) => !s.done).map((s) => s.id), ["facts", "owner"]);
        assert.deepEqual([by(cold.business_id).on, by(cold.business_id).operator], [false, "max"]);
        assert.deepEqual(questions.map((q) => [q.business, q.customer, q.question]), [["Ready Co", "Ana", "Do you do boats?"]]);
        const today = await g.get("/today");
        assert.ok(today.needs.some((x) => x.text === "Ana at Ready Co is still waiting" && x.screen === "clients"));
        const { jobs } = await g.get("/services");
        assert.deepEqual(Object.fromEntries(jobs.map((j) => [j.client, j.stage])), { "Ready Co": "delivered", "Half Co": "working", "Cold Co": "unpaid" });
      } finally { g.close(); }
    });

    it("turns a client on without a payment, and undo takes it back", async () => {
      const shop = await f.shop(`Cash ${n}`, { paid: false });
      assert.equal((await f.ask("client_link", { business: shop.business_id })).error, "not_paid");
      const r = await f.act(mac, "client_on", { business: shop.business_id });
      assert.match(r.message, /is on\./);
      assert.equal((await f.ask("client_on", { business: shop.business_id })).error, "already_on");
      const mine = async () => (await f.get("/system")).history.find((h) => h.title === `Turn on Cash ${n}`);
      const { undo } = await mine();
      assert.deepEqual(undo, { action: "client_off", input: { business: shop.business_id } });
      assert.match((await f.act(mac, undo.action, undo.input)).message, /is off\./);
      assert.equal((await mine()).undo, null, "an undone thing can't be undone twice");
      assert.equal((await f.get("/clients")).clients.find((c) => c.id === shop.business_id).on, false);
    });

    it("can't turn off a client who paid", async () => {
      const shop = await f.shop(`Paid ${n}`);
      assert.match((await f.ask("client_off", { business: shop.business_id })).message, /on because they paid/);
    });

    it("makes an owner's link that works, and keeps it off the record", async () => {
      const shop = await f.shop(`Link ${n}`);
      const r = await f.act(mac, "client_link", { business: shop.business_id });
      const code = /pair_([A-Z0-9]+)$/.exec(r.shown.value)[1];
      assert.doesNotMatch(JSON.stringify(f.db.prepare("SELECT * FROM founder_asks").all()), new RegExp(code));
      assert.equal(f.ops.redeemPairingCode(f.db, code, { redeemedBy: `telegram:77${n}` }).ok, true);
      assert.match((await f.ask("client_link", { business: shop.business_id })).lines.join(" "), /replaces them/);
    });

    it("answers a stuck question: the customer gets it, the owner is told, and it can't be answered twice", async () => {
      const shop = await f.shop(`Stuck ${n}`, { owner: 900 + n });
      const leo = customerFor(f.db, shop.business_id, `telegram:${700 + n}`, { name: "Leo" });
      const { id } = openQuestion(f.db, { businessId: shop.business_id, operatorId: "kay", question: "Do you do boats?", customer: leo }, {});
      const a = await f.ask("question_answer", { question: id, text: "Yes, up to 20 feet." });
      assert.deepEqual(a.lines.slice(0, 2), ["They asked: “Do you do boats?”", "You're sending: “Yes, up to 20 feet.”"]);
      assert.equal(f.sent.filter((m) => m.to === `telegram:${700 + n}`).length, 0, "nothing goes out before the touch");
      const r = await f.post("/approve", { ask_id: a.ask_id, credential: mac.get(a.challenge) });
      assert.equal(r.message, "Sent to Leo.");
      assert.match(f.sent.find((m) => m.to === `telegram:${700 + n}`).text, /Stuck[\s\S]*Yes, up to 20 feet\./);
      assert.match(f.sent.find((m) => m.to === `telegram:${900 + n}`).text, /Concord answered number \d+ for you/);
      assert.equal((await f.ask("question_answer", { question: id, text: "again" })).error, "already_closed");
      assert.equal((await f.ask("question_answer", { question: id, text: "  " })).ok, false);
    });

    it("says so when the customer can't be reached, and leaves the question open", async () => {
      const shop = await f.shop(`Gone ${n}`);
      const c = customerFor(f.db, shop.business_id, `telegram:${800 + n}`, { name: "Gia" });
      const { id } = openQuestion(f.db, { businessId: shop.business_id, operatorId: "kay", question: "Open Sunday?", customer: c }, {});
      f.state.telegram = () => ({ error_code: 403, description: "blocked" });
      const r = await f.act(mac, "question_answer", { question: id, text: "Yes" });
      assert.match(r.message, /couldn't reach Gia/);
      assert.equal(f.db.prepare("SELECT status FROM ops_escalations WHERE id = ?").get(id).status, "open");
    });
  });

  describe("services and the machines", () => {
    it("splits sales by service and keeps monthly hosting apart", async () => {
      const g = await openFounder({ env: { OPS_SALES_JSON: JSON.stringify(PRICES) } });
      try {
        const own = g.person("boss", "owner"); g.as(own);
        const shop = await g.shop("Shop"), now = Math.floor(g.now() / 1000);
        const put = (id, plan, amount, at, refunded = 0) => g.db.prepare("INSERT INTO ops_sales (charge_id, business_id, operator_id, plan, currency, amount_cents, refunded_cents, share_bps, created_at, updated_at) VALUES (?, ?, 'kay', ?, 'usd', ?, ?, 3000, ?, ?)").run(id, shop.business_id, plan, amount, refunded, at, at);
        put("c1", "service:assistant:20000", 21_100, now); put("c2", "service:assistant:20000", 1100, now); put("c3", "service:site:30000", 30_000, now - 40 * 86400, 10_000);
        const { createClient, createEngagement } = await import("../lib/guardian/store.js");
        const mine = createClient(g.db, own.id, { name: "Audit Co" }), theirs = createClient(g.db, "someone-else", { name: "Not Yours" });
        const scope = { hosts: ["app.audit.test"], allowlist: ["app.audit.test"] };
        createEngagement(g.db, own.id, { clientId: (mine.client || mine).id, title: "Check", scope });
        createEngagement(g.db, "someone-else", { clientId: (theirs.client || theirs).id, title: "Check", scope });
        const r = await g.get("/services");
        assert.deepEqual(r.sold, [
          { name: "Assistant setup", count: 1, cents: 21_100, month_count: 1, month_cents: 21_100 },
          { name: "Website", count: 1, cents: 20_000, month_count: 0, month_cents: 0 },
          { name: "Hosting", count: 1, cents: 1100, month_count: 1, month_cents: 1100 },
        ]);
        assert.doesNotMatch(r.text, /Not Yours/);
      } finally { g.close(); }
    });

    it("reports the machine honestly, with secrets blanked out of errors", async () => {
      const { log } = await import("../logger.js");
      const secret = `sk_live_${"a1B2".repeat(8)}`;
      const quiet = console.error; console.error = () => {};
      try { log("error", "test", `boom ${n} Bearer ${secret}`); } finally { console.error = quiet; }
      const { system, text } = await f.get("/system");
      assert.ok(system.errors.hour >= 1);
      assert.doesNotMatch(text, new RegExp(secret));
      assert.equal(system.backup.healthy, false, "no backup folder is not a healthy backup");
      assert.ok((await f.get("/today")).needs.some((x) => x.text === "There is no backup"));
      assert.equal(system.switches.find((s) => s.name === "Payments").on, true);
      assert.ok(system.database > 0 && system.memory > 0 && system.disk.free > 0);
    });

    it("shows what was cut off partway as unclear, never as done", async () => {
      const a = await f.ask("device_add");
      f.db.prepare("UPDATE founder_asks SET status = 'running', decided_at = ? WHERE ask_id = ?").run(Math.floor(Date.now() / 1000) - 700, a.ask_id);
      const row = (await f.get("/system")).history.find((h) => h.id === a.ask_id);
      assert.equal(row.status, "unclear");
      assert.match(row.said, /cut off partway/);
    });
  });

  describe("the to-do list", () => {
    const list = async () => (await f.get("/todos")).todos.map((t) => `${t.done ? "x" : "-"} ${t.text}`);
    it("adds, ticks, unticks, removes and brings back, the same on every device", async () => {
      f.clock.at = Date.now();
      const made = [];
      for (const text of ["Call the accountant", "  Send   the\nlink  ", "Pick a photo"]) { made.push((await f.post("/todos", { text })).todo.id); f.clock.at += 1000; }
      assert.deepEqual(await list(), ["- Call the accountant", "- Send the link", "- Pick a photo"]);
      assert.equal((await f.post(`/todos/${made[0]}`, { done: true })).todo.done, true);
      assert.deepEqual(await list(), ["- Send the link", "- Pick a photo", "x Call the accountant"]);
      assert.deepEqual((await f.get("/today")).todos, (await f.get("/todos")).todos, "Today shows the same list");
      await f.post(`/todos/${made[0]}`, { done: false });
      await f.post(`/todos/${made[1]}`, { removed: true });
      assert.deepEqual(await list(), ["- Call the accountant", "- Pick a photo"]);
      await f.post(`/todos/${made[1]}`, { removed: false });
      assert.deepEqual(await list(), ["- Call the accountant", "- Send the link", "- Pick a photo"]);
      await f.post(`/todos/${made[2]}`, { done: true });
      f.clock.at += 25 * 3600_000;
      assert.deepEqual(await list(), ["- Call the accountant", "- Send the link"], "what was ticked a day ago is out of the way");
      for (const id of made) await f.post(`/todos/${id}`, { removed: true });
    });
    it("says what's wrong instead of guessing", async () => {
      assert.equal((await f.post("/todos", { text: "   " })).error, "empty");
      assert.equal((await f.post("/todos", { text: "x".repeat(201) })).error, "too_long");
      assert.equal((await f.post("/todos/todo_nope", { done: true })).error, "not_found");
      const { todo } = await f.post("/todos", { text: "One" });
      assert.equal((await f.post(`/todos/${todo.id}`, { done: "yes" })).error, "nothing_to_change");
      const { changeTodo } = await import("../lib/founder/todos.js");
      assert.equal(changeTodo(f.db, { userId: "u_someone", id: todo.id, done: true }).error, "not_found", "a list belongs to one person");
      await f.post(`/todos/${todo.id}`, { removed: true });
    });
  });

  it("gives Today one line per client: how far along, who's waiting, and the worst of it first", async () => {
    const g = await openFounder();
    try {
      const me = g.person("boss", "sovereign"); g.as(me);
      const at = Math.floor(Date.now() / 1000);
      const ask = (shop, id, kind, ago) => {
        g.db.prepare("INSERT OR IGNORE INTO ops_customers (customer_id, business_id, identity, name, first_seen, last_seen) VALUES (?, ?, ?, 'Dana', 1, 1)").run(`c_${id}`, shop.business_id, `telegram:${id}`);
        g.db.prepare("INSERT INTO ops_escalations (id, business_id, operator_id, customer_id, ref, question, kind, status, created_at) VALUES (?, ?, 'kay', ?, ?, 'Hi?', ?, 'open', ?)").run(id, shop.business_id, `c_${id}`, ago, kind, at - ago);
      };
      const shine = await g.shop("Shine", { owner: 5 }), fresh = await g.shop("Fresh", { paid: false, facts: [] }), half = await g.shop("Half");
      ask(shine, "q1", "question", 7200); ask(shine, "q2", "complaint", 600);
      const today = await g.get("/today");
      const of = (s) => today.clients.find((c) => c.id === s.business_id);
      assert.deepEqual([of(shine).done, of(shine).ready, of(shine).waiting, of(shine).waiting_kind, of(shine).waiting_since], [3, true, 2, "complaint", at - 600]);
      assert.deepEqual([of(fresh).done, of(fresh).on, of(fresh).missing], [0, false, "paid"]);
      assert.deepEqual([of(half).done, of(half).ready, of(half).missing], [2, false, "owner"]);
      assert.deepEqual(today.needs.filter((x) => x.screen === "clients").map((x) => [x.text, x.button, x.focus]), [["Dana at Shine has a complaint", "Reply", "q2"], ["Dana at Shine is still waiting", "Answer", "q1"]]);
    } finally { g.close(); }
  });

  it("writes every attempt to the site's audit log, without the key or the touch", async () => {
    const start = f.said.length;
    await f.act(mac, "operator_add", { operator: `log${n}` });
    const [kind, what, detail] = f.said.slice(start).at(-1);
    assert.deepEqual([kind, what, detail.ok], ["founder", "action", true]);
    assert.doesNotMatch(JSON.stringify(f.said), /cops_|signature|clientDataJSON/);
  });

  it("every screen loads on a brand-new database", async () => {
    const g = await openFounder({ env: { OPS_SALES_JSON: "" } });
    try {
      g.as(g.person("boss", "owner"));
      for (const path of SCREENS) assert.equal((await g.get(path)).status, 200, path);
    } finally { g.close(); process.env.OPS_SALES_JSON = JSON.stringify(PRICES); }
  });

});
