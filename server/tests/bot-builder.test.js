import { test } from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET ||= "test-secret-for-bot-builder-unit-tests";
process.env.CONCORD_REFERRAL_CODES = "partner-1,r1";
process.env.CONCORD_REFERRAL_ASSIGNEES = "a,b";
const { normalizeBotConfig, answerFromFaq, attributeRef, nextAssignee } =
  await import("../lib/bot-builder.js");
const { default: registerBotBuilder } = await import("../domains/bot-builder.js");

function handlers() { const m = new Map();
  registerBotBuilder((d, n, h) => m.set(`${d}.${n}`, h)); return m; }
const ctx = (userId) => ({ actor: { userId } });

test("config: sms e164, generic pricing clamps, secrets not in config", () => {
  assert.equal(normalizeBotConfig({ name: "B", channels: { sms: { enabled: true, targetId: "555" } } }).ok, false);
  const r = normalizeBotConfig({ name: "B", byoApiKey: "sk-secret-value",
    pricing: { monthlyPriceCents: -5, payoutPercent: 250 },
    channels: { telegram: { enabled: true, secret: "tok-secret" } } });
  assert.equal(r.ok, true);
  assert.equal(r.config.pricing.monthlyPriceCents, 0);
  assert.equal(r.config.pricing.payoutPercent, 100);
  assert.ok(!JSON.stringify(r.config).includes("sk-secret-value"));
  assert.ok(!JSON.stringify(r.config).includes("tok-secret"));
});

test("faq/hours answering, permanent ref, round-robin", () => {
  const { config } = normalizeBotConfig({ name: "B", hoursText: "9-5",
    faqs: [{ question: "Do you take walk-ins?", answer: "Yes.", keywords: ["walk"] }] });
  assert.match(answerFromFaq(config, "what are your hours?"), /9-5/);
  assert.equal(answerFromFaq(config, "walk-ins?"), "Yes.");
  assert.equal(answerFromFaq(config, "unrelated"), null);
  const a = attributeRef({ ref: null }, "partner-1");
  assert.equal(a.attributed, true);
  assert.equal(attributeRef(a.record, "other").record.ref, "partner-1");
  assert.deepEqual([0, 1, 2].map((c) => nextAssignee(["a", "b"], c).assignee), ["a", "b", "a"]);
  assert.equal(nextAssignee([], 0).assignee, null);
});

test("domain: secret encrypted at rest, never returned; owner scope", () => {
  globalThis._concordSTATE = {};
  const h = handlers();
  const saved = h.get("bot_builder.save")(ctx("u1"), null, { config: {
    name: "Shop bot", byoApiKey: "sk-live-secret-123",
    channels: { telegram: { enabled: true, secret: "tg-token-456" } },
    assignees: ["a", "b"] } });
  assert.equal(saved.ok, true);
  assert.ok(!JSON.stringify(saved).includes("sk-live-secret-123"));
  assert.ok(!JSON.stringify(saved).includes("tg-token-456"));
  const stored = [...globalThis._concordSTATE.botBuilder.bots.values()][0];
  assert.ok(stored.secrets.byoApiKey && !stored.secrets.byoApiKey.includes("sk-live"));
  assert.equal(saved.bot.hasByoKey, true);
  assert.equal(h.get("bot_builder.list")(ctx("u2"), null, {}).bots.length, 0);
  assert.equal(h.get("bot_builder.assign-next")(ctx("u1"), null, { id: saved.bot.id }).assignee, "a");
  assert.equal(h.get("bot_builder.assign-next")(ctx("u1"), null, { id: saved.bot.id }).assignee, "b");
  const lead = h.get("bot_builder.attribute")(ctx("u1"), null, { id: saved.bot.id, leadId: "L1", ref: "R1" });
  assert.equal(lead.ref, "r1", "case-normalized allowlisted code");
  assert.equal(h.get("bot_builder.attribute")(ctx("u1"), null, { id: saved.bot.id, leadId: "L1", ref: "partner-1" }).ref, "r1");
  const organic = h.get("bot_builder.attribute")(ctx("u1"), null, { id: saved.bot.id, leadId: "L2", ref: "organic" });
  assert.equal(organic.ref, null);
  assert.equal(organic.source, "organic");
  assert.ok(["a", "b"].includes(organic.assignee), "organic round-robin assigned");
  const unknown = h.get("bot_builder.attribute")(ctx("u1"), null, { id: saved.bot.id, leadId: "L3", ref: "not-a-code" });
  assert.equal(unknown.ref, null);
  assert.equal(unknown.source, "organic");
  // First touch permanent: organic-assigned lead never flips to referral.
  const later = h.get("bot_builder.attribute")(ctx("u1"), null, { id: saved.bot.id, leadId: "L2", ref: "partner-1" });
  assert.equal(later.assignee, organic.assignee);
  assert.equal(later.source, "organic");
  assert.equal(later.ref, null);
  // No-assignees bot: organic first touch still permanent.
  const bare = h.get("bot_builder.save")(ctx("u1"), null, { config: { name: "Bare" } });
  const first = h.get("bot_builder.attribute")(ctx("u1"), null, { id: bare.bot.id, leadId: "L9", ref: "organic" });
  assert.equal(first.source, "organic");
  const flip = h.get("bot_builder.attribute")(ctx("u1"), null, { id: bare.bot.id, leadId: "L9", ref: "partner-1" });
  assert.equal(flip.source, "organic");
  assert.equal(flip.ref, null);
});

test("domain: clear-secret removes one ciphertext, owner-scoped, flags resync", () => {
  globalThis._concordSTATE = {};
  const h = handlers();
  const saved = h.get("bot_builder.save")(ctx("u1"), null, { config: {
    name: "Shop bot", byoApiKey: "sk-clear-me",
    channels: { telegram: { enabled: true, secret: "tg-clear-me" } } } });
  const id = saved.bot.id;
  assert.equal(h.get("bot_builder.clear-secret")(ctx("u2"), null,
    { id, secret: "telegram" }).ok, false, "stranger cannot clear");
  assert.equal(h.get("bot_builder.clear-secret")(ctx("u1"), null,
    { id, secret: "nope" }).reason, "bad_secret");
  const cleared = h.get("bot_builder.clear-secret")(ctx("u1"), null,
    { id, secret: "telegram" });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.hadSecret, true);
  assert.equal(cleared.bot.channels.telegram.hasSecret, false);
  assert.equal(cleared.bot.hasByoKey, true, "other secrets untouched");
  const stored = [...globalThis._concordSTATE.botBuilder.bots.values()][0];
  assert.equal(stored.secrets.telegram, undefined, "ciphertext deleted, not blanked");
  const again = h.get("bot_builder.clear-secret")(ctx("u1"), null,
    { id, secret: "byoApiKey" });
  assert.equal(again.bot.hasByoKey, false);
  assert.equal(h.get("bot_builder.clear-secret")(ctx("u1"), null,
    { id, secret: "byoApiKey" }).hadSecret, false, "idempotent");
  // Re-save without secrets must not resurrect cleared ones.
  const resaved = h.get("bot_builder.save")(ctx("u1"), null, { id, config: {
    name: "Shop bot", channels: { telegram: { enabled: true } } } });
  assert.equal(resaved.bot.channels.telegram.hasSecret, false);
  assert.equal(resaved.bot.hasByoKey, false);
});
