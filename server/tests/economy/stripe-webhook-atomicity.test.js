/**
 * Pinning test for stripe.js's transfer.reversed atomicity
 * (verification-audit campaign, money-txn-hygiene finding; contract updated
 * for docs/COIN_MONEY_SPEC.md P0).
 *
 * `_reverseConnectTransfer` reverses the withdrawal's own ledger rows, marks
 * the withdrawal 'cancelled' and re-mints the returned cash, all in one
 * transaction. A failure at any step must leave nothing half-applied: no
 * withdrawal marked cancelled with its debit still standing, and no debit
 * reversed while the withdrawal still reads 'complete'.
 *
 * Run: node --test server/tests/economy/stripe-webhook-atomicity.test.js
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Settlement subject: purchases/payouts must move here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";

import { _reverseConnectTransfer } from "../../economy/stripe.js";
import { getBalance } from "../../economy/balances.js";
import { migratedDb, seedPaidOut } from "./_paid-out-withdrawal.js";

function armRunFailureAtOccurrence(db, matchSql, occurrence) {
  const origPrepare = db.prepare.bind(db);
  let count = 0;
  db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    if (matchSql.test(sql)) {
      count += 1;
      if (count === occurrence) {
        return {
          run: () => { throw new Error(`simulated_failure_at_occurrence_${occurrence}`); },
          get: (...args) => stmt.get(...args),
          all: (...args) => stmt.all(...args),
        };
      }
    }
    return stmt;
  };
}

describe("stripe.js transfer.reversed atomicity", () => {
  it("rolls back the ledger reversal when the withdrawal status update fails", async () => {
    const db = await migratedDb();
    seedPaidOut(db);
    const before = getBalance(db, "creator").balance;

    armRunFailureAtOccurrence(db, /UPDATE economy_withdrawals SET status = 'cancelled'/, 1);
    assert.throws(() => _reverseConnectTransfer(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" }));

    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_1'").get().status, "complete");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM economy_ledger WHERE status = 'reversed'").get().c, 0,
      "the debit reversal must roll back with the failed status update");
    assert.equal(getBalance(db, "creator").balance, before);
  });

  it("rolls back everything when the treasury re-mint fails", async () => {
    const db = await migratedDb();
    seedPaidOut(db);
    db.exec(`CREATE TRIGGER fail_mint BEFORE INSERT ON treasury_events
             WHEN NEW.event_type = 'MINT' BEGIN SELECT RAISE(ABORT, 'treasury_write_failed'); END;`);
    assert.throws(() => _reverseConnectTransfer(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" }),
      /remint_failed/);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_1'").get().status, "complete");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM economy_ledger WHERE status = 'reversed'").get().c, 0);
  });

  it("control: succeeds end-to-end with no induced failure", async () => {
    const db = await migratedDb();
    seedPaidOut(db);
    const r = _reverseConnectTransfer(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" });
    assert.equal(r.ok, true);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_1'").get().status, "cancelled");
    // Phase 3-1 append-only: originals untouched (still 'complete'),
    // reversal recorded in status history + compensating entries.
    const reversed = db.prepare("SELECT type FROM economy_ledger WHERE status = 'reversed' ORDER BY type").all().map((x) => x.type);
    assert.deepEqual(reversed, []);
    const history = db.prepare(`SELECT l.type FROM economy_ledger_status_history h
      JOIN economy_ledger l ON l.id = h.ledger_id WHERE h.to_status = 'reversed' ORDER BY l.type`).all().map((x) => x.type);
    assert.deepEqual(history, ["FEE", "WITHDRAWAL"]);
    const audit = db.prepare("SELECT details FROM audit_log WHERE action = 'withdrawal_payout_reversed'").get();
    assert.match(audit.details, /tr_1/, "the Stripe transfer id is recorded");
  });
});
