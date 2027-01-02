/**
 * The daily money check: reconcile once a day, and tell the founder when coins
 * are not fully backed or a payout is stuck.
 *
 * Run: node --test server/tests/economy/daily-money-check.test.js
 */
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";

import { runMigrations } from "../../migrate.js";
import { executePurchase } from "../../economy/transfer.js";
import { mintCoins } from "../../economy/coin-service.js";
import { createPurchase, getPurchase } from "../../economy/purchases.js";
import { ensureOperatorSalesSchema } from "../../economy/operator-sales.js";
import {
  runDailyMoneyCheck, dailyMoneyCheckDue, reserveCoverage, stuckPayouts,
  STUCK_CASH_OUT_MS, STUCK_TRANSFER_MS, UNSENT_SHARE_MS,
} from "../../economy/daily-money-check.js";

const HOUR = 3_600_000;
const NOW = Date.now();
let blank, db, savedLive;

/** Coins sold and backed dollar for dollar. */
function backed(userId, amount) {
  process.env.CONCORD_MONEY_LIVE = "1";
  const bought = executePurchase(db, { userId, amount, metadata: {}, refId: `buy:${userId}` });
  const minted = mintCoins(db, { amount, userId, refId: `mint:${userId}` });
  delete process.env.CONCORD_MONEY_LIVE;
  assert.equal(bought.ok, true, JSON.stringify(bought));
  assert.equal(minted.ok, true, JSON.stringify(minted));
}
function move(from, to, amount) {
  db.prepare(`INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json)
    VALUES (?, 'ROYALTY_PAYOUT', ?, ?, ?, 0, ?, 'complete', '{}')`).run(`tx_${from}_${to}_${amount}`, from, to, amount, amount);
}
function cashOut(id, status, age) {
  db.prepare("INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status, created_at) VALUES (?, 'u', 20, 0, 20, ?, ?)")
    .run(id, status, new Date(NOW - age).toISOString().replace("T", " ").replace("Z", ""));
}
/** A $500 sale whose operator is due half, and the payments made so far. */
function sale(id, age, moves = [], changes = {}) {
  ensureOperatorSalesSchema(db);
  const at = Math.floor((NOW - age) / 1000);
  const row = { charge_id: id, business_id: "b", operator_id: "op", currency: "usd", amount_cents: 50_000, share_bps: 5000, created_at: at, updated_at: at, ...changes };
  const known = db.prepare("PRAGMA table_info(ops_sales)").all();
  for (const c of known) if (c.notnull && c.dflt_value === null && !(c.name in row)) row[c.name] = "x";
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO ops_sales (${cols}) VALUES (${cols.map((c) => `@${c}`)})`).run(row);
  moves.forEach((m, i) => db.prepare(`INSERT INTO ops_sale_moves (move_id, charge_id, seq, kind, cents, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(`${id}_${i}`, id, i + 1, m.kind || "transfer", m.cents, m.status, at, at));
}
const emptyStripe = {
  events: { list: async () => ({ data: [], has_more: false }) },
  balanceTransactions: { list: async () => ({ data: [], has_more: false }) },
};
const inbox = (ok = true) => {
  const got = [];
  return { got, stripeClient: emptyStripe, alertFounder: async (t) => { got.push(t); return ok; } };
};
const runs = () => db.prepare("SELECT COUNT(*) AS n FROM treasury_reconciliation_log").get().n;

before(async () => {
  const d = new Database(":memory:"); d.pragma("foreign_keys = OFF");
  await runMigrations(d);
  blank = d.serialize(); d.close();
});
beforeEach(() => {
  savedLive = process.env.CONCORD_MONEY_LIVE; delete process.env.CONCORD_MONEY_LIVE;
  db = new Database(blank); db.pragma("foreign_keys = OFF");
});
afterEach(() => {
  if (savedLive === undefined) delete process.env.CONCORD_MONEY_LIVE; else process.env.CONCORD_MONEY_LIVE = savedLive;
  db.close();
});

describe("reserve coverage", () => {
  it("is full with no coins, and with coins backed one for one", async () => {
    assert.deepEqual(reserveCoverage(db), { heldCents: 0, owedCents: 0, covered: true, ratio: 1 });
    backed("ann", 100);
    assert.deepEqual(reserveCoverage(db), { heldCents: 10_000, owedCents: 10_000, covered: true, ratio: 1 });
    assert.equal((await runDailyMoneyCheck(db, { stripeClient: emptyStripe })).alert, null);
  });
  it("drops under 100% when one cent is not backed", async () => {
    backed("ann", 100); move(null, "bob", 0.01);
    const c = reserveCoverage(db);
    assert.equal(c.covered, false); assert.ok(c.ratio < 1);
    // Rounded down, so it never reads 100%.
    assert.match((await runDailyMoneyCheck(db, { stripeClient: emptyStripe })).alert,
      /only 99\.9% backed: \$100\.00 held for \$100\.01 owed/);
  });
  it("one account below zero can't hide what another is owed", () => {
    move("ann", "bob", 50);
    assert.deepEqual(reserveCoverage(db), { heldCents: 0, owedCents: 5_000, covered: false, ratio: 0 });
  });
});

describe("stuck payouts", () => {
  it("a cash-out counts once it is 2 days old and not finished", () => {
    for (const s of ["pending", "approved", "processing", "complete", "rejected", "cancelled"]) cashOut(`old_${s}`, s, STUCK_CASH_OUT_MS + HOUR);
    cashOut("fresh", "approved", STUCK_CASH_OUT_MS - HOUR);
    assert.deepEqual(stuckPayouts(db, NOW).cashOuts.map((w) => w.id).sort(), ["old_approved", "old_pending", "old_processing"]);
  });
  it("an operator payment counts when Stripe never confirmed it, or the share was never sent", () => {
    sale("unconfirmed", STUCK_TRANSFER_MS + HOUR, [{ cents: 25_000, status: "pending" }]);
    sale("never_sent", UNSENT_SHARE_MS + HOUR);
    sale("part_sent", UNSENT_SHARE_MS + HOUR, [{ cents: 24_999, status: "done" }]);
    // None of these is stuck.
    sale("just_sent", HOUR, [{ cents: 25_000, status: "pending" }]);
    sale("on_hold", UNSENT_SHARE_MS - HOUR);
    sale("paid", UNSENT_SHARE_MS + HOUR, [{ cents: 25_000, status: "done" }]);
    sale("refunded", UNSENT_SHARE_MS + HOUR, [{ cents: 25_000, status: "done" }, { kind: "reversal", cents: 25_000, status: "done" }], { refunded_cents: 50_000 });
    assert.deepEqual(stuckPayouts(db, NOW).operatorSales.map((s) => s.charge_id).sort(), ["never_sent", "part_sent", "unconfirmed"]);
  });
  it("a server that never made an operator sale is fine", () => {
    db.exec("DROP TABLE IF EXISTS ops_sale_moves; DROP TABLE IF EXISTS ops_sales");
    assert.deepEqual(stuckPayouts(db, NOW), { cashOuts: [], operatorSales: [] });
  });
});

describe("the daily run", () => {
  it("runs all three reconciliations, and never marks a purchase while money is off", async () => {
    backed("ann", 100);
    const id = "pur_left";
    createPurchase(db, { purchaseId: id, buyerId: "ann", sellerId: "bob", listingId: "l1", amount: 5 });
    db.prepare("UPDATE purchases SET updated_at = datetime('now', '-2 hours')").run();
    const r = await runDailyMoneyCheck(db, { stripeClient: emptyStripe });
    assert.equal(r.report.purchases.actions, 1); assert.ok(r.report.treasury.id); assert.equal(r.report.stripe.openDiffs, 0);
    assert.equal(getPurchase(db, id).status, "CREATED");
    process.env.CONCORD_MONEY_LIVE = "1";
    await runDailyMoneyCheck(db, { stripeClient: emptyStripe });
    assert.equal(getPurchase(db, id).status, "FAILED");
  });
  it("asked every hour for three days, it checks three times and stays quiet when all is well", async () => {
    backed("ann", 100);
    const mail = inbox();
    for (let h = 0; h < 72; h += 1) assert.equal((await dailyMoneyCheckDue(db, { now: NOW + h * HOUR, ...mail })).ok, true);
    assert.equal(runs(), 3); assert.deepEqual(mail.got, []);
  });
  it("a restart doesn't run it again: the day is kept in the database", async () => {
    await dailyMoneyCheckDue(db, { now: NOW, stripeClient: emptyStripe });
    const copy = new Database(db.serialize());
    assert.equal((await dailyMoneyCheckDue(copy, { now: NOW + HOUR, stripeClient: emptyStripe })).ran, false);
    copy.close();
  });
  it("tells the founder once a day while something is wrong", async () => {
    cashOut("w1", "approved", STUCK_CASH_OUT_MS + HOUR); move(null, "bob", 10);
    const mail = inbox();
    for (let h = 0; h < 48; h += 1) await dailyMoneyCheckDue(db, { now: NOW + h * HOUR, ...mail });
    assert.equal(mail.got.length, 2);
    assert.match(mail.got[0], /0\.0% backed: \$0\.00 held for \$10\.00 owed/);
    assert.match(mail.got[0], /1 cash-out waiting more than 2 days/);
    // No account names or ids leave the server.
    assert.doesNotMatch(mail.got[0], /bob|w1/);
  });
  it("an alert that doesn't arrive is sent again each hour, then stops", async () => {
    move(null, "bob", 10);
    const down = inbox(false); const up = inbox();
    for (let h = 0; h < 3; h += 1) assert.equal((await dailyMoneyCheckDue(db, { now: NOW + h * HOUR, ...down })).undelivered, true);
    const boom = async () => { throw new Error("network"); };
    assert.equal((await dailyMoneyCheckDue(db, {
      now: NOW + 3 * HOUR, stripeClient: emptyStripe, alertFounder: boom,
    })).ok, false);
    assert.equal((await dailyMoneyCheckDue(db, {
      now: NOW + 4 * HOUR, stripeClient: emptyStripe,
    })).undelivered, true);
    assert.equal((await dailyMoneyCheckDue(db, { now: NOW + 5 * HOUR, ...up })).alerted, true);
    assert.equal((await dailyMoneyCheckDue(db, { now: NOW + 6 * HOUR, ...up })).alerted, false);
    assert.equal(up.got.length, 1); assert.equal(runs(), 1);
  });
  it("a check that can't run is itself an alert, and the others still run", async () => {
    db.exec("DROP TABLE economy_withdrawals");
    const r = await runDailyMoneyCheck(db, { stripeClient: emptyStripe });
    assert.match(r.alert, /The payout check could not run/);
    assert.equal(r.report.coverage.covered, true);
  });
  it("never throws, even with no database", async () => {
    assert.equal((await dailyMoneyCheckDue(null)).ok, false);
    const closed = new Database(":memory:"); closed.close();
    assert.equal((await dailyMoneyCheckDue(closed)).ok, false);
  });
});

it("the server registers it once, on the hourly beat, with the founder's private alert", () => {
  const src = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");
  const at = src.indexOf('registerHeartbeat("daily-money-check"');
  assert.ok(at > 0); assert.equal(src.indexOf('registerHeartbeat("daily-money-check"', at + 1), -1);
  const block = src.slice(at, at + 260);
  assert.match(block, /frequency: 240,/); assert.match(block, /scope: "global"/); assert.match(block, /alertFounder: opsDeps\.alertFounder/);
  // opsDeps is a const: the job must be registered after it exists.
  assert.ok(src.indexOf("const opsDeps = {") < at);
});
