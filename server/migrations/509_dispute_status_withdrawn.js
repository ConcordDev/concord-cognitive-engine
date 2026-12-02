// Migration 509 — FIX-disputes-003 / GB-1649: admit 'withdrawn' in the
// disputes status CHECK.
//
// Migration 020 created disputes with a status CHECK that enumerates
// 'open', 'under_review', 'mediation', 'resolved', 'escalated',
// 'dismissed' — but not 'withdrawn', the terminal status the withdraw
// route writes. On a real migrated database the withdraw UPDATE violates
// the CHECK and the route answers 500. DISPUTE_STATUSES (constants)
// already admits 'withdrawn'; the table now matches.
//
// SQLite doesn't support ALTER TABLE … DROP CONSTRAINT, so we follow
// migration 125's table-recreate dance: probe the schema, rename, create
// with the extended CHECK, copy, drop, and recreate the two indexes.

export function up(db) {
  const tableSql = db.prepare(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='disputes'`,
  ).get()?.sql || "";
  const hasCheck = /CHECK\s*\(\s*status\s+IN\s*\(/i.test(tableSql);
  const admitsWithdrawn = /'withdrawn'/.test(tableSql);
  if (!hasCheck || admitsWithdrawn) {
    return; // nothing to do
  }

  db.pragma("foreign_keys = OFF");
  try {
    const tx = db.transaction(() => {
      const newSql = tableSql.replace(
        /CHECK\s*\(\s*status\s+IN\s*\(([^)]+)\)\s*\)/i,
        (_full, inner) => `CHECK (status IN (${inner.trim()}, 'withdrawn'))`,
      );
      db.exec("ALTER TABLE disputes RENAME TO _disputes_old_509");
      db.exec(newSql);
      db.exec("INSERT INTO disputes SELECT * FROM _disputes_old_509");
      db.exec("DROP TABLE _disputes_old_509");
      db.exec("CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes(status)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_disputes_type ON disputes(dispute_type)");
    });
    tx();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}
