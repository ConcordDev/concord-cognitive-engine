// FIX-accounting-012: the Dashboard's cash figure was whole-dollar
// rounded server-side — a $12.34 expense moved cash $35.00 → $23.00
// on screen while the ledger's true balance was $22.66. The KPI
// display was already cents-accurate; the dashboard-summary (and
// runway-forecast) macros rounded the VALUES. These pins post the
// walk's exact probe through the real macros and assert the cents
// survive.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAccountingActions from "../domains/accounting.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`accounting.${name}`);
  if (!fn) throw new Error(`accounting.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerAccountingActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled"); };
});

const ctx = { actor: { userId: "user_walk" }, userId: "user_walk" };

function seedWalkLedger() {
  const coa = call("coa-list", ctx).result.accounts;
  const byCode = (code) => coa.find((a) => a.code === code).id;
  const cash = byCode("1000");
  const revenue = coa.find((a) => a.category === "revenue").id;
  const expense = byCode("6000");
  const today = new Date().toISOString().slice(0, 10);
  const r1 = call("je-post", ctx, {
    date: today, memo: "opening cash",
    lines: [{ accountId: cash, debit: 35 }, { accountId: revenue, credit: 35 }],
  });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const r2 = call("je-post", ctx, {
    date: today, memo: "walk probe accounting-012",
    lines: [{ accountId: expense, debit: 12.34 }, { accountId: cash, credit: 12.34 }],
  });
  assert.equal(r2.ok, true, JSON.stringify(r2));
}

describe("FIX-accounting-012: dashboard money is cents-accurate", () => {
  it("dashboard-summary keeps the cents: cash 22.66, expense 12.34, net 22.66", () => {
    seedWalkLedger();
    const r = call("dashboard-summary", ctx);
    assert.equal(r.ok, true);
    assert.equal(r.result.cashOnHand, 22.66);
    assert.equal(r.result.ytdExpense, 12.34);
    assert.equal(r.result.ytdRevenue, 35);
    assert.equal(r.result.ytdNetIncome, 22.66);
  });

  it("runway-forecast balances keep the cents too", () => {
    seedWalkLedger();
    const r = call("runway-forecast", ctx, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.cashOnHand, 22.66);
    assert.equal(r.result.liquidity, 22.66);
  });
});
