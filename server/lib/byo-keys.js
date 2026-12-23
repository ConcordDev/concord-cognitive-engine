// server/lib/byo-keys.js
//
// Sprint 10 — read/write API for user-brain-override rows.
//
// Privacy:
//   - The plaintext key is accepted only as an argument to `setKey()`.
//   - After encryption + persistence, the plaintext is dropped.
//   - `listOverrides` returns ONLY the masked preview, never any
//     ciphertext or plaintext. The frontend has no path to read the
//     full key back. To rotate, the user must paste a new one.

import { encryptKey, decryptKey, previewOf, keyIdOf, assertByoCryptoReady } from "./byo-crypto.js";
import { providerChat, BYO_PROVIDERS } from "./byo-providers.js";
import { BASE_URL_PROVIDERS, KEY_OPTIONAL_PROVIDERS, checkBaseUrl } from "./byo-compat-adapters.js";

const VALID_SLOTS = new Set(["conscious", "subconscious", "utility", "repair", "vision"]);
const DEFAULT_PATH = new Set(["concord_default", "ollama"]);
const VALIDATE_TIMEOUT_MS = 15_000;

/**
 * A provider error reduced to its "<provider>_<status>" head. Adapter errors
 * can carry a slice of the provider's response body, which may echo the key.
 */
export function safeProviderError(error) {
  const head = String(error || "").split(":")[0].trim();
  return /^[a-z0-9_.-]{1,64}$/i.test(head) ? head : "provider_error";
}

// The check run before a key is saved: one tiny real completion with the
// key, model and endpoint being saved. Replaceable only by tests that are
// not about validation.
async function pingProvider({ provider, apiKey, slot, modelId, baseUrl }) {
  return providerChat({
    provider, apiKey, slot, modelId, baseUrl,
    messages: [{ role: "user", content: "ping" }],
    opts: { maxTokens: 8, timeoutMs: VALIDATE_TIMEOUT_MS },
  });
}
let _validate = pingProvider;
export function __setByoKeyValidatorForTests(fn) {
  _validate = typeof fn === "function" ? fn : pingProvider;
}

function readOverrideRow(db, userId, slot) {
  try {
    return db.prepare(
      "SELECT provider, model_id, encrypted_key, base_url FROM user_brain_overrides WHERE user_id = ? AND brain_slot = ?",
    ).get(userId, slot) || null;
  } catch {
    // base_url arrives with migration 527.
    return db.prepare(
      "SELECT provider, model_id, encrypted_key, NULL AS base_url FROM user_brain_overrides WHERE user_id = ? AND brain_slot = ?",
    ).get(userId, slot) || null;
  }
}

/**
 * Save (or replace) one slot's provider, model, endpoint and key.
 *
 * - The key is checked with one real call to the provider before anything
 *   is stored; a key that fails is not saved and the slot keeps its old
 *   key.
 * - A saved key is only ever sent where it was saved for: changing the
 *   provider or the base URL needs the key pasted again.
 * - azure_openai / custom_openai / local_openai need a base URL, which must
 *   pass the SSRF guard (https, public address, no credentials or query).
 */
export async function setKey(db, userId, { slot, provider, modelId, apiKey, baseUrl } = {}) {
  if (!db || !userId || !slot || !provider) {
    return { ok: false, reason: "missing_inputs" };
  }
  if (!VALID_SLOTS.has(slot)) return { ok: false, reason: "invalid_slot" };
  if (!BYO_PROVIDERS.list.includes(provider) && !DEFAULT_PATH.has(provider)) {
    return { ok: false, reason: "invalid_provider" };
  }
  const model = typeof modelId === "string" && modelId.trim() ? modelId.trim().slice(0, 200) : null;

  if (DEFAULT_PATH.has(provider)) {
    // Default-path rows carry no key and no endpoint.
    db.prepare(`
      INSERT INTO user_brain_overrides
        (user_id, brain_slot, provider, model_id, encrypted_key, key_preview, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, NULL, 1, unixepoch(), unixepoch())
      ON CONFLICT(user_id, brain_slot) DO UPDATE SET
        provider = excluded.provider, model_id = excluded.model_id,
        encrypted_key = NULL, key_preview = NULL, active = 1, updated_at = unixepoch()
    `).run(userId, slot, provider, model);
    return { ok: true, slot, provider, modelId: model, preview: null };
  }

  let base = null;
  if (BASE_URL_PROVIDERS.has(provider)) {
    const existingForBase = readOverrideRow(db, userId, slot);
    const rawBase = baseUrl ?? (existingForBase?.provider === provider ? existingForBase.base_url : null);
    const checked = await checkBaseUrl(provider, rawBase);
    if (!checked.ok) return { ok: false, reason: checked.reason };
    base = checked.baseUrl;
  }
  const defaults = BYO_PROVIDERS.defaultModels[provider] || {};
  if (!model && !defaults[slot] && !defaults.conscious) return { ok: false, reason: "model_required" };

  const existing = readOverrideRow(db, userId, slot);
  const typed = typeof apiKey === "string" ? apiKey.trim() : "";
  let plaintext = null;
  let encrypted = null;
  let preview = null;
  if (typed) {
    if (typed.length < 8) return { ok: false, reason: "missing_or_short_api_key" };
    if (typed.length > 4096) return { ok: false, reason: "api_key_too_long" };
    plaintext = typed;
  } else if (existing?.encrypted_key && existing.provider === provider && (existing.base_url || null) === base) {
    // Same provider and same endpoint: keep the saved key (model change only).
    plaintext = await decryptKey(userId, existing.encrypted_key);
    if (!plaintext) return { ok: false, reason: "api_key_required" };
    encrypted = existing.encrypted_key;
  } else if (!KEY_OPTIONAL_PROVIDERS.has(provider)) {
    return { ok: false, reason: apiKey == null || apiKey === "" ? "api_key_required" : "missing_or_short_api_key" };
  }

  // Refuse before contacting the provider if the key could not be stored.
  if (plaintext && !encrypted) {
    try { assertByoCryptoReady(); } catch (err) {
      return { ok: false, reason: "encryption_failed", error: err?.message };
    }
  }

  let check;
  try {
    check = await _validate({ provider, apiKey: plaintext, slot, modelId: model, baseUrl: base });
  } catch {
    check = { ok: false, error: `${provider}_validation_error` };
  }
  if (!check?.ok) {
    return { ok: false, reason: "key_validation_failed", error: safeProviderError(check?.error) };
  }

  if (plaintext && !encrypted) {
    try {
      encrypted = await encryptKey(userId, plaintext);
    } catch (err) {
      return { ok: false, reason: "encryption_failed", error: err?.message };
    }
  }
  if (plaintext) preview = previewOf(plaintext);

  db.prepare(`
    INSERT INTO user_brain_overrides
      (user_id, brain_slot, provider, model_id, encrypted_key, key_preview, base_url, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, unixepoch(), unixepoch())
    ON CONFLICT(user_id, brain_slot) DO UPDATE SET
      provider      = excluded.provider,
      model_id      = excluded.model_id,
      encrypted_key = excluded.encrypted_key,
      key_preview   = excluded.key_preview,
      base_url      = excluded.base_url,
      active        = 1,
      updated_at    = unixepoch()
  `).run(userId, slot, provider, model, encrypted, preview, base);
  // Which master key wrapped it (migration 526). Best-effort: reading
  // never depends on this column, the key id is inside the ciphertext.
  if (encrypted) {
    try {
      db.prepare("UPDATE user_brain_overrides SET key_id = ? WHERE user_id = ? AND brain_slot = ?").run(keyIdOf(encrypted), userId, slot);
    } catch { /* migration 526 not applied yet */ }
  }

  return { ok: true, slot, provider, modelId: model, baseUrl: base, preview, validated: true };
}

/**
 * Replace a slot's key, keeping its provider, model and endpoint. The new
 * key is validated first; if it fails, the old key stays in place.
 */
export async function rotateKey(db, userId, slot, apiKey) {
  if (!db || !userId || !slot) return { ok: false, reason: "missing_inputs" };
  const row = readOverrideRow(db, userId, slot);
  if (!row) return { ok: false, reason: "no_override" };
  if (DEFAULT_PATH.has(row.provider)) return { ok: false, reason: "no_key_to_rotate" };
  if (typeof apiKey !== "string" || !apiKey.trim()) return { ok: false, reason: "api_key_required" };
  return setKey(db, userId, {
    slot, provider: row.provider, modelId: row.model_id, apiKey, baseUrl: row.base_url,
  });
}

export function removeKey(db, userId, slot) {
  if (!db || !userId || !slot) return { ok: false, reason: "missing_inputs" };
  const r = db.prepare(`DELETE FROM user_brain_overrides WHERE user_id = ? AND brain_slot = ?`).run(userId, slot);
  return { ok: true, deleted: r.changes };
}

export function setActive(db, userId, slot, active) {
  if (!db || !userId || !slot) return { ok: false, reason: "missing_inputs" };
  const r = db.prepare(`
    UPDATE user_brain_overrides SET active = ?, updated_at = unixepoch()
    WHERE user_id = ? AND brain_slot = ?
  `).run(active ? 1 : 0, userId, slot);
  return { ok: true, changed: r.changes };
}

export function listOverrides(db, userId) {
  if (!db || !userId) return [];
  try {
    return db.prepare(`
      SELECT brain_slot AS slot, provider, model_id, key_preview, base_url, active,
             created_at, updated_at, last_used_at
      FROM user_brain_overrides
      WHERE user_id = ?
      ORDER BY brain_slot ASC
    `).all(userId);
  } catch {
    try {
      return db.prepare(`
        SELECT brain_slot AS slot, provider, model_id, key_preview, active,
               created_at, updated_at, last_used_at
        FROM user_brain_overrides
        WHERE user_id = ?
        ORDER BY brain_slot ASC
      `).all(userId);
    } catch {
      return [];
    }
  }
}

/** Verify the saved key works by sending a 1-token ping. */
export async function testConnection(db, userId, slot) {
  if (!db || !userId || !slot) return { ok: false, reason: "missing_inputs" };
  const row = readOverrideRow(db, userId, slot);
  if (!row) return { ok: false, reason: "no_override" };
  if (DEFAULT_PATH.has(row.provider)) {
    return { ok: true, provider: row.provider, note: "default path; no external key" };
  }
  let apiKey = null;
  if (row.encrypted_key) {
    apiKey = await decryptKey(userId, row.encrypted_key);
    if (!apiKey) return { ok: false, reason: "key_undecryptable" };
  } else if (!KEY_OPTIONAL_PROVIDERS.has(row.provider)) {
    return { ok: false, reason: "key_undecryptable" };
  }
  const r = await providerChat({
    provider: row.provider,
    apiKey,
    slot,
    modelId: row.model_id || null,
    baseUrl: row.base_url || null,
    messages: [{ role: "user", content: "ping" }],
    opts: { maxTokens: 8, timeoutMs: 12_000 },
  });
  return {
    ok: r.ok,
    provider: row.provider,
    model: row.model_id || BYO_PROVIDERS.defaultModels[row.provider]?.[slot],
    error: r.ok ? null : safeProviderError(r.error),
  };
}

// Display data for the settings page. browserDirect records what is known
// about calling the provider straight from the user's browser (the design in
// docs/BYOK_PROVIDERS.md). "preflight_ok" means a CORS preflight was checked
// on 2026-12-03; "not_verified" means nobody has checked it, and the UI must
// not promise it works. Server-side use does not depend on any of this.
const PROVIDER_INFO = Object.freeze({
  openai:        { name: "OpenAI", keyFormat: "sk-…", browserDirect: "not_verified" },
  anthropic:     { name: "Anthropic Claude", keyFormat: "sk-ant-…", browserDirect: "preflight_ok", browserNote: "needs the anthropic-dangerous-direct-browser-access: true header" },
  xai:           { name: "xAI Grok", keyFormat: "xai-…", browserDirect: "not_verified" },
  google:        { name: "Google Gemini", keyFormat: "AIza…", browserDirect: "not_verified" },
  mistral:       { name: "Mistral", keyFormat: "", browserDirect: "not_verified" },
  groq:          { name: "Groq", keyFormat: "gsk_…", browserDirect: "not_verified" },
  openrouter:    { name: "OpenRouter", keyFormat: "sk-or-…", browserDirect: "not_verified" },
  together:      { name: "Together AI", keyFormat: "", browserDirect: "not_verified" },
  deepseek:      { name: "DeepSeek", keyFormat: "sk-…", browserDirect: "not_verified" },
  cohere:        { name: "Cohere", keyFormat: "", browserDirect: "not_verified" },
  azure_openai:  { name: "Azure OpenAI", keyFormat: "", needsBaseUrl: true, needsModel: true, baseUrlHint: "https://<resource>.openai.azure.com", modelHint: "your deployment name", browserDirect: "not_verified" },
  custom_openai: { name: "Custom OpenAI-compatible endpoint", keyFormat: "", needsBaseUrl: true, needsModel: true, baseUrlHint: "https://host/v1", browserDirect: "not_verified" },
  local_openai:  { name: "Ollama / LM Studio (your server)", keyFormat: "optional", needsBaseUrl: true, needsModel: true, keyOptional: true, baseUrlHint: "https://your-public-host/v1", browserDirect: "not_verified", browserNote: "a server on your own machine or LAN is not reachable from Concord's server; that needs the browser-direct mode (not built)" },
});

/**
 * What the chat shows when the user's own key failed and Concord's free brain
 * answered instead. Built from the provider id and the already-safe
 * "<provider>_<status>" error only, so no key or provider body can reach it.
 * @param {{provider?:string, error?:string, budgetReason?:string}|null|undefined} fb  brainChat's byoFallback
 * @returns {{provider:string, error:string, message:string}|null}
 */
/** A provider's display name ("Anthropic Claude"), or its id when unknown. */
export function byoProviderName(provider) {
  return PROVIDER_INFO[provider]?.name || String(provider || "");
}

export function byoFallbackNotice(fb) {
  if (!fb || !fb.provider) return null;
  const provider = String(fb.provider);
  const error = safeProviderError(fb.error || "unknown_error");
  const name = PROVIDER_INFO[provider]?.name || provider;
  return {
    provider,
    error,
    message: `Your ${name} key didn't work: ${whyKeyFailed(error)} (${error}). Concord's free brain answered instead.`,
  };
}

function whyKeyFailed(error) {
  if (error === "key_undecryptable") return "your saved key could not be read (paste it again)";
  if (/_401|_403|auth_failed|forbidden/.test(error)) return "the provider rejected the key";
  if (/_429|rate_limited/.test(error)) return "the provider is rate limiting the key";
  if (/_402|payment_required/.test(error)) return "the provider account needs payment";
  return "the provider call failed";
}

/** The user's key failed and they chose to stop rather than use Concord's AI (lib/own-key.js). */
export function ownKeyStoppedNotice(provider, rawError) {
  const error = safeProviderError(rawError || "unknown_error");
  const name = PROVIDER_INFO[provider]?.name || provider;
  return {
    provider, error, action: { label: "Check your key", href: "/lenses/byo-keys" },
    message: `Your ${name} key didn't work: ${whyKeyFailed(error)}. No other AI answered, because that's what you chose. Check the key, or let Concord's free AI step in.`,
  };
}

/** The errors that mean "a limit the user set stopped this call". */
export const BYO_LIMIT_ERRORS = Object.freeze(["rate_limited", "byo_budget_exceeded"]);

const _usd = (n) => "$" + Number(n || 0).toFixed(2);

/**
 * The message for a call the user's OWN limit stopped: their per-minute rate
 * limit or their monthly budget cap. Nothing is sent to the provider and no
 * other model answers in its place, so the message says that, gives the real
 * numbers, and names one next step (the keys page, where the limit is set).
 * Built only from the provider id and numbers, never from a key or a body.
 *
 * @param {{provider?:string, error?:string, budgetReason?:string, spentUsd?:number,
 *   spentTokens?:number, budget?:{monthlyUsdCap?:number|null, monthlyTokenCap?:number|null},
 *   retryAfterMs?:number, maxPerMinute?:number}|null|undefined} r  the router's refusal
 * @returns {{provider:string, error:string, message:string, action:{label:string, href:string}}|null}
 */
export function byoLimitNotice(r) {
  if (!r || !r.provider || !BYO_LIMIT_ERRORS.includes(r.error)) return null;
  const provider = String(r.provider);
  const name = PROVIDER_INFO[provider]?.name || provider;
  const action = { label: "Change your limits", href: "/lenses/byo-keys" };
  if (r.error === "rate_limited") {
    const secs = Math.max(1, Math.ceil(Number(r.retryAfterMs || 0) / 1000));
    const per = Number(r.maxPerMinute) > 0 ? `${Number(r.maxPerMinute)} request${Number(r.maxPerMinute) === 1 ? "" : "s"} a minute` : "the requests-a-minute limit";
    return {
      provider, error: r.error, action,
      message: `You're over the ${per} you set for your ${name} key. Nothing was sent to ${name} and no other model answered. Try again in ${secs}s, or raise the limit.`,
    };
  }
  const b = r.budget || {};
  const over = r.budgetReason === "usd_cap_exceeded" && b.monthlyUsdCap != null
    ? `the ${_usd(b.monthlyUsdCap)} monthly budget you set for your ${name} key (${_usd(r.spentUsd)} spent this month, estimated)`
    : r.budgetReason === "token_cap_exceeded" && b.monthlyTokenCap != null
      ? `the ${Number(b.monthlyTokenCap).toLocaleString("en-US")}-token monthly budget you set for your ${name} key (${Number(r.spentTokens || 0).toLocaleString("en-US")} used this month)`
      : `the monthly budget you set for your ${name} key`;
  return {
    provider, error: r.error, action,
    message: `You're over your cap: ${over}. Nothing was sent to ${name} and no other model answered. Raise or clear the budget, or wait for next month.`,
  };
}

export function listAvailableProviders() {
  return {
    providers: BYO_PROVIDERS.list.map((id) => {
      const info = PROVIDER_INFO[id] || { name: id, keyFormat: "", browserDirect: "not_verified" };
      return {
        id,
        name: info.name,
        defaultModels: BYO_PROVIDERS.defaultModels[id] || {},
        keyFormat: info.keyFormat,
        needsBaseUrl: !!info.needsBaseUrl,
        needsModel: !!info.needsModel,
        keyOptional: !!info.keyOptional,
        baseUrlHint: info.baseUrlHint || null,
        modelHint: info.modelHint || null,
        browserDirect: info.browserDirect,
        browserNote: info.browserNote || null,
      };
    }),
    slots: ["conscious", "subconscious", "utility", "repair", "vision"],
    note: "Keys are checked with one real call before they are saved, then encrypted (AES-GCM, per-user wrapping key). They are never returned after save; only a masked preview is shown. A saved key is only sent to the provider and endpoint it was saved for.",
  };
}
