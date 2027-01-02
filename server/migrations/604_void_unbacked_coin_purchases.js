// server/migrations/604_void_unbacked_coin_purchases.js
//
// Takes back the coins that were created without any money behind them: one
// admin mint and one test credit, both on test accounts, $350 in all
// (approved by the owner 2027-01-01). Left alone, the treasury says it holds
// $350 that was never paid in.
//
// The minted coins were used once, to buy a test listing from another test
// account. That sale is undone too (approved by the owner 2027-01-01), or the
// seller would keep coins with nothing behind them. Only a sale of a
// "f0scopeA_content_" listing to the minted account counts as that test.
//
// Nothing in the ledger is edited or deleted. Each purchase gets REVERSAL rows that cancel
// it, a 'reversed' line in the status history, and a BURN in the treasury
// events, all tagged void_unbacked:<batch>. down() puts the coins back the
// same way, tagged restore_unbacked:<batch>. The sale's rows are tagged
// void_test_sale:<batch> and restore_test_sale:<batch>, and its purchase
// record moves to REFUNDED and back, with a line in its own history.
//
// A purchase with any Stripe id on it is never touched. A balance may end up
// below zero where the coins were spent any other way, and that is right: a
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

/** The test sales the minted coins paid for, each with its buyer, seller and fee rows. */
function testSales(db) {
  if (!has(db, "marketplace_economy_listings")) return [];
  const sales = db.prepare(`
    SELECT json_extract(s.metadata_json, '$.batchId') AS batch, json_extract(s.metadata_json, '$.purchaseId') AS purchase
    FROM economy_ledger s
    JOIN marketplace_economy_listings l ON l.id = json_extract(s.metadata_json, '$.listingId') AND l.seller_id = s.to_user_id
    WHERE s.type = 'MARKETPLACE_PURCHASE' AND s.status = 'complete' AND json_extract(s.metadata_json, '$.role') = 'debit'
      AND substr(l.content_id, 1, 17) = 'f0scopeA_content_'
      AND EXISTS (SELECT 1 FROM economy_ledger m WHERE m.type = 'TOKEN_PURCHASE' AND m.to_user_id = s.from_user_id
        AND json_extract(m.metadata_json, '$.source') = 'f0_scopeA_admin_mint_direct')
  `).all();
  return sales.filter((s) => s.batch).map((s) => ({
    ...s,
    rows: db.prepare(`
      SELECT id, type, from_user_id, to_user_id, amount, net, json_extract(metadata_json, '$.role') AS role FROM economy_ledger
      WHERE json_extract(metadata_json, '$.batchId') = ? AND type IN ('MARKETPLACE_PURCHASE', 'FEE') AND status = 'complete'
    `).all(s.batch),
  }));
}

const done = (db, ref) => Boolean(db.prepare("SELECT 1 FROM economy_ledger WHERE ref_id = ?").get(ref));

/** Undoes (or puts back) one test sale: the buyer's whole price, the seller's share and the platform's fee. */
function moveSale(db, { batch, purchase, rows }, { tag, back, purchaseTo, reason }) {
  const ref = `${tag}:${batch}`, at = now();
  if (done(db, ref)) return;
  // Already refunded some other way: undoing it again would pay it back twice.
  const ours = `void_test_sale:${batch}`;
  if (rows.some((r) => db.prepare("SELECT 1 FROM economy_ledger_status_history WHERE ledger_id = ? AND to_status = 'reversed' AND ref_id IS NOT ?").get(r.id, ours))) return;
  for (const r of rows) {
    // The "debit" row is the buyer paying; the others each credit one account.
    const payer = r.role === "debit", who = payer ? r.from_user_id : r.to_user_id, value = payer ? r.amount : r.net;
    const gets = payer === !back, tx = id("txn");
    db.prepare(`
      INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, ref_id, metadata_json, created_at)
      VALUES (?, 'REVERSAL', ?, ?, ?, 0, ?, 'complete', ?, ?, ?)
    `).run(
      tx, gets ? null : who, gets ? who : null, value, value, ref,
      JSON.stringify({ role: "reversal", originalTxId: r.id, originalType: r.type, purchaseId: purchase, reason }), at,
    );
    db.prepare(`
      INSERT INTO economy_ledger_status_history (id, ledger_id, from_status, to_status, reason, actor, compensating_tx_id, ref_id, created_at)
      VALUES (?, ?, ?, ?, ?, 'migration_604', ?, ?, ?)
    `).run(id("lsh"), r.id, back ? "reversed" : "complete", back ? "complete" : "reversed", reason, tx, ref, at);
  }
  if (!has(db, "purchases") || !has(db, "purchase_status_history")) return;
  const was = db.prepare("SELECT status FROM purchases WHERE purchase_id = ?").get(purchase)?.status;
  if (!was || was === purchaseTo) return;
  db.prepare("UPDATE purchases SET status = ?, updated_at = ? WHERE purchase_id = ?").run(purchaseTo, at, purchase);
  db.prepare(`
    INSERT INTO purchase_status_history (id, purchase_id, from_status, to_status, reason, actor, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, 'migration_604', ?, ?)
  `).run(id("txn"), purchase, was, purchaseTo, reason, JSON.stringify({ ref }), at);
}

export function up(db) {
  if (!ready(db)) return;
  for (const s of testSales(db)) {
    moveSale(db, s, { tag: "void_test_sale", back: false, purchaseTo: "REFUNDED", reason: "test sale paid with coins created without payment" });
  }
  for (const b of unbackedBatches(db)) {
    move(db, b, { tag: "void_unbacked", event: "BURN", sign: -1, toStatus: "reversed", reason: "created without payment" });
  }
}

export function down(db) {
  if (!ready(db)) return;
  for (const s of testSales(db)) {
    if (done(db, `void_test_sale:${s.batch}`)) moveSale(db, s, { tag: "restore_test_sale", back: true, purchaseTo: "FULFILLED", reason: "void undone" });
  }
  for (const b of unbackedBatches(db)) {
    if (!db.prepare("SELECT 1 FROM treasury_events WHERE ref_id = ?").get(`void_unbacked:${b.batch}`)) continue;
    move(db, b, { tag: "restore_unbacked", event: "MINT", sign: 1, toStatus: "complete", reason: "void undone" });
  }
}
