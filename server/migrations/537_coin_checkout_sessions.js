// Coin checkout sessions, for the $2,000-per-user rolling-24h purchase cap
// (docs/COIN_MONEY_SPEC.md R2/D11). One row per Stripe Checkout session
// opened for coin; the cap counts every row that has not expired, so both
// completed and still-open sessions are inside it.
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS coin_checkout_sessions (
      session_id  TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL,
      coins       INTEGER NOT NULL CHECK(coins > 0),
      status      TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'expired')),
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_coin_checkout_sessions_user
      ON coin_checkout_sessions(user_id, created_at);
  `);
}
