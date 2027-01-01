// server/lib/auctions.js
//
// Phase V1 — auction engine. Time-bound bidding with optional buy-now.
//
// Anti-snipe: a bid landing in the last SNIPE_WINDOW_S seconds extends
// the auction by SNIPE_EXTEND_S seconds (default 60s each).
//
// Currency split (Phase 2b-1, currency-map SB-35): a user-made DTU
// auction/buy-order is a Concord Coin sale and settles ONLY through
// the canonical transaction engine escrow (hold -> release at the
// ruled 6%, money-off refused, never the retired concordia_credits
// column or reward_ledger). A game-made inventory item is gameplay:
// Sparks only, CC refused. Legacy pre-2b holds sitting in the retired
// column are never settled from it — the hold is returned to its
// owner and the sale refuses legacy_hold_not_canonical.

import crypto from "node:crypto";
import logger from "../logger.js";
import { publish as publishRuntimeEvent } from "./runtime/event-bus.js";
import { requireActor, requireOwner } from "./lens-authz.js";
import { calculateFee, MARKETPLACE_FEE_RATE } from "../economy/fees.js";
import { settleTransaction } from "../economy/transaction-engine.js";

const SNIPE_WINDOW_S = Number(process.env.CONCORD_AUCTION_SNIPE_WINDOW_S) || 60;
const SNIPE_EXTEND_S = Number(process.env.CONCORD_AUCTION_SNIPE_EXTEND_S) || 60;
// Fee rate lives in the policy registry; calculateFee prices settlement.

// A DTU can live in three places: the legacy `dtus` table (raw INSERTs by
// some domains, owner in creator_id or owner_user_id), the in-memory
// STATE.dtus map, or its write-behind copy `dtu_store` (both written by
// dtu.create, owner in ownerId/author/userId/createdBy — sometimes stamped
// with the username rather than the user id). The ownership gate has to look
// at all of them or owners can never list a DTU they made in the app.
const OWNER_KEYS = ["ownerId", "owner_user_id", "author", "authorId", "userId", "createdBy", "creator_id"];
function _ownerFromObj(d) {
  if (!d || typeof d !== "object") return null;
  for (const k of OWNER_KEYS) if (typeof d[k] === "string" && d[k]) return d[k];
  return null;
}
function _storeDtu(db, itemId) {
  const mem = globalThis._concordSTATE?.dtus;
  const m = mem && typeof mem.get === "function" ? mem.get(itemId) : null;
  if (m) return { where: "state", dtu: m };
  try {
    const row = db.prepare(`SELECT data FROM dtu_store WHERE id = ?`).get(itemId);
    if (row) return { where: "dtu_store", dtu: JSON.parse(row.data || "{}") };
  } catch { /* dtu_store optional on minimal builds */ }
  return null;
}
/** Owner id of a DTU wherever it lives, or null when the item does not exist. */
export function dtuOwnerOf(db, itemId) {
  try {
    const row = db.prepare(`SELECT creator_id FROM dtus WHERE id = ?`).get(itemId);
    if (row?.creator_id) return row.creator_id;
  } catch { /* dtus table optional on minimal builds */ }
  try {
    const row = db.prepare(`SELECT owner_user_id FROM dtus WHERE id = ?`).get(itemId);
    if (row?.owner_user_id) return row.owner_user_id;
  } catch { /* older dtus schema without owner_user_id */ }
  return _ownerFromObj(_storeDtu(db, itemId)?.dtu);
}
/** Ids a user may appear under as a DTU owner: their id and their username. */
function _selfIds(db, userId) {
  const ids = new Set([userId]);
  try {
    const u = db.prepare(`SELECT username FROM users WHERE id = ?`).get(userId);
    if (u?.username) ids.add(u.username);
  } catch { /* users table optional */ }
  return ids;
}
function _ownsDtu(db, userId, itemId) {
  const owner = dtuOwnerOf(db, itemId);
  return owner != null && _selfIds(db, userId).has(owner);
}

export function createAuction(db, sellerId, opts) {
  if (!db || !sellerId) return { ok: false, error: "missing_inputs" };
  const auth = requireActor({ actor: { userId: sellerId } });
  if (!auth.ok) return { ok: false, error: auth.reason };

  const itemKind = opts?.itemKind === "inventory" ? "inventory" : "dtu";
  if (opts?.currency === "cc" && itemKind === "inventory") {
    return { ok: false, error: "cc_refused_for_gameplay_item" };
  }
  if (opts?.currency === "sparks" && itemKind === "dtu") {
    return { ok: false, error: "sparks_refused_for_dtu_sale" };
  }
  const itemId = String(opts?.itemId || "").trim();
  if (!itemId) return { ok: false, error: "item_id_required" };
  const startCc = Math.max(0, Number(opts?.startCc) || 0);
  const buyoutCc = opts?.buyoutCc != null ? Math.max(startCc, Number(opts.buyoutCc)) : null;
  const durationS = Math.min(Math.max(60, Number(opts?.durationS) || 3600), 86_400);
  const worldId = opts?.worldId || null;
  const title = String(opts?.title || "").slice(0, 120);

  // Ownership gate: the item must exist and belong to the seller.
  if (itemKind === "dtu") {
    const ownerId = dtuOwnerOf(db, itemId);
    if (!ownerId) return { ok: false, error: "item_not_found" };
    if (!_ownsDtu(db, sellerId, itemId)) return { ok: false, error: "not_authorized" };
  } else {
    let qty = 0;
    try {
      qty = Number(db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS qty FROM player_inventory WHERE user_id = ? AND item_id = ?`).get(sellerId, itemId)?.qty) || 0;
    } catch { /* player_inventory table optional on minimal builds */ }
    if (qty < 1) return { ok: false, error: "not_authorized" };
  }

  // One active listing per (seller, item); prevents duplicate escrow/ownership confusion.
  try {
    const dup = db.prepare(`SELECT 1 AS x FROM auctions WHERE seller_user_id = ? AND item_kind = ? AND item_id = ? AND status = 'active'`).get(sellerId, itemKind, itemId);
    if (dup) return { ok: false, error: "already_listed" };
  } catch { /* auctions table optional on minimal builds */ }

  const id = `auc_${crypto.randomBytes(6).toString("hex")}`;
  try {
    db.prepare(`
      INSERT INTO auctions
        (id, seller_user_id, world_id, item_kind, item_id, title, start_cc,
         current_bid_cc, buyout_cc, starts_at, ends_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, unixepoch(), unixepoch() + ?)
    `).run(id, sellerId, worldId, itemKind, itemId, title, startCc, buyoutCc, durationS);
    return { ok: true, auctionId: id };
  } catch (err) {
    return { ok: false, error: err?.message };
  }
}

/**
 * Place a bid. Validates: auction active, bid > current_bid, bid >= start_cc,
 * bidder != seller, wallet has funds. Refunds prior leader's hold.
 * Extends end time if within snipe window.
 *
 * Buy-now: if buyout_cc set AND bid >= buyout_cc, instantly settle.
 */
export function placeBid(db, auctionId, bidderId, amountCc) {
  if (!db || !auctionId || !bidderId) return { ok: false, error: "missing_inputs" };
  const amount = Number(amountCc) || 0;
  if (amount <= 0) return { ok: false, error: "invalid_amount" };

  const a = _getAuction(db, auctionId);
  if (!a) return { ok: false, error: "no_auction" };
  if (a.status !== "active") return { ok: false, error: "not_active" };
  if (a.seller_user_id === bidderId) return { ok: false, error: "cannot_bid_on_own" };
  if (a.ends_at <= Math.floor(Date.now() / 1000)) return { ok: false, error: "expired" };
  if (amount < a.start_cc) return { ok: false, error: "below_start" };
  if (amount <= a.current_bid_cc) return { ok: false, error: "must_exceed_current" };

  if (a.item_kind === "inventory" && !Number.isInteger(amount)) {
    return { ok: false, error: "sparks_amount_must_be_integer" };
  }
  const bidId = `bid_${crypto.randomBytes(6).toString("hex")}`;
  const tx = db.transaction(() => {
    // Hold the new bidder's funds (canonical CC escrow / Sparks).
    const debit = _holdFunds(db, a.item_kind, bidderId, amount,
      `auction_hold:${auctionId}:${bidId}`,
      { auctionId, escrowPayerId: bidderId });
    if (!debit.ok) throw new Error(debit.error || "insufficient_funds");

    // Refund the prior leader's hold (if any). Legacy detection keys
    // on the PRIOR leader's own hold (bidder + exact amount) — the
    // new bidder's just-written canonical hold must never make a
    // legacy leader's retired-column hold look canonical (Audit 1
    // D2: that paid the legacy hold out of the new escrow).
    if (a.leading_bidder_user_id && a.current_bid_cc > 0) {
      const refund = _refundHold(db, a.item_kind, a.leading_bidder_user_id,
        a.current_bid_cc, `auction_hold_refund:${auctionId}:${bidId}`,
        `auction_hold:${auctionId}:`,
        { exactAmount: true, metadata: { auctionId, escrowPayerId: a.leading_bidder_user_id } });
      if (!refund.ok) throw new Error(refund.error || "hold_refund_failed");
      try {
        db.prepare(`
          UPDATE auction_bids SET refunded_at = unixepoch()
          WHERE auction_id = ? AND bidder_user_id = ? AND refunded_at IS NULL
        `).run(auctionId, a.leading_bidder_user_id);
      } catch { /* refund column optional */ }
    }

    // Record the new bid.
    db.prepare(`
      INSERT INTO auction_bids (id, auction_id, bidder_user_id, amount_cc)
      VALUES (?, ?, ?, ?)
    `).run(bidId, auctionId, bidderId, amount);

    // Update auction state.
    const now = Math.floor(Date.now() / 1000);
    const inSnipeWindow = (a.ends_at - now) <= SNIPE_WINDOW_S;
    const newEndsAt = inSnipeWindow ? a.ends_at + SNIPE_EXTEND_S : a.ends_at;
    db.prepare(`
      UPDATE auctions
      SET current_bid_cc = ?, leading_bidder_user_id = ?,
          bid_count = bid_count + 1, ends_at = ?
      WHERE id = ?
    `).run(amount, bidderId, newEndsAt, auctionId);
  });

  try {
    tx();
  } catch (err) {
    return { ok: false, error: err?.message };
  }

  // Buy-now check (outside tx so a settlement failure doesn't roll back the bid).
  const fresh = _getAuction(db, auctionId);
  if (fresh?.buyout_cc && amount >= fresh.buyout_cc) {
    const settlement = settleAuction(db, auctionId, { reason: "buyout" });
    return { ok: true, bid: amount, settled: settlement.ok, settlement };
  }

  return { ok: true, bid: amount, endsAt: fresh.ends_at };
}

/** Seller cancels an auction with no bids. */
export function cancelAuction(db, auctionId, userId) {
  const a = _getAuction(db, auctionId);
  if (!a) return { ok: false, error: "no_auction" };
  if (a.seller_user_id !== userId) return { ok: false, error: "not_authorized" };
  if (a.status !== "active") return { ok: false, error: "not_active" };
  if (a.bid_count > 0) return { ok: false, error: "has_bids" };
  try {
    db.prepare(`UPDATE auctions SET status = 'cancelled', settled_at = unixepoch() WHERE id = ?`).run(auctionId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message };
  }
}

/** Settle: transfer item + pay seller + platform fee + emit. */
export function settleAuction(db, auctionId, opts = {}) {
  const a = _getAuction(db, auctionId);
  if (!a) return { ok: false, error: "no_auction" };
  if (a.status !== "active") return { ok: false, error: "not_active" };

  if (a.bid_count === 0) {
    // No bids → expire.
    try {
      db.prepare(`UPDATE auctions SET status = 'expired', settled_at = unixepoch() WHERE id = ?`).run(auctionId);
    } catch { /* table optional */ }
    return { ok: true, expired: true };
  }

  const winningBid = a.current_bid_cc;
  const { fee: platformFee, net: sellerPayout } = a.item_kind === "inventory"
    ? _sparksSplit(winningBid)
    : calculateFee("MARKETPLACE_PURCHASE", winningBid);
  // Legacy DTU hold (pre-2b, retired column): never settle from it.
  // Return the hold to the leading bidder and cancel — settlement in
  // concordia_credits/reward_ledger has ended. Detection keys on
  // the leader's own hold (bidder + exact amount), never on any
  // hold for the auction (Audit 1 D2). Refund + status transition
  // are atomic, and a failed refund (e.g. missing user) is reported
  // honestly with the auction left active — never a claimed refund
  // of nothing (Audit 1 D7).
  if (a.item_kind === "dtu"
      && !_hasCanonicalHoldFor(db, `auction_hold:${auctionId}:`,
        a.leading_bidder_user_id, winningBid)) {
    let refund;
    try {
      refund = db.transaction(() => {
        const r = _legacyHoldRefund(db, a.leading_bidder_user_id, winningBid,
          `auction_legacy_hold_refund:${auctionId}`);
        if (!r.ok) throw new Error(r.error || "legacy_hold_refund_failed");
        db.prepare(`UPDATE auctions SET status = 'cancelled', settled_at = unixepoch() WHERE id = ?`).run(auctionId);
        return r;
      })();
    } catch (err) {
      return { ok: false, error: err?.message || "legacy_hold_refund_failed", refundedLegacyHold: 0 };
    }
    return { ok: false, error: "legacy_hold_not_canonical", refundedLegacyHold: winningBid };
  }

  const tx = db.transaction(() => {
    // Re-check ownership inside the transaction: a listing created with a valid
    // item can still be stale by settlement time (owner transferred/sold it).
    // If ownership changed, abort before the seller is paid or the item moves.
    if (a.item_kind === "dtu") {
      if (!_ownsDtu(db, a.seller_user_id, a.item_id)) throw new Error("ownership_changed");
    } else {
      const row = db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS qty FROM player_inventory WHERE user_id = ? AND item_id = ?`).get(a.seller_user_id, a.item_id);
      if (!row || row.qty < 1) throw new Error("ownership_changed");
    }

    // Release the hold: seller net + Concord's 4% (canonical CC
    // escrow release, or Sparks net + fee sink for gameplay items).
    const release = _releaseSale(db, a.item_kind, a.seller_user_id,
      winningBid, `auction_settle:${auctionId}`,
      { auctionId, escrowPayerId: a.leading_bidder_user_id });
    if (!release.ok) throw new Error(release.error || "settlement_failed");

    // Transfer item ownership.
    if (a.item_kind === "dtu") {
      const moved = db.prepare(`UPDATE dtus SET creator_id = ? WHERE id = ?`).run(a.leading_bidder_user_id, a.item_id);
      if (!moved?.changes) {
        const hit = _storeDtu(db, a.item_id);
        if (hit) {
          const d = hit.dtu;
          for (const k of OWNER_KEYS) if (k in d) d[k] = a.leading_bidder_user_id;
          d.ownerId = a.leading_bidder_user_id;
          d.updatedAt = new Date().toISOString();
          if (hit.where === "dtu_store") {
            db.prepare(`UPDATE dtu_store SET data = ?, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(d), a.item_id);
          } // the STATE copy is persisted by the dtu write-behind flush
        }
      }
    }
    // inventory transfers handled elsewhere — ownership was re-checked above.

    db.prepare(`UPDATE auctions SET status = 'sold', settled_at = unixepoch() WHERE id = ?`).run(auctionId);

    // D1 — record the sale into the per-item price-history time series.
    try {
      db.prepare(`
        INSERT INTO auction_price_history (item_id, item_kind, world_id, sale_cc, auction_id)
        VALUES (?, ?, ?, ?, ?)
      `).run(a.item_id, a.item_kind || null, a.world_id || null, winningBid, auctionId);
    } catch { /* price-history table optional on a pre-271 build */ }
  });

  try {
    tx();
  } catch (err) {
    if (err?.message === "ownership_changed") {
      // Refund the winning bidder's hold and mark the auction
      // cancelled — atomically, holder-keyed (D2/D7). A failed
      // refund leaves the auction active and says so.
      try {
        db.transaction(() => {
          const r = _refundHold(db, a.item_kind, a.leading_bidder_user_id, winningBid,
            `auction_hold_refund:${auctionId}:ownership`, `auction_hold:${auctionId}:`,
            { exactAmount: true, metadata: { auctionId, escrowPayerId: a.leading_bidder_user_id } });
          if (!r.ok) throw new Error(r.error || "hold_refund_failed");
          db.prepare(`UPDATE auctions SET status = 'cancelled', settled_at = unixepoch() WHERE id = ?`).run(auctionId);
        })();
      } catch (refundErr) {
        return { ok: false, error: "ownership_changed", holdRefundError: refundErr?.message };
      }
      return { ok: false, error: "ownership_changed" };
    }
    return { ok: false, error: err?.message };
  }

  // Realtime emit.
  try {
    globalThis._concordRealtimeEmit?.("auction:settled", {
      auctionId,
      sellerUserId: a.seller_user_id,
      buyerUserId: a.leading_bidder_user_id,
      winningBidCc: winningBid,
      platformFee,
      sellerPayout,
      reason: opts.reason || "expired",
    });
  } catch { /* emit best-effort */ }

  // Concord Runtime — durable half, same gap class as marketplace.purchased
  // and achievement.unlocked: the realtimeEmit above is real-time-only, so
  // a seller or winning bidder offline at the exact settlement moment
  // (very plausible here specifically — auctions settle on a sweep
  // heartbeat, not a live user action) sees nothing, ever. Best-effort
  // after the transaction committed.
  try {
    publishRuntimeEvent("auction.settled", {
      auctionId,
      sellerUserId: a.seller_user_id,
      buyerUserId: a.leading_bidder_user_id,
      winningBidCc: winningBid,
      sellerPayout,
    });
  } catch { /* event-bus publish is best-effort — never affects a real, already-settled auction */ }

  return { ok: true, sold: true, winningBid, sellerPayout, platformFee };
}

export function listActiveAuctions(db, opts = {}) {
  if (!db) return [];
  const limit = Math.min(Math.max(1, opts.limit || 50), 200);
  try {
    return db.prepare(`
      SELECT id, seller_user_id AS sellerUserId, world_id AS worldId,
             item_kind AS itemKind, item_id AS itemId, title,
             start_cc AS startCc, current_bid_cc AS currentBidCc,
             buyout_cc AS buyoutCc, bid_count AS bidCount,
             leading_bidder_user_id AS leadingBidderUserId,
             starts_at AS startsAt, ends_at AS endsAt
      FROM auctions
      WHERE status = 'active' AND ends_at > unixepoch()
      ORDER BY ends_at ASC LIMIT ?
    `).all(limit);
  } catch {
    return [];
  }
}

export function getAuction(db, auctionId) {
  if (!db) return null;
  const a = _getAuction(db, auctionId);
  if (!a) return null;
  let recentBids = [];
  try {
    recentBids = db.prepare(`
      SELECT id, bidder_user_id AS bidderUserId, amount_cc AS amountCc, placed_at AS placedAt
      FROM auction_bids WHERE auction_id = ?
      ORDER BY placed_at DESC LIMIT 20
    `).all(auctionId);
  } catch { /* table optional */ }
  return { ...a, recentBids };
}

/** Settler heartbeat — sweep auctions whose ends_at passed. */
export function sweepEndedAuctions(db) {
  if (!db) return { settled: 0 };
  let settled = 0;
  try {
    const ended = db.prepare(`
      SELECT id FROM auctions
      WHERE status = 'active' AND ends_at <= unixepoch()
      LIMIT 100
    `).all();
    for (const e of ended) {
      const r = settleAuction(db, e.id, { reason: "ended" });
      if (r.ok) settled++;
    }
  } catch (err) {
    logger.debug?.("auctions", "sweep_failed", { error: err?.message });
  }
  return { settled };
}

// ── internal helpers ────────────────────────────────────────────────────

function _getAuction(db, auctionId) {
  try {
    return db.prepare(`SELECT * FROM auctions WHERE id = ?`).get(auctionId) || null;
  } catch {
    return null;
  }
}

// ── currency layer (Phase 2b-1) ─────────────────────────────────────
// DTU = canonical CC escrow via the transaction engine. Inventory =
// gameplay Sparks (integer, users.sparks + sparks_ledger). The
// retired concordia_credits column is touched ONLY to return a
// legacy pre-2b hold to its owner — never to settle a sale.

function _sparksSplit(gross) {
  const fee = Math.round(gross * MARKETPLACE_FEE_RATE);
  return { fee, net: gross - fee };
}

/**
 * Canonical hold held by THIS user under a ref prefix (Audit 1 D2).
 * The debit leg of a canonical hold names its holder in
 * from_user_id; legacy detection must key on the holder's own leg
 * (plus exact amount where the refund equals the hold, e.g.
 * auction bids) — never on any hold for the auction/order, which
 * the counterparty's just-written hold would satisfy.
 */
function _hasCanonicalHoldFor(db, refPrefix, userId, amount = null) {
  if (!userId) return false;
  try {
    const amountClause = amount != null ? " AND ABS(amount - ?) < 0.005" : "";
    const args = [`${refPrefix}%`, userId];
    if (amount != null) args.push(amount);
    const row = db.prepare(
      `SELECT COUNT(*) AS n FROM economy_ledger
       WHERE ref_id LIKE ? AND from_user_id = ?
         AND json_extract(metadata_json, '$.role') = 'debit'${amountClause}`)
      .get(...args);
    return (row?.n || 0) > 0;
  } catch { return false; }
}

function _sparksDebit(db, userId, amount, reason) {
  if (!Number.isInteger(amount) || amount <= 0) return { ok: false, error: "sparks_amount_must_be_integer" };
  const row = db.prepare(`SELECT sparks AS balance FROM users WHERE id = ?`).get(userId);
  if (!row || (Number(row.balance) || 0) < amount) return { ok: false, error: "insufficient_funds" };
  const upd = db.prepare(`UPDATE users SET sparks = sparks - ? WHERE id = ? AND sparks >= ?`)
    .run(amount, userId, amount);
  if (upd.changes !== 1) return { ok: false, error: "insufficient_funds" };
  try {
    db.prepare(`INSERT INTO sparks_ledger (id, user_id, delta, reason, world_id)
      VALUES (?, ?, ?, ?, NULL)`)
      .run(`spk_${crypto.randomBytes(6).toString("hex")}`, userId, -amount, reason);
  } catch { /* sparks_ledger optional on minimal builds */ }
  return { ok: true };
}

function _sparksCredit(db, userId, amount, reason) {
  if (!Number.isInteger(amount) || amount < 0) return { ok: false, error: "sparks_amount_must_be_integer" };
  if (amount === 0) return { ok: true };
  const upd = db.prepare(`UPDATE users SET sparks = sparks + ? WHERE id = ?`)
    .run(amount, userId);
  if (upd.changes !== 1) return { ok: false, error: "seller_wallet_missing" };
  try {
    db.prepare(`INSERT INTO sparks_ledger (id, user_id, delta, reason, world_id)
      VALUES (?, ?, ?, ?, NULL)`)
      .run(`spk_${crypto.randomBytes(6).toString("hex")}`, userId, amount, reason);
  } catch { /* sparks_ledger optional on minimal builds */ }
  return { ok: true };
}

function _holdFunds(db, itemKind, userId, amount, refId, metadata = {}) {
  if (itemKind === "inventory") return _sparksDebit(db, userId, amount, refId);
  const r = settleTransaction(db, {
    type: "marketplace", phase: "hold", payerId: userId, amount, refId,
    // Entity id + escrowPayerId stamp link hold -> release for the
    // payer's books projection (Audit 1 D6).
    metadata: { rail: "auction", ...metadata },
  });
  if (!r.ok && r.error === "insufficient_balance") return { ok: false, error: "insufficient_funds" };
  return r;
}

function _releaseSale(db, itemKind, sellerId, gross, refId, metadata = {}) {
  if (itemKind === "inventory") {
    const { fee, net } = _sparksSplit(gross);
    const credited = _sparksCredit(db, sellerId, net, refId);
    if (!credited.ok) return credited;
    if (fee > 0) {
      try {
        db.prepare(`INSERT INTO sparks_ledger (id, user_id, delta, reason, world_id)
          VALUES (?, '__PLATFORM__', ?, ?, NULL)`)
          .run(`spk_${crypto.randomBytes(6).toString("hex")}`, fee, `${refId}:platform_fee`);
      } catch { /* sparks_ledger optional on minimal builds */ }
    }
    return { ok: true, fee, net };
  }
  return settleTransaction(db, {
    type: "marketplace", phase: "release", payeeId: sellerId,
    amount: gross, refId, metadata: { rail: "auction", ...metadata },
  });
}

function _legacyHoldRefund(db, userId, amount, reason) {
  // Return of a pre-2b hold from the retired column to its owner.
  // This is not settlement: no seller is paid, no fee is taken.
  // Idempotent on the refund reason (Audit 1 D7): the reward_ledger
  // row is the record — a retry after a crash between refund and
  // status update credits nothing twice. A missing user is an
  // honest failure, never a claimed refund. Credit + record land
  // in one transaction (savepoint-nested when already in one).
  if (!userId) return { ok: false, error: "legacy_hold_user_missing" };
  if (!(Number(amount) > 0)) return { ok: false, error: "invalid_amount" };
  const hasRewardLedger = (() => {
    try {
      return !!db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='reward_ledger'").get();
    } catch { return false; }
  })();
  try {
    return db.transaction(() => {
      if (hasRewardLedger) {
        const prior = db.prepare(
          `SELECT id FROM reward_ledger
           WHERE ref_id = ? AND kind = 'legacy_hold_refund'`).get(reason);
        if (prior) return { ok: true, legacy: true, idempotent: true };
      }
      const upd = db.prepare(
        `UPDATE users SET concordia_credits = concordia_credits + ? WHERE id = ?`)
        .run(amount, userId);
      if (upd.changes !== 1) {
        throw new Error("legacy_hold_user_missing");
      }
      if (hasRewardLedger) {
        db.prepare(`INSERT INTO reward_ledger (id, user_id, kind, amount_cc, ts, ref_id)
          VALUES (?, ?, 'legacy_hold_refund', ?, unixepoch(), ?)`)
          .run(`led_${crypto.randomBytes(6).toString("hex")}`, userId, amount, reason);
      }
      return { ok: true, legacy: true, ...(hasRewardLedger ? {} : { legacyLedgerMissing: true }) };
    })();
  } catch (err) {
    return { ok: false, error: err?.message || "legacy_hold_refund_failed" };
  }
}

function _refundHold(db, itemKind, userId, amount, refId, holdRefPrefix, opts = {}) {
  if (itemKind === "inventory") return _sparksCredit(db, userId, amount, refId);
  // Holder-keyed legacy detection (D2): canonical only if THIS
  // user's own hold leg exists under the prefix (exact amount for
  // auction bids, where refund == hold; buy-order refunds may be
  // the unfilled remainder of a larger hold, so holder+ref there).
  const canonical = _hasCanonicalHoldFor(db, holdRefPrefix, userId,
    opts.exactAmount ? amount : null);
  if (!canonical) {
    return _legacyHoldRefund(db, userId, amount, refId);
  }
  return settleTransaction(db, {
    type: "marketplace", phase: "hold_refund", payeeId: userId,
    amount, refId, metadata: { rail: "auction", ...(opts.metadata || {}) },
  });
}

// ──────────────────────────────────────────────────────────────────────
// Phase AC — buy orders (EVE-style)
// ──────────────────────────────────────────────────────────────────────
//
// Symmetric inverse of the sell-side path: buyer escrows
// unit_price × quantity_wanted; sellers atomically fill any quantity up
// to remaining. Cancel/expire refunds the unfilled portion. Buy orders
// aren't time-pressured (no snipe rule); they expire after 7 days by
// default. Same royalty cascade as the sell-side fires on each fill
// when the item is a DTU.

const DEFAULT_BUY_ORDER_TTL_S = 7 * 24 * 60 * 60;

export function placeBuyOrder(db, buyerId, opts = {}) {
  if (!db || !buyerId) return { ok: false, error: "missing_inputs" };
  const {
    worldId = "concordia-hub",
    itemKind = "dtu",
    itemDescriptor,
    itemFilter = null,
    unitPriceCc,
    quantity,
    ttlSeconds = DEFAULT_BUY_ORDER_TTL_S,
  } = opts;

  if (!itemDescriptor) return { ok: false, error: "missing_item_descriptor" };
  if (!Number.isFinite(unitPriceCc) || unitPriceCc <= 0) {
    return { ok: false, error: "invalid_unit_price" };
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { ok: false, error: "invalid_quantity" };
  }
  if (!["dtu", "inventory"].includes(itemKind)) {
    return { ok: false, error: "invalid_item_kind" };
  }

  if (opts.currency === "cc" && itemKind === "inventory") {
    return { ok: false, error: "cc_refused_for_gameplay_item" };
  }
  if (opts.currency === "sparks" && itemKind === "dtu") {
    return { ok: false, error: "sparks_refused_for_dtu_sale" };
  }
  if (itemKind === "inventory" && !Number.isInteger(unitPriceCc)) {
    return { ok: false, error: "sparks_amount_must_be_integer" };
  }
  const total = Math.round(unitPriceCc * quantity * 100) / 100;
  const id = `bo_${crypto.randomBytes(8).toString("hex")}`;
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;

  // Money-hygiene fix (verification-audit campaign, mirrors the G8 fix in
  // fillBuyOrder above): the escrow debit and the order INSERT that records
  // it must land together. Previously the debit ran as a standalone write
  // before the INSERT — a crash between them left the buyer debited with no
  // order row to ever track or refund the escrow against.
  let debitError = null;
  const tx = db.transaction(() => {
    const debit = _holdFunds(db, itemKind, buyerId, total, `buy_order_hold:${id}`,
      { buyOrderId: id, escrowPayerId: buyerId });
    if (!debit.ok) { debitError = debit; throw new Error(debit.error || "insufficient_funds"); }
    db.prepare(`
      INSERT INTO auction_buy_orders
        (id, buyer_user_id, world_id, item_kind, item_descriptor,
         item_filter_json, unit_price_cc, quantity_wanted,
         total_escrow_cc, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, buyerId, worldId, itemKind, itemDescriptor,
      itemFilter ? JSON.stringify(itemFilter) : null,
      unitPriceCc, quantity, total, expiresAt
    );
  });

  try {
    tx();
  } catch (err) {
    if (debitError) return debitError;
    return { ok: false, error: err?.message || "db_error" };
  }

  logger.info?.("auctions", "buy_order_placed", { id, buyerId, total, quantity });
  return { ok: true, buyOrderId: id, escrowCc: total, expiresAt };
}

export function fillBuyOrder(db, buyOrderId, sellerId, quantity) {
  if (!db || !buyOrderId || !sellerId) return { ok: false, error: "missing_inputs" };
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { ok: false, error: "invalid_quantity" };
  }

  try {
    const order = db.prepare(`SELECT * FROM auction_buy_orders WHERE id = ?`).get(buyOrderId);
    if (!order) return { ok: false, error: "no_order" };
    if (order.status === "filled" || order.status === "cancelled" || order.status === "expired") {
      return { ok: false, error: `order_${order.status}` };
    }
    if (order.expires_at < Math.floor(Date.now() / 1000)) {
      return { ok: false, error: "order_expired" };
    }
    if (sellerId === order.buyer_user_id) {
      return { ok: false, error: "self_fill" };
    }

    const remaining = order.quantity_wanted - order.quantity_filled;
    if (remaining <= 0) return { ok: false, error: "already_filled" };

    const fillQty = Math.min(quantity, remaining);
    const payment = Math.round(order.unit_price_cc * fillQty * 100) / 100;
    // Same act, same charge: a buy-order fill is a marketplace sale at
    // the ruled 4% (previously the seller kept 100%).
    const { fee: platformFee, net: sellerPayout } = order.item_kind === "inventory"
      ? _sparksSplit(payment)
      : calculateFee("MARKETPLACE_PURCHASE", payment);
    if (order.item_kind === "dtu"
        && !_hasCanonicalHoldFor(db, `buy_order_hold:${buyOrderId}`, order.buyer_user_id)) {
      return { ok: false, error: "legacy_hold_not_canonical" };
    }

    const newFilled = order.quantity_filled + fillQty;
    const newStatus = newFilled >= order.quantity_wanted ? "filled" : "partial";

    const fillId = `bof_${crypto.randomBytes(8).toString("hex")}`;
    // G8 — atomic fill. The order-state advance, the fill row, and the seller
    // credit must commit as one unit; previously they were three separate
    // statements, so a throw/crash after the UPDATE left the order "filled" but
    // the seller unpaid (lost money). The conditional `quantity_filled = ?`
    // guard also makes the advance single-winner against a concurrent fill.
    const tx = db.transaction(() => {
      const upd = db.prepare(`
        UPDATE auction_buy_orders
        SET quantity_filled = ?, status = ?
        WHERE id = ? AND quantity_filled = ?
      `).run(newFilled, newStatus, buyOrderId, order.quantity_filled);
      if (upd.changes !== 1) throw new Error("concurrent_fill");
      db.prepare(`
        INSERT INTO auction_buy_fills
          (id, buy_order_id, seller_user_id, quantity, unit_price_cc)
        VALUES (?, ?, ?, ?, ?)
      `).run(fillId, buyOrderId, sellerId, fillQty, order.unit_price_cc);
      // Release the escrowed payment: seller net + 4% fee (canonical
      // CC escrow, or Sparks net + fee sink). Checked — a seller with
      // no wallet row rolls the whole fill back.
      const release = _releaseSale(db, order.item_kind, sellerId, payment,
        `buy_order_fill:${fillId}`,
        { buyOrderId, escrowPayerId: order.buyer_user_id });
      if (!release.ok) throw new Error(release.error || "settlement_failed");

      // Ownership + delivery: the seller must actually hand over the item in
      // the same transaction that pays them. No item → the whole fill rolls back.
      if (order.item_kind === "dtu") {
        const item = db.prepare(`SELECT id FROM dtus WHERE id = ? AND creator_id = ?`).get(order.item_descriptor, sellerId);
        if (!item) throw new Error("no_matching_item");
        const moved = db.prepare(`UPDATE dtus SET creator_id = ? WHERE id = ? AND creator_id = ?`).run(order.buyer_user_id, order.item_descriptor, sellerId);
        if (moved.changes !== 1) throw new Error("concurrent_fill");
      } else {
        // INC-103 — key on the real PK (user_id, item_id), not the nullable `id`
        // column. Many live rows have id=NULL, so an UPDATE ... WHERE id=? matched
        // nothing and made every fill fail with concurrent_fill.
        const inv = db.prepare(`SELECT id, quantity FROM player_inventory WHERE user_id = ? AND item_id = ? AND quantity > 0 ORDER BY acquired_at ASC, id ASC LIMIT 1`).get(sellerId, order.item_descriptor);
        if (!inv || inv.quantity < fillQty) throw new Error("insufficient_inventory");
        const dec = db.prepare(`UPDATE player_inventory SET quantity = quantity - ? WHERE user_id = ? AND item_id = ? AND quantity >= ?`).run(fillQty, sellerId, order.item_descriptor, fillQty);
        if (dec.changes !== 1) throw new Error("concurrent_fill");
        const invId = `inv_${crypto.randomBytes(6).toString("hex")}`;
        const buyerUpd = db.prepare(`
          UPDATE player_inventory SET quantity = quantity + ? WHERE user_id = ? AND item_id = ?
        `).run(fillQty, order.buyer_user_id, order.item_descriptor);
        if (buyerUpd.changes === 0) {
          db.prepare(`
            INSERT INTO player_inventory (id, user_id, item_type, item_id, item_name, quantity, quality, acquired_at)
            VALUES (?, ?, 'material', ?, ?, ?, 50, unixepoch())
          `).run(invId, order.buyer_user_id, order.item_descriptor, order.item_descriptor, fillQty);
        }
      }
    });
    try {
      tx();
    } catch (e) {
      if (e?.message === "concurrent_fill") return { ok: false, error: "concurrent_fill" };
      throw e;
    }

    logger.info?.("auctions", "buy_order_filled", {
      buyOrderId, sellerId, fillQty, payment, newStatus,
    });
    return {
      ok: true, fillId, fillQty, payment, platformFee, sellerPayout,
      newStatus, remaining: order.quantity_wanted - newFilled,
    };
  } catch (err) {
    return { ok: false, error: err?.message || "db_error" };
  }
}

export function cancelBuyOrder(db, buyOrderId, buyerId) {
  if (!db || !buyOrderId || !buyerId) return { ok: false, error: "missing_inputs" };
  try {
    const order = db.prepare(`SELECT * FROM auction_buy_orders WHERE id = ?`).get(buyOrderId);
    if (!order) return { ok: false, error: "no_order" };
    if (order.buyer_user_id !== buyerId) return { ok: false, error: "not_owner" };
    if (order.status === "cancelled") return { ok: false, error: "already_cancelled" };
    if (order.status === "filled") return { ok: false, error: "already_filled" };

    const unfilled = order.quantity_wanted - order.quantity_filled;
    const refund = Math.round(order.unit_price_cc * unfilled * 100) / 100;

    // Refund + status transition atomic (D7): a crash between them
    // must not leave a refunded-but-open order that refunds again
    // (the legacy path is also idempotent on its reason).
    db.transaction(() => {
      if (refund > 0) {
        const r = _refundHold(db, order.item_kind, buyerId, refund,
          `buy_order_hold_refund:${buyOrderId}:cancel`, `buy_order_hold:${buyOrderId}`,
          { metadata: { buyOrderId, escrowPayerId: buyerId } });
        if (!r.ok) throw new Error(r.error || "hold_refund_failed");
      }
      db.prepare(`UPDATE auction_buy_orders SET status = 'cancelled' WHERE id = ?`).run(buyOrderId);
    })();
    return { ok: true, refundCc: refund };
  } catch (err) {
    return { ok: false, error: err?.message || "db_error" };
  }
}

export function listOpenBuyOrders(db, opts = {}) {
  try {
    const { worldId, itemDescriptor, limit = 50 } = opts;
    const filters = ["status IN ('open','partial')", "expires_at > unixepoch()"];
    const args = [];
    if (worldId) { filters.push("world_id = ?"); args.push(worldId); }
    if (itemDescriptor) { filters.push("item_descriptor = ?"); args.push(itemDescriptor); }
    args.push(Math.max(1, Math.min(500, limit)));
    return db.prepare(`
      SELECT id, buyer_user_id, world_id, item_kind, item_descriptor,
             unit_price_cc, quantity_wanted, quantity_filled, total_escrow_cc,
             status, posted_at, expires_at
      FROM auction_buy_orders
      WHERE ${filters.join(" AND ")}
      ORDER BY unit_price_cc DESC, posted_at ASC
      LIMIT ?
    `).all(...args);
  } catch {
    return [];
  }
}

/**
 * Sweep expired-but-not-yet-marked buy orders, refund their unfilled
 * portion. Heartbeat-friendly; idempotent.
 */
export function sweepExpiredBuyOrders(db) {
  try {
    const now = Math.floor(Date.now() / 1000);
    const expired = db.prepare(`
      SELECT id, buyer_user_id, item_kind, unit_price_cc, quantity_wanted, quantity_filled
      FROM auction_buy_orders
      WHERE status IN ('open','partial') AND expires_at <= ?
      LIMIT 100
    `).all(now);

    let refunded = 0;
    const markExpired = db.prepare(`UPDATE auction_buy_orders SET status = 'expired' WHERE id = ?`);
    for (const o of expired) {
      const unfilled = o.quantity_wanted - o.quantity_filled;
      const refund = Math.round(o.unit_price_cc * unfilled * 100) / 100;
      try {
        // Refund + expiry atomic per order (D7).
        db.transaction(() => {
          if (refund > 0) {
            const r = _refundHold(db, o.item_kind, o.buyer_user_id, refund,
              `buy_order_hold_refund:${o.id}:expired`, `buy_order_hold:${o.id}`,
              { metadata: { buyOrderId: o.id, escrowPayerId: o.buyer_user_id } });
            if (!r.ok) throw new Error(r.error || "hold_refund_failed");
          }
          markExpired.run(o.id);
        })();
        if (refund > 0) refunded += refund;
      } catch { continue; /* leave open for retry; never strand the hold */ }
    }
    return { ok: true, expired: expired.length, refunded };
  } catch (err) {
    return { ok: false, error: err?.message };
  }
}

// ── D1 / F7.1 — marketplace depth ────────────────────────────────────────────

/** Per-item sale price-history time series (oldest → newest, capped). */
export function getPriceHistory(db, itemId, opts = {}) {
  if (!db || !itemId) return { points: [], stats: null };
  const limit = Math.max(1, Math.min(500, Number(opts.limit) || 100));
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT sale_cc, sold_at FROM auction_price_history
      WHERE item_id = ? ORDER BY sold_at DESC LIMIT ?
    `).all(itemId, limit).reverse();
  } catch { return { points: [], stats: null }; }
  if (rows.length === 0) return { points: [], stats: null };
  const prices = rows.map((r) => r.sale_cc);
  const min = Math.min(...prices), max = Math.max(...prices);
  const avg = prices.reduce((s, p) => s + p, 0) / prices.length;
  const first = prices[0], last = prices[prices.length - 1];
  return {
    points: rows.map((r) => ({ cc: r.sale_cc, at: r.sold_at })),
    stats: {
      count: prices.length,
      min, max, avg: Math.round(avg * 100) / 100, last,
      // appreciation curve: % change first→last sale
      changePct: first > 0 ? Math.round(((last - first) / first) * 1000) / 10 : 0,
    },
  };
}

/**
 * Order-book depth for an item: ask side from active auctions (asc by price),
 * bid side from open buy-orders (desc by price), each aggregated to a level
 * with total quantity — the buy/sell spread display.
 */
export function getMarketDepth(db, itemId) {
  if (!db || !itemId) return { asks: [], bids: [], spread: null };
  let askRows = [], bidRows = [];
  try {
    askRows = db.prepare(`
      SELECT COALESCE(NULLIF(current_bid_cc, 0), start_cc) AS price, COUNT(*) AS qty
      FROM auctions WHERE item_id = ? AND status = 'active'
      GROUP BY price ORDER BY price ASC LIMIT 20
    `).all(itemId);
  } catch { /* auctions optional */ }
  try {
    bidRows = db.prepare(`
      SELECT unit_price_cc AS price, SUM(quantity_wanted - quantity_filled) AS qty
      FROM auction_buy_orders
      WHERE item_descriptor = ? AND status IN ('open','partial')
      GROUP BY unit_price_cc HAVING qty > 0 ORDER BY price DESC LIMIT 20
    `).all(itemId);
  } catch { /* buy-orders optional */ }
  const bestAsk = askRows.length ? askRows[0].price : null;
  const bestBid = bidRows.length ? bidRows[0].price : null;
  const spread = bestAsk != null && bestBid != null ? Math.round((bestAsk - bestBid) * 100) / 100 : null;
  return {
    asks: askRows.map((r) => ({ price: r.price, qty: r.qty })),
    bids: bidRows.map((r) => ({ price: r.price, qty: r.qty })),
    bestAsk, bestBid, spread,
  };
}
