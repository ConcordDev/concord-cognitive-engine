// Pins for the Pair 3 government repairs (Review 5 filings):
//  GV-F1 — budget-breakdown never supplied the yoyChangePct the
//    Spending panel renders, so the panel's .toFixed threw on every
//    real open. The macro now computes a REAL prior-year delta per
//    budget function (same USAspending endpoint, prior FY), or null
//    when no honest delta exists.
//  GV-F2 — mapCongressMember read terms.item[0] (the FIRST term a
//    member ever served), so senators who began in the House were
//    labelled "U.S. House". The office now comes from the current
//    term (greatest startYear).
//
// Run: node --test --import=./tests/preload/no-egress.mjs tests/government-gv-f1-f2.test.js

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerGovernmentActions from "../domains/government.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`government.${name}`);
  assert.ok(fn, `government.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerGovernmentActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled"); };
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

describe("GV-F1 — budget-breakdown supplies a real yoyChangePct or null", () => {
  it("computes the delta from the prior fiscal year; new functions get null", async () => {
    globalThis.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      const fy = body.filters.fy;
      const results = fy === "2028"
        ? [
            { name: "Social Security", amount: 100e9 },
            { name: "National Defense", amount: 50e9 },
            { name: "New Function", amount: 10e9 },
          ]
        : fy === "2027"
          ? [
              { name: "Social Security", amount: 80e9 },
              { name: "National Defense", amount: 50e9 },
            ]
          : [];
      return { ok: true, json: async () => ({ results }) };
    };
    const r = await call("budget-breakdown", ctxA, { scope: "federal", year: 2028 });
    assert.equal(r.ok, true);
    const byName = new Map(r.result.categories.map((c) => [c.name, c]));
    assert.ok(Math.abs(byName.get("Social Security").yoyChangePct - 25) < 1e-9);
    assert.equal(byName.get("National Defense").yoyChangePct, 0);
    assert.equal(byName.get("New Function").yoyChangePct, null);
  });

  it("a failed prior-year fetch degrades to null, never a fabricated delta", async () => {
    globalThis.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.filters.fy === "2028") throw new Error("prior year down");
      return { ok: true, json: async () => ({ results: [{ name: "Social Security", amount: 100e9 }] }) };
    };
    const r = await call("budget-breakdown", ctxA, { scope: "federal", year: 2029 });
    assert.equal(r.ok, true);
    assert.equal(r.result.categories[0].yoyChangePct, null);
  });
});

describe("GV-F2 — the office comes from the member's CURRENT term", () => {
  it("a senator who began in the House is labelled U.S. Senate", async () => {
    process.env.CONGRESS_GOV_API_KEY = "test-key";
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        members: [
          {
            bioguideId: "X000001", name: "Former Rep, Now Senator", partyName: "Democratic",
            state: "New York", district: null,
            terms: { item: [
              { chamber: "House of Representatives", startYear: 2011, endYear: 2018 },
              { chamber: "Senate", startYear: 2019, endYear: 2025 },
            ] },
          },
          {
            bioguideId: "X000002", name: "Career Rep", partyName: "Republican",
            state: "New York", district: 18,
            terms: { item: [{ chamber: "House of Representatives", startYear: 2021, endYear: 2025 }] },
          },
        ],
        pagination: { count: 2 },
      }),
    });
    const r = await call("representatives-find", ctxA, { state: "NY" });
    assert.equal(r.ok, true);
    const byId = new Map(r.result.representatives.map((m) => [m.bioguideId, m]));
    assert.equal(byId.get("X000001").office, "U.S. Senate");
    assert.equal(byId.get("X000001").termStart, "2019");
    assert.equal(byId.get("X000002").office, "U.S. House");
    delete process.env.CONGRESS_GOV_API_KEY;
  });
});
