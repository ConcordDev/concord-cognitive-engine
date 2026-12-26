// Launch waitlist (2026-12-26): contacts captured on /packed while the
// CONCORD_CAPACITY_GATE env switch routes anonymous sign-ups there.
// 563 because 561 is reserved by the open shared-computers draft PR and
// 562 is already on main. Contact is stored normalized (lower-cased
// email or @handle); the IP is stored only as a SHA-256 hash for rate
// limiting. No email is sent from this table by the capture route.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS launch_waitlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contact TEXT NOT NULL UNIQUE,
      contact_kind TEXT NOT NULL CHECK (contact_kind IN ('email', 'handle')),
      ip_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_launch_waitlist_ip_created
      ON launch_waitlist (ip_hash, created_at);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS launch_waitlist");
}
