import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInsuranceActions from "../domains/insurance.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`insurance.${name}`);
  assert.ok(fn, `insurance.${name} not registered`);
  return fn(ctx, params);
}

before(() => { registerInsuranceActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctx = { actor: { userId: "user_a" }, userId: "user_a" };

function intakeFnol() {
  return call("fnol-intake", ctx, {
    description: "Tree fell on the garage roof",
    lossType: "property",
    estimatedLoss: 12000,
    lossDate: "2026-12-01",
  });
}

describe("insurance.fnol-delete cascade (FIX-insurance-004)", () => {
  it("deleting an FNOL also deletes the claim the intake filed", () => {
    const created = intakeFnol();
    assert.equal(created.ok, true);
    const fnol = created.result.fnol;
    assert.ok(fnol.claimId);
    assert.equal(call("fnol-list", ctx, {}).result.count, 1);
    assert.equal(call("claim-list", ctx, {}).result.claims.length, 1);
    const deleted = call("fnol-delete", ctx, { id: fnol.id });
    assert.equal(deleted.ok, true);
    assert.equal(deleted.result.deletedClaim, fnol.claimId);
    assert.equal(call("fnol-list", ctx, {}).result.count, 0);
    assert.equal(call("claim-list", ctx, {}).result.claims.length, 0);
  });

  it("deleting a claim also deletes the FNOL it came from (mirror leg)", () => {
    const created = intakeFnol();
    const fnol = created.result.fnol;
    const deleted = call("claim-delete", ctx, { id: fnol.claimId });
    assert.equal(deleted.ok, true);
    assert.equal(deleted.result.deletedFnol, fnol.id);
    assert.equal(call("claim-list", ctx, {}).result.claims.length, 0);
    assert.equal(call("fnol-list", ctx, {}).result.count, 0);
  });

  it("deleting a directly filed claim leaves the FNOL list untouched (no link)", () => {
    const filed = call("claim-file", ctx, { carrier: "Geico", description: "Direct claim", claimAmount: 500, kind: "collision" });
    const deleted = call("claim-delete", ctx, { id: filed.result.claim.id });
    assert.equal(deleted.ok, true);
    // No link, no cascade: deletedFnol is null (absent on the old shape).
    assert.ok(deleted.result.deletedFnol == null);
    assert.equal(call("claim-list", ctx, {}).result.claims.length, 0);
  });

  it("deleting an unknown FNOL still errors", () => {
    assert.equal(call("fnol-delete", ctx, { id: "fnol-nope" }).ok, false);
  });
});
