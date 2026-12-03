// server/lib/byo-limits.js
//
// Bring-your-own-key spending controls, kept in the database (migration 529):
//
//   - the per-slot monthly budget cap (USD and/or tokens) a user sets to
//     protect their own provider bill;
//   - the per-slot requests-per-minute limit (lib/byo-rate-limit.js keeps the
//     live token bucket in memory; the configured limit lives here so a
//     restart doesn't drop it);
//   - the month's usage the budget is measured against, recorded by the BYO
//     router after every call made with the user's own key.
//
// The cost is a list-price ESTIMATE (PRICE_TABLE). Providers without a price
// entry are recorded at $0, so a USD cap can't limit them; a token cap can.
// The provider's own dashboard is the real bill.
//
// When the tables are missing (migration 529 not applied) every function
// reports `available: false` and callers keep their old in-memory behaviour.

export const BYO_LIMIT_SLOTS = Object.freeze(new Set(["conscious", "subconscious", "utility", "repair", "vision"]));

// Published list prices, USD per million tokens, for each provider's default
// model. Used only for an estimate.
export const PRICE_TABLE = Object.freeze({
  openai:    { inUsdPerM: 2.50,  outUsdPerM: 10.00 },
  anthropic: { inUsdPerM: 3.00,  outUsdPerM: 15.00 },
  xai:       { inUsdPerM: 2.00,  outUsdPerM: 10.00 },
  google:    { inUsdPerM: 1.25,  outUsdPerM: 5.00 },
});

export function estimateByoCost(provider, tokensIn, tokensOut) {
  const p = PRICE_TABLE[provider];
  if (!p) return 0;
  return (Number(tokensIn) || 0) / 1e6 * p.inUsdPerM + (Number(tokensOut) || 0) / 1e6 * p.outUsdPerM;
}

export function byoMonthKey(unixSeconds) {
  const d = new Date((unixSeconds || Math.floor(Date.now() / 1000)) * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** True when migration 529's tables exist on this db. */
export function byoLimitsAvailable(db) {
  if (!db) return false;
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('byo_slot_limits','byo_usage_monthly')").get().n === 2;
  } catch { return false; }
}

function rowFor(db, userId, slot) {
  return db.prepare("SELECT monthly_usd_cap, monthly_token_cap, max_per_minute, updated_at FROM byo_slot_limits WHERE user_id = ? AND brain_slot = ?").get(userId, slot) || null;
}

function upsert(db, userId, slot, fields) {
  const cur = rowFor(db, userId, slot) || { monthly_usd_cap: null, monthly_token_cap: null, max_per_minute: null };
  const next = { ...cur, ...fields };
  if (next.monthly_usd_cap == null && next.monthly_token_cap == null && next.max_per_minute == null) {
    db.prepare("DELETE FROM byo_slot_limits WHERE user_id = ? AND brain_slot = ?").run(userId, slot);
    return;
  }
  db.prepare(`
    INSERT INTO byo_slot_limits (user_id, brain_slot, monthly_usd_cap, monthly_token_cap, max_per_minute, updated_at)
    VALUES (?, ?, ?, ?, ?, unixepoch())
    ON CONFLICT(user_id, brain_slot) DO UPDATE SET
      monthly_usd_cap = excluded.monthly_usd_cap,
      monthly_token_cap = excluded.monthly_token_cap,
      max_per_minute = excluded.max_per_minute,
      updated_at = excluded.updated_at
  `).run(userId, slot, next.monthly_usd_cap, next.monthly_token_cap, next.max_per_minute);
}

/** The saved budget for a slot, or null. Shape matches the old in-memory record. */
export function getByoBudget(db, userId, slot) {
  if (!byoLimitsAvailable(db)) return null;
  const r = rowFor(db, userId, slot);
  if (!r || (r.monthly_usd_cap == null && r.monthly_token_cap == null)) return null;
  return { monthlyUsdCap: r.monthly_usd_cap, monthlyTokenCap: r.monthly_token_cap, updatedAt: r.updated_at };
}

/** Save (or clear, with both null) a slot's monthly caps. Returns false when unavailable. */
export function saveByoBudget(db, userId, slot, monthlyUsdCap, monthlyTokenCap) {
  if (!byoLimitsAvailable(db) || !userId || !BYO_LIMIT_SLOTS.has(slot)) return false;
  upsert(db, userId, slot, { monthly_usd_cap: monthlyUsdCap, monthly_token_cap: monthlyTokenCap });
  return true;
}

/** The saved requests-per-minute limit for a slot, or null. */
export function getByoRateLimit(db, userId, slot) {
  if (!byoLimitsAvailable(db)) return null;
  try { return rowFor(db, userId, slot)?.max_per_minute ?? null; } catch { return null; }
}

/** Save (or clear, with null) a slot's requests-per-minute limit. */
export function saveByoRateLimit(db, userId, slot, maxPerMinute) {
  if (!byoLimitsAvailable(db) || !userId || !BYO_LIMIT_SLOTS.has(slot)) return false;
  upsert(db, userId, slot, { max_per_minute: maxPerMinute });
  return true;
}

/** Every slot with a saved limit of any kind (for the status views and the spend-alert sweep). */
export function listByoLimits(db, userId = null) {
  if (!byoLimitsAvailable(db)) return [];
  if (userId) {
    return db.prepare("SELECT user_id, brain_slot, monthly_usd_cap, monthly_token_cap, max_per_minute FROM byo_slot_limits WHERE user_id = ?").all(userId);
  }
  return db.prepare("SELECT user_id, brain_slot, monthly_usd_cap, monthly_token_cap, max_per_minute FROM byo_slot_limits").all();
}

/** Add one call's usage to the month's totals. Counts only. */
export function recordByoUsage(db, { userId, slot, provider, tokensIn, tokensOut, at }) {
  if (!byoLimitsAvailable(db) || !userId || !BYO_LIMIT_SLOTS.has(slot)) return null;
  const tIn = Math.max(0, Math.floor(Number(tokensIn) || 0));
  const tOut = Math.max(0, Math.floor(Number(tokensOut) || 0));
  const cost = estimateByoCost(provider, tIn, tOut);
  db.prepare(`
    INSERT INTO byo_usage_monthly (user_id, brain_slot, month, tokens_in, tokens_out, cost_usd, calls, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, unixepoch())
    ON CONFLICT(user_id, brain_slot, month) DO UPDATE SET
      tokens_in = tokens_in + excluded.tokens_in,
      tokens_out = tokens_out + excluded.tokens_out,
      cost_usd = cost_usd + excluded.cost_usd,
      calls = calls + 1,
      updated_at = excluded.updated_at
  `).run(userId, slot, byoMonthKey(at), tIn, tOut, cost);
  return { tokensIn: tIn, tokensOut: tOut, costUsd: cost };
}

/** This month's usage for a slot: { tokens, costUsd, calls }. */
export function byoMonthUsage(db, userId, slot, month = byoMonthKey()) {
  if (!byoLimitsAvailable(db)) return null;
  const r = db.prepare("SELECT tokens_in, tokens_out, cost_usd, calls FROM byo_usage_monthly WHERE user_id = ? AND brain_slot = ? AND month = ?").get(userId, slot, month);
  return { tokens: (r?.tokens_in || 0) + (r?.tokens_out || 0), costUsd: r?.cost_usd || 0, calls: r?.calls || 0 };
}

/**
 * The budget gate, run by the BYO router before the key is decrypted.
 * @returns {{allowed:boolean, reason:string, spentUsd?:number, spentTokens?:number, budget?:object}}
 */
export function checkByoBudget(db, userId, slot) {
  if (!byoLimitsAvailable(db)) return { allowed: true, reason: "limits_unavailable" };
  const budget = getByoBudget(db, userId, slot);
  if (!budget) return { allowed: true, reason: "no_budget" };
  const use = byoMonthUsage(db, userId, slot);
  const usdBlocked = budget.monthlyUsdCap != null && use.costUsd >= budget.monthlyUsdCap;
  const tokBlocked = budget.monthlyTokenCap != null && use.tokens >= budget.monthlyTokenCap;
  const allowed = !usdBlocked && !tokBlocked;
  return {
    allowed,
    reason: allowed ? "within_budget" : (usdBlocked ? "usd_cap_exceeded" : "token_cap_exceeded"),
    spentUsd: Number(use.costUsd.toFixed(4)),
    spentTokens: use.tokens,
    budget,
  };
}
