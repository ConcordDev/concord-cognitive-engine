// migrations/565_fee_distributions_unique_source.js
// Phase 2a Audit 1 A2: allocation of distributable fee profit is
// idempotent by sourceTxId. Unique index so a replayed allocation
// cannot double-credit treasury/operating/payroll at the schema
// level. Append-only; if legacy duplicate rows exist the index
// creation is skipped (fee-split.js check-first still guards) rather
// than rewriting history.

export function up(db) {
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_fee_dist_source_unique
      ON fee_distributions(source_tx_id)`);
  } catch { /* table absent on minimal builds, or legacy duplicates */ }
}

export function down(db) {
  db.exec(`DROP INDEX IF EXISTS idx_fee_dist_source_unique`);
}
