// server/tests/economy/coin-p0-withdraw-route.test.js
//
// P0, closed loop on the live route. server.js used
// to register its own POST /api/economy/withdraw before the economy routes,
// so it won: it checked only the total balance and never asked whether the
// coin was earned, which let bought coin be cashed out. The live route must be
// the one in economy/routes.js, and approval/payout must re-check earned coin.
//
// Run:
//   cd server && NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/economy/coin-p0-withdraw-route.test.js

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { registerServerCleanExit } from "../lib/server-clean-exit.js";

process.env.EMBEDDINGS_ENABLED = "false";
process.env.CONCORD_NO_LISTEN = process.env.CONCORD_NO_LISTEN || "true";
// This file pins the Stripe-off path. An empty key counts as "off", and
// server.js's dotenv load never overrides a variable that is already set, so
// a key in a developer's server/.env can't leak in and turn Connect checks on.
process.env.STRIPE_SECRET_KEY = "";


// Isolated DB fixture: this file boots server.js with fixed user/ref
// ids, so it must never share the default on-disk DB (reruns and
// full-suite neighbours collided on idempotent refIds/balances).
// Always own a throwaway DB+state, even if the caller pinned one.
{
  const os = await import("node:os");
  const path = await import("node:path");
  const fs = await import("node:fs");
  const stamp = `${process.pid}-${Date.now()}`;
  process.env.DB_PATH = path.join(os.tmpdir(), `concord-coin-p0-${stamp}.db`);
  process.env.STATE_PATH = path.join(os.tmpdir(), `concord-coin-p0-state-${stamp}.json`);
  const owned = [process.env.DB_PATH, `${process.env.DB_PATH}-wal`, `${process.env.DB_PATH}-shm`,
    process.env.STATE_PATH, `${process.env.STATE_PATH}.tmp`];
  process.on("exit", () => { for (const f of owned) { try { fs.rmSync(f, { force: true }); } catch { /* best-effort */ } } });
}

const mod = await import("../../server.js");
const { __TEST__ } = mod;
const { db, app } = __TEST__;
registerServerCleanExit(() => __TEST__);

const { executePurchase } = await import("../../economy/transfer.js");
const { recordTransactionBatch, generateTxId } = await import("../../economy/ledger.js");
const { processWithdrawal, requestWithdrawal } = await import("../../economy/withdrawals.js");
const { mintCoins } = await import("../../economy/coin-service.js");

// Settlement subject: mint/purchase must move here — money ON for this
// file only (economy/money-gate.js; default OFF, Phase 1 slice 5).
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_MARKETPLACE_LIVE = "1";

function withdrawRoutes() {
  const router = app._router || app.router;
  return router.stack.filter(
    (x) => x.route && x.route.path === "/api/economy/withdraw" && x.route.methods.post,
  );
}

async function callWithdraw(userId, body) {
  const layer = withdrawRoutes()[0];
  const handle = layer.route.stack[layer.route.stack.length - 1].handle;
  const res = { statusCode: 200, body: null };
  res.status = (n) => { res.statusCode = n; return res; };
  res.json = (b) => { res.body = b; return res; };
  await handle({ user: { id: userId, role: "member" }, body, headers: {}, ip: "127.0.0.1" }, res, (e) => { if (e) throw e; });
  return res;
}

/** A marketplace sale credit, settled `daysAgo` days ago — earned coin. */
function earn(userId, amount, daysAgo) {
  recordTransactionBatch(db, [{
    id: generateTxId(), type: "MARKETPLACE_PURCHASE", from: null, to: userId,
    amount, fee: 0, net: amount, status: "complete", refId: `sale:${userId}:${amount}:${daysAgo}`,
    metadata: { role: "credit" },
  }]);
  db.prepare("UPDATE economy_ledger SET created_at = datetime('now', ?) WHERE ref_id = ?")
    .run(`-${daysAgo} days`, `sale:${userId}:${amount}:${daysAgo}`);
  // Earned coin is backed by the purchase that paid it; a withdrawal burns it.
  const minted = mintCoins(db, { amount, userId, refId: `sale_backing:${userId}:${amount}:${daysAgo}` });
  assert.equal(minted.ok, true, JSON.stringify(minted));
}

/** Processing needs a payout rail (#3167); a test-mode key stands for one. */
function withPayoutRail(fn) {
  const saved = process.env.STRIPE_SECRET_KEY;
  const savedMoney = process.env.CONCORD_MONEY_LIVE;
  const savedCashout = process.env.CONCORD_CASHOUT_LIVE;
  process.env.STRIPE_SECRET_KEY = "sk_test_payoutRailConfigured123";
  process.env.CONCORD_MONEY_LIVE = "1"; // processing is money-gated; opt in
  process.env.CONCORD_CASHOUT_LIVE = "1";
  try { return fn(); } finally {
    if (saved === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = saved;
    if (savedMoney === undefined) delete process.env.CONCORD_MONEY_LIVE; else process.env.CONCORD_MONEY_LIVE = savedMoney;
    if (savedCashout === undefined) delete process.env.CONCORD_CASHOUT_LIVE; else process.env.CONCORD_CASHOUT_LIVE = savedCashout;
  }
}

describe("P0 — bought coin cannot be cashed out through the live withdraw route", () => {
  before(() => {
    executePurchase(db, { userId: "coin_buyer", amount: 100, metadata: { source: "test" }, refId: "p0_buy_1" });
    earn("coin_creator", 100, 30);
  });

  it("exactly one POST /api/economy/withdraw is registered", () => {
    assert.equal(withdrawRoutes().length, 1, "a second handler would shadow the earned-coin check");
  });

  it("a user holding only bought coin is refused with insufficient_earned_balance", async () => {
    const res = await callWithdraw("coin_buyer", { amount: 50 });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, "insufficient_earned_balance");
    const rows = db.prepare("SELECT COUNT(*) AS n FROM economy_withdrawals WHERE user_id = 'coin_buyer'").get();
    assert.equal(rows.n, 0, "no withdrawal was filed");
  });

  it("a creator with settled earned coin can request a withdrawal", async () => {
    const res = await callWithdraw("coin_creator", { amount: 50 });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.withdrawal.status, "pending");
  });

  it("the daily cap moved into requestWithdrawal and still returns 429 on the route", async () => {
    earn("coin_whale", 6000, 30);
    const first = requestWithdrawal(db, { userId: "coin_whale", amount: 4990 });
    assert.equal(first.ok, true);
    const res = await callWithdraw("coin_whale", { amount: 20 });
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.error, "daily_cap_exceeded");
  });

  it("processing re-checks earned coin: an approved withdrawal of bought coin is refused", () => {
    db.prepare(`INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status, created_at, updated_at)
                VALUES ('wd_bought', 'coin_buyer', 50, 1, 49, 'approved', datetime('now'), datetime('now'))`).run();
    const r = withPayoutRail(() => processWithdrawal(db, { withdrawalId: "wd_bought" }));
    assert.equal(r.ok, false);
    assert.equal(r.error, "insufficient_earned_balance_at_processing");
    const wd = db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_bought'").get();
    assert.equal(wd.status, "approved", "nothing was paid out");
  });

  it("processing a covered withdrawal still works (its own claim is not counted against it)", () => {
    const wd = db.prepare("SELECT id FROM economy_withdrawals WHERE user_id = 'coin_creator'").get();
    db.prepare("UPDATE economy_withdrawals SET status = 'approved' WHERE id = ?").run(wd.id);
    const r = withPayoutRail(() => processWithdrawal(db, { withdrawalId: wd.id }));
    assert.equal(r.ok, true, JSON.stringify(r));
  });
});
