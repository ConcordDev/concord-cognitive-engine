// migrations/580_signup_attributions.js
// Durable first-touch signup attribution: valid referral code, or an
// organic round-robin assignee. Codes/assignees are env-configured;
// no operator identities live in the schema. Append-only.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signup_attributions (
      user_id TEXT PRIMARY KEY,
      ref_code TEXT,
      assignee TEXT,
      source TEXT NOT NULL CHECK(source IN ('referral','organic')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS referral_assignment_cursor (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      cursor INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO referral_assignment_cursor (id, cursor) VALUES (1, 0);
  `);
}

export function down() {
  // Attribution history; not dropped on rollback.
}
