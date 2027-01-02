// tests/economy/marketplace-purchase-no-payment.test.js
// Phase 1 slice 2: marketplace.purchase macro must never grant a paid
// listing without verified settlement (paid content is never free).
// Price-0 still clones. Paid delegates to purchaseWithRoyalties, which
// money-gates, balance-checks and settles before granting the clone.
import { setLedgerBalance } from "../lib/ledger-fund.js";
import { describe, it, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "../depth/_harness.js";
import { getBalance } from "../../economy/balances.js";

describe("marketplace.purchase no-payment path (slice 2)", () => {
  let runMacro, STATE, ctx;
  before(async () => { ({ runMacro, STATE, ctx } = await macroRuntime("mkt-purchase-slice2")); });
  afterEach(() => {
    delete process.env.CONCORD_MONEY_LIVE;
    delete process.env.CONCORD_MARKETPLACE_LIVE;
  });

  function seed(id, price, sellerId) {
    STATE.dtus.set(id, {
      id, title: id, domain: "test", ownerId: sellerId,
      meta: { createdBy: sellerId }, human: { summary: id }, lineage: { parents: [] },
      marketplace: { listed: true, price, seller: sellerId, purchases: 0 },
    });
  }
  const clonesOf = (id) => [...STATE.dtus.values()].filter((d) => d.meta?.purchasedFrom === id);

  it("paid listing, money OFF: refused, no clone granted", async () => {
    seed("slice2-paid-off", 50, "slice2-seller-a");
    const r = await runMacro("marketplace", "purchase", { dtuId: "slice2-paid-off" }, ctx);
    assert.equal(r.ok, false);
    assert.equal(r.error, "money_off");
    assert.equal(clonesOf("slice2-paid-off").length, 0);
  });

  it("paid listing, money ON, insufficient balance: refused, no clone", async () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    seed("slice2-paid-broke", 999999, "slice2-seller-b");
    const r = await runMacro("marketplace", "purchase", { dtuId: "slice2-paid-broke" }, ctx);
    assert.equal(r.ok, false);
    assert.equal(r.error, "insufficient_balance");
    assert.equal(clonesOf("slice2-paid-broke").length, 0);
  });

  it("paid listing, money ON, funded: settles (buyer debited) then grants", async () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    seed("slice2-paid-ok", 40, "slice2-seller-c");
    setLedgerBalance(STATE.db, ctx.actor.userId, 500);
    const beforeBal = getBalance(STATE.db, ctx.actor.userId).balance;
    const r = await runMacro("marketplace", "purchase", { dtuId: "slice2-paid-ok" }, ctx);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.purchasedDtuId);
    assert.equal(Math.round((beforeBal - getBalance(STATE.db, ctx.actor.userId).balance) * 100) / 100, 40);
    assert.equal(clonesOf("slice2-paid-ok").length, 1);
  });

  it("price-0 listing, money OFF: still grants clone", async () => {
    seed("slice2-free", 0, "slice2-seller-d");
    const r = await runMacro("marketplace", "purchase", { dtuId: "slice2-free" }, ctx);
    assert.equal(r.ok, true);
    assert.ok(r.purchasedDtuId);
    assert.equal(clonesOf("slice2-free").length, 1);
  });
});
