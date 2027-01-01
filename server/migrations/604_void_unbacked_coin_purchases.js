// server/migrations/604_void_unbacked_coin_purchases.js
//
// Takes back the coins that were created without any money behind them: one
// admin mint and one test credit, both on test accounts, $350 in all
// (approved by the owner 2027-01-01). Left alone, the treasury says it holds
// $350 that was never paid in.
//
// Nothing is edited or deleted. Each purchase gets REVERSAL rows that cancel
// it, a 'reversed' line in the status history, and a BURN in the treasury
// events, all tagged void_unbacked:<batch>. down() puts the coins back the
// same way, tagged restore_unbacked:<batch>.
//
// A purchase with any Stripe id on it is never touched. A balance may end up
// below zero where the coins were already spent, and that is right: a
// negative balance can't spend or cash out.

import { randomUUID } from "node:crypto";

const SOURCES = ["f0_scopeA_admin_mint_direct", "test_credit"];
const cents = (n) => Math.round(Number(n || 0) * 100);
const id = (p) => `${p}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
const now = () => new Date().toISOString().replace("T", " ").replace("Z", "");

function has(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
}

function ready(db) {
  return ["economy_ledger", "economy_ledger_status_history", "treasury", "treasury_events"].every((t) => has(db, t));
}

/** Every unbacked purchase: its batch, and the rows (buyer and fee) it wrote. */
function unbackedBatches(db) {
  const rows = db.prepare(`
    SELECT json_extract(metadata_json, '$.batchId') AS batch FROM economy_ledger
    WHERE type = 'TOKEN_PURCHASE' AND status = 'complete' AND to_user_id IS NOT NULL
      AND json_extract(metadata_json, '$.source') IN (${SOURCES.map(() => "?").join(",")})
      AND json_extract(metadata_json, '$.stripePaymentIntentId') IS NULL
      AND json_extract(metadata_json, '$.stripeSessionId') IS NULL
  `).all(...SOURCES);
  return rows.filter((r) => r.batch).map(({ batch }) => ({
    batch,
    rows: db.prepare(`
      SELECT id, type, to_user_id, net FROM economy_ledger
      WHERE json_extract(metadata_json, '$.batchId') = ? AND type IN ('TOKEN_PURCHASE', 'FEE')
        AND status = 'complete' AND to_user_id IS NOT NULL
    `).all(batch),
  }));
}

/** Writes one step (void or restore) for a batch. Does nothing the second time. */
function move(db, { batch, rows }, { tag, event, sign, toStatus, reason }) {
  const ref = `${tag}:${batch}`;
  if (db.prepare("SELECT 1 FROM treasury_events WHERE ref_id = ?").get(ref)) return;
  const at = now();
  const total = rows.reduce((s, r) => s + cents(r.net), 0);
  for (const r of rows) {
    const tx = id("txn");
    db.prepare(`
      INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, ref_id, metadata_json, created_at)
      VALUES (?, 'REVERSAL', ?, ?, ?, 0, ?, 'complete', ?, ?, ?)
    `).run(
      tx, sign < 0 ? r.to_user_id : null, sign < 0 ? null : r.to_user_id, r.net, r.net, ref,
      JSON.stringify({ role: "reversal", originalTxId: r.id, originalType: r.type, reason }), at,
    );
    db.prepare(`
      INSERT INTO economy_ledger_status_history (id, ledger_id, from_status, to_status, reason, actor, compensating_tx_id, ref_id, created_at)
      VALUES (?, ?, ?, ?, ?, 'migration_604', ?, ?, ?)
    `).run(id("lsh"), r.id, sign < 0 ? "complete" : "reversed", toStatus, reason, tx, ref, at);
  }
  const t = db.prepare("SELECT total_usd, total_coins FROM treasury WHERE id = 'treasury_main'").get() || { total_usd: 0, total_coins: 0 };
  const usd = (cents(t.total_usd) + sign * total) / 100;
  const coins = (cents(t.total_coins) + sign * total) / 100;
  db.prepare("UPDATE treasury SET total_usd = ?, total_coins = ?, updated_at = ? WHERE id = 'treasury_main'").run(usd, coins, at);
  db.prepare(`
    INSERT INTO treasury_events (id, event_type, amount, usd_before, usd_after, coins_before, coins_after, ref_id, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id("tev"), event, total / 100, t.total_usd, usd, t.total_coins, coins, ref, JSON.stringify({ userId: rows[0]?.to_user_id, reason }), at);
}

export function up(db) {
  if (!ready(db)) return;
  for (const b of unbackedBatches(db)) {
    move(db, b, { tag: "void_unbacked", event: "BURN", sign: -1, toStatus: "reversed", reason: "created without payment" });
  }
}

export function down(db) {
  if (!ready(db)) return;
  for (const b of unbackedBatches(db)) {
    if (!db.prepare("SELECT 1 FROM treasury_events WHERE ref_id = ?").get(`void_unbacked:${b.batch}`)) continue;
    move(db, b, { tag: "restore_unbacked", event: "MINT", sign: 1, toStatus: "complete", reason: "void undone" });
  }
}
