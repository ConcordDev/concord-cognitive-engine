// server/tests/economy/coin-p0-withdraw-needs-rail.test.js
//
// P0 (treasury audit item 6; COIN_MONEY_SPEC R7): with Stripe off there is no
// payout rail, and processWithdrawal used to debit the creator and mark the
// withdrawal 'complete' with no money sent. It must refuse: the withdrawal
// stays approved, the coin stays in the wallet, and the admin process route
// answers 503.
//
// Run:
//   cd server && NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/economy/coin-p0-withdraw-needs-rail.test.js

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

const { recordTransactionBatch, generateTxId } = await import("../../economy/ledger.js");
const { requestWithdrawal, approveWithdrawal, processWithdrawal } = await import("../../economy/withdrawals.js");
const { getBalance } = await import("../../economy/balances.js");

function earn(userId, amount) {
  const ref = `rail_sale:${userId}`;
  recordTransactionBatch(db, [{
    id: generateTxId(), type: "MARKETPLACE_PURCHASE", from: null, to: userId,
    amount, fee: 0, net: amount, status: "complete", refId: ref, metadata: { role: "credit" },
  }]);
  db.prepare("UPDATE economy_ledger SET created_at = datetime('now', '-30 days') WHERE ref_id = ?").run(ref);
}

function approved(userId, amount) {
  earn(userId, amount * 2);
  const req = requestWithdrawal(db, { userId, amount });
  assert.ok(req.ok, JSON.stringify(req));
  assert.ok(approveWithdrawal(db, { withdrawalId: req.withdrawal.id, reviewerId: "admin" }).ok);
  return req.withdrawal.id;
}

async function callProcessRoute(id) {
  const router = app._router || app.router;
  const layer = router.stack.find((x) => x.route && x.route.path === "/api/economy/admin/withdrawals/:id/process" && x.route.methods.post);
  const handle = layer.route.stack[layer.route.stack.length - 1].handle;
  const res = { statusCode: 200, body: null };
  res.status = (n) => { res.statusCode = n; return res; };
  res.json = (b) => { res.body = b; return res; };
  await handle({ params: { id }, user: { id: "admin", role: "owner" }, headers: {}, ip: "127.0.0.1", body: {} }, res, (e) => { if (e) throw e; });
  return res;
}

describe("P0 — no payout rail, no completed cash-out", () => {
  let wdFn;
  let wdRoute;
  before(() => {
    wdFn = approved("rail_creator_a", 40);
    wdRoute = approved("rail_creator_b", 40);
  });

  it("processWithdrawal refuses; the withdrawal stays approved and the coin stays", () => {
    const before = getBalance(db, "rail_creator_a").balance;
    const r = processWithdrawal(db, { withdrawalId: wdFn });
    assert.equal(r.ok, false);
    assert.equal(r.error, "payouts_not_configured");
    assert.equal(getBalance(db, "rail_creator_a").balance, before);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(wdFn).status, "approved");
    const debits = db.prepare("SELECT COUNT(*) AS c FROM economy_ledger WHERE type = 'WITHDRAWAL' AND from_user_id = 'rail_creator_a'").get().c;
    assert.equal(debits, 0, "no WITHDRAWAL row written");
  });

  it("the admin process route answers 503 and nothing moves", async () => {
    const before = getBalance(db, "rail_creator_b").balance;
    const res = await callProcessRoute(wdRoute);
    assert.equal(res.statusCode, 503, JSON.stringify(res.body));
    assert.equal(res.body.error, "payouts_not_configured");
    assert.equal(getBalance(db, "rail_creator_b").balance, before);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(wdRoute).status, "approved");
  });
});
