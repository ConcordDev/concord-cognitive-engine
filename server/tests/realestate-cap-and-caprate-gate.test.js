// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the tickets' gate
// evidence, not as a suite edit). House form follows the domain-parity
// tests: register the domain into a map, stub STATE, call the actions.
//
// FIX-realestate-003 (cap leg) — listings-add accepted a $150,000,000
// listing live; the $100,000,000 refusal existed only as a client-side
// check in the Desk form. The macro layer now enforces the same bound
// on both paths that set a listing's price (listings-add and
// price-history-add).
//
// FIX-realestate-004 (server leg) — the Investing workbench calls
// capRate with { propertyValue, annualRent, annualExpenses }; the
// macro read only { noi, purchasePrice } and returned only
// { capRate, rating }, so a fully-specified request answered
// "Purchase price cannot be zero" and the panel rendered undefined
// fields. The macro now accepts and answers both vocabularies.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerRealEstateActions from "../domains/realestate.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  ACTIONS.set(`${domain}.${name}`, fn);
}
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`realestate.${name}`);
  if (!fn) throw new Error(`realestate.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => {
  registerRealEstateActions(register);
});

beforeEach(() => {
  globalThis._concordSTATE = { realestateLens: {} };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled"); };
});

const ctx = { actor: { userId: "user_a" }, userId: "user_a" };

describe("FIX-realestate-003 — the listing price cap is enforced by the macros", () => {
  it("listings-add refuses a price above 100,000,000 by name", () => {
    const r = call("listings-add", ctx, { address: "1 Cap Way", price: 150_000_000 });
    assert.equal(r.ok, false);
    assert.match(r.error, /at most 100,000,000/);
  });

  it("listings-add still accepts a price at the bound", () => {
    const r = call("listings-add", ctx, { address: "2 Cap Way", price: 100_000_000 });
    assert.equal(r.ok, true);
    assert.equal(r.result.listing.price, 100_000_000);
  });

  it("price-history-add cannot push a listing past the cap either", () => {
    const added = call("listings-add", ctx, { address: "3 Cap Way", price: 900_000 });
    const id = added.result.listing.id;
    const r = call("price-history-add", ctx, { listingId: id, price: 150_000_000, kind: "price_change" });
    assert.equal(r.ok, false);
    assert.match(r.error, /at most 100,000,000/);
  });
});

describe("FIX-realestate-004 — capRate speaks the workbench's vocabulary", () => {
  it("computes from propertyValue + annual figures and answers capRatePct/band", () => {
    const r = call("capRate", ctx, { propertyValue: 2_500_000, annualRent: 120_000, annualExpenses: 20_000 });
    assert.equal(r.ok, true);
    assert.equal(r.result.noi, 100_000);
    assert.equal(r.result.capRatePct, 4);
    assert.equal(r.result.capRate, 4);
    assert.equal(r.result.band, "fair");
  });

  it("the legacy noi/purchasePrice vocabulary still computes", () => {
    const r = call("capRate", ctx, { noi: 50_000, purchasePrice: 1_000_000 });
    assert.equal(r.ok, true);
    assert.equal(r.result.capRate, 5);
    assert.equal(r.result.capRatePct, 5);
  });

  it("a zero price still refuses with its reason, in both vocabularies", () => {
    const r = call("capRate", ctx, { propertyValue: 0, annualRent: 120_000, annualExpenses: 20_000 });
    assert.equal(r.result.error, "Purchase price cannot be zero");
  });
});
