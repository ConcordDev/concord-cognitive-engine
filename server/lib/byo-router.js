// server/lib/byo-router.js
//
// Sprint 10 — the BYO router. Sits between callers (chat, autogen,
// vision, repair, etc.) and the actual provider. Looks up the user's
// brain override; if active, decrypts the key and routes to the
// external provider. Otherwise falls through to the default Ollama
// instance (free, concord-os.org subsidised).
//
// Same return shape as `ollamaChat`, so every existing callsite that
// does `const r = await ollamaChat(...)` can be one-line swapped for
// `const r = await brainChat(userId, ...)` with zero shape changes.
//
// Provenance: every successful call returns `{ ok, provider, model, ... }`.
// DTU mint paths read these so the dtus row records who minted it.

import { ollamaChat } from "./inference/ollama-client.js";
import { providerChat, BYO_PROVIDERS } from "./byo-providers.js";
import { decryptKey } from "./byo-crypto.js";
import { KEY_OPTIONAL_PROVIDERS } from "./byo-compat-adapters.js";
import { safeProviderError, byoLimitNotice, ownKeyStoppedNotice } from "./byo-keys.js";
import { consumeRateLimitToken, recordByoHealth } from "./byo-rate-limit.js";
import { checkByoBudget, recordByoUsage } from "./byo-limits.js";
import { platformProviderChat, platformProviderConfigured, platformSlotPinnedLocal } from "./platform-providers.js";
import { freeCloudProviderChat } from "./free-cloud-router-extended.js";
import { admitFreeBrainCall, recordFreeBrainTokens, refusalAsChatResult } from "./free-brain-budget.js";
import { getOwnKeyMode, ownKeyProvider } from "./own-key.js";
import { runAsAiCaller, withoutOwnKey } from "./ai-caller.js";

/**
 * Look up an override row for a (user, slot).
 * @returns {{provider, model_id, encrypted_key} | null}
 */
export function getOverride(db, userId, slot) {
  if (!db || !userId || !slot) return null;
  try {
    return db.prepare(`
      SELECT provider, model_id, encrypted_key, base_url, active
      FROM user_brain_overrides
      WHERE user_id = ? AND brain_slot = ? AND active = 1
      LIMIT 1
    `).get(userId, slot) || null;
  } catch {
    try {
      // Migration 527 (base_url) not applied yet.
      return db.prepare(`
        SELECT provider, model_id, encrypted_key, NULL AS base_url, active
        FROM user_brain_overrides
        WHERE user_id = ? AND brain_slot = ? AND active = 1
        LIMIT 1
      `).get(userId, slot) || null;
    } catch {
      // Migration 170 not applied — caller falls through to default.
      return null;
    }
  }
}

/**
 * Read a user's account-level brain_mode ('private' | 'high_power').
 *
 * Deliberately FAILS CLOSED to 'private' on any error (missing db, missing
 * userId, migration 397 not yet applied, corrupt row) — this is the one
 * place in this file that inverts the rest of BYO's fail-open philosophy.
 * Everywhere else here, a failure falls through to Ollama so a user is
 * never blocked from chatting; here, a failure must never accidentally
 * OPEN a cloud path for an account that never explicitly chose one.
 *
 * @returns {'private'|'high_power'}
 */
export function getBrainMode(db, userId) {
  if (!db || !userId) return "private";
  try {
    const row = db.prepare(`SELECT brain_mode FROM users WHERE id = ?`).get(userId);
    return row?.brain_mode === "high_power" ? "high_power" : "private";
  } catch {
    // Migration 397 not applied, or any other read failure — fail closed.
    return "private";
  }
}

/**
 * Predict, WITHOUT actually dispatching, whether a call for this (user,
 * slot) will land locally (Ollama) or externally (BYO override or a
 * configured High Power Mode platform provider). Callers that build a
 * system prompt BEFORE the real dispatch decision (e.g.
 * prompt-registry.js#composeSystemPrompt's conscious-brain persona
 * portability logic) use this to pick the right persona text ahead of
 * time — brainChat() itself doesn't need this, it makes the real
 * decision inline as it goes.
 *
 * @returns {'local'|'external'}
 */
export function resolveDispatchTarget(db, userId, slot) {
  const mode = getBrainMode(db, userId);
  if (mode === "private") return ownKeyProvider(db, userId, slot) ? "external" : "local";
  const override = userId ? getOverride(db, userId, slot) : null;
  if (override && override.provider && override.provider !== "concord_default" && override.provider !== "ollama") {
    return "external";
  }
  if (platformProviderConfigured(slot)) return "external";
  return "local";
}

/**
 * Bump the last_used_at timestamp so the settings UI can show
 * "last used 5m ago" without us logging the prompt itself.
 */
function touchOverride(db, userId, slot) {
  try {
    db.prepare(`
      UPDATE user_brain_overrides
      SET last_used_at = unixepoch()
      WHERE user_id = ? AND brain_slot = ?
    `).run(userId, slot);
  } catch { /* noop */ }
}

/**
 * The shared, Concord-hosted brain. The conscious slot is the free conscious
 * brain and is held to its daily budget (lib/free-brain-budget.js): checked
 * and counted here, before the call; refused with a clear message when spent,
 * and never re-routed anywhere else. The background slots are not budgeted.
 */
function concordBrainChat(args, chat = ollamaChat) {
  return runAsAiCaller({ userId: args.userId }, () => withoutOwnKey(() => _concordBrainChat(args, chat)));
}

async function _concordBrainChat({ db, userId, slot, messages, opts }, chat) {
  if (slot === "conscious") {
    const gate = admitFreeBrainCall(db, { userId });
    if (!gate.ok) return refusalAsChatResult(gate);
    const r = await chat(slot, messages, opts);
    recordFreeBrainTokens(db, userId, (Number(r?.tokensIn) || 0) + (Number(r?.tokensOut) || 0));
    return r;
  }
  return chat(slot, messages, opts);
}

/**
 * The unified inference entry point. Decides override-vs-default per
 * (user, slot), routes accordingly, and returns provenance metadata
 * so callers can stamp DTU mints.
 *
 * @param {object} args
 * @param {object} args.db
 * @param {string} args.userId          required for override lookup
 * @param {string} args.slot            brain slot (conscious|subconscious|utility|repair|vision)
 * @param {Array<{role,content}>} args.messages
 * @param {object} [args.opts]
 * @returns {Promise<{ok, text, toolCalls, tokensIn, tokensOut, provider, model, error?}>}
 */
export async function brainChat({ db, userId, slot, messages, opts = {}, brainMode = null }) {
  const startedAt = Date.now();
  const result = await _brainChatDispatch({ db, userId, slot, messages, opts, brainMode });
  try {
    const { meterBrainChatResult } = await import("./runtime/inference-billing-bridge.js");
    meterBrainChatResult(db, result, { slot, userId, latencyMs: Date.now() - startedAt, opts });
  } catch { /* metering never blocks */ }
  return result;
}

async function _brainChatDispatch({ db, userId, slot, messages, opts = {}, brainMode = null }) {
  if (!slot) {
    return {
      ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0,
      provider: "concord_default", model: "unknown",
      error: "missing_slot",
    };
  }

  // Private Mode never reaches the operator's platform or free-cloud
  // providers. The person's own key is a separate choice (lib/own-key.js):
  // used only when they switched it on. `brainMode` may be passed in by a
  // caller that already resolved it; otherwise it's looked up here.
  const mode = brainMode || getBrainMode(db, userId);
  const ownKeyMode = getOwnKeyMode(db, userId);
  if (mode === "private" && !ownKeyProvider(db, userId, slot)) {
    const r = await concordBrainChat({ db, userId, slot, messages, opts });
    return { ...r, provider: "concord_default", model: r.model || "ollama" };
  }

  // 1) Override path — user has plugged in a frontier-model API key.
  const override = userId ? getOverride(db, userId, slot) : null;
  if (override && override.provider && override.provider !== "concord_default" && override.provider !== "ollama") {
    // Requests-per-minute throttle (Wave 4 gap-closure, item #9 of
    // docs/lens-specs/byo-keys-capability-map.md). This is a SEPARATE
    // control from the monthly $/token budget cap (byo_keys.budget_check)
    // — it caps burst rate, not spend. Gate BEFORE decrypting the key or
    // contacting the provider: a blocked call must never touch the
    // network, both to actually protect the user's provider account from
    // a runaway loop and to avoid burning an unnecessary decrypt cycle.
    // Fail-open when no limit is configured for this (user, slot).
    const rl = consumeRateLimitToken(userId, slot, Date.now(), db);
    if (!rl.allowed) {
      return {
        ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0,
        provider: override.provider,
        model: override.model_id || BYO_PROVIDERS.defaultModels[override.provider]?.[slot] || override.provider,
        error: "rate_limited",
        retryAfterMs: rl.retryAfterMs,
        // The user's own limit stopped this call: callers show this message
        // and must not answer with another model in its place.
        limitNotice: byoLimitNotice({ provider: override.provider, error: "rate_limited", retryAfterMs: rl.retryAfterMs, maxPerMinute: rl.maxPerMinute }),
      };
    }
    // Monthly budget cap the user set for this slot (byo_keys.set_budget),
    // measured against this month's recorded usage. Checked before the key is
    // decrypted; a call over the cap never reaches the provider, and no other
    // model answers in its place. The refusal says so, with the cap, this
    // month's spend and the next step (limitNotice). The key is not marked
    // unhealthy: nothing is wrong with it.
    const budget = checkByoBudget(db, userId, slot);
    if (!budget.allowed) {
      return {
        ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0,
        provider: override.provider,
        model: override.model_id || BYO_PROVIDERS.defaultModels[override.provider]?.[slot] || override.provider,
        error: "byo_budget_exceeded",
        budgetReason: budget.reason,
        limitNotice: byoLimitNotice({
          provider: override.provider, error: "byo_budget_exceeded", budgetReason: budget.reason,
          spentUsd: budget.spentUsd, spentTokens: budget.spentTokens, budget: budget.budget,
        }),
      };
    }
    let apiKey = null;
    let keyUsable;
    if (override.encrypted_key) {
      apiKey = await decryptKey(userId, override.encrypted_key);
      keyUsable = !!apiKey;
    } else {
      keyUsable = KEY_OPTIONAL_PROVIDERS.has(override.provider);
    }
    let byoError = "key_undecryptable";
    if (keyUsable) {
      const r = await providerChat({
        provider: override.provider,
        apiKey,
        slot,
        modelId: override.model_id || null,
        baseUrl: override.base_url || null,
        messages,
        opts,
      });
      touchOverride(db, userId, slot);
      if (r.ok) {
        recordByoHealth(userId, slot, true);
        try {
          recordByoUsage(db, { userId, slot, provider: override.provider, tokensIn: r.tokensIn, tokensOut: r.tokensOut });
        } catch { /* usage accounting never blocks the reply */ }
        return {
          ...r,
          provider: override.provider,
          model: override.model_id || BYO_PROVIDERS.defaultModels[override.provider]?.[slot] || override.provider,
        };
      }
      byoError = safeProviderError(r.error);
    }
    // The user's own key failed (bad or revoked key, provider down, key
    // undecryptable after a master-key change). Fall back ONLY to Concord's
    // free conscious brain, which carries the daily cap: never to the
    // operator-paid platform providers or the shared free-cloud quota below.
    recordByoHealth(userId, slot, false, byoError);
    if (ownKeyMode === "stop") {
      return {
        ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0,
        provider: override.provider, model: override.model_id || override.provider,
        error: byoError, limitNotice: ownKeyStoppedNotice(override.provider, byoError),
      };
    }
    const fb = await concordBrainChat({ db, userId, slot: "conscious", messages, opts });
    return {
      ...fb,
      provider: "concord_default",
      model: fb.model || "ollama",
      byoFallback: { provider: override.provider, error: byoError },
    };
  }

  // 2) Platform-provider path — High Power Mode, no BYO override for this
  // slot (or it just failed). Operator-funded Groq/Gemini/Mistral key, per
  // server/lib/platform-providers.js's slot registry. Only ever reached
  // when mode === 'high_power' (Private returned above), so a Private-Mode
  // account can never land here even if a platform key is configured.
  if (platformSlotPinnedLocal(slot)) {
    // Operator pinned this slot to Concord's own brain: skip the platform
    // provider and the free-cloud routers (CONCORD_PLATFORM_PROVIDER_<SLOT>=local).
  } else if (platformProviderConfigured(slot)) {
    const pg = await platformProviderChat({ slot, messages, opts, userId });
    if (pg.ok) return pg;
    // Platform provider failed/exhausted budget — try free cloud routers next
    // (openrouter/cerebras/groq/gemini/mistral/cloudflare with FCFS daily quota)
    const fc = await freeCloudProviderChat({ db, userId, slot, messages, opts });
    if (fc.ok) return fc;
    // Free cloud also exhausted — fall through to Ollama
  } else {
    // No platform provider configured for this slot — try free cloud as primary fallback
    const fc = await freeCloudProviderChat({ db, userId, slot, messages, opts });
    if (fc.ok) return fc;
  }

  // 3) Default path — concord-os.org-hosted Ollama brain.
  // The real answering model (not the old "ollama" placeholder) so answer
  // labelling can tell the small local backup model from the pod's model.
  const r = await concordBrainChat({ db, userId, slot, messages, opts });
  return {
    ...r,
    provider: "concord_default",
    model: r.model || "ollama",
  };
}

/**
 * Planner slot — the heavier model for long-task planning and summary turns
 * (goal decomposition, replan checkpoints, each tick's progress-notes wrap-up).
 *  1. A user with their own key (BYO override on the conscious slot) or in
 *     High Power mode gets brainChat's normal routing: their frontier model,
 *     then the operator's platform providers.
 *  2. Otherwise, when CONCORD_PLANNER_MODEL names a model on the conscious
 *     Ollama host (e.g. a bigger qwen), use it (Private mode included; it is
 *     local). CONCORD_PLANNER_TIMEOUT_MS bounds it (default 240 s).
 *  3. Otherwise, or when that call fails: the conscious slot, as before.
 * Returns brainChat's shape plus `plannerRoute` (byo|high_power|planner_model|conscious).
 */
export async function plannerBrainChat({ db, userId, messages, opts = {}, brainMode = null }, deps = {}) {
  const chat = deps.brainChat || brainChat;
  const ollama = deps.ollamaChat || ollamaChat;
  const env = deps.env || process.env;
  let mode = brainMode;
  try { if (!mode) mode = getBrainMode(db, userId); } catch { mode = null; }
  let override = null;
  try { override = userId && (mode !== "private" || ownKeyProvider(db, userId, "conscious")) ? getOverride(db, userId, "conscious") : null; } catch { override = null; }
  const hasByo = !!(override && override.provider && override.provider !== "concord_default" && override.provider !== "ollama");
  if (hasByo || mode === "high_power") {
    const r = await chat({ db, userId, slot: "conscious", messages, opts, brainMode: mode });
    return { ...r, plannerRoute: hasByo ? "byo" : "high_power" };
  }
  const plannerModel = String(env.CONCORD_PLANNER_MODEL || "").trim();
  if (plannerModel) {
    try {
      const r = await concordBrainChat({ db, userId, slot: "conscious", messages, opts: { ...opts, model: plannerModel, timeoutMs: Number(env.CONCORD_PLANNER_TIMEOUT_MS) || 240000 } }, ollama);
      if (r?.ok && r.text) return { ...r, provider: "concord_default", model: plannerModel, plannerRoute: "planner_model" };
      if (String(r?.error || "").startsWith("free_brain_")) return { ...r, plannerRoute: "planner_model" };
    } catch { /* fall back to conscious */ }
  }
  const r = await chat({ db, userId, slot: "conscious", messages, opts, brainMode: mode });
  return { ...r, plannerRoute: "conscious" };
}

/** Provenance helper for DTU mint paths. */
export function provenanceFrom(brainResult) {
  return {
    minted_by_provider: brainResult?.provider || "concord_default",
    minted_by_model:    brainResult?.model || "ollama",
  };
}
