import test from "node:test";
import assert from "node:assert/strict";
import registerDebugActions from "../domains/debug.js";
import { lensInputSpec } from "../lib/lens-input-schemas.js";

function harness() {
  const handlers = new Map();
  registerDebugActions((domain, action, fn) => handlers.set(action, fn));
  globalThis._concordSTATE = {
    debugLens: {
      alertRules: new Map([["u1", [{ id: "alert_1", name: "Errors high", kind: "metric", metric: "errors", op: ">", threshold: 10, severity: "warning", enabled: true }]]]),
    },
  };
  return handlers;
}
const ctx = { userId: "u1" };
const rule = () => globalThis._concordSTATE.debugLens.alertRules.get("u1")[0];

test("schema: alert-update now carries the same threshold rule as alert-create", () => {
  const upd = lensInputSpec("debug", "alert-update");
  const cre = lensInputSpec("debug", "alert-create");
  assert.ok(upd, "alert-update has an input spec");
  assert.deepEqual(upd.paramSchema.threshold, cre.paramSchema.threshold);
  assert.equal(upd.paramSchema.threshold.min, 0);
});

test("edit to threshold -5 is refused and the rule is unchanged (Review 3's P3 repro)", () => {
  const h = harness();
  const r = h.get("alert-update")(ctx, null, { id: "alert_1", threshold: -5 });
  assert.equal(r.ok, false);
  assert.equal(r.error, "invalid_input");
  assert.equal(rule().threshold, 10);
});

test("edit to a valid threshold saves; a name-only edit leaves the threshold alone", () => {
  const h = harness();
  const r1 = h.get("alert-update")(ctx, null, { id: "alert_1", threshold: 42 });
  assert.equal(r1.ok, true);
  assert.equal(rule().threshold, 42);
  const r2 = h.get("alert-update")(ctx, null, { id: "alert_1", name: "Errors renamed" });
  assert.equal(r2.ok, true);
  assert.equal(rule().threshold, 42);
  assert.equal(rule().name, "Errors renamed");
});

test("a non-numeric threshold is refused, not silently ignored", () => {
  const h = harness();
  const r = h.get("alert-update")(ctx, null, { id: "alert_1", threshold: "abc" });
  assert.equal(r.ok, false);
  assert.equal(rule().threshold, 10);
});
