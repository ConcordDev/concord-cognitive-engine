// migrations/570_recon_fraud_velocity.js
// Phase 3-2 (operable): ledger<->Stripe reconciliation events/diffs,
// risk holds. Fraud reserve balance itself is ledger-derived
// (__FRAUD_RESERVE__ account); velocity is computed from ledger +
// withdrawals. Append-only migration; idempotent.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stripe_recon_events (
      id TEXT PRIMARY KEY,
      stripe_event_id TEXT UNIQUE NOT NULL,
      event_type TEXT NOT NULL,
      object_id TEXT,
      amount_cents INTEGER,
      currency TEXT,
      ledger_ref_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('matched','diff','parked_out_of_order','duplicate')),
      details_json TEXT NOT NULL DEFAULT '{}',
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_stripe_recon_ref ON stripe_recon_events(ledger_ref_id);

    CREATE TABLE IF NOT EXISTS recon_diffs (
      id TEXT PRIMARY KEY,
      dedupe_key TEXT UNIQUE NOT NULL,
      kind TEXT NOT NULL,
      stripe_event_id TEXT,
      ledger_tx_id TEXT,
      ledger_ref_id TEXT,
      expected_cents INTEGER,
      actual_cents INTEGER,
      details_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
      resolved_by TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_recon_diffs_status ON recon_diffs(status, kind);

    CREATE TABLE IF NOT EXISTS risk_holds (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      placed_by TEXT NOT NULL,
      released_by TEXT,
      released_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_risk_holds_user ON risk_holds(user_id, released_at);
  `);
}

export function down() {
  // Reconciliation history is not dropped on rollback.
}
