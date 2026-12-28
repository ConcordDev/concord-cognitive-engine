// Shared fixture: a migrated DB with a Connect payout that went out, written
// exactly as processStripeWithdrawal records it (WITHDRAWAL debit + FEE row
// tagged with the withdrawalId, withdrawal 'complete', burnCoins(wd.net)).
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { runMigrations } from "../../migrate.js";
import { executePurchase } from "../../economy/transfer.js";
import { mintCoins, burnCoins } from "../../economy/coin-service.js";
import { recordTransactionBatch, generateTxId } from "../../economy/ledger.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";

export async function migratedDb() {
  const db = new Database(":memory:");
  // Same as stripe-prelive-money-holes: the fixture's users aren't seeded, and
  // audit_log.user_id references users.
  db.pragma("foreign_keys = OFF");
  await runMigrations(db);
  return db;
}

export function seedPaidOut(db, { userId = "creator", withdrawalId = "wd_1", amount = 100, fee = 2, net = 98, burn = true } = {}) {
  // The creator holds coin, backed in the treasury. (Whether it is earned
  // doesn't matter to the reversal; a purchase keeps this fixture off the
  // executeTransfer census in tests/economy-c1-census.test.js.)
  assert.equal(executePurchase(db, { userId, amount: 300, refId: `p:${withdrawalId}` }).ok, true);
  assert.equal(mintCoins(db, { amount: 300, usdAmount: 300, userId, refId: `m:${withdrawalId}` }).ok, true);
  recordTransactionBatch(db, [
    {
      id: generateTxId(), type: "WITHDRAWAL", from: userId, to: null, amount, fee, net, status: "complete",
      metadata: { withdrawalId, role: "debit", payoutStatus: "pending_payout" },
    },
    {
      id: generateTxId(), type: "FEE", from: null, to: PLATFORM_ACCOUNT_ID, amount: fee, fee: 0, net: fee, status: "complete",
      metadata: { withdrawalId, role: "fee", sourceType: "WITHDRAWAL" },
    },
  ]);
  db.prepare(`INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status) VALUES (?, ?, ?, ?, ?, 'complete')`)
    .run(withdrawalId, userId, amount, fee, net);
  if (burn) assert.equal(burnCoins(db, { amount: net, userId, refId: `withdrawal_burn:${withdrawalId}`, internalCarveout: "earned_withdrawal" }).ok, true);
}
