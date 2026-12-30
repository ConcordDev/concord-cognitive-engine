// server/domains/staking.js
// RETIRED (Phase 1 slice 6, 2026-12-26 rulings — never-touch staking/yield):
// no new stakes, no yield accrual or payout, no early-exit penalty, no
// compounding. Existing positions return principal in full via
// redeem_stake/early_unstake; yield already paid is not clawed back from
// innocent holders. Historical rows/earnings remain readable for records.
// Staking lens — CC staking products: pools, positions, auto-compound,
// early-unstake with penalty, earnings ledger, APR history, liquid-staking
// receipt tokens, and maturity reminders.
//
// MONEY IS REAL. Positions persist in `staking_positions` / `staking_receipts`
// (migration 371) and every principal/yield movement is a real double-entry
// row in `economy_ledger`:
//   - open_stake     : principal escrowed  user → staking_escrow   (STAKE_ESCROW)
//   - redeem_stake   : principal returned  staking_escrow → user   (STAKE_RETURN)
//                      + yield paid         __PLATFORM__ → user      (STAKE_YIELD)
//   - early_unstake  : principal-penalty   staking_escrow → user   (STAKE_RETURN)
//                      + penalty            staking_escrow → __PLATFORM__ (STAKE_PENALTY)
//   - compound_now   : yield               __PLATFORM__ → staking_escrow (STAKE_YIELD)
//
// Yield is funded from the platform fee wallet (__PLATFORM__), which accrues the
// treasury share of marketplace fees — so APR is honestly variable AND
// conservation holds: NO CC is minted. When the fee wallet cannot fully fund a
// yield, only the affordable portion is paid and the shortfall is reported —
// never fabricated. A position's escrowed principal is durably recorded, so a
// restart never strands CC in escrow with no position to redeem it.
//
// This replaces the pre-2026-07 implementation, which kept all state in
// globalThis Maps and moved NO real CC (open "locked" an undebited principal;
// redeem "returned" principal+yield that was never credited).
//
// Handlers never throw — every path is wrapped in try/catch and returns
// { ok: boolean, result?, error? }.

import { registerLensExportProvider } from "../lib/lens-export.js";
import { getBalance } from "../economy/balances.js";
import { recordTransaction } from "../economy/ledger.js";
import { PLATFORM_ACCOUNT_ID } from "../economy/fees.js";

const DAY = 86400;

// The account that holds escrowed principal while a position is locked. Not a
// user — a ledger account, exactly like PLATFORM_ACCOUNT_ID.
const STAKING_ESCROW_ID = "staking_escrow";

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function accruedYieldRow(_row, _now) {
  // Retired: accrual is zero. (final_yield_cc on already-redeemed rows is
  // historical record, shown as-is by publicPositionRow.)
  return 0;
}

const RETIRED = Object.freeze({
  ok: false, error: "staking_retired",
  message: "Staking is retired. No new stakes or yield; existing principal can be withdrawn in full.",
});

// ── DB helpers ────────────────────────────────────────────────────────────
function hasStakingTables(db) {
  try {
    return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='staking_positions'").get();
  } catch { return false; }
}

// Move CC as a single double-entry ledger row. type is NEVER 'TRANSFER'/
// 'MARKETPLACE_PURCHASE' (those use the two-row pattern excluded by
// CREDIT_ROW_PREDICATE); a plain both-sided row credits `to` and debits `from`
// by `amount`, conserving. fee=0 always here.
function moveCC(db, { type, from, to, amount, refId, meta }) {
  recordTransaction(db, {
    type, from, to, amount, net: amount, fee: 0, status: "complete",
    refId, metadata: meta || {},
  });
}

function publicPositionRow(row, now) {
  const accrued = row.status === "active" ? accruedYieldRow(row, now) : row.final_yield_cc;
  return {
    id: row.id,
    poolId: row.pool_id,
    poolName: row.pool_name,
    principalCc: row.principal_cc,
    stakeMonths: row.stake_months,
    lockedAt: row.locked_at,
    unlocksAt: row.unlocks_at,
    yieldRateBps: row.yield_rate_bps,
    accruedYieldCc: accrued,
    autoCompound: !!row.auto_compound,
    status: row.status,
    receiptTokenId: row.receipt_token_id || null,
    compoundCount: row.compound_count || 0,
    unlocked: now >= row.unlocks_at,
  };
}

export function stakingExportRows(ctx) {
  const db = ctx?.db;
  const userId = ctx?.actor?.userId || ctx?.userId || ctx?.actor?.id || null;
  if (!db || !userId || !hasStakingTables(db)) return [];
  const now = Math.floor(Date.now() / 1000);
  const rows = [];
  let positions = [];
  try {
    positions = db.prepare("SELECT * FROM staking_positions WHERE user_id=? ORDER BY locked_at DESC").all(userId);
  } catch {
    return [];
  }
  for (const r of positions) {
    const pub = publicPositionRow(r, now);
    rows.push({
      id: pub.id,
      type: "staking-position",
      title: `${pub.poolName || "Stake"} · ${pub.principalCc} CC`,
      createdAt: pub.lockedAt,
      updatedAt: pub.unlocksAt,
      data: pub,
    });
    if (r.status === "redeemed" && Number(r.final_yield_cc) > 0) {
      rows.push({
        id: `earn_${r.id}`,
        type: "staking-earning",
        title: `Yield ${r.final_yield_cc} CC`,
        createdAt: r.redeemed_at || r.locked_at,
        updatedAt: r.redeemed_at || r.locked_at,
        data: { stakeId: r.id, poolId: r.pool_id, yieldCc: r.final_yield_cc, kind: "stake_redeemed" },
      });
    }
    if (r.status === "early_exited") {
      rows.push({
        id: `earn_${r.id}`,
        type: "staking-earning",
        title: `Early exit penalty ${r.penalty_cc || 0} CC`,
        createdAt: r.exited_at || r.locked_at,
        updatedAt: r.exited_at || r.locked_at,
        data: { stakeId: r.id, poolId: r.pool_id, penaltyCc: r.penalty_cc || 0, kind: "early_unstake" },
      });
    }
  }
  try {
    const receipts = db.prepare("SELECT * FROM staking_receipts WHERE user_id=? ORDER BY minted_at DESC").all(userId);
    for (const r of receipts) {
      rows.push({
        id: r.id,
        type: "staking-receipt",
        title: r.symbol || "Receipt",
        createdAt: r.minted_at,
        updatedAt: r.unlocks_at,
        data: {
          id: r.id, stakeId: r.stake_id, symbol: r.symbol, faceValueCc: r.face_value_cc,
          mintedAt: r.minted_at, unlocksAt: r.unlocks_at, status: r.status,
        },
      });
    }
  } catch { /* receipts table is optional on a partial db */ }
  return rows;
}

export default function registerStakingActions(registerLensAction) {
  registerLensExportProvider("staking", stakingExportRows);
  // ── list_pools ──────────────────────────────────────────────────────────
  registerLensAction("staking", "list_pools", () => {
    return { ok: true, result: { retired: true, pools: [], count: 0, message: RETIRED.message } };
  }, { note: "Staking retired — no pools offered." });

  // ── estimate_rewards ──────────────────────────────────────────────────────
  registerLensAction("staking", "estimate_rewards", () => ({ ...RETIRED }), { note: "Staking retired — no reward estimates." });

  // ── open_stake — escrow REAL CC from the user's wallet ────────────────────
  registerLensAction("staking", "open_stake", () => ({ ...RETIRED }), { note: "Staking retired — no new stakes." });

  // ── list_positions ────────────────────────────────────────────────────────
  registerLensAction("staking", "list_positions", (ctx, artifact, _params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "no_db" };
      if (!hasStakingTables(db)) return { ok: true, result: { positions: [], count: 0, totalPrincipalCc: 0, totalAccruedYieldCc: 0 } };
      const userId = ctx?.actor?.userId || ctx?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const now = Math.floor(Date.now() / 1000);
      const rows = db.prepare("SELECT * FROM staking_positions WHERE user_id=? ORDER BY locked_at DESC").all(userId);
      const positions = rows.map((r) => publicPositionRow(r, now));
      const active = positions.filter((p) => p.status === "active");
      return {
        ok: true,
        result: {
          retired: true, positions, count: positions.length,
          totalPrincipalCc: round2(active.reduce((s, p) => s + p.principalCc, 0)),
          totalAccruedYieldCc: round2(active.reduce((s, p) => s + p.accruedYieldCc, 0)),
        },
      };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "User's staking positions with live-computed accrued yield." });

  // ── redeem_stake — return principal + pay treasury-funded yield ────────────
  registerLensAction("staking", "redeem_stake", (ctx, artifact, params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "no_db" };
      if (!hasStakingTables(db)) return { ok: false, error: "staking_unavailable" };
      const userId = ctx?.actor?.userId || ctx?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const stakeId = String(params.stakeId || "");
      if (!stakeId) return { ok: false, error: "missing_stake_id" };
      const row = db.prepare("SELECT * FROM staking_positions WHERE id=? AND user_id=?").get(stakeId, userId);
      if (!row) return { ok: false, error: "not_found" };
      if (row.status !== "active") return { ok: false, error: "not_active" };
      const now = Math.floor(Date.now() / 1000);
      if (now < row.unlocks_at) return { ok: false, error: "still_locked", result: { unlocksAt: row.unlocks_at } };

      const yieldCc = 0; // retired: no yield accrual or payout
      const yieldPaid = 0;

      const tx = db.transaction(() => {
        moveCC(db, { type: "STAKE_RETURN", from: STAKING_ESCROW_ID, to: userId, amount: row.principal_cc, refId: `stake_return:${row.id}`, meta: { posId: row.id, role: "principal_return" } });
        if (yieldPaid > 0) {
          moveCC(db, { type: "STAKE_YIELD", from: PLATFORM_ACCOUNT_ID, to: userId, amount: yieldPaid, refId: `stake_yield:${row.id}`, meta: { posId: row.id, role: "yield" } });
        }
        db.prepare("UPDATE staking_positions SET status='redeemed', final_yield_cc=?, redeemed_at=? WHERE id=?").run(yieldPaid, now, row.id);
        if (row.receipt_token_id) db.prepare("UPDATE staking_receipts SET status='redeemed' WHERE id=?").run(row.receipt_token_id);
      });
      tx();

      return {
        ok: true,
        result: {
          stakeId: row.id, principalCc: row.principal_cc,
          accruedYieldCc: yieldCc, yieldPaidCc: yieldPaid,
          yieldShortfallCc: round2(yieldCc - yieldPaid),
          treasuryFunded: yieldPaid >= yieldCc,
          totalReturnCc: round2(row.principal_cc + yieldPaid),
          currency: "CC", walletBalanceCc: round2(getBalance(db, userId).balance),
        },
      };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Redeem a matured position — returns escrowed principal + treasury-funded yield." });

  // ── early_unstake — exit before maturity with a penalty ───────────────────
  registerLensAction("staking", "early_unstake", (ctx, artifact, params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "no_db" };
      if (!hasStakingTables(db)) return { ok: false, error: "staking_unavailable" };
      const userId = ctx?.actor?.userId || ctx?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const stakeId = String(params.stakeId || "");
      if (!stakeId) return { ok: false, error: "missing_stake_id" };
      const row = db.prepare("SELECT * FROM staking_positions WHERE id=? AND user_id=?").get(stakeId, userId);
      if (!row) return { ok: false, error: "not_found" };
      if (row.status !== "active") return { ok: false, error: "not_active" };
      const now = Math.floor(Date.now() / 1000);
      if (now >= row.unlocks_at) return { ok: false, error: "already_matured_use_redeem" };

      // Retired: full principal back, no early-exit penalty.
      const principalPenalty = 0;
      const returned = round2(row.principal_cc);

      const tx = db.transaction(() => {
        moveCC(db, { type: "STAKE_RETURN", from: STAKING_ESCROW_ID, to: userId, amount: returned, refId: `stake_early:${row.id}`, meta: { posId: row.id, role: "early_principal" } });
        if (principalPenalty > 0) {
          // Penalty stays in the system: escrow → platform fee wallet.
          moveCC(db, { type: "STAKE_PENALTY", from: STAKING_ESCROW_ID, to: PLATFORM_ACCOUNT_ID, amount: principalPenalty, refId: `stake_penalty:${row.id}`, meta: { posId: row.id, role: "early_penalty" } });
        }
        db.prepare("UPDATE staking_positions SET status='early_exited', final_yield_cc=0, penalty_cc=?, exited_at=? WHERE id=?").run(principalPenalty, now, row.id);
        if (row.receipt_token_id) db.prepare("UPDATE staking_receipts SET status='redeemed' WHERE id=?").run(row.receipt_token_id);
      });
      tx();

      return {
        ok: true,
        result: {
          stakeId: row.id, principalCc: row.principal_cc, principalPenaltyCc: principalPenalty,
          yieldForfeitedCc: accruedYieldRow(row, now), totalPenaltyCc: principalPenalty,
          returnedCc: returned, currency: "CC", walletBalanceCc: round2(getBalance(db, userId).balance),
        },
      };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Liquidity-with-fee: exit a locked stake early, forfeiting yield + a prorated principal slice." });

  // ── set_auto_compound ─────────────────────────────────────────────────────
  registerLensAction("staking", "set_auto_compound", (ctx, artifact, params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "no_db" };
      if (!hasStakingTables(db)) return { ok: false, error: "staking_unavailable" };
      const userId = ctx?.actor?.userId || ctx?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const stakeId = String(params.stakeId || "");
      if (!stakeId) return { ok: false, error: "missing_stake_id" };
      const row = db.prepare("SELECT * FROM staking_positions WHERE id=? AND user_id=?").get(stakeId, userId);
      if (!row) return { ok: false, error: "not_found" };
      if (row.status !== "active") return { ok: false, error: "not_active" };
      const enabled = !!params.enabled;
      if (enabled) return { ...RETIRED };
      db.prepare("UPDATE staking_positions SET auto_compound=? WHERE id=?").run(0, row.id);
      return { ok: true, result: { stakeId: row.id, autoCompound: enabled } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Enable/disable auto-compound (re-stake at maturity) for a position." });

  // ── compound_now — re-stake a matured position (principal + funded yield) ──
  registerLensAction("staking", "compound_now", () => ({ ...RETIRED }), { note: "Staking retired — no compounding." });

  // ── earnings_ledger — derived from persisted position lifecycle ───────────
  registerLensAction("staking", "earnings_ledger", (ctx, artifact, params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "no_db" };
      if (!hasStakingTables(db)) return { ok: true, result: { entries: [], count: 0, totalYieldEarnedCc: 0, totalPenaltiesCc: 0, timeline: [] } };
      const userId = ctx?.actor?.userId || ctx?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const limit = Math.max(1, Math.min(500, Math.floor(Number(params.limit) || 100)));
      const rows = db.prepare("SELECT * FROM staking_positions WHERE user_id=? ORDER BY locked_at DESC").all(userId);
      const entries = [];
      for (const r of rows) {
        entries.push({ id: `led_open_${r.id}`, t: r.locked_at, kind: "stake_opened", stakeId: r.id, poolId: r.pool_id, amountCc: r.principal_cc });
        if (r.status === "redeemed" && r.redeemed_at) {
          entries.push({ id: `led_red_${r.id}`, t: r.redeemed_at, kind: "stake_redeemed", stakeId: r.id, poolId: r.pool_id, amountCc: round2(r.principal_cc + r.final_yield_cc), yieldCc: r.final_yield_cc });
        }
        if (r.status === "early_exited" && r.exited_at) {
          entries.push({ id: `led_early_${r.id}`, t: r.exited_at, kind: "early_unstake", stakeId: r.id, poolId: r.pool_id, amountCc: round2(r.principal_cc - r.penalty_cc), penaltyCc: r.penalty_cc });
        }
      }
      entries.sort((a, b) => b.t - a.t);
      const limited = entries.slice(0, limit);
      const totalYield = entries.filter((e) => e.kind === "stake_redeemed").reduce((s, e) => s + (Number(e.yieldCc) || 0), 0);
      const totalPenalties = entries.filter((e) => e.kind === "early_unstake").reduce((s, e) => s + (Number(e.penaltyCc) || 0), 0);
      const yieldEvents = entries.filter((e) => e.kind === "stake_redeemed").slice().sort((a, b) => a.t - b.t);
      let cum = 0;
      const timeline = yieldEvents.map((e) => { cum += Number(e.yieldCc) || 0; return { t: e.t, yieldCc: round2(Number(e.yieldCc) || 0), cumulativeCc: round2(cum) }; });
      return { ok: true, result: { entries: limited, count: limited.length, totalYieldEarnedCc: round2(totalYield), totalPenaltiesCc: round2(totalPenalties), timeline } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Rewards / earnings history ledger with a cumulative-yield timeline." });

  // ── apr_history ───────────────────────────────────────────────────────────
  registerLensAction("staking", "apr_history", () => {
    return { ok: true, result: { retired: true, poolId: null, series: [], points: 0, currentAprPct: 0, minAprPct: 0, maxAprPct: 0 } };
  }, { note: "Staking retired — no APR." });

  // ── list_receipts ─────────────────────────────────────────────────────────
  registerLensAction("staking", "list_receipts", (ctx, artifact, _params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "no_db" };
      if (!hasStakingTables(db)) return { ok: true, result: { receipts: [], count: 0, liveFaceValueCc: 0 } };
      const userId = ctx?.actor?.userId || ctx?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const now = Math.floor(Date.now() / 1000);
      const rows = db.prepare("SELECT * FROM staking_receipts WHERE user_id=? ORDER BY minted_at DESC").all(userId);
      const receipts = rows.map((r) => ({
        id: r.id, stakeId: r.stake_id, userId: r.user_id, symbol: r.symbol,
        faceValueCc: r.face_value_cc, mintedAt: r.minted_at, unlocksAt: r.unlocks_at,
        status: r.status, transferable: !!r.transferable, unlocked: now >= r.unlocks_at,
      }));
      const liveValue = receipts.filter((r) => r.status === "active").reduce((s, r) => s + r.faceValueCc, 0);
      return { ok: true, result: { receipts, count: receipts.length, liveFaceValueCc: round2(liveValue) } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Liquid-staking receipt tokens held by the user (tracking tokens; principal redeems to the staker)." });

  // ── transfer_receipt — reassign a receipt token's holder (tracking only) ───
  registerLensAction("staking", "transfer_receipt", () => ({ ...RETIRED }), { note: "Staking retired — receipts are not transferable." });

  // ── maturity_reminders ────────────────────────────────────────────────────
  registerLensAction("staking", "maturity_reminders", (ctx, artifact, params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "no_db" };
      if (!hasStakingTables(db)) return { ok: true, result: { matured: [], upcoming: [], maturedCount: 0, upcomingCount: 0, windowDays: 30 } };
      const userId = ctx?.actor?.userId || ctx?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const now = Math.floor(Date.now() / 1000);
      const windowDays = Math.max(1, Math.min(365, Math.floor(Number(params.windowDays) || 30)));
      const windowEnd = now + windowDays * DAY;
      const active = db.prepare("SELECT * FROM staking_positions WHERE user_id=? AND status='active'").all(userId);
      const matured = active.filter((p) => now >= p.unlocks_at).map((p) => ({
        stakeId: p.id, poolName: p.pool_name, principalCc: p.principal_cc, accruedYieldCc: accruedYieldRow(p, now),
        unlocksAt: p.unlocks_at, autoCompound: !!p.auto_compound, state: "matured",
        message: `Staking is retired — withdraw your ${p.principal_cc} CC principal in full.`,
      }));
      const upcoming = active.filter((p) => now < p.unlocks_at && p.unlocks_at <= windowEnd).map((p) => {
        const daysLeft = Math.ceil((p.unlocks_at - now) / DAY);
        return { stakeId: p.id, poolName: p.pool_name, principalCc: p.principal_cc, unlocksAt: p.unlocks_at, daysUntilMaturity: daysLeft, autoCompound: !!p.auto_compound, state: "upcoming", message: `${p.pool_name} stake matures in ${daysLeft} day${daysLeft === 1 ? "" : "s"}.` };
      }).sort((a, b) => a.daysUntilMaturity - b.daysUntilMaturity);
      return { ok: true, result: { matured, upcoming, maturedCount: matured.length, upcomingCount: upcoming.length, windowDays } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Maturity notifications — matured + upcoming-within-window staking positions." });
}
