// server/domains/byo-keys.js
//
// Sprint 10 — macro surface for BYO API key management.
//
// All routes are authenticated — there's no publicReadDomains entry
// (we don't want unauthenticated readers learning ANY user's setup).
// The settings page UI calls these via the standard /api/lens/run
// authenticated path.
//
// The original six macros (list/set/remove/set_active/test/
// available_providers) persist in SQLite (migration 170,
// user_brain_overrides). The feature-parity backlog macros below
// (usage/spend tracking, budgets, model picker, fallback chains,
// key health, org-shared keys) persist in globalThis._concordSTATE
// Maps keyed by the caller's userId — they layer on top of the
// brain-override rows without changing the encrypted-at-rest schema.

import { getOwnKeyMode, setOwnKeyMode } from "../lib/own-key.js";
import {
  setKey, rotateKey, removeKey, setActive, listOverrides,
  testConnection, listAvailableProviders,
} from "../lib/byo-keys.js";
import { BYO_PROVIDERS } from "../lib/byo-providers.js";
import { cachedFetchJson } from "../lib/external-fetch.js";
import { setRateLimit, getRateLimitStatus, ensureByoKeysLensState } from "../lib/byo-rate-limit.js";
import {
  PRICE_TABLE, estimateByoCost, byoMonthKey, byoLimitsAvailable, getByoBudget, saveByoBudget,
  recordByoUsage, byoMonthUsage, checkByoBudget, listByoLimits,
} from "../lib/byo-limits.js";
import { isHighPowerModeAllowed } from "../lib/high-power-allowlist.js";
import { lookupUserIdentity } from "../lib/user-identity.js";

const VALID_SLOTS = new Set(["conscious", "subconscious", "utility", "repair", "vision"]);

// ── _concordSTATE-backed substrate helpers ───────────────────────
//
// Each substrate is a Map<userId, ...>. They are created lazily so
// the parity tests (which reset globalThis._concordSTATE per case)
// always see a fresh, isolated namespace.

// The `_concordSTATE.byoKeysLens` object's shape (usage/budgets/
// fallback/health/orgKeys/alerts/rateLimits) is defined ONCE, canonically,
// in server/lib/byo-rate-limit.js#ensureByoKeysLensState — shared with
// this file so the enforcement gate stays reachable from
// server/lib/byo-router.js (which cannot import from server/domains/*.js;
// no server/lib/*.js file does anywhere in this codebase) without two
// independent lazy-init sites racing each other to create the object.
function stateRoot() {
  return ensureByoKeysLensState();
}

function userMap(branch, userId) {
  const root = stateRoot();
  if (!root) return null;
  if (!root[branch].has(userId)) root[branch].set(userId, new Map());
  return root[branch].get(userId);
}

// The list-price table, the cost estimate and the month key live in
// lib/byo-limits.js, shared with the router that records real usage.
// Budgets, rate limits and monthly usage are saved there (migration 529)
// whenever the database has the tables; the in-memory maps below are the
// fallback for a database without them.
const monthKey = byoMonthKey;
const estimateCost = estimateByoCost;

export default function registerByoKeysMacros(register) {
  // ── Original six macros (SQLite, migration 170) ────────────────

  register("byo_keys", "list", async (ctx) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    return { ok: true, overrides: listOverrides(db, userId) };
  }, { note: "List the user's brain overrides. Returns previews only, never plaintext keys." });

  register("byo_keys", "set", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    const { slot, provider, modelId, apiKey, baseUrl } = input || {};
    return setKey(db, userId, { slot, provider, modelId, apiKey, baseUrl });
  }, { note: "Create or update a brain override. The key is checked with one real call first, then encrypted at rest; a key that fails is not saved." });

  register("byo_keys", "rotate", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    if (!VALID_SLOTS.has(input?.slot)) return { ok: false, reason: "invalid_slot" };
    return rotateKey(db, userId, input.slot, input?.apiKey);
  }, { note: "Replace a slot's key, keeping provider, model and endpoint. The new key is checked first; if it fails the old key stays." });

  register("byo_keys", "remove", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    const r = removeKey(db, userId, input?.slot);
    // The key's health record dies with the key (FIX-byo-keys-008).
    if (r?.ok) { const hm = userMap("health", userId); if (hm) hm.delete(input?.slot); }
    return r;
  }, { note: "Delete a brain override (key + provider config)." });

  register("byo_keys", "set_active", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    return setActive(db, userId, input?.slot, !!input?.active);
  }, { note: "Toggle an override on/off without deleting the key." });

  register("byo_keys", "test", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    const raw = await testConnection(db, userId, input?.slot);
    // A failed test always carries its reason in words (FIX-byo-keys-007):
    // before this, the reason tokens ('no_override', 'key_undecryptable')
    // surfaced raw when they surfaced at all, and a provider failure with
    // no error string read as a bare 'test failed'.
    const REASON_WORDS = {
      missing_inputs: "That brain slot has no key saved yet.",
      no_override: "That brain slot has no key saved yet.",
      key_undecryptable: "The saved key could not be decrypted — save it again.",
      no_actor: "Not signed in.",
    };
    let r = raw;
    if (!raw?.ok) {
      let words = REASON_WORDS[raw?.reason] || null;
      if (!words && typeof raw?.error === "string" && raw.error.trim()) {
        const t = raw.error.trim();
        if (t.startsWith("{") || t.startsWith("[")) {
          try {
            const parsed = JSON.parse(t);
            const obj = Array.isArray(parsed) ? parsed[0] : parsed;
            const msg = obj && (typeof obj.message === "string" ? obj.message
              : typeof obj.error === "string" ? obj.error
              : obj.error?.message);
            words = typeof msg === "string" && msg ? msg : "The provider returned an error.";
          } catch { words = "The provider returned an error."; }
        } else words = t;
      }
      r = { ...raw, error: words || "The provider did not answer — try again." };
    }
    // Mirror the outcome into the health substrate so the list shows it.
    if (userId && VALID_SLOTS.has(input?.slot)) {
      const hm = userMap("health", userId);
      if (hm) {
        const now = Math.floor(Date.now() / 1000);
        const prev = hm.get(input.slot) || {};
        hm.set(input.slot, r.ok
          ? { ...prev, status: "ok", lastOkAt: now, lastError: null }
          : { ...prev, status: "error", lastError: r.error || r.reason || "test failed", lastErrorAt: now });
      }
    }
    return r;
  }, { note: "Send a 1-token ping to verify the saved key works. Records the result in key health." });

  register("byo_keys", "available_providers", async () => {
    return { ok: true, ...listAvailableProviders() };
  }, { note: "List supported providers + their default model maps. Static; safe for any caller." });

  // ── [M] Per-key usage + spend tracking ─────────────────────────

  register("byo_keys", "record_usage", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const { slot, provider, tokensIn, tokensOut, ok = true } = input || {};
    if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    if (!PRICE_TABLE[provider]) return { ok: false, reason: "invalid_provider" };
    const um = userMap("usage", userId);
    if (!um) return { ok: false, reason: "state_unavailable" };
    const tIn = Math.max(0, Number(tokensIn) || 0);
    const tOut = Math.max(0, Number(tokensOut) || 0);
    const cost = estimateCost(provider, tIn, tOut);
    const at = Math.floor(Date.now() / 1000);
    const rec = um.get(slot) || { events: [], totals: { tokensIn: 0, tokensOut: 0, costUsd: 0, calls: 0 } };
    rec.events.push({ at, provider, tokensIn: tIn, tokensOut: tOut, costUsd: cost, ok: !!ok });
    if (rec.events.length > 500) rec.events = rec.events.slice(-500);
    rec.totals.tokensIn += tIn;
    rec.totals.tokensOut += tOut;
    rec.totals.costUsd += cost;
    rec.totals.calls += 1;
    um.set(slot, rec);
    try { recordByoUsage(ctx?.db, { userId, slot, provider, tokensIn: tIn, tokensOut: tOut, at }); } catch { /* memory copy still recorded */ }
    return { ok: true, result: { slot, recorded: { tokensIn: tIn, tokensOut: tOut, costUsd: cost } } };
  }, { note: "Record one inference call's token usage; computes a list-price cost estimate." });

  register("byo_keys", "usage_summary", async (ctx, input = {}) => {
  try {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const um = userMap("usage", userId);
    if (!um) return { ok: false, reason: "state_unavailable" };
    const thisMonth = monthKey();
    const slots = [];
    let totalCost = 0, totalTokens = 0, totalCalls = 0;
    for (const slot of VALID_SLOTS) {
      const rec = um.get(slot);
      if (!rec) continue;
      const month = rec.events.filter((e) => monthKey(e.at) === thisMonth);
      const mCost = month.reduce((a, e) => a + e.costUsd, 0);
      const mTokens = month.reduce((a, e) => a + e.tokensIn + e.tokensOut, 0);
      slots.push({
        slot,
        allTime: { ...rec.totals },
        thisMonth: { costUsd: mCost, tokens: mTokens, calls: month.length },
      });
      totalCost += rec.totals.costUsd;
      totalTokens += rec.totals.tokensIn + rec.totals.tokensOut;
      totalCalls += rec.totals.calls;
    }
    // Daily cost series for the current month (charts).
    const daily = new Map();
    for (const slot of VALID_SLOTS) {
      const rec = um.get(slot);
      if (!rec) continue;
      for (const e of rec.events) {
        if (monthKey(e.at) !== thisMonth) continue;
        const day = new Date(e.at * 1000).toISOString().slice(0, 10);
        daily.set(day, (daily.get(day) || 0) + e.costUsd);
      }
    }
    const series = [...daily.entries()].sort().map(([day, costUsd]) => ({ day, costUsd: Number(costUsd.toFixed(4)) }));
    return {
      ok: true,
      result: {
        month: thisMonth,
        slots,
        totals: { costUsd: Number(totalCost.toFixed(4)), tokens: totalTokens, calls: totalCalls },
        dailySeries: series,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
}, { note: "Per-slot + aggregate token/spend summary with a daily cost series for charting." });

  // ── [S] Per-key rate limit / monthly budget cap ────────────────

  register("byo_keys", "set_budget", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const { slot, monthlyUsdCap, monthlyTokenCap } = input || {};
    if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    const bm = userMap("budgets", userId);
    if (!bm) return { ok: false, reason: "state_unavailable" };
    const usdGiven = monthlyUsdCap != null && monthlyUsdCap !== "";
    const tokGiven = monthlyTokenCap != null && monthlyTokenCap !== "";
    if (usdGiven && !(Number(monthlyUsdCap) >= 0)) {
      return { ok: false, error: "invalid_input", message: "Monthly USD cap must be a number that is 0 or greater." };
    }
    if (tokGiven && !(Number(monthlyTokenCap) >= 0)) {
      return { ok: false, error: "invalid_input", message: "Monthly token cap must be a number that is 0 or greater." };
    }
    const usd = usdGiven ? Number(monthlyUsdCap) : null;
    const tok = tokGiven ? Math.floor(Number(monthlyTokenCap)) : null;
    if (byoLimitsAvailable(ctx?.db)) {
      try { saveByoBudget(ctx.db, userId, slot, usd, tok); } catch {
        return { ok: false, reason: "write_failed" };
      }
    }
    if (usd == null && tok == null) {
      bm.delete(slot);
      return { ok: true, result: { slot, budget: null } };
    }
    const budget = { monthlyUsdCap: usd, monthlyTokenCap: tok, updatedAt: Math.floor(Date.now() / 1000) };
    bm.set(slot, budget);
    return { ok: true, result: { slot, budget } };
  }, { note: "Set or clear a per-slot monthly USD / token budget cap." });

  register("byo_keys", "budget_status", async (ctx) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const bm = userMap("budgets", userId);
    const um = userMap("usage", userId);
    if (!bm || !um) return { ok: false, reason: "state_unavailable" };
    const thisMonth = monthKey();
    const saved = byoLimitsAvailable(ctx?.db);
    const slots = [];
    for (const slot of VALID_SLOTS) {
      let budget, rec, spentUsd, spentTokens;
      if (saved) {
        budget = getByoBudget(ctx.db, userId, slot);
        const use = byoMonthUsage(ctx.db, userId, slot, thisMonth);
        rec = use.calls > 0 ? use : null;
        spentUsd = use.costUsd;
        spentTokens = use.tokens;
      } else {
        budget = bm.get(slot);
        rec = um.get(slot);
        const month = (rec?.events || []).filter((e) => monthKey(e.at) === thisMonth);
        spentUsd = month.reduce((a, e) => a + e.costUsd, 0);
        spentTokens = month.reduce((a, e) => a + e.tokensIn + e.tokensOut, 0);
      }
      if (!budget && !rec) continue;
      const usdPct = budget?.monthlyUsdCap ? spentUsd / budget.monthlyUsdCap : null;
      const tokPct = budget?.monthlyTokenCap ? spentTokens / budget.monthlyTokenCap : null;
      const exceeded = (usdPct != null && usdPct >= 1) || (tokPct != null && tokPct >= 1);
      slots.push({
        slot,
        budget: budget || null,
        spentUsd: Number(spentUsd.toFixed(4)),
        spentTokens,
        usdPct: usdPct == null ? null : Number(usdPct.toFixed(3)),
        tokenPct: tokPct == null ? null : Number(tokPct.toFixed(3)),
        exceeded,
      });
    }
    return { ok: true, result: { month: thisMonth, slots } };
  }, { note: "Per-slot budget vs actual month-to-date spend, with exceeded flags." });

  register("byo_keys", "budget_check", async (ctx, input = {}) => {
    // Enforcement gate — call before routing an inference through a BYO key.
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const { slot } = input || {};
    if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    if (byoLimitsAvailable(ctx?.db)) {
      const c = checkByoBudget(ctx.db, userId, slot);
      return { ok: true, result: { slot, allowed: c.allowed, reason: c.reason, spentUsd: c.spentUsd ?? 0, spentTokens: c.spentTokens ?? 0 } };
    }
    const bm = userMap("budgets", userId);
    const um = userMap("usage", userId);
    if (!bm || !um) return { ok: false, reason: "state_unavailable" };
    const budget = bm.get(slot);
    if (!budget) return { ok: true, result: { slot, allowed: true, reason: "no_budget" } };
    const thisMonth = monthKey();
    const month = (um.get(slot)?.events || []).filter((e) => monthKey(e.at) === thisMonth);
    const spentUsd = month.reduce((a, e) => a + e.costUsd, 0);
    const spentTokens = month.reduce((a, e) => a + e.tokensIn + e.tokensOut, 0);
    const usdBlocked = budget.monthlyUsdCap != null && spentUsd >= budget.monthlyUsdCap;
    const tokBlocked = budget.monthlyTokenCap != null && spentTokens >= budget.monthlyTokenCap;
    const allowed = !usdBlocked && !tokBlocked;
    return {
      ok: true,
      result: {
        slot,
        allowed,
        reason: allowed ? "within_budget" : (usdBlocked ? "usd_cap_exceeded" : "token_cap_exceeded"),
        spentUsd: Number(spentUsd.toFixed(4)),
        spentTokens,
      },
    };
  }, { note: "Enforcement check — returns allowed:false when the slot's monthly cap is hit." });

  // ── Per-key rate limiting (Wave 4 gap-closure, docs/lens-specs/byo-
  // keys-capability-map.md item #9) ──────────────────────────────
  //
  // `budget_check` above enforces a monthly $/token CEILING; this is a
  // separate, orthogonal control — a requests-per-minute THROTTLE, so a
  // runaway loop can't burn through a whole month's budget (or hammer a
  // provider) in seconds even while comfortably under the monthly cap.
  // Real token-bucket state lives in server/lib/byo-rate-limit.js (not
  // in this file's own `_concordSTATE.byoKeysLens` branches above)
  // because the enforcement gate (`consumeRateLimitToken`) must be
  // import-safe from server/lib/byo-router.js#brainChat — the actual
  // outbound-call dispatch chokepoint for every BYO-key inference — and
  // no server/lib/*.js file imports from server/domains/*.js anywhere
  // in this codebase. `setRateLimit`/`getRateLimitStatus` are re-used
  // as-is here so the macro layer and the router enforcement layer are
  // provably the same code, not two implementations that could drift.

  register("byo_keys", "rate_limit_set", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    return setRateLimit(userId, input?.slot, input?.maxPerMinute, ctx?.db);
  }, { note: "Set or clear a per-slot requests-per-minute cap. Enforced token-bucket style by the BYO router (server/lib/byo-router.js#brainChat) on every outbound call through that slot's override, BEFORE the key is decrypted or the provider is contacted." });

  register("byo_keys", "rate_limit_status", async (ctx) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    return getRateLimitStatus(userId, Date.now(), ctx?.db);
  }, { note: "Current token-bucket state per rate-limited slot: requests remaining in the rolling 1-minute window + time until the next token refills. Read-only — does not consume a token." });

  // ── [M] Model picker per slot from the provider's live model list ──

  register("byo_keys", "provider_models", async (ctx, input = {}) => {
    const provider = String(input?.provider || "").trim();
    if (!BYO_PROVIDERS.list.includes(provider)) return { ok: false, reason: "invalid_provider" };
    // OpenRouter's /models endpoint is keyless and free — it carries
    // every model from every provider with canonical ids. We filter by
    // the requested provider prefix. This is real live data, not a
    // hardcoded list.
    let models = [];
    let source = "openrouter";
    try {
      const j = await cachedFetchJson("https://openrouter.ai/api/v1/models", { ttlMs: 6 * 60 * 60 * 1000 });
      const all = Array.isArray(j?.data) ? j.data : [];
      const prefix = ({ openai: "openai/", anthropic: "anthropic/", xai: "x-ai/", google: "google/" })[provider];
      models = all
        .filter((m) => typeof m?.id === "string" && m.id.startsWith(prefix))
        .map((m) => ({
          id: m.id.slice(prefix.length),
          fullId: m.id,
          name: m.name || m.id,
          contextLength: m.context_length || null,
          promptUsdPerM: m.pricing?.prompt ? Number(m.pricing.prompt) * 1e6 : null,
          completionUsdPerM: m.pricing?.completion ? Number(m.pricing.completion) * 1e6 : null,
          modality: m.architecture?.modality || null,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
    } catch (err) {
      // Live fetch failed — fall back to the bundled default-model map
      // so the picker still has something real to offer.
      source = "defaults";
      const defs = BYO_PROVIDERS.defaultModels[provider] || {};
      const seen = new Set();
      models = Object.values(defs).filter((id) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      }).map((id) => ({ id, fullId: id, name: id, contextLength: null, promptUsdPerM: null, completionUsdPerM: null, modality: null }));
      void err;
    }
    return {
      ok: true,
      result: {
        provider,
        source,
        defaultsBySlot: BYO_PROVIDERS.defaultModels[provider] || {},
        models,
      },
    };
  }, { note: "Live model list for a provider (OpenRouter catalog, keyless); falls back to bundled defaults." });

  register("byo_keys", "set_model", async (ctx, input = {}) => {
    // Update only the model_id of an existing override (key untouched).
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    const { slot, modelId } = input || {};
    if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    const row = db.prepare(
      "SELECT brain_slot FROM user_brain_overrides WHERE user_id = ? AND brain_slot = ?"
    ).get(userId, slot);
    if (!row) return { ok: false, reason: "no_override" };
    const r = db.prepare(
      "UPDATE user_brain_overrides SET model_id = ?, updated_at = unixepoch() WHERE user_id = ? AND brain_slot = ?"
    ).run(modelId || null, userId, slot);
    return { ok: true, result: { slot, modelId: modelId || null, changed: r.changes } };
  }, { note: "Set the model for an existing brain override without re-pasting the key." });

  // ── [S] Fallback chain ─────────────────────────────────────────

  register("byo_keys", "set_fallback", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const { slot, chain } = input || {};
    if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    if (!Array.isArray(chain)) return { ok: false, reason: "chain_must_be_array" };
    const cleaned = chain
      .map((s) => String(s))
      .filter((s) => VALID_SLOTS.has(s) && s !== slot);
    const fm = userMap("fallback", userId);
    if (!fm) return { ok: false, reason: "state_unavailable" };
    if (cleaned.length === 0) fm.delete(slot);
    else fm.set(slot, [...new Set(cleaned)]);
    return { ok: true, result: { slot, chain: fm.get(slot) || [] } };
  }, { note: "Set an ordered fallback slot chain — if the primary key fails, route to these." });

  register("byo_keys", "list_fallbacks", async (ctx) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const fm = userMap("fallback", userId);
    if (!fm) return { ok: false, reason: "state_unavailable" };
    const chains = {};
    for (const [slot, chain] of fm.entries()) chains[slot] = chain;
    return { ok: true, result: { chains } };
  }, { note: "List every configured fallback chain for the user." });

  register("byo_keys", "resolve_route", async (ctx, input = {}) => {
    // Given a slot, return the ordered route: primary first, then any
    // fallback slots that have an *active* override. The router consumes
    // this to know what to try after a failure.
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    const { slot } = input || {};
    if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    const fm = userMap("fallback", userId);
    const chain = (fm && fm.get(slot)) || [];
    const route = [];
    for (const s of [slot, ...chain]) {
      const row = db.prepare(
        "SELECT brain_slot AS slot, provider, model_id, active FROM user_brain_overrides WHERE user_id = ? AND brain_slot = ?"
      ).get(userId, s);
      if (row && row.active) {
        route.push({ slot: row.slot, provider: row.provider, modelId: row.model_id, primary: s === slot });
      }
    }
    return { ok: true, result: { slot, route, hasFallback: route.length > 1 } };
  }, { note: "Resolve the ordered routing chain for a slot (primary + active fallbacks)." });

  // ── [S] Key health / last-error surfacing ──────────────────────

  register("byo_keys", "record_health", async (ctx, input = {}) => {
    // Called by the inference router on every outbound BYO call.
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const { slot, ok = true, error } = input || {};
    if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    const hm = userMap("health", userId);
    if (!hm) return { ok: false, reason: "state_unavailable" };
    const now = Math.floor(Date.now() / 1000);
    const prev = hm.get(slot) || {};
    hm.set(slot, ok
      ? { ...prev, status: "ok", lastOkAt: now, lastError: null }
      : { ...prev, status: "error", lastError: String(error || "unknown error"), lastErrorAt: now });
    return { ok: true, result: { slot, status: hm.get(slot).status } };
  }, { note: "Record the health of a BYO key after an inference call (ok or last-error)." });

  register("byo_keys", "health_list", async (ctx) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const hm = userMap("health", userId);
    if (!hm) return { ok: false, reason: "state_unavailable" };
    const overrides = db ? listOverrides(db, userId) : [];
    const slotProviders = new Map(overrides.map((o) => [o.slot, o.provider]));
    const rows = [];
    for (const slot of VALID_SLOTS) {
      // A slot with no key configured has no health to show — a leftover
      // health record for a removed key must not keep surfacing its last
      // error as if the key still existed (FIX-byo-keys-008).
      if (!slotProviders.has(slot)) continue;
      const h = hm.get(slot);
      rows.push({
        slot,
        provider: slotProviders.get(slot) || null,
        status: h?.status || "untested",
        lastError: h?.lastError || null,
        lastErrorAt: h?.lastErrorAt || null,
        lastOkAt: h?.lastOkAt || null,
      });
    }
    return { ok: true, result: { rows } };
  }, { note: "Per-slot key health summary — status + last error for the list view." });

  // ── [M] Org-shared keys with member-level access control ───────

  register("byo_keys", "org_key_create", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const root = stateRoot();
    if (!root) return { ok: false, reason: "state_unavailable" };
    const { label, provider, slot } = input || {};
    if (!label || typeof label !== "string" || label.trim().length === 0) return { ok: false, reason: "label_required" };
    // A group label is a display name, not a document (FIX-byo-keys-011).
    if (label.trim().length > 80) return { ok: false, reason: "label_too_long" };
    if (!BYO_PROVIDERS.list.includes(provider)) return { ok: false, reason: "invalid_provider" };
    if (slot != null && !VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
    const orgId = `org_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const members = new Map();
    members.set(userId, "owner");
    root.orgKeys.set(orgId, {
      orgId,
      ownerId: userId,
      label: label.trim(),
      provider,
      slot: slot || null,
      createdAt: Math.floor(Date.now() / 1000),
      members,
    });
    return { ok: true, result: { orgId, label: label.trim(), provider, ownerRole: "owner" } };
  }, { note: "Create an org-shared key group. Caller becomes owner. Plaintext keys still never leave the owner's encrypted store." });

  register("byo_keys", "org_key_add_member", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const root = stateRoot();
    if (!root) return { ok: false, reason: "state_unavailable" };
    const { orgId, memberId, role } = input || {};
    const org = root.orgKeys.get(orgId);
    if (!org) return { ok: false, reason: "no_org" };
    if (org.members.get(userId) !== "owner" && org.members.get(userId) !== "admin") {
      return { ok: false, reason: "not_authorized" };
    }
    if (!memberId || typeof memberId !== "string") return { ok: false, reason: "member_id_required" };
    const validRoles = new Set(["admin", "user", "viewer"]);
    const finalRole = validRoles.has(role) ? role : "user";
    org.members.set(memberId, finalRole);
    return { ok: true, result: { orgId, memberId, role: finalRole, memberCount: org.members.size } };
  }, { note: "Add a member to an org key group with a role (admin/user/viewer). Owner/admin only." });

  register("byo_keys", "org_key_remove_member", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const root = stateRoot();
    if (!root) return { ok: false, reason: "state_unavailable" };
    const { orgId, memberId } = input || {};
    const org = root.orgKeys.get(orgId);
    if (!org) return { ok: false, reason: "no_org" };
    if (org.members.get(userId) !== "owner" && org.members.get(userId) !== "admin") {
      return { ok: false, reason: "not_authorized" };
    }
    if (memberId === org.ownerId) return { ok: false, reason: "cannot_remove_owner" };
    const existed = org.members.delete(memberId);
    return { ok: true, result: { orgId, removed: existed, memberCount: org.members.size } };
  }, { note: "Remove a member from an org key group. Owner/admin only; the owner cannot be removed." });

  register("byo_keys", "org_key_delete", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const root = stateRoot();
    if (!root) return { ok: false, reason: "state_unavailable" };
    const { orgId } = input || {};
    const org = root.orgKeys.get(orgId);
    if (!org) return { ok: false, reason: "no_org" };
    if (org.ownerId !== userId) return { ok: false, reason: "not_authorized" };
    root.orgKeys.delete(orgId);
    return { ok: true, result: { orgId, deleted: true } };
  }, { note: "Delete an org key group. Owner only — the group and its membership end for everyone (FIX-byo-keys-004)." });

  register("byo_keys", "org_key_leave", async (ctx, input = {}) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const root = stateRoot();
    if (!root) return { ok: false, reason: "state_unavailable" };
    const { orgId } = input || {};
    const org = root.orgKeys.get(orgId);
    if (!org) return { ok: false, reason: "no_org" };
    if (!org.members.has(userId)) return { ok: false, reason: "not_a_member" };
    // The owner's exit is deleting the group, not leaving it headless.
    if (org.ownerId === userId) return { ok: false, reason: "owner_must_delete" };
    org.members.delete(userId);
    return { ok: true, result: { orgId, left: true, memberCount: org.members.size } };
  }, { note: "Leave an org key group: a member removes themselves. The owner cannot leave — they delete the group instead (FIX-byo-keys-004)." });

  register("byo_keys", "org_keys_list", async (ctx) => {
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const root = stateRoot();
    if (!root) return { ok: false, reason: "state_unavailable" };
    const orgs = [];
    for (const org of root.orgKeys.values()) {
      const myRole = org.members.get(userId);
      if (!myRole) continue; // only org groups the caller belongs to
      orgs.push({
        orgId: org.orgId,
        label: org.label,
        provider: org.provider,
        slot: org.slot,
        myRole,
        isOwner: org.ownerId === userId,
        members: [...org.members.entries()].map(([id, role]) => {
          // Display label for the member row — the panel used to print
          // the raw user id. Resolve through the shared identity lookup;
          // it never invents a name from the id, so an id with no
          // account row keeps label null and the panel falls back to a
          // shortened id (memberId itself is unchanged for management).
          const ident = lookupUserIdentity(ctx?.db || null, id);
          const label = ident?.displayName && ident.displayName !== id ? ident.displayName : null;
          return { memberId: id, role, label };
        }),
        memberCount: org.members.size,
        createdAt: org.createdAt,
      });
    }
    orgs.sort((a, b) => b.createdAt - a.createdAt);
    return { ok: true, result: { orgs } };
  }, { note: "List every org key group the caller is a member of, with the caller's role." });

  // ── Private Mode / High Power Mode ──────────────────────────────
  //
  // These two macros are thin reads/writes on users.brain_mode
  // (migration 397) — the account-wide guarantee every LLM dispatch
  // chokepoint gates on via server/lib/byo-router.js#getBrainMode.
  // The onboarding flow (ChooseYourBrain.tsx) hits the dedicated
  // POST /api/auth/choose-brain-mode REST route instead of these
  // macros; BrainModePanel.tsx (Settings, this lens) uses these
  // instead, reusing the lens's existing authenticated /api/lens/run
  // path rather than adding a second REST route for the same write.
  // Both paths write the exact same column with the exact same
  // semantics — there is only one brain_mode per account, read by one
  // helper, regardless of which surface changed it last.
  register("byo_keys", "get_brain_mode", async (ctx) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    let brainMode = "private";
    let brainModeSetAt = null;
    try {
      const row = db.prepare("SELECT brain_mode, brain_mode_set_at FROM users WHERE id = ?").get(userId);
      if (row) {
        brainMode = row.brain_mode === "high_power" ? "high_power" : "private";
        brainModeSetAt = row.brain_mode_set_at || null;
      }
    } catch { /* migration 397 not applied — fail closed to 'private' */ }
    // Rollout gate (CONCORD_HIGH_POWER_ALLOWLIST) — independent of
    // brain_mode. BrainModePanel.tsx uses this to decide whether to show
    // the High Power option at all; Private is never gated by it.
    return { ok: true, result: { brainMode, brainModeSetAt, highPowerAllowed: isHighPowerModeAllowed(userId), ownKeyMode: getOwnKeyMode(db, userId) } };
  }, { note: "Read the caller's account-wide brain_mode ('private'|'high_power') and rollout-gate visibility." });

  register("byo_keys", "set_own_key_mode", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    try {
      const r = setOwnKeyMode(db, userId, input.mode);
      return r.ok ? { ok: true, result: { ownKeyMode: r.mode } } : r;
    } catch {
      return { ok: false, reason: "write_failed" };
    }
  }, { note: "Use the caller's own saved keys: 'off' | 'stop' (stop if the key fails) | 'allowance' (fall back to their free Concord AI). Open to every account." });

  register("byo_keys", "set_brain_mode", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_actor" };
    const { brainMode } = input;
    if (brainMode !== "private" && brainMode !== "high_power") {
      return { ok: false, reason: "invalid_brain_mode", allowed: ["private", "high_power"] };
    }
    // Re-checked HERE, server-side — not just hidden in BrainModePanel's
    // UI — so a caller that skips the visibility check can't bypass it
    // via a direct macro call.
    if (brainMode === "high_power" && !isHighPowerModeAllowed(userId)) {
      return { ok: false, reason: "high_power_not_available" };
    }
    try {
      try {
        const cols = db.prepare("PRAGMA table_info(users)").all();
        if (!cols.some((c) => c.name === "brain_mode")) {
          db.exec(`ALTER TABLE users ADD COLUMN brain_mode TEXT NOT NULL DEFAULT 'private' CHECK (brain_mode IN ('private','high_power'))`);
        }
        if (!cols.some((c) => c.name === "brain_mode_set_at")) {
          db.exec(`ALTER TABLE users ADD COLUMN brain_mode_set_at INTEGER`);
        }
      } catch { /* best-effort */ }
      const now = Math.floor(Date.now() / 1000);
      db.prepare(`UPDATE users SET brain_mode = ?, brain_mode_set_at = ? WHERE id = ?`).run(brainMode, now, userId);
      return { ok: true, result: { brainMode, brainModeSetAt: now } };
    } catch (e) {
      return { ok: false, reason: "write_failed", error: String(e?.message || e) };
    }
  }, { note: "Set the caller's account-wide brain_mode. Private overrides any BYO/platform routing everywhere." });
}

// ── Spend alerts (Wave 4 gap-closure, docs/lens-specs/byo-keys-
// capability-map.md item #10) ───────────────────────────────────
//
// `budget_status` above computes usdPct/tokenPct/exceeded per slot,
// but it's pull-only — nothing surfaces a crossing until the user
// opens the lens and calls it. `checkSpendAlerts` is the sweep the
// `byo-budget-alert-cycle` heartbeat (server/emergent/
// byo-budget-alert-cycle.js) calls every tick: it walks every user's
// budgets against this month's real usage (the exact same math as
// `budget_status`) and returns only the alerts that are NEW this
// month — i.e. the first time a user's spend crosses a threshold in
// SPEND_ALERT_THRESHOLDS, or crosses a HIGHER threshold than the one
// already alerted. The heartbeat is the one that actually dispatches
// the notification (via social-layer's createNotification); this
// function only computes + records "have we already told them," so
// it stays free of any dispatch-channel coupling and is trivially
// testable in isolation.
//
// Idempotency lives in the `alerts` Map added to stateRoot() above:
// Map<userId, Map<slot, { month, threshold }>>. A slot's dedupe entry
// only blocks a re-fire at the SAME OR LOWER threshold within the
// SAME month — a higher threshold (0.8 -> 1.0) or a new month always
// re-evaluates and can fire again. This is deliberate: the CLAUDE.md
// spec for this gap explicitly requires "doesn't re-fire ... until
// the threshold resets/increases."

export const SPEND_ALERT_THRESHOLDS = Object.freeze([1.0, 0.8]); // checked highest-first

// With a db that has migration 529's tables, the saved budgets and the
// recorded monthly usage are swept instead of the in-memory maps. The
// "already alerted" record stays in memory, so after a restart a threshold
// already crossed this month can alert once more.
function* budgetEntries(root, db, thisMonth) {
  if (byoLimitsAvailable(db)) {
    for (const row of listByoLimits(db)) {
      if (row.monthly_usd_cap == null && row.monthly_token_cap == null) continue;
      const use = byoMonthUsage(db, row.user_id, row.brain_slot, thisMonth);
      yield {
        userId: row.user_id, slot: row.brain_slot,
        budget: { monthlyUsdCap: row.monthly_usd_cap, monthlyTokenCap: row.monthly_token_cap },
        spentUsd: use.costUsd, spentTokens: use.tokens,
      };
    }
    return;
  }
  for (const [userId, bm] of root.budgets.entries()) {
    const um = root.usage.get(userId);
    for (const [slot, budget] of bm.entries()) {
      if (!budget) continue;
      const events = (um?.get(slot)?.events || []).filter((e) => monthKey(e.at) === thisMonth);
      yield {
        userId, slot, budget,
        spentUsd: events.reduce((a, e) => a + e.costUsd, 0),
        spentTokens: events.reduce((a, e) => a + e.tokensIn + e.tokensOut, 0),
      };
    }
  }
}

export function checkSpendAlerts(db = null) {
  const root = stateRoot();
  if (!root) return { ok: false, reason: "state_unavailable", fired: [] };
  if (!root.alerts) root.alerts = new Map();
  const thisMonth = monthKey();
  const fired = [];

  for (const { userId, slot, budget, spentUsd, spentTokens } of budgetEntries(root, db, thisMonth)) {
    const usdPct = budget.monthlyUsdCap ? spentUsd / budget.monthlyUsdCap : null;
    const tokenPct = budget.monthlyTokenCap ? spentTokens / budget.monthlyTokenCap : null;
    const maxPct = Math.max(usdPct ?? -Infinity, tokenPct ?? -Infinity);
    if (!Number.isFinite(maxPct)) continue; // no cap actually set on this slot

    let crossed = null;
    for (const t of SPEND_ALERT_THRESHOLDS) {
      if (maxPct >= t) { crossed = t; break; }
    }
    if (crossed == null) continue; // under the lowest threshold — nothing to alert

    let alertUserMap = root.alerts.get(userId);
    if (!alertUserMap) { alertUserMap = new Map(); root.alerts.set(userId, alertUserMap); }
    const prev = alertUserMap.get(slot);
    const alreadyAlerted = !!prev && prev.month === thisMonth && prev.threshold >= crossed;
    if (alreadyAlerted) continue;

    alertUserMap.set(slot, { month: thisMonth, threshold: crossed });
    fired.push({
      userId,
      slot,
      threshold: crossed,
      usdPct: usdPct == null ? null : Number(usdPct.toFixed(3)),
      tokenPct: tokenPct == null ? null : Number(tokenPct.toFixed(3)),
      spentUsd: Number(spentUsd.toFixed(4)),
      spentTokens,
      budget,
    });
  }
  return { ok: true, fired };
}
