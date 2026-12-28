// migrations/569_treasury_ops_status_history.js
// Phase 3-1 (operable): treasury/reserve/disbursement tables + append-only
// ledger status history. Ledger rows are never UPDATE-in-place again
// (doc 16 amendment E: corrections are compensating entries); status
// transitions land here, immutable at schema level. Audit log likewise
// immutable. Append-only migration; idempotent IF NOT EXISTS.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS economy_ledger_status_history (
      id TEXT PRIMARY KEY,
      ledger_id TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      reason TEXT,
      actor TEXT,
      compensating_tx_id TEXT,
      ref_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_status_history_ledger
      ON economy_ledger_status_history(ledger_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_status_history_ref
      ON economy_ledger_status_history(ref_id, ledger_id) WHERE ref_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS treasury_burn_actuals (
      id TEXT PRIMARY KEY,
      month TEXT NOT NULL,
      outflow_cents INTEGER NOT NULL CHECK(outflow_cents >= 0),
      reconciled INTEGER NOT NULL DEFAULT 0,
      source TEXT,
      recorded_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_treasury_burn_month
      ON treasury_burn_actuals(month, created_at);

    CREATE TABLE IF NOT EXISTS treasury_reserve_snapshots (
      id TEXT PRIMARY KEY,
      ref_id TEXT UNIQUE,
      as_of TEXT,
      segregated_cash_cents INTEGER NOT NULL,
      excluded_json TEXT NOT NULL DEFAULT '{}',
      burn_monthly_cents INTEGER NOT NULL,
      burn_basis TEXT NOT NULL,
      reserve_months REAL,
      stage_id TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      recorded_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS treasury_disbursements (
      id TEXT PRIMARY KEY,
      ref_id TEXT UNIQUE NOT NULL,
      from_account TEXT NOT NULL,
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      purpose TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'requested'
        CHECK(status IN ('requested','approved','executed','rejected')),
      approved_by TEXT,
      approved_at TEXT,
      receipt_ref TEXT,
      ledger_tx_id TEXT,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS treasury_audit_log (
      id TEXT PRIMARY KEY,
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_treasury_audit_entity
      ON treasury_audit_log(entity, entity_id, created_at);

    CREATE TRIGGER IF NOT EXISTS trg_ledger_status_history_immutable_update
      BEFORE UPDATE ON economy_ledger_status_history
      BEGIN SELECT RAISE(ABORT, 'economy_ledger_status_history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_ledger_status_history_immutable_delete
      BEFORE DELETE ON economy_ledger_status_history
      BEGIN SELECT RAISE(ABORT, 'economy_ledger_status_history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_treasury_audit_immutable_update
      BEFORE UPDATE ON treasury_audit_log
      BEGIN SELECT RAISE(ABORT, 'treasury_audit_log is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_treasury_audit_immutable_delete
      BEFORE DELETE ON treasury_audit_log
      BEGIN SELECT RAISE(ABORT, 'treasury_audit_log is immutable'); END;
  `);
}

export function down() {
  // Financial history tables are not dropped on rollback (amendment E).
}
