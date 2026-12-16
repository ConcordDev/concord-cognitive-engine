// server/migrations/529_byo_slot_limits.js
//
// Bring-your-own-key spending controls, kept across restarts.
//
// A user's per-slot monthly budget cap and requests-per-minute limit, and the
// month's usage the budget is measured against, used to live only in process
// memory (_concordSTATE.byoKeysLens). A restart or deploy silently dropped
// every cap a user had set to protect their own provider bill. These two
// tables hold them (lib/byo-limits.js).
//
//   byo_slot_limits   one row per (user, slot): the caps the user chose.
//                     NULL means "no cap of that kind".
//   byo_usage_monthly one row per (user, slot, UTC month): tokens and the
//                     list-price cost estimate for calls made with the
//                     user's own key. Counts only, never prompt or reply text.
//
// Additive and idempotent.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS byo_slot_limits (
      user_id           TEXT NOT NULL,
      brain_slot        TEXT NOT NULL,
      monthly_usd_cap   REAL,
      monthly_token_cap INTEGER,
      max_per_minute    INTEGER,
      updated_at        INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, brain_slot)
    );
    CREATE TABLE IF NOT EXISTS byo_usage_monthly (
      user_id     TEXT NOT NULL,
      brain_slot  TEXT NOT NULL,
      month       TEXT NOT NULL,
      tokens_in   INTEGER NOT NULL DEFAULT 0,
      tokens_out  INTEGER NOT NULL DEFAULT 0,
      cost_usd    REAL NOT NULL DEFAULT 0,
      calls       INTEGER NOT NULL DEFAULT 0,
      updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, brain_slot, month)
    );
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS byo_usage_monthly; DROP TABLE IF EXISTS byo_slot_limits;");
}
