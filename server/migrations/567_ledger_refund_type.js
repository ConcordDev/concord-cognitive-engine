// migrations/567_ledger_refund_type.js
//
// Broaden the economy_ledger type CHECK to admit REFUND (Phase 2b-1).
//
// Live code has written type='REFUND' for years — dispute refunds via
// executeTransfer (routes/disputes.js), account-lifecycle dispute
// refunds, and now the canonical transaction engine's refund type —
// but no migration ever admitted it (002 base list, widened by 372
// STAKE_*, 395 EMERGENT_TRANSFER/ADJUSTMENT/MAKE_GOOD, 399
// BOUNTY_ESCROW/BOUNTY_CLAIM; REFUND missed every time). On a fully
// migrated DB every REFUND insert fails the CHECK and the refund
// transaction rolls back: the operation simply never worked, the
// same bug class 372/395/399 fixed for their types. Found by the
// Phase 2b canonical-engine pin settling a refund against the real
// migration-002 schema.
//
// Pure widening, append-only: table rebuilt (create-new → copy →
// drop → rename → re-index) exactly as 372/395/399, column-for-column
// identical apart from the added REFUND value. No row is rewritten,
// no balance recomputed; refunds remain compensating entries.
// Idempotent + guarded: no-op if the table is absent or REFUND is
// already admitted. Column list tolerates a pre-004 table without
// ref_id by adding it in the rebuild (004's own job, harmless here).

export function up(db) {
  const cur = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name='economy_ledger'",
  ).get();
  if (!cur || !cur.sql || /'REFUND'/.test(cur.sql)) return;

  const cols = db.prepare("PRAGMA table_info(economy_ledger)").all().map(c => c.name);
  const hasRefId = cols.includes("ref_id");

  db.exec(`
    CREATE TABLE economy_ledger_new (
      id            TEXT PRIMARY KEY,
      type          TEXT NOT NULL CHECK(type IN (
        'TOKEN_PURCHASE','TRANSFER','MARKETPLACE_PURCHASE',
        'ROYALTY_PAYOUT','WITHDRAWAL','FEE','REVERSAL','REFUND',
        'STAKE_ESCROW','STAKE_RETURN','STAKE_YIELD','STAKE_PENALTY',
        'EMERGENT_TRANSFER','ADJUSTMENT','MAKE_GOOD',
        'BOUNTY_ESCROW','BOUNTY_CLAIM'
      )),
      from_user_id  TEXT,
      to_user_id    TEXT,
      amount        REAL NOT NULL CHECK(amount > 0),
      fee           REAL NOT NULL DEFAULT 0 CHECK(fee >= 0),
      net           REAL NOT NULL CHECK(net > 0),
      status        TEXT NOT NULL DEFAULT 'complete' CHECK(status IN ('pending','complete','reversed')),
      metadata_json TEXT DEFAULT '{}',
      request_id    TEXT,
      ip            TEXT,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      ref_id        TEXT,
      CHECK(from_user_id IS NOT NULL OR to_user_id IS NOT NULL)
    );
  `);

  db.exec(`
    INSERT INTO economy_ledger_new
      (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, request_id, ip, created_at, ref_id)
    SELECT
      id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, request_id, ip, created_at,
      ${hasRefId ? "ref_id" : "NULL"}
    FROM economy_ledger;
  `);

  db.exec(`DROP TABLE economy_ledger;`);
  db.exec(`ALTER TABLE economy_ledger_new RENAME TO economy_ledger;`);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ledger_from   ON economy_ledger(from_user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ledger_to     ON economy_ledger(to_user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ledger_type   ON economy_ledger(type);
    CREATE INDEX IF NOT EXISTS idx_ledger_status ON economy_ledger(status);
    CREATE INDEX IF NOT EXISTS idx_ledger_time   ON economy_ledger(created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_ref_id_debit
      ON economy_ledger(ref_id)
      WHERE ref_id IS NOT NULL AND json_extract(metadata_json, '$.role') = 'debit';
  `);
}
