export const description = "Which machine runs the heartbeat, and the batches it has already sent";

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS heartbeat_worker_lease (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      seen_at INTEGER NOT NULL,
      status_json TEXT NOT NULL DEFAULT '{}',
      items_applied INTEGER NOT NULL DEFAULT 0,
      errors INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS heartbeat_worker_batches (
      batch_id TEXT PRIMARY KEY,
      started_at INTEGER NOT NULL,
      result_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_heartbeat_worker_batches_started ON heartbeat_worker_batches(started_at);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS heartbeat_worker_batches; DROP TABLE IF EXISTS heartbeat_worker_lease;");
}
