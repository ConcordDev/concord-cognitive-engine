// CC-PL-03 pin tests: the Concord Code planner library (flag-gated, mock model,
// fixture repo, in-memory pins, no migration, no live wiring).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PLANNER_FLAG, plannerEnabled, planTickets, parseTicketPlan, assignTier,
  createMemoryPinStore, TIERS,
} from "../lib/concord-code/planner.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, "fixtures", "concord-code", "planner-repo");

function snapshot(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push({ path: path.relative(dir, p).split(path.sep).join("/") });
    }
  };
  walk(dir);
  return { id: "fixture/planner-repo", files };
}

const ON = { [PLANNER_FLAG]: "1" };
const repo = snapshot(FIXTURE);
const reply = (obj) => async () => JSON.stringify(obj);

const GOOD_PLAN = {
  tickets: [
    { key: "t1", title: "Cart total ignores quantity", severity: "HIGH", suspected_area: ["src/cart/total.js"],
      repro: "cartTotal([{price:2, qty:3}]) returns 2", expected: "6", actual: "2", root_cause_group: "cart-math",
      pin: { path: "src/cart/total.pin.test.js", assertion: "cartTotal multiplies price by qty" }, invented_field: "dropped" },
    { key: "t2", title: "Discount should apply before tax", severity: "medium", suspected_area: ["src/cart/discount.js"],
      repro: "applyDiscount after tax", root_cause_group: "cart-math", after: ["t1"] },
    { key: "t3", title: "Session expiry unit mismatch", severity: "critical", suspected_area: ["src/auth/session.js"],
      repro: "isExpired with ms timestamp", tags: ["auth"] },
    { key: "t4", title: "Report mean divides by n+1", severity: "low", suspected_area: ["scripts/report.py"], repro: "mean([2,4]) is 2" },
    { key: "t5", title: "Fix the payments module", suspected_area: ["src/payments/charge.js"], repro: "x" },
  ],
};

describe("CONCORD_CODE_PLANNER flag", () => {
  test("default is OFF and the planner refuses to run without it", async () => {
    assert.equal(plannerEnabled({}), false);
    assert.equal(plannerEnabled({ [PLANNER_FLAG]: "0" }), false);
    assert.equal(plannerEnabled({ [PLANNER_FLAG]: "true" }), true);
    let called = false;
    const r = await planTickets({ request: "fix it", repo, model: async () => { called = true; return "{}"; }, env: {} });
    assert.deepEqual(r, { ok: false, reason: "planner_disabled" });
    assert.equal(called, false, "the model is never called while the flag is off");
  });
});

describe("planTickets on the fixture repo (mock model)", () => {
  test("produces tickets with every required field, tiers, and pin specs", async () => {
    const pins = createMemoryPinStore();
    const r = await planTickets({ request: "Fix the cart and auth bugs", repo, model: reply(GOOD_PLAN), env: ON, pins });
    assert.equal(r.ok, true);
    assert.equal(r.tickets.length, 4);
    for (const t of r.tickets) {
      for (const f of ["id", "request_id", "repo_id", "title", "severity", "suspected_area", "repro_steps", "tier", "pin", "status", "depends_on"]) {
        assert.ok(t[f] !== undefined && t[f] !== null, `${t.key} missing ${f}`);
      }
      assert.match(t.id, /^CC-[0-9A-F]{8}$/);
      assert.ok(TIERS.includes(t.tier));
      assert.equal(t.status, "OPEN");
      assert.equal(t.pin.rule, "fail_on_pristine_then_pass_on_fix");
      assert.equal("invented_field" in t, false, "unknown model fields are stripped");
    }
    const byKey = Object.fromEntries(r.tickets.map((t) => [t.key, t]));
    assert.equal(byKey.t1.severity, "high", "severity is normalised to lowercase");
    assert.equal(byKey.t1.tier, "MID");
    assert.equal(byKey.t1.pin.path, "src/cart/total.pin.test.js");
    assert.equal(byKey.t1.pin.language, "javascript");
    assert.equal(byKey.t3.tier, "STRONG");
    assert.equal(byKey.t3.needs_human_review, true, "auth is always STRONG plus human review");
    assert.equal(byKey.t4.pin.language, "python");
    assert.match(byKey.t4.pin.path, /^__pins__\/test_cc_[0-9a-f]{8}\.py$/);
    assert.deepEqual(byKey.t2.depends_on, [byKey.t1.id]);
    assert.ok(r.order.indexOf(byKey.t1.id) < r.order.indexOf(byKey.t2.id), "dependencies come first in order");
    assert.equal(pins.list().length, 4, "every ticket registered an in-memory pin");
    assert.ok(pins.list().every((p) => p.status === "PENDING"));
  });

  test("a ticket whose area is not a file in the repo is dropped with unknown_area", async () => {
    const r = await planTickets({ request: "x", repo, model: reply(GOOD_PLAN), env: ON });
    assert.deepEqual(r.dropped, [{ key: "t5", reason: "unknown_area", paths: ["src/payments/charge.js"] }]);
    assert.equal(r.tickets.some((t) => t.key === "t5"), false);
  });

  test("a dependency cycle rejects the whole plan", async () => {
    const plan = { tickets: [
      { key: "a", title: "A", suspected_area: ["src/cart/total.js"], repro: "r", after: ["b"] },
      { key: "b", title: "B", suspected_area: ["src/cart/discount.js"], repro: "r", after: ["a"] },
    ] };
    const r = await planTickets({ request: "x", repo, model: reply(plan), env: ON });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "cycle");
    const self = await planTickets({ request: "x", repo, model: reply({ tickets: [{ key: "a", title: "A", suspected_area: ["src/cart/total.js"], repro: "r", after: ["a"] }] }), env: ON });
    assert.equal(self.reason, "cycle");
  });

  test("a dependency on a dropped ticket stays visible as unresolved_after", async () => {
    const plan = { tickets: [{ key: "a", title: "A", suspected_area: ["src/cart/total.js"], repro: "r", after: ["ghost"] }] };
    const r = await planTickets({ request: "x", repo, model: reply(plan), env: ON });
    assert.equal(r.ok, true);
    assert.deepEqual(r.tickets[0].unresolved_after, ["ghost"]);
    assert.deepEqual(r.tickets[0].depends_on, []);
  });

  test("garbage, empty and throwing model replies are honest refusals", async () => {
    assert.equal((await planTickets({ request: "x", repo, model: async () => "no json here", env: ON })).reason, "unparseable_plan");
    assert.equal((await planTickets({ request: "x", repo, model: reply({ tickets: [] }), env: ON })).reason, "no_valid_tickets");
    const thrown = await planTickets({ request: "x", repo, model: async () => { throw new Error("down"); }, env: ON });
    assert.equal(thrown.reason, "model_error");
    assert.equal((await planTickets({ request: "x", repo, env: ON })).reason, "no_model");
    assert.equal((await planTickets({ request: "", repo, model: reply(GOOD_PLAN), env: ON })).reason, "missing_request");
  });

  test("ticket ids are deterministic for the same request and repo", async () => {
    const a = await planTickets({ request: "Fix the cart", repo, model: reply(GOOD_PLAN), env: ON });
    const b = await planTickets({ request: "Fix the cart", repo, model: reply(GOOD_PLAN), env: ON });
    assert.deepEqual(a.tickets.map((t) => t.id), b.tickets.map((t) => t.id));
  });
});

describe("assignTier", () => {
  test("deterministic features pick the tier, never the model", () => {
    assert.equal(assignTier({ files: ["src/a.js"], tags: [], repro: "r", patternHeld: 3 }).tier, "CHEAP");
    assert.equal(assignTier({ files: ["src/a.js"], tags: [], repro: "r", patternHeld: 2 }).tier, "MID");
    assert.equal(assignTier({ files: ["src/a.js", "lib/b.js"], tags: [], repro: "r" }).tier, "STRONG");
    assert.equal(assignTier({ files: ["src/a.js"], tags: ["security"], repro: "r", patternHeld: 9 }).tier, "STRONG");
    assert.equal(assignTier({ files: ["src/a.js"], tags: [], repro: "" }).tier, "STRONG");
  });
  test("parseTicketPlan only accepts a tickets array", () => {
    assert.equal(parseTicketPlan('{"steps":[]}'), null);
    assert.equal(parseTicketPlan(null), null);
    assert.deepEqual(parseTicketPlan('noise {"tickets":[{"key":"a"}, 3]} noise'), [{ key: "a" }]);
  });
});

describe("in-memory pin store", () => {
  const legs = (pf, ff) => ({
    pristine: { ran: true, total: 2, passed: 2 - pf, failed: pf },
    fixed: { ran: true, total: 2, passed: 2 - ff, failed: ff },
  });

  test("accepts only DEVICE_EXECUTED results; a server EXECUTED label is refused", () => {
    const pins = createMemoryPinStore();
    pins.register({ ticketId: "CC-1", language: "javascript", status: "PENDING" });
    assert.equal(pins.recordDeviceResult("CC-1", { holds: true, execution: "EXECUTED", ...legs(2, 0) }).reason, "not_device_executed");
    assert.equal(pins.recordDeviceResult("CC-1", { holds: true, ...legs(2, 0) }).reason, "not_device_executed");
    assert.equal(pins.get("CC-1").status, "PENDING");
    assert.deepEqual(pins.recordDeviceResult("CC-1", { holds: true, execution: "DEVICE_EXECUTED", ...legs(2, 0) }), { ok: true, status: "HELD_ON_DEVICE" });
  });

  test("a 'holds' claim without a failing pristine leg and a passing fix leg is refused", () => {
    const pins = createMemoryPinStore();
    pins.register({ ticketId: "CC-2", language: "python", status: "PENDING" });
    assert.equal(pins.recordDeviceResult("CC-2", { holds: true, execution: "DEVICE_EXECUTED", ...legs(0, 0) }).reason, "holds_without_both_legs");
    assert.equal(pins.recordDeviceResult("CC-2", { holds: true, execution: "DEVICE_EXECUTED", ...legs(2, 1) }).reason, "holds_without_both_legs");
    assert.deepEqual(pins.recordDeviceResult("CC-2", { holds: false, reason: "pin_not_failing", execution: "DEVICE_EXECUTED", ...legs(0, 0) }), { ok: true, status: "FAILED_ON_DEVICE" });
  });

  test("pins in languages the device runner cannot run are NOT_ON_DEVICE", async () => {
    const goRepo = { id: "go", files: [{ path: "main.go" }] };
    const pins = createMemoryPinStore();
    const r = await planTickets({ request: "x", repo: goRepo, model: reply({ tickets: [{ key: "a", title: "A", suspected_area: ["main.go"], repro: "r" }] }), env: ON, pins });
    assert.equal(r.tickets[0].pin.status, "NOT_ON_DEVICE");
    assert.equal(pins.recordDeviceResult(r.tickets[0].id, { holds: true, execution: "DEVICE_EXECUTED", ...legs(2, 0) }).reason, "not_on_device");
  });
});

describe("wired only behind the PLANNER flag", () => {
  // The planner was first unwired; since 6a0ef5a2e the Concord Code routes
  // use it for POST /api/concord-code/requests/:id/plan, gated per user by
  // codeFlagFor("PLANNER"). Pin that this route is the ONLY importer and that
  // the flag check comes before the planner call.
  test("only routes/concord-code.js imports the planner", () => {
    const serverDir = path.join(here, "..");
    const hits = [];
    const scan = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (["node_modules", "tests", "data", ".git"].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) scan(p);
        else if (/\.(m?js)$/.test(e.name) && !p.endsWith(path.join("concord-code", "planner.js"))) {
          if (fs.readFileSync(p, "utf8").includes("concord-code/planner")) hits.push(path.relative(serverDir, p));
        }
      }
    };
    scan(serverDir);
    assert.deepEqual(hits, [path.join("routes", "concord-code.js")]);
  });

  test("the plan route checks the PLANNER flag before calling the planner", () => {
    const src = fs.readFileSync(path.join(here, "..", "routes", "concord-code.js"), "utf8");
    const route = src.indexOf('app.post("/api/concord-code/requests/:id/plan"');
    assert.ok(route > 0, "plan route present");
    const gate = src.indexOf('if (!codeFlagFor("PLANNER", userId, env)) return', route);
    const call = src.indexOf("planTickets(", route);
    assert.ok(gate > route && call > gate, "flag gate precedes planTickets()");
    assert.equal(src.split("planTickets(").length - 1, 1, "planTickets is called in one place only");
  });
});
