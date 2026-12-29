// Model editor AI usage ledger: persisted per-user credit reservations for
// the optional retexture/remesh operations. Rows are reserved atomically
// with the Sparks debit, committed only when the result is saved, and
// refunded on failure — the cap survives restarts and concurrency.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_editor_ai_usage (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      op TEXT NOT NULL,
      credits INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'reserved',
      created_at INTEGER NOT NULL,
      settled_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_model_editor_ai_usage_user
      ON model_editor_ai_usage (user_id, created_at);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS model_editor_ai_usage");
}
