// economy/economy.test.js
// Test suite for Concord Economy System.
// Tests: idempotency, atomic transfers, persistence, withdrawal holds, double-spend.
//
// Run: node --test server/economy/economy.test.js

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

// Import economy modules
import { recordTransaction, recordTransactionBatch, getTransactions } from "./ledger.js";
import { getBalance, hasSufficientBalance } from "./balances.js";
import { calculateFee, PLATFORM_ACCOUNT_ID } from "./fees.js";
import { validateAmount, validateUsers, validateTransfer } from "./validators.js";
import { executeTransfer, executePurchase, executeMarketplacePurchase, executeReversal } from "./transfer.js";
import { requestWithdrawal, approveWithdrawal, processWithdrawal, cancelWithdrawal } from "./withdrawals.js";
import { mintCoins } from "./coin-service.js";
import logger from '../logger.js';
// Settlement-math subject: paid purchases must settle here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_DB_PATH = path.join(__dirname, ".test_economy.db");

let db;

function setupTestDb() {
  // Clean slate
  try { fs.unlinkSync(TEST_DB_PATH); } catch (_e) { logger.debug('economy.test', 'ok', { error: _e?.message }); }

  db = new Database(TEST_DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  // Run economy migrations
  db.exec(`
    CREATE TABLE IF NOT EXISTS economy_ledger (
      id            TEXT PRIMARY KEY,
      type          TEXT NOT NULL,
      from_user_id  TEXT,
      to_user_id    TEXT,
      amount        REAL NOT NULL CHECK(amount > 0),
      fee           REAL NOT NULL DEFAULT 0 CHECK(fee >= 0),
      net           REAL NOT NULL CHECK(net > 0),
      status        TEXT NOT NULL DEFAULT 'complete',
      metadata_json TEXT DEFAULT '{}',
      request_id    TEXT,
      ip            TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK(from_user_id IS NOT NULL OR to_user_id IS NOT NULL)
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_from ON economy_ledger(from_user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ledger_to   ON economy_ledger(to_user_id, created_at);

    CREATE TABLE IF NOT EXISTS economy_withdrawals (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL,
      amount        REAL NOT NULL CHECK(amount > 0),
      fee           REAL NOT NULL DEFAULT 0,
      net           REAL NOT NULL CHECK(net > 0),
      status        TEXT NOT NULL DEFAULT 'pending',
      ledger_id     TEXT,
      reviewed_by   TEXT,
      reviewed_at   TEXT,
      processed_at  TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stripe_events_processed (
      event_id    TEXT PRIMARY KEY,
      event_type  TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stripe_connected_accounts (
      id                  TEXT PRIMARY KEY,
      user_id             TEXT NOT NULL UNIQUE,
      stripe_account_id   TEXT NOT NULL,
      onboarding_complete INTEGER NOT NULL DEFAULT 0,
      created_at          TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Treasury (migration 008): a processed withdrawal burns its coin here.
    CREATE TABLE IF NOT EXISTS treasury (
      id              TEXT PRIMARY KEY,
      total_usd       REAL NOT NULL DEFAULT 0 CHECK(total_usd >= 0),
      total_coins     REAL NOT NULL DEFAULT 0 CHECK(total_coins >= 0),
      last_reconciled TEXT,
      drift_amount    REAL DEFAULT 0,
      drift_alert     INTEGER DEFAULT 0,
      updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT OR IGNORE INTO treasury (id, total_usd, total_coins, updated_at)
    VALUES ('treasury_main', 0, 0, datetime('now'));
    CREATE TABLE IF NOT EXISTS treasury_events (
      id            TEXT PRIMARY KEY,
      event_type    TEXT NOT NULL CHECK(event_type IN ('MINT', 'BURN', 'RECONCILE', 'DRIFT_ALERT')),
      amount        REAL NOT NULL,
      usd_before    REAL NOT NULL,
      usd_after     REAL NOT NULL,
      coins_before  REAL NOT NULL,
      coins_after   REAL NOT NULL,
      ref_id        TEXT,
      metadata_json TEXT DEFAULT '{}',
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Audit log (used by economy audit module)
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      timestamp TEXT,
      category TEXT,
      action TEXT,
      user_id TEXT,
      ip_address TEXT,
      user_agent TEXT,
      request_id TEXT,
      path TEXT,
      method TEXT,
      status_code TEXT,
      details TEXT
    );
  `);

  return db;
}

// ── Setup / Teardown ────────────────────────────────────────────────────────

before(() => {
  db = setupTestDb();
});

after(() => {
  if (db) db.close();
  try { fs.unlinkSync(TEST_DB_PATH); } catch (_e) { logger.debug('economy.test', 'ok', { error: _e?.message }); }
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 1: Ledger Integrity
// ═══════════════════════════════════════════════════════════════════════════════

describe("Ledger", () => {
  it("records a transaction and retrieves it", () => {
    const result = recordTransaction(db, {
      type: "TOKEN_PURCHASE",
      to: "user-a",
      amount: 100,
      fee: 1.46,
      net: 98.54,
    });
    assert.ok(result.id);
    assert.ok(result.createdAt);

    const txs = getTransactions(db, "user-a");
    assert.ok(txs.items.length >= 1);
    const found = txs.items.find(t => t.id === result.id);
    assert.ok(found);
    assert.equal(found.amount, 100);
  });

  it("records a batch atomically", () => {
    const batchFn = db.transaction(() => {
      return recordTransactionBatch(db, [
        { type: "TOKEN_PURCHASE", to: "user-batch", amount: 50, fee: 0, net: 50 },
        { type: "TOKEN_PURCHASE", to: "user-batch", amount: 30, fee: 0, net: 30 },
      ]);
    });
    const results = batchFn();
    assert.equal(results.length, 2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 2: Balance derivation (never stored)
// ═══════════════════════════════════════════════════════════════════════════════

describe("Balances", () => {
  it("derives balance from ledger entries", () => {
    // user-a got 100 tokens from the ledger test
    const { balance } = getBalance(db, "user-a");
    assert.ok(balance > 0, `Expected positive balance, got ${balance}`);
  });

  it("returns zero for unknown user", () => {
    const { balance } = getBalance(db, "unknown-user-xyz");
    assert.equal(balance, 0);
  });

  it("checks sufficient balance correctly", () => {
    assert.equal(hasSufficientBalance(db, "user-a", 1), true);
    assert.equal(hasSufficientBalance(db, "user-a", 999999), false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 3: Fee engine
// ═══════════════════════════════════════════════════════════════════════════════

describe("Fees", () => {
  it("typed transfer is fee-free (ruled 2026-12-26; plain P2P disabled)", () => {
    const { fee, net } = calculateFee("TRANSFER", 100);
    assert.equal(fee, 0);
    assert.equal(net, 100);
  });

  it("calculates the ruled 6% flat marketplace fee", () => {
    const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", 200);
    assert.equal(fee, 12); // 6% of 200
    assert.equal(net, 188);
  });

  it("takes no fee on royalty payouts (Concord keeps only the 6%)", () => {
    const { fee } = calculateFee("ROYALTY_PAYOUT", 50);
    assert.equal(fee, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 4: Validators
// ═══════════════════════════════════════════════════════════════════════════════

describe("Validators", () => {
  it("rejects negative amounts", () => {
    assert.equal(validateAmount(-5).ok, false);
  });

  it("rejects amounts above maximum", () => {
    assert.equal(validateAmount(2_000_000).ok, false);
  });

  it("accepts valid amounts", () => {
    assert.equal(validateAmount(50).ok, true);
  });

  it("rejects self-transfers", () => {
    assert.equal(validateUsers("same", "same").ok, false);
  });

  it("validates transfer with insufficient balance", () => {
    const result = validateTransfer(db, { from: "empty-user", to: "someone", amount: 100 });
    assert.equal(result.ok, false);
    assert.equal(result.error, "insufficient_balance");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 5: Atomic transfers — no partial state
// ═══════════════════════════════════════════════════════════════════════════════

describe("Atomic Transfers", () => {
  it("executes transfer atomically: buyer decreases, seller increases, platform gets fee", () => {
    // Give user-transfer 1000 tokens (net after 1.46% fee)
    executePurchase(db, { userId: "user-transfer", amount: 1000 });

    const beforeSender = getBalance(db, "user-transfer").balance;
    const beforeRecipient = getBalance(db, "user-recipient").balance;
    const beforePlatform = getBalance(db, PLATFORM_ACCOUNT_ID).balance;

    const result = executeTransfer(db, {
      from: "user-transfer",
      to: "user-recipient",
      amount: 100,
      internalKind: "tip",
    });

    assert.ok(result.ok, `Transfer failed: ${result.error}`);
    assert.equal(result.fee, 0);

    const afterSender = getBalance(db, "user-transfer").balance;
    const afterRecipient = getBalance(db, "user-recipient").balance;
    const afterPlatform = getBalance(db, PLATFORM_ACCOUNT_ID).balance;

    // Sender lost full amount
    const senderDelta = Math.round((beforeSender - afterSender) * 100) / 100;
    assert.equal(senderDelta, 100);
    // Recipient gained tokens
    assert.ok(afterRecipient > beforeRecipient, "Recipient should gain tokens");
    // Platform unchanged by the fee-free typed tip
    assert.equal(afterPlatform, beforePlatform);
  });

  it("rejects transfer when insufficient balance", () => {
    const result = executeTransfer(db, {
      from: "broke-user",
      to: "user-recipient",
      amount: 500,
      internalKind: "tip",
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, "insufficient_balance");
  });

  it("marketplace purchase: buyer→seller with 6% combined fee", () => {
    executePurchase(db, { userId: "buyer-mp", amount: 500 });

    const result = executeMarketplacePurchase(db, {
      buyerId: "buyer-mp",
      sellerId: "seller-mp",
      amount: 100,
      listingId: "listing-123",
    });

    assert.ok(result.ok);
    assert.equal(result.fee, 6); // 6% of 100 (2% coin fee + 4% marketplace)
    assert.equal(result.net, 94);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 6: Double-spend prevention
// ═══════════════════════════════════════════════════════════════════════════════

describe("Double-Spend Prevention", () => {
  it("cannot spend same tokens twice in sequence", () => {
    // Purchase gives net tokens after 1.46% fee
    const purchase = executePurchase(db, { userId: "double-user", amount: 100 });
    assert.ok(purchase.ok);
    const availableBalance = getBalance(db, "double-user").balance;

    // First transfer uses most of the balance
    const transferAmount = Math.floor(availableBalance);
    const r1 = executeTransfer(db, { from: "double-user", to: "target1", amount: transferAmount, internalKind: "tip" });
    assert.ok(r1.ok, `First transfer failed: ${r1.error}`);

    // Second transfer for same amount should fail (balance depleted)
    const r2 = executeTransfer(db, { from: "double-user", to: "target2", amount: transferAmount, internalKind: "tip" });
    assert.equal(r2.ok, false);
    assert.equal(r2.error, "insufficient_balance");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 7: Reversals
// ═══════════════════════════════════════════════════════════════════════════════

describe("Reversals", () => {
  it("creates reversal entry, never deletes original", () => {
    executePurchase(db, { userId: "reversal-user", amount: 200 });
    const tx = executeTransfer(db, { from: "reversal-user", to: "other-user", amount: 50, internalKind: "tip" });
    assert.ok(tx.ok);

    const originalTxId = tx.transactions[0].id;
    const reversal = executeReversal(db, { originalTxId, reason: "test" });
    assert.ok(reversal.ok);

    // Original still exists, never updated in place (Phase 3-1
    // append-only): status stays 'complete', history marks reversed.
    const original = db.prepare("SELECT * FROM economy_ledger WHERE id = ?").get(originalTxId);
    assert.equal(original.status, "complete");
    const hist = db.prepare(
      "SELECT to_status FROM economy_ledger_status_history WHERE ledger_id = ? ORDER BY rowid DESC LIMIT 1",
    ).get(originalTxId);
    assert.equal(hist.to_status, "reversed");

    // Reversal entry exists
    assert.ok(reversal.transactions.length > 0);
  });

  it("cannot reverse an already-reversed transaction", () => {
    // The previous test already reversed the tx; try again
    const allTxs = getTransactions(db, "reversal-user");
    const reversedIds = new Set(db.prepare(
      "SELECT ledger_id FROM economy_ledger_status_history WHERE to_status = 'reversed'",
    ).all().map((r) => r.ledger_id));
    const reversedTx = allTxs.items.find(t => reversedIds.has(t.id));
    if (reversedTx) {
      const result = executeReversal(db, { originalTxId: reversedTx.id, reason: "double" });
      assert.equal(result.ok, false);
      assert.equal(result.error, "already_reversed");
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 8: Withdrawal workflow
// ═══════════════════════════════════════════════════════════════════════════════

describe("Withdrawal Workflow", () => {
  // Seed an EARNED, already-settled (>48h) credit row directly so it clears the
  // 48h hold AND counts as withdrawable under the closed-loop CC model.
  // type = ROYALTY_PAYOUT (from platform) or MARKETPLACE_PURCHASE seller credit
  // (from_user_id NULL). Backdated created_at so it's past the hold window.
  function seedEarned(userId, net, { hoursAgo = 72, type = "ROYALTY_PAYOUT" } = {}) {
    const ts = new Date(Date.now() - hoursAgo * 3600 * 1000)
      .toISOString().replace("T", " ").replace("Z", "");
    const from = type === "MARKETPLACE_PURCHASE" ? null : PLATFORM_ACCOUNT_ID;
    // Royalty rows carry the real cascade writer's stamp (metadata role
    // "royalty"); since C1 only system-stamped royalty rows count as earned.
    const metadata = type === "ROYALTY_PAYOUT" ? JSON.stringify({ role: "royalty" }) : "{}";
    db.prepare(`
      INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, 'complete', ?, ?)
    `).run("txn_seed_" + Math.random().toString(36).slice(2, 14), type, from, userId, net, net, metadata, ts);
    // Earned coin is backed by the purchases that paid it; a withdrawal burns it.
    mintCoins(db, { amount: net, userId, refId: "seed_backing:" + Math.random().toString(36).slice(2, 14) });
  }

  it("purchased-only CC is NOT withdrawable (closed-loop store credit)", () => {
    // Buying CC via Stripe (TOKEN_PURCHASE) gives spend-only store credit.
    executePurchase(db, { userId: "purchased-only-user", amount: 500 });
    const req = requestWithdrawal(db, { userId: "purchased-only-user", amount: 100 });
    assert.equal(req.ok, false);
    assert.equal(req.error, "insufficient_earned_balance");
  });

  it("follows pending → approved → complete lifecycle on EARNED CC", () => {
    seedEarned("wd-user", 500); // 500 CC earned via royalties, settled
    const startBalance = getBalance(db, "wd-user").balance;

    // Request
    const req = requestWithdrawal(db, { userId: "wd-user", amount: 100 });
    assert.ok(req.ok, `request failed: ${req.error}`);
    assert.equal(req.withdrawal.status, "pending");

    // Approve
    const approve = approveWithdrawal(db, { withdrawalId: req.withdrawal.id, reviewerId: "admin" });
    assert.ok(approve.ok);

    // Process (a payout rail is configured)
    const priorKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_lifecycleRailConfigured123";
    let processed;
    try {
      processed = processWithdrawal(db, { withdrawalId: req.withdrawal.id });
    } finally {
      if (priorKey === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = priorKey;
    }
    assert.ok(processed.ok);

    // Balance decreased
    const { balance } = getBalance(db, "wd-user");
    assert.ok(balance < startBalance);
  });

  it("with no payout rail (Stripe off), processing refuses and nothing moves", () => {
    seedEarned("norail-user", 500);
    const startBalance = getBalance(db, "norail-user").balance;
    const req = requestWithdrawal(db, { userId: "norail-user", amount: 100 });
    assert.ok(req.ok, `request failed: ${req.error}`);
    assert.ok(approveWithdrawal(db, { withdrawalId: req.withdrawal.id, reviewerId: "admin" }).ok);

    const priorKey = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    let r;
    try {
      r = processWithdrawal(db, { withdrawalId: req.withdrawal.id });
    } finally {
      if (priorKey !== undefined) process.env.STRIPE_SECRET_KEY = priorKey;
    }
    assert.equal(r.ok, false);
    assert.equal(r.error, "payouts_not_configured");
    assert.equal(getBalance(db, "norail-user").balance, startBalance, "no debit without a payout");
    const row = db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(req.withdrawal.id);
    assert.equal(row.status, "approved", "never marked complete with nothing sent");
  });

  it("withdrawal hold: pending withdrawal reduces available EARNED balance for new withdrawals", () => {
    seedEarned("hold-user", 100, { type: "MARKETPLACE_PURCHASE" });

    // Request withdrawal for 80
    const req1 = requestWithdrawal(db, { userId: "hold-user", amount: 80 });
    assert.ok(req1.ok, `first request failed: ${req1.error}`);

    // Requesting another 80 should fail (only ~100 earned, 80 already claimed)
    const req2 = requestWithdrawal(db, { userId: "hold-user", amount: 80 });
    assert.equal(req2.ok, false);
  });

  it("cancelled withdrawal releases hold", () => {
    seedEarned("cancel-user", 100);

    const req = requestWithdrawal(db, { userId: "cancel-user", amount: 90 });
    assert.ok(req.ok, `request failed: ${req.error}`);

    // Cancel it
    const cancel = cancelWithdrawal(db, { withdrawalId: req.withdrawal.id, userId: "cancel-user" });
    assert.ok(cancel.ok);

    // Now can request again
    const req2 = requestWithdrawal(db, { userId: "cancel-user", amount: 90 });
    assert.ok(req2.ok, `second request failed: ${req2.error}`);
  });

  it("freshly-earned CC is held 48h before it can be withdrawn", () => {
    seedEarned("fresh-earn-user", 200, { hoursAgo: 1 }); // earned 1h ago, not settled
    const req = requestWithdrawal(db, { userId: "fresh-earn-user", amount: 50 });
    assert.equal(req.ok, false);
    assert.equal(req.error, "insufficient_earned_balance");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 9: Persistence (DB survives reconnect)
// ═══════════════════════════════════════════════════════════════════════════════

describe("Persistence", () => {
  it("balance survives DB close and reopen", () => {
    executePurchase(db, { userId: "persist-user", amount: 777 });
    const before = getBalance(db, "persist-user").balance;

    // Close and reopen
    db.close();
    db = new Database(TEST_DB_PATH);
    db.pragma("journal_mode = WAL");

    const after = getBalance(db, "persist-user").balance;
    assert.equal(before, after);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 10: Webhook idempotency table
// ═══════════════════════════════════════════════════════════════════════════════

describe("Webhook Idempotency", () => {
  it("stores and detects processed events", () => {
    const eventId = "evt_test_123";

    // Not processed yet
    const check1 = db.prepare("SELECT event_id FROM stripe_events_processed WHERE event_id = ?").get(eventId);
    assert.equal(check1, undefined);

    // Mark processed
    db.prepare("INSERT INTO stripe_events_processed (event_id, event_type, processed_at) VALUES (?, ?, ?)").run(
      eventId, "checkout.session.completed", new Date().toISOString(),
    );

    // Now it's processed
    const check2 = db.prepare("SELECT event_id FROM stripe_events_processed WHERE event_id = ?").get(eventId);
    assert.ok(check2);
    assert.equal(check2.event_id, eventId);

    // Duplicate insert is ignored (INSERT OR IGNORE)
    db.prepare("INSERT OR IGNORE INTO stripe_events_processed (event_id, event_type, processed_at) VALUES (?, ?, ?)").run(
      eventId, "checkout.session.completed", new Date().toISOString(),
    );
    const count = db.prepare("SELECT COUNT(*) as c FROM stripe_events_processed WHERE event_id = ?").get(eventId);
    assert.equal(count.c, 1);
  });
});
