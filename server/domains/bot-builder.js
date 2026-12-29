// server/domains/bot-builder.js — owner-scoped bot configs.
// In-memory substrate; durable storage needs a migration slot from the
// branch coordinator. Secrets stored encrypted only, never returned.
import { randomUUID } from "node:crypto";
import { BOT_CHANNELS, normalizeBotConfig, encryptBotSecrets, answerFromFaq,
  attributeRef, nextAssignee, publicBotView } from "../lib/bot-builder.js";
import { actorId, guardAnonWrites } from "../lib/lens-authz.js";

function store() {
  globalThis._concordSTATE ||= {};
  globalThis._concordSTATE.botBuilder ||= { bots: new Map(), leads: new Map() };
  return globalThis._concordSTATE.botBuilder;
}
function ownBot(ctx, id) {
  const bot = store().bots.get(String(id || ""));
  if (!bot) return { error: "not_found" };
  if (bot.ownerId !== actorId(ctx)) return { error: "forbidden" };
  return { bot };
}

export default function registerBotBuilder(register) {
  register = guardAnonWrites(register);
  register("bot_builder", "save", (ctx, _a, params = {}) => {
    const ownerId = actorId(ctx);
    if (!ownerId) return { ok: false, reason: "auth_required" };
    const norm = normalizeBotConfig(params.config || params);
    if (!norm.ok) return { ok: false, reason: "invalid_config", errors: norm.errors };
    let secrets;
    try { secrets = encryptBotSecrets(ownerId, params.config || params); }
    catch { return { ok: false, reason: "encryption_unavailable" }; }
    const id = params.id ? String(params.id) : randomUUID();
    const existing = store().bots.get(id);
    if (existing && existing.ownerId !== ownerId) return { ok: false, reason: "forbidden" };
    const bot = { id, ownerId, ...norm.config,
      secrets: { ...(existing?.secrets || {}), ...secrets },
      ref: existing?.ref || null, assignCursor: existing?.assignCursor || 0 };
    // hasSecret flags must reflect stored ciphertext, not the submission.
    bot.hasByoKey = Boolean(bot.secrets.byoApiKey);
    for (const ch of Object.keys(bot.channels)) {
      bot.channels[ch].hasSecret = Boolean(bot.secrets[ch]);
    }
    store().bots.set(id, bot);
    return { ok: true, bot: publicBotView(bot) };
  }, { note: "Create/update the caller's bot; secrets encrypted, never echoed." });

  register("bot_builder", "list", (ctx) => {
    const ownerId = actorId(ctx);
    if (!ownerId) return { ok: false, reason: "auth_required" };
    return { ok: true, bots: [...store().bots.values()]
      .filter((b) => b.ownerId === ownerId).map(publicBotView) };
  }, { note: "List the caller's bots (no secrets)." });

  register("bot_builder", "clear-secret", (ctx, _a, params = {}) => {
    // Delete one stored ciphertext (channel token or BYO key) without
    // deleting the bot. Idempotent; flags resync from what remains.
    const { bot, error } = ownBot(ctx, params.id);
    if (error) return { ok: false, reason: error };
    const secret = String(params.secret || "");
    if (![...BOT_CHANNELS, "byoApiKey"].includes(secret)) {
      return { ok: false, reason: "bad_secret" };
    }
    const hadSecret = Boolean(bot.secrets?.[secret]);
    if (bot.secrets) delete bot.secrets[secret];
    bot.hasByoKey = Boolean(bot.secrets?.byoApiKey);
    for (const ch of Object.keys(bot.channels)) {
      bot.channels[ch].hasSecret = Boolean(bot.secrets?.[ch]);
    }
    return { ok: true, cleared: secret, hadSecret, bot: publicBotView(bot) };
  }, { note: "Delete one stored bot secret (channel or byoApiKey); owner only." });

  register("bot_builder", "remove", (ctx, _a, params = {}) => {
    const { bot, error } = ownBot(ctx, params.id);
    if (error) return { ok: false, reason: error };
    store().bots.delete(bot.id);
    return { ok: true, removed: bot.id };
  }, { note: "Remove the caller's bot and its encrypted secrets." });

  register("bot_builder", "preview-answer", (ctx, _a, params = {}) => {
    const { bot, error } = ownBot(ctx, params.id);
    if (error) return { ok: false, reason: error };
    const answer = answerFromFaq(bot, params.message);
    return { ok: true, answer: answer ?? bot.fallbackText, matched: Boolean(answer) };
  }, { note: "Preview FAQ/hours answering; unmatched uses the fallback text." });

  register("bot_builder", "attribute", (ctx, _a, params = {}) => {
    // A lead arriving with ?ref=<id>: first ref is permanent.
    const { bot, error } = ownBot(ctx, params.id);
    if (error) return { ok: false, reason: error };
    const leadId = String(params.leadId || randomUUID());
    const existing = store().leads.get(leadId) || { leadId, botId: bot.id, ref: null };
    if (existing.botId !== bot.id) return { ok: false, reason: "forbidden" };
    // First touch is permanent: an already-assigned lead (referral or
    // organic) never changes assignee/source on a later touch.
    let { record, attributed } = (existing.assignee || existing.source)
      ? { record: existing, attributed: false }
      : attributeRef(existing, params.ref);
    if (!attributed && !record.ref && !record.assignee && !record.source) {
      // Organic (missing/unknown/"organic" ref): round-robin assign.
      const { assignee, cursor } = nextAssignee(bot.assignees, bot.assignCursor);
      bot.assignCursor = cursor;
      record = { ...record, assignee, source: "organic" };
    } else if (attributed) {
      record = { ...record, assignee: record.ref, source: "referral" };
    }
    store().leads.set(leadId, record);
    return { ok: true, leadId, ref: record.ref, assignee: record.assignee || null,
      source: record.source || (record.ref ? "referral" : "organic"), attributed };
  }, { note: "Record permanent first-touch ?ref= attribution for a lead." });

  register("bot_builder", "assign-next", (ctx, _a, params = {}) => {
    const { bot, error } = ownBot(ctx, params.id);
    if (error) return { ok: false, reason: error };
    const { assignee, cursor } = nextAssignee(bot.assignees, bot.assignCursor);
    bot.assignCursor = cursor;
    return { ok: true, assignee };
  }, { note: "Organic round-robin assignment hook (next assignee)." });
}
