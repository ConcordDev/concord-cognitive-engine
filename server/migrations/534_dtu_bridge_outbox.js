// The DTU bridge outbox (lib/dtu-bridge/outbox.js#createSqliteStore) creates its own
// table at first use and no migration ever declared it, so a fresh install's schema
// lacked it until the bridge ran, and the schema-drift gate could not see its `key`
// primary key (the gate reads columns from migrations; its lib-CREATE fallback treats
// a column named `key` as the KEY keyword). This declares the same table, column for
// column, so the schema is the same on every box from boot. The lib's
// CREATE TABLE IF NOT EXISTS stays and is a no-op once this has run.
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dtu_bridge_outbox (
      key TEXT PRIMARY KEY,
      table_name TEXT NOT NULL,
      dtu_id TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      pack_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      next_due_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
}
