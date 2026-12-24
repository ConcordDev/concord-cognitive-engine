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

describe("insurance.claim-update payout is recorded, never predicted (Policy Folder)", () => {
  it("marking a $2,000 claim paid on a $500-deductible policy invents no $1,500 payout", () => {
    const policy = call("policy-add", ctx, { carrier: "Geico", policyNumber: "ABC123", kind: "auto", annualPremium: 1800, deductible: 500 });
    assert.equal(policy.ok, true);
    const filed = call("claim-file", ctx, { carrier: "Geico", description: "Rear-ended in parking lot", claimAmount: 2000, kind: "collision", policyId: policy.result.policy.id });
    assert.equal(filed.ok, true);
    const paid = call("claim-update", ctx, { id: filed.result.claim.id, status: "paid" });
    assert.equal(paid.ok, true);
    assert.equal(paid.result.claim.status, "paid");
    // claimAmount − deductible is a prediction, not a payment record.
    assert.equal(paid.result.claim.payoutAmount, null);
    const recorded = call("claim-update", ctx, { id: filed.result.claim.id, payoutAmount: 1500 });
    assert.equal(recorded.result.claim.payoutAmount, 1500);
  });

  it("a claim below the deductible records no payout either", () => {
    const policy = call("policy-add", ctx, { carrier: "Geico", policyNumber: "ABC124", kind: "auto", annualPremium: 1800, deductible: 500 });
    const filed = call("claim-file", ctx, { carrier: "Geico", description: "Cracked mirror", claimAmount: 300, kind: "collision", policyId: policy.result.policy.id });
    const paid = call("claim-update", ctx, { id: filed.result.claim.id, status: "paid" });
    assert.equal(paid.result.claim.payoutAmount, null);
  });

  it("a claim with no linked policy also invents no payout", () => {
    const filed = call("claim-file", ctx, { carrier: "Geico", description: "No policy linked", claimAmount: 2000, kind: "collision" });
    const paid = call("claim-update", ctx, { id: filed.result.claim.id, status: "paid" });
    assert.equal(paid.result.claim.payoutAmount, null);
  });
});
