// server/migrations/526_byok_key_id.js
//
// BYOK versioned master keys: record which master key wrapped each saved
// provider key, so an operator can see what a rotation still has to re-wrap
// (lib/byo-crypto.js keyIdOf; scripts/byok-rotate.mjs). The key id also
// travels inside the ciphertext itself (BYOv3 framing), so reading never
// depends on this column; it is for rotation and for the status counts.
//
// Every key saved before this migration was wrapped under JWT_SECRET (key
// id "jwt"). Additive and idempotent: one nullable column, backfilled for
// rows that hold a key. No ciphertext is read or changed.

export function up(db) {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_brain_overrides'").get();
  if (!table) return;
  const cols = db.prepare("PRAGMA table_info(user_brain_overrides)").all().map((c) => c.name);
  if (!cols.includes("key_id")) db.exec("ALTER TABLE user_brain_overrides ADD COLUMN key_id TEXT");
  db.exec("UPDATE user_brain_overrides SET key_id = 'jwt' WHERE key_id IS NULL AND encrypted_key IS NOT NULL");
}

export function down(db) {
  const cols = db.prepare("PRAGMA table_info(user_brain_overrides)").all().map((c) => c.name);
  if (cols.includes("key_id")) db.exec("ALTER TABLE user_brain_overrides DROP COLUMN key_id");
}
