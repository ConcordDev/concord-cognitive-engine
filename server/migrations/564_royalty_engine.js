// migrations/564_royalty_engine.js
// Phase 2a-3 (owner rulings 2026-12-26): one royalty engine.
// Durable state for citation weights (recorded at registration,
// immutable), micro-royalty accrual (>= $1 credits balance, never
// expires), invalid-recipient escrow, and refund future-earnings
// offsets. Append-only: no existing table or row is rewritten;
// citation_weight defaults to the equal-weight default (1) for
// lineage recorded before weights existed.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS royalty_accruals (
      recipient_id TEXT PRIMARY KEY,
      accrued_cents INTEGER NOT NULL DEFAULT 0 CHECK(accrued_cents >= 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS royalty_allocations (
      id TEXT PRIMARY KEY,
      source_tx_id TEXT,
      content_id TEXT,
      recipient_id TEXT,
      recipient_content_id TEXT,
      generation INTEGER NOT NULL,
      citation_weight REAL NOT NULL DEFAULT 1,
      rate REAL NOT NULL,
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      credited_cents INTEGER NOT NULL DEFAULT 0,
      accrued_cents INTEGER NOT NULL DEFAULT 0,
      escrow_cents INTEGER NOT NULL DEFAULT 0,
      offset_cents INTEGER NOT NULL DEFAULT 0,
      reversed_cents INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      seller_id TEXT,
      ledger_entry_id TEXT,
      policy_version TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_royalty_alloc_source
      ON royalty_allocations(source_tx_id);
    CREATE INDEX IF NOT EXISTS idx_royalty_alloc_recipient
      ON royalty_allocations(recipient_id, status);
    CREATE TABLE IF NOT EXISTS royalty_offsets (
      recipient_id TEXT NOT NULL,
      beneficiary_id TEXT NOT NULL,
      offset_cents INTEGER NOT NULL DEFAULT 0 CHECK(offset_cents >= 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (recipient_id, beneficiary_id)
    );
  `);
  for (const table of ["royalty_lineage", "creative_artifact_derivatives"]) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (cols.length && !cols.some((c) => c.name === "citation_weight")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN citation_weight REAL NOT NULL DEFAULT 1`);
    }
  }
}

export function down(db) {
  // Accrual/escrow/offset balances are creator liabilities — dropping
  // them would destroy owed money, so down() only removes the empty
  // allocation audit table shape if it carries no rows. In practice
  // this migration is not rolled back; corrections are compensating
  // entries (royalty-engine reverseRoyalties).
  const n = db.prepare("SELECT COUNT(*) AS n FROM royalty_allocations").get()?.n ?? 0;
  if (n === 0) db.exec("DROP TABLE IF EXISTS royalty_allocations");
}
