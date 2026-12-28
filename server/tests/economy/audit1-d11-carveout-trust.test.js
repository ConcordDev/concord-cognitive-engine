// Audit 1 D11: carve-outs must not trust caller-asserted metadata/refId.
// Classification comes from ledger type + explicit internal-only options
// (internalKind / internalCarveout) that user routes cannot set.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { executeTransfer, executePurchase } from "../../economy/transfer.js";
import { mintCoins, burnCoins } from "../../economy/coin-service.js";
import { escrowMove } from "../../domains/market-board.js";
import { getBalance } from "../../economy/balances.js";

let db;
const LEDGER = `CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
  amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
  metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);`;
const TREASURY = `
  CREATE TABLE treasury (id TEXT PRIMARY KEY, total_usd REAL NOT NULL DEFAULT 0, total_coins REAL NOT NULL DEFAULT 0, updated_at TEXT);
  CREATE TABLE treasury_events (id TEXT PRIMARY KEY, event_type TEXT NOT NULL, amount REAL NOT NULL,
    usd_before REAL, usd_after REAL, coins_before REAL, coins_after REAL, ref_id TEXT, metadata_json TEXT, created_at TEXT);
  INSERT INTO treasury (id, total_usd, total_coins) VALUES ('treasury_main', 1000, 1000);`;
beforeEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  db = new Database(":memory:");
  db.exec(LEDGER + TREASURY);
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,metadata_json,ref_id)
    VALUES ('seed','TOKEN_PURCHASE',NULL,'alice',500,0,500,'{}','seed:alice')`).run();
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,metadata_json,ref_id)
    VALUES ('seed2','TOKEN_PURCHASE',NULL,'__ESCROW__',200,0,200,'{}','seed:escrow')`).run();
});
afterEach(() => { db.close(); delete process.env.CONCORD_MONEY_LIVE; });

describe("D11 carve-out trust hardening (money OFF)", () => {
  it("spoofed metadata subtype/role does not classify a plain TRANSFER", () => {
    for (const metadata of [{ subtype: "TIP" }, { role: "escrow_refund" }, { role: "escrow_return" }, { subtype: "REFUND" }, { role: "escrow_hold" }]) {
      const r = executeTransfer(db, { from: "alice", to: "bob", amount: 10, type: "TRANSFER", metadata });
      assert.equal(r.ok, false, JSON.stringify(metadata));
      assert.equal(r.error, "p2p_disabled", JSON.stringify(metadata));
    }
    assert.equal(getBalance(db, "bob").balance, 0);
  });
  it("explicit internalKind classifies; refund carve-out settles money-off", () => {
    const tip = executeTransfer(db, { from: "alice", to: "bob", amount: 10, type: "TRANSFER", internalKind: "tip", metadata: { subtype: "TIP" } });
    assert.equal(tip.error, "money_off"); // typed, gated — not p2p_disabled
    const refund = executeTransfer(db, { from: "alice", to: "bob", amount: 10, type: "TRANSFER", internalKind: "refund" });
    assert.equal(refund.ok, true);
    assert.ok(getBalance(db, "bob").balance > 0);
    const bogus = executeTransfer(db, { from: "alice", to: "bob", amount: 10, type: "TRANSFER", internalKind: "paid_checkout_settlement" });
    assert.equal(bogus.ok, false);
    assert.equal(bogus.error, "p2p_disabled");
  });
  it("executePurchase fake stripe metadata refused; internalCarveout settles", () => {
    const fake = executePurchase(db, { userId: "dave", amount: 10, metadata: { stripeSessionId: "cs_fake", stripePaymentIntentId: "pi_fake" } });
    assert.equal(fake.ok, false);
    assert.equal(fake.error, "money_off");
    const real = executePurchase(db, { userId: "dave", amount: 10, internalCarveout: "paid_checkout_settlement", metadata: { stripeSessionId: "cs_1" } });
    assert.equal(real.ok, true);
  });
  it("mint/burn refId prefixes no longer carve out; internalCarveout does", () => {
    assert.equal(mintCoins(db, { amount: 10, userId: "dave", refId: "stripe_mint:fake" }).error, "money_off");
    assert.equal(mintCoins(db, { amount: 10, userId: "dave", refId: "dispute_won_mint:fake" }).error, "money_off");
    assert.equal(burnCoins(db, { amount: 5, userId: "dave", refId: "clawback_burn:fake" }).error, "money_off");
    assert.equal(burnCoins(db, { amount: 5, userId: "dave", refId: "withdrawal_burn:fake" }).error, "money_off");
    assert.equal(mintCoins(db, { amount: 10, userId: "dave", refId: "stripe_mint:evt1", internalCarveout: "paid_checkout_settlement" }).ok, true);
    assert.equal(burnCoins(db, { amount: 5, userId: "dave", refId: "clawback_burn:x", internalCarveout: "clawback" }).ok, true);
    assert.equal(mintCoins(db, { amount: 10, userId: "dave", refId: "x", internalCarveout: "admin_mint" }).error, "money_off");
  });
  it("escrowMove metadata role does not carve out; internalKind refund does", () => {
    const spoof = escrowMove(db, { from: "__ESCROW__", to: "alice", amount: 10, refId: "spoof:1", metadata: { role: "escrow_return" } });
    assert.equal(spoof.ok, false);
    assert.equal(spoof.error, "money_off");
    const real = escrowMove(db, { from: "__ESCROW__", to: "alice", amount: 10, refId: "real:1", internalKind: "refund", metadata: { role: "escrow_return" } });
    assert.equal(real.ok, true);
  });
});
