// FIX-parenting-006 pin (ESM) — growth-percentile for a child with
// no measurements is an expected empty state and must answer ok,
// not an error (the error surfaced as an HTTP 400 on every Growth
// tab visit). Pristine behaviour: { ok:false, error:"no growth
// measurements logged yet" }.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const { default: registerParentingActions } = await import("../domains/parenting.js");

function capture() {
  const actions = new Map();
  registerParentingActions((domain, name, fn) => actions.set(`${domain}:${name}`, fn));
  return actions;
}

function seed(withMeasurement) {
  const children = new Map();
  children.set("user-a", [{ id: "kid1", name: "Probe", birthDate: "2025-06-01", sex: "boy" }]);
  const growth = new Map();
  growth.set("user-a", withMeasurement
    ? [{ id: "g1", childId: "kid1", date: "2026-11-01", weightKg: 10.5, heightCm: 82, headCm: 47 }]
    : []);
  globalThis._concordSTATE = { parentingLens: { children, growth } };
}

const ctx = { userId: "user-a", actor: { userId: "user-a" } };

describe("FIX-parenting-006 growth-percentile empty state", () => {
  it("no measurements answers ok with an empty marker, not an error", () => {
    seed(false);
    const fn = capture().get("parenting:growth-percentile");
    const r = fn(ctx, null, { childId: "kid1" });
    assert.equal(r.ok, true, "an unmeasured child is not a request failure");
    assert.equal(r.result.empty, true);
  });

  it("a measured child still gets real percentiles", () => {
    seed(true);
    const fn = capture().get("parenting:growth-percentile");
    const r = fn(ctx, null, { childId: "kid1" });
    assert.equal(r.ok, true);
    assert.ok(r.result.weight && typeof r.result.weight.percentile === "number");
  });

  it("an unknown child still errors", () => {
    seed(false);
    const fn = capture().get("parenting:growth-percentile");
    const r = fn(ctx, null, { childId: "nope" });
    assert.equal(r.ok, false);
  });
});
