// server/lib/platform-providers.js
//
// Private Mode / High Power Mode — the operator-funded cloud path.
//
// One provider per brain slot, configured by the operator (not the user).
// Reuses byo-providers.js#providerChat/ADAPTERS UNCHANGED — the only new
// things here are (a) which provider serves which slot, (b) where the
// operator's key comes from, and (c) the global budget gate
// (platform-providers-budget.js).
//
// Provider mix and WHY, per-slot rationale chosen deliberately (operator
// decision, 2026-07-27) rather than one provider blanket-applied to every
// slot — each provider's actual strength routed to the slot that benefits:
//   - conscious: Gemini. The user-facing slot (chat, deep reasoning,
//     council debates) gets the strongest all-around reasoning model of
//     the three, and the only one with real vision support (relevant if
//     a conscious-slot call ever carries an image).
//   - subconscious: Mistral. Background autogen/dream/synthesis runs
//     unattended with no live user watching — Mistral's higher-volume
//     free tier (~1B tokens/month) fits that always-on workload better
//     than Gemini's tighter free-tier RPM.
//   - repair: Mistral, specifically routed to Codestral (see
//     byo-providers.js#DEFAULT_MODELS.mistral.repair) — Mistral is the
//     only one of the three with a dedicated CODE model in its free
//     catalog, and repair (error detection/auto-fix) is exactly the
//     code-adjacent task that model is built for.
//   - utility: Groq. Fast lens actions/formatting want low latency, not
//     depth — Groq's LPU hardware is built for exactly that, and it
//     trains on nothing regardless of tier (verified against its own
//     Services Agreement) — the one provider here with zero tradeoff.
//   - vision: Gemini. Same reasoning as conscious — the only one of the
//     three with real multimodal support in its free tier.
// Gemini and Mistral free tiers DO train on submitted data — used
// knowingly for the slots where capability/volume matters most, and
// always disclosed to the user before they can opt into High Power Mode
// (see the onboarding/settings copy in server/routes/auth.js and
// server/domains/byo-keys.js). This module makes no judgment about that
// tradeoff — it only routes; the disclosure is enforced at the UI/consent
// layer, not here.
import { providerChat, BYO_PROVIDERS } from "./byo-providers.js";
import { consumePlatformToken, recordPlatformSpendEstimate, setExternalCooldown } from "./platform-providers-budget.js";
import { isHighPowerModeAllowed } from "./high-power-allowlist.js";
import { isAirgapEnabled, AIRGAP_ERROR_CODE } from "./airgap.js";

const VALID_SLOTS = ["conscious", "subconscious", "utility", "repair", "vision"];

// Default provider per slot. Operator-overridable per slot via
// CONCORD_PLATFORM_PROVIDER_<SLOT>=groq|google|mistral — a deployment-time
// config choice, not something a user ever sets. See the rationale block
// above for why each slot is assigned the provider it is.
const DEFAULT_SLOT_PROVIDER = Object.freeze({
  conscious: "google",
  subconscious: "mistral",
  utility: "groq",
  repair: "mistral",
  vision: "google",
});

const PROVIDER_ENV_KEY = Object.freeze({
  groq: "CONCORD_PLATFORM_GROQ_API_KEY",
  google: "CONCORD_PLATFORM_GOOGLE_API_KEY",
  mistral: "CONCORD_PLATFORM_MISTRAL_API_KEY",
});

// INC-138: same-family fallback model tried after one short retry on 503/429/5xx.
const PLATFORM_FALLBACK_MODELS = Object.freeze({ google: ["gemini-3.5-flash-lite"] });
const PLATFORM_RETRY_STATUS = /_(429|500|502|503|504):/;
function platformRetryDelayMs() {
  const v = Number(process.env.CONCORD_PLATFORM_RETRY_MS);
  return Number.isFinite(v) && v >= 0 ? v : 1000;
}

// CONCORD_PLATFORM_PROVIDER_<SLOT>=local (or none/off) keeps that slot on
// Concord's own brain for High Power accounts too: no platform provider and
// no free-cloud router for it. Use it when the slot's own brain is stronger
// than the platform model (live 2026-11-04: High Power chat was answered by a
// flash-lite fallback while the conscious brain sat idle). A user's own BYO
// key for the slot is still honoured.
const LOCAL_PIN = new Set(["local", "none", "off"]);

/** True when the operator pinned this slot to Concord's own brain. */
export function platformSlotPinnedLocal(slot) {
  if (!slot) return false;
  const v = String(process.env[`CONCORD_PLATFORM_PROVIDER_${String(slot).toUpperCase()}`] || "").trim().toLowerCase();
  return LOCAL_PIN.has(v);
}

function providerForSlot(slot) {
  if (platformSlotPinnedLocal(slot)) return null;
  const override = process.env[`CONCORD_PLATFORM_PROVIDER_${slot.toUpperCase()}`];
  if (override && PROVIDER_ENV_KEY[override]) return override;
  return DEFAULT_SLOT_PROVIDER[slot] || null;
}

function apiKeyFor(provider) {
  const envKey = PROVIDER_ENV_KEY[provider];
  return envKey ? (process.env[envKey] || null) : null;
}

// Funding gate (2026-12-03). The operator's platform keys are Concord's
// money. A key is treated as PAID unless the operator names its provider in
// CONCORD_PLATFORM_FREE_TIER_PROVIDERS (comma list, e.g. "google"), stating
// that the key is on a free tier and spends nothing. Unset means every
// platform key is paid, so the platform path is closed: a user without a
// key of their own never reaches Concord's Groq, Mistral or Gemini key.
/** True only when the operator declared this provider's platform key free tier. */
export function platformProviderFunded(provider) {
  if (!provider) return false;
  const raw = String(process.env.CONCORD_PLATFORM_FREE_TIER_PROVIDERS || "");
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(String(provider).toLowerCase());
}

/** Configured platform key values that are NOT declared free tier. The free-cloud chain skips these, so the same paid credential can't be spent through it. */
export function paidPlatformKeyValues() {
  return Object.entries(PROVIDER_ENV_KEY)
    .filter(([provider]) => !platformProviderFunded(provider))
    .map(([, k]) => process.env[k]).filter(Boolean);
}

/** True if the given slot (or any slot, if omitted) has a usable platform key configured. */
export function platformProviderConfigured(slot = null) {
  if (isAirgapEnabled()) return false;
  if (slot) {
    const provider = providerForSlot(slot);
    return !!(provider && apiKeyFor(provider) && platformProviderFunded(provider));
  }
  return VALID_SLOTS.some((s) => platformProviderConfigured(s));
}

/**
 * The provider id (e.g. "google", "groq") that WOULD serve this slot if
 * it's actually configured (has a usable operator key) — null otherwise.
 * Used by brain-config.js#pickBrainEndpoint's opt-in `includeCloud`
 * candidate pool so it can label a cloud candidate with the real provider
 * id instead of guessing at the slot's default.
 */
export function platformProviderIdForSlot(slot) {
  if (isAirgapEnabled()) return null; // air-gap: no cloud candidate for any slot
  if (!slot) return null;
  const provider = providerForSlot(slot);
  return provider && apiKeyFor(provider) && platformProviderFunded(provider) ? provider : null;
}

/**
 * Dispatch a High-Power-Mode call to this slot's configured platform
 * provider. Caller (byo-router.js#brainChat, ctx.llm.chat, the streaming
 * chat path) is responsible for having already gated on brain_mode !==
 * 'private' — this function has no mode awareness of its own, it is only
 * ever reached from an already-gated call site.
 *
 * Fails closed (2026-12-03): refused unless `userId` is on the High Power
 * allowlist AND the slot's provider is declared free tier. A caller that
 * passes no userId is refused, so it falls through to Concord's own brain.
 *
 * @param {object} args
 * @param {string} args.slot
 * @param {Array<{role,content}>} args.messages
 * @param {object} [args.opts]
 * @param {string} [args.userId] the account the call is for
 * @returns {Promise<{ok, text, toolCalls, tokensIn, tokensOut, provider, model, error?}>}
 */
export async function platformProviderChat({ slot, messages, opts = {}, userId = null }) {
  if (isAirgapEnabled()) {
    return { ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0, error: AIRGAP_ERROR_CODE, offline: true, provider: "none", model: "none" };
  }
  const provider = providerForSlot(slot);
  if (!provider) {
    return { ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0, error: "no_platform_provider_for_slot", provider: "none", model: "none" };
  }
  const apiKey = apiKeyFor(provider);
  if (!apiKey) {
    return { ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0, error: "platform_provider_not_configured", provider: `${provider}_platform`, model: "none" };
  }
  if (!platformProviderFunded(provider)) {
    return { ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0, error: "platform_key_paid_closed", provider: `${provider}_platform`, model: "none" };
  }
  if (!userId || !isHighPowerModeAllowed(userId)) {
    return { ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0, error: "high_power_not_allowed", provider: `${provider}_platform`, model: "none" };
  }

  const gate = consumePlatformToken(provider, slot);
  if (!gate.allowed) {
    return {
      ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0,
      error: gate.reason, retryAfterMs: gate.retryAfterMs,
      provider: `${provider}_platform`, model: "none",
    };
  }

  let r = await providerChat({ provider, apiKey, slot, modelId: null, messages, opts });
  let usedModel = null;

  // INC-138: Gemini's "high demand" 503 (and 429) is usually momentary. One ~1 s retry on the
  // same model, then the lighter Gemini model, before reporting failure (and cooling down).
  if (!r.ok && PLATFORM_FALLBACK_MODELS[provider] && PLATFORM_RETRY_STATUS.test(String(r.error || ""))) {
    await new Promise((res) => { setTimeout(res, platformRetryDelayMs()); });
    r = await providerChat({ provider, apiKey, slot, modelId: null, messages, opts });
    const primary = BYO_PROVIDERS.defaultModels[provider]?.[slot];
    for (const fb of PLATFORM_FALLBACK_MODELS[provider]) {
      if (r.ok || !PLATFORM_RETRY_STATUS.test(String(r.error || ""))) break;
      if (fb === primary) continue;
      r = await providerChat({ provider, apiKey, slot, modelId: fb, messages, opts });
      if (r.ok) usedModel = fb;
    }
  }

  // Upstream 429 / 402 / 503 with Retry-After — record the cooldown so the
  // NEXT call to this (provider, slot) fails fast through
  // consumePlatformToken() instead of consuming a bucket token only to be
  // rejected again. The provider's quota is the source of truth on its own
  // limits; the token bucket below us is just a local pre-filter.
  //
  // We only have the error string as a signal (provider adapters encode
  // status into the string, see server/lib/byo-providers.js). Parse it for
  // "<providerName>_429" (Groq/Mistral/anthropic/openai/google all use this
  // shape). We can't see the original Retry-After header without touching
  // every adapter, so we default to a 30s cooldown that's long enough to
  // let the provider's window reset but short enough to recover quickly.
  if (!r.ok && typeof r.error === "string" && /_(429|402|503):/i.test(r.error)) {
    const RETRY_AFTER_FALLBACK_MS = 30_000;
    setExternalCooldown(provider, slot, Date.now() + RETRY_AFTER_FALLBACK_MS);
  }

  // Visibility-only spend estimate — never gates, admin diagnostic only.
  // No verified per-token $ figures for these three providers were
  // established this session, so this stays a token-count signal rather
  // than a fabricated dollar estimate until real pricing is wired in.
  if (r.ok) recordPlatformSpendEstimate(0);

  // provider tag is *_platform (e.g. "google_platform") — distinct from a
  // user's own BYO key ("google") for DTU-provenance/royalty-cascade
  // clarity (see server/lib/byo-router.js#provenanceFrom, unchanged).
  // Adapters don't return which model they used, so re-derive it the same
  // way byo-router.js#brainChat does for BYO calls.
  const resolvedModel = usedModel || BYO_PROVIDERS.defaultModels[provider]?.[slot] || provider;
  return { ...r, provider: `${provider}_platform`, model: resolvedModel };
}
