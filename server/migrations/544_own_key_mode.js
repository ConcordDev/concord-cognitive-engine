// server/migrations/544_own_key_mode.js
//
// "Use my own key" as its own per-account choice (lib/own-key.js), separate
// from brain_mode. 'off' for everyone, so nobody's saved key starts being
// spent without them turning it on.

export function up(db) {
  const cols = db.prepare("PRAGMA table_info(users)").all();
  if (!cols.length || cols.some((c) => c.name === "own_key_mode")) return;
  db.exec("ALTER TABLE users ADD COLUMN own_key_mode TEXT NOT NULL DEFAULT 'off' CHECK (own_key_mode IN ('off','stop','allowance'))");
}

export function down(_db) { /* append-only: leave the column */ }
