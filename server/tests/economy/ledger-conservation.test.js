/**
 * Ledger conservation — the money-printing regression guard.
 *
 * TRANSFER and MARKETPLACE_PURCHASE are written as a two-row debit+credit pair
 * where the DEBIT row carries BOTH from_user_id and to_user_id. A naive
 * "sum net for every to_user_id row" therefore credits the recipient TWICE,
 * minting CC from nothing and breaking the 1:1 USD peg. economy/balances.js
 * #CREDIT_ROW_PREDICATE excludes those redundant debit-half rows.
 *
 * This test pins conservation: for every operation, total credits gained ==
 * total debits taken (no value created or destroyed), and per-account deltas
 * are exact. Genuine single-row both-sided types (ROYALTY_PAYOUT) still credit.
 *
 * Run: node --test server/tests/economy/ledger-conservation.test.js
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { getBalance } from "../../economy/balances.js";
import { executePurchase, executeTransfer, executeMarketplacePurchase } from "../../economy/transfer.js";
import { recordTransactionBatch } from "../../economy/ledger.js";
import { verifyTreasuryInvariant, mintCoins } from "../../economy/coin-service.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";

// Settlement subject: paid purchases must settle here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_MARKETPLACE_LIVE = "1";


function createDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE economy_ledger (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'complete', metadata_json TEXT DEFAULT '{}',
      request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);
    CREATE TABLE treasury (
      id TEXT PRIMARY KEY, total_usd REAL NOT NULL DEFAULT 0, total_coins REAL NOT NULL DEFAULT 0,
      updated_at TEXT);
    CREATE TABLE treasury_events (
      id TEXT PRIMARY KEY, event_type TEXT, amount REAL, usd_before REAL, usd_after REAL,
      coins_before REAL, coins_after REAL, ref_id TEXT, metadata_json TEXT, created_at TEXT);
    INSERT INTO treasury (id, total_usd, total_coins, updated_at) VALUES ('treasury_main', 0, 0, datetime('now'));
  `);
  return db;
}

const r2 = (n) => Math.round(n * 100) / 100;

describe("ledger conservation (no money printing)", () => {
  let db;
  beforeEach(() => { db = createDb(); });

  it("transfer: recipient gains exactly net, not 2× net", () => {
    executePurchase(db, { userId: "alice", amount: 1000 });
    const before = { a: getBalance(db, "alice").balance, b: getBalance(db, "bob").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };
    // Plain TRANSFER is P2P-disabled (slice 9); a typed tip rides the same
    // TRANSFER split rows this conservation pin covers.
    const t = executeTransfer(db, { from: "alice", to: "bob", amount: 100, internalKind: "tip", metadata: { subtype: "TIP" } });
    assert.ok(t.ok);
    const after = { a: getBalance(db, "alice").balance, b: getBalance(db, "bob").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };

    assert.equal(r2(after.a - before.a), -100);        // sender −100
    // Ruled 2026-12-26: typed tips carry no Concord skim.
    assert.equal(r2(after.b - before.b), 100);         // recipient +100 (NOT 200)
    assert.equal(r2(after.p - before.p), 0);           // platform +0
    // Conservation: what alice lost == what bob + platform gained.
    assert.equal(r2(before.a - after.a), r2((after.b - before.b) + (after.p - before.p)));
  });

  it("marketplace sale: seller gains exactly net, not 2× net", () => {
    executePurchase(db, { userId: "buyer", amount: 1000 });
    const before = { buyer: getBalance(db, "buyer").balance, seller: getBalance(db, "seller").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };
    const m = executeMarketplacePurchase(db, { buyerId: "buyer", sellerId: "seller", amount: 100, listingId: "l1" });
    assert.ok(m.ok);
    const after = { buyer: getBalance(db, "buyer").balance, seller: getBalance(db, "seller").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };

    assert.equal(r2(after.buyer - before.buyer), -100);   // buyer −100
    assert.equal(r2(after.seller - before.seller), 96); // seller +net (NOT 192)
    assert.equal(r2(after.p - before.p), 4);              // platform +4% fee
    assert.equal(r2(before.buyer - after.buyer), r2((after.seller - before.seller) + (after.p - before.p)));
  });

  it("ROYALTY_PAYOUT (single both-sided row) still credits the recipient", () => {
    // from=payer, to=recipient, single row — must count as a credit.
    recordTransactionBatch(db, [{
      type: "ROYALTY_PAYOUT", from: "__PLATFORM__", to: "ancestor", amount: 25, fee: 0, net: 25, status: "complete",
    }]);
    assert.equal(getBalance(db, "ancestor").balance, 25);
    assert.equal(getBalance(db, "__PLATFORM__").balance, -25); // payer debited
  });

  it("treasury invariant holds after a transfer (circulation == minted)", () => {
    mintCoins(db, { amount: 1000, userId: "alice" }); // mint to back the purchase
    executePurchase(db, { userId: "alice", amount: 1000 });
    executeTransfer(db, { from: "alice", to: "bob", amount: 200, internalKind: "tip", metadata: { subtype: "TIP" } });
    const inv = verifyTreasuryInvariant(db);
    assert.equal(inv.ok, true);
    // Circulating coins must not exceed minted USD (would fail if double-credited).
    assert.ok(inv.treasury.totalUsd >= inv.circulation.circulatingCoins,
      `circulating ${inv.circulation.circulatingCoins} exceeds USD ${inv.treasury.totalUsd}`);
  });

  // BOUNTY_ESCROW / BOUNTY_CLAIM (migration 399, 2026-07-30): these go
  // through executeTransfer's SAME split debit+credit-row shape TRANSFER
  // uses, so they need the identical CREDIT_ROW_PREDICATE exclusion or the
  // escrow/claimant would be double-credited exactly like the bug this
  // whole file guards against. They're also fee-EXEMPT by design (absent
  // from fees.js's FEES map, same precedent as STAKE_ESCROW/STAKE_RETURN) —
  // that's the actual fix for the bug that motivated adding these two types
  // (postBounty escrowing via a fee-charging TRANSFER left __ESCROW__
  // permanently short of the full bounty.amount claimBounty tries to
  // release).
  it("BOUNTY_ESCROW: escrow account gains exactly the full amount, no fee, no double-credit", () => {
    executePurchase(db, { userId: "poster", amount: 1000 });
    const before = { poster: getBalance(db, "poster").balance, escrow: getBalance(db, "__ESCROW__").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };
    const t = executeTransfer(db, { from: "poster", to: "__ESCROW__", amount: 300, type: "BOUNTY_ESCROW" });
    assert.ok(t.ok);
    const after = { poster: getBalance(db, "poster").balance, escrow: getBalance(db, "__ESCROW__").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };

    assert.equal(r2(after.poster - before.poster), -300);   // poster −300 (not −304.38)
    assert.equal(r2(after.escrow - before.escrow), 300);    // escrow +300 in FULL (not 295.62, and NOT 600 double-credited)
    assert.equal(r2(after.p - before.p), 0);                // no platform fee on an internal escrow move
  });

  it("BOUNTY_ESCROW + BOUNTY_CLAIM round-trip: claimer receives the FULL originally-posted amount", () => {
    executePurchase(db, { userId: "poster", amount: 1000 });
    executeTransfer(db, { from: "poster", to: "__ESCROW__", amount: 300, type: "BOUNTY_ESCROW", refId: "bounty_escrow:b1" });
    const before = { claimer: getBalance(db, "claimer").balance, escrow: getBalance(db, "__ESCROW__").balance };
    const c = executeTransfer(db, { from: "__ESCROW__", to: "claimer", amount: 300, type: "BOUNTY_CLAIM", refId: "bounty_claim:b1:claimer" });
    assert.ok(c.ok, `claim must succeed with the full escrowed amount available: ${c.error}`);
    const after = { claimer: getBalance(db, "claimer").balance, escrow: getBalance(db, "__ESCROW__").balance };

    assert.equal(r2(after.claimer - before.claimer), 300);  // claimer gets the FULL 300, not a fee-shrunk fraction
    assert.equal(r2(after.escrow - before.escrow), -300);
    assert.equal(getBalance(db, "__ESCROW__").balance, 0);  // escrow nets to exactly zero — no leftover, no shortfall
  });
});
