// Landscaping F7 pin — the proposal percentage line is a
// markup on cost-plus and must be labelled Markup, not
// Margin.
//
// Failure shape (R2 draw-2 filing): subtotal $500 + overhead
// 15% ($75) = $575; the 20% line printed $115 as "Margin".
// A true 20% gross margin on $575 cost would be $143.75;
// $115 is a 20% markup. The arithmetic reconciles; the
// label was the defect.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLandscapingActions from "../domains/landscaping.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  ACTIONS.set(`${domain}.${name}`, fn);
}
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`landscaping.${name}`);
  if (!fn) throw new Error(`landscaping.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

before(() => {
  registerLandscapingActions(register);
});

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

describe("landscaping — proposal markup label", () => {
  it("labels the 20% cost-plus line Markup with the markup amount", () => {
    const r = call("proposal-build", ctxA, {
      client: "Jane Doe",
      project: "Front yard refresh",
      lineItems: [{ description: "Sod installation", quantity: 1, unitCost: 500 }],
      overheadPct: 15,
      marginPct: 20,
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.margin, 115);
    assert.match(r.result.proposalMarkdown, /\| Markup \(20%\) \| \$115\.00 \|/);
    assert.doesNotMatch(r.result.proposalMarkdown, /Margin/);
  });
});
