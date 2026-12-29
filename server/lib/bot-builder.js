// server/lib/bot-builder.js
// Self-serve bot builder model: channel config (Telegram/Discord/SMS),
// FAQ + hours answering, permanent referral attribution, organic
// round-robin assignment. Secrets (bot tokens, BYO API keys) are only
// ever stored encrypted via lib/byo-crypto and never returned/logged.
// Pricing/payout values are config-driven generic numbers; no payment
// is taken or paid out by this module (money stays off upstream).
import { encryptKeySync } from "./byo-crypto.js";
import { normalizeRef, referralConfig } from "./referral-attribution.js";

export const BOT_CHANNELS = Object.freeze(["telegram", "discord", "sms"]);
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function normalizeBotConfig(input = {}) {
  const errors = [];
  const name = str(input.name, 80);
  if (!name) errors.push("name_required");
  const channels = {};
  for (const ch of BOT_CHANNELS) {
    const c = input.channels?.[ch];
    if (!c?.enabled) continue;
    channels[ch] = {
      enabled: true,
      // Non-secret identifiers only (chat/channel/phone-number ids).
      targetId: str(c.targetId, 120),
      hasSecret: Boolean(c.secret || c.hasSecret),
    };
    if (ch === "sms" && !/^\+[1-9]\d{6,14}$/.test(channels[ch].targetId)) {
      errors.push("sms_target_must_be_e164");
    }
  }
  const faqs = (Array.isArray(input.faqs) ? input.faqs : []).slice(0, 50)
    .map((f) => ({ question: str(f?.question, 200), answer: str(f?.answer, 1000),
      keywords: (Array.isArray(f?.keywords) ? f.keywords : [])
        .map((k) => str(k, 40).toLowerCase()).filter(Boolean).slice(0, 10) }))
    .filter((f) => f.question && f.answer);
  const pricing = {
    monthlyPriceCents: clampInt(input.pricing?.monthlyPriceCents, 0, 100000000, 0),
    payoutPercent: clampInt(input.pricing?.payoutPercent, 0, 100, 0),
    currency: /^[A-Z]{3}$/.test(input.pricing?.currency || "")
      ? input.pricing.currency : "USD",
  };
  const config = {
    name, channels, faqs, pricing,
    greeting: str(input.greeting, 500),
    hoursText: str(input.hoursText, 200),
    fallbackText: str(input.fallbackText, 500)
      || "Thanks for your message — we will get back to you during opening hours.",
    assignees: (Array.isArray(input.assignees) ? input.assignees : [])
      .map((a) => str(a, 80)).filter(Boolean).slice(0, 50),
    hasByoKey: Boolean(input.byoApiKey || input.hasByoKey),
  };
  return errors.length ? { ok: false, errors } : { ok: true, config };
}
function clampInt(v, lo, hi, dflt) {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
}

/** Encrypt every secret in a raw submission; returns ciphertext map only. */
export function encryptBotSecrets(ownerId, input = {}) {
  const secrets = {};
  if (input.byoApiKey) {
    secrets.byoApiKey = encryptKeySync(ownerId, String(input.byoApiKey)).toString("base64");
  }
  for (const ch of BOT_CHANNELS) {
    const s = input.channels?.[ch]?.secret;
    if (s) secrets[ch] = encryptKeySync(ownerId, String(s)).toString("base64");
  }
  return secrets;
}

/** Answer from FAQ/hours only; never invents. Returns null -> fallback. */
export function answerFromFaq(config, message) {
  const text = String(message || "").toLowerCase();
  if (!text) return null;
  if (/\b(hours?|open|close|closing|when)\b/.test(text) && config.hoursText) {
    return `Our hours: ${config.hoursText}`;
  }
  for (const faq of config.faqs) {
    const keys = faq.keywords.length ? faq.keywords
      : faq.question.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    if (keys.some((k) => text.includes(k))) return faq.answer;
  }
  return null;
}

/**
 * Permanent attribution: first valid ?ref= wins, later refs never
 * overwrite. Codes are allowlisted (env-configured by default) and
 * case-normalized; unknown or "organic" refs attribute nothing here
 * so the caller can round-robin assign instead.
 */
export function attributeRef(record, ref, codes = referralConfig().codes) {
  if (record.ref) return { record, attributed: false, existing: record.ref };
  const clean = normalizeRef(ref, codes);
  if (!clean) return { record, attributed: false, organic: true };
  return { record: { ...record, ref: clean, refAt: Date.now() }, attributed: true };
}

/** Organic round-robin: deterministic next assignee, skips nobody. */
export function nextAssignee(assignees, cursor = 0) {
  const list = (assignees || []).filter(Boolean);
  if (!list.length) return { assignee: null, cursor };
  const idx = ((cursor % list.length) + list.length) % list.length;
  return { assignee: list[idx], cursor: idx + 1 };
}

export function publicBotView(bot) {
  // Strip ciphertext + owner before anything leaves the server.
  const { secrets: _s, ownerId: _o, ...rest } = bot;
  return rest;
}
