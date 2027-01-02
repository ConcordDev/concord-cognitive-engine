export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS http_idempotency_keys (
      user_scope TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      method TEXT NOT NULL,
      request_path TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'completed')),
      response_status INTEGER,
      response_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      PRIMARY KEY (user_scope, idempotency_key)
    );

    CREATE INDEX IF NOT EXISTS idx_http_idempotency_completed
      ON http_idempotency_keys (completed_at);
  `);
}

export function down(db) {
  db.exec(`
    DROP INDEX IF EXISTS idx_http_idempotency_completed;
    DROP TABLE IF EXISTS http_idempotency_keys;
  `);
}
