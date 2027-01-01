// Private Telegram chats with client agents: owners paired to a business, and customers who
// came in through its link. Each message is written down before work starts and each reply is
// kept until it arrives, so a restart, an outage or a slow network loses nothing.
import * as telegram from "../channels/telegram.js";
import logger from "../logger.js";
import { skipOnSecondary } from "./instance-role.js";
import { answerCustomerBusinessMessage, answerPairedBusinessMessage, customerBusinessForIdentity, ensureOpsSchema, pairedBusinessForIdentity, publicBusiness } from "./ops-provisioning.js";
import { cleanClientRecords, findCustomer, finishArrival, strandedArrivals, takeArrival } from "./ops-client-records.js";
import { blankSensitive } from "./ops-safe-text.js";
import { flushAlerts } from "./ops-escalations.js";
import { deliver, flushOutbox } from "./ops-outbox.js";

const CHANNEL = "telegram";
const chatOf = (identity) => /^telegram:(\d{1,20})$/.exec(String(identity || ""))?.[1] || null;

/** Send one outbox item. Only private chats, "telegram:<id>", can be reached. */
async function transmit(to, { text, copy }) {
  const chat = chatOf(to);
  if (!chat) return { ok: false, error_code: 400, description: "not_a_telegram_chat" };
  return copy ? telegram.copyMessage(chat, copy.from, copy.message) : telegram.sendMessage(chat, text, { parseMode: null });
}

async function notifyEscalation({ owner_identity, text }) {
  if (!chatOf(owner_identity)) return false;
  const sent = await transmit(owner_identity, { text });
  return sent?.ok === true ? { message_id: sent.result?.message_id ?? null } : false;
}

/**
 * @param {{ getDb: () => any, opsDeps?: object }} options
 *   `opsDeps` may replace `transmit` and `notifyEscalation`, which tests do.
 */
export function createTelegramDesk({ getDb, opsDeps = {} }) {
  const deps = { transmit, notifyEscalation, ...opsDeps };

  /** Say something in a private chat, trying until it arrives. */
  const say = (businessId, identity, text) => deliver(getDb(), { business_id: businessId || "", to: identity, payload: { text } }, deps);

  async function answer(db, m) {
    const identity = `${CHANNEL}:${m.userId}`;
    const file = m.media ? { kind: m.media.kind, from: m.chatId, message: m.messageId, album: m.media.album, contact: m.media.contact } : null;
    const paired = await answerPairedBusinessMessage(db, identity, m.text, deps, { replyTo: m.replyTo, file: file && { from: file.from, message: file.message } });
    const routed = paired || await answerCustomerBusinessMessage(db, identity, m.text, deps, { name: m.firstName, media: file });
    if (!routed) return null;
    if (routed.answer) {
      const customer = paired ? null : findCustomer(db, routed.business_id, identity);
      await deliver(db, { business_id: routed.business_id, customer_id: customer?.customer_id, to: identity, payload: { text: routed.answer } }, deps);
    }
    return { ok: true, handled: true, [paired ? "ops_agent" : "ops_customer"]: true, business_id: routed.business_id, escalated: !!routed.escalated };
  }

  /**
   * Handle a private message. Returns the webhook's reply, or null when this person has no
   * business here, so the caller carries on. The caller has checked the webhook secret.
   */
  async function handle(update, m) {
    const db = getDb();
    if (!db || m.isGroup || !["message", "edited_message", "media"].includes(m.type)) return null;
    // Commands other than these belong to Concord's own chat when an owner sends them.
    const identity = `${CHANNEL}:${m.userId}`;
    const isOwner = !!pairedBusinessForIdentity(db, identity);
    if (!isOwner && !customerBusinessForIdentity(db, identity)) return null;
    if (isOwner && /^\s*\//.test(m.text || "") && !/^\s*\/(?:help|waiting)\b/i.test(m.text)) return null;
    // A corrected message is answered again; one key per message version.
    const id = update?.update_id ?? `${m.chatId}:${m.messageId}:${m.type}`;
    const kept = { type: m.type, chatId: m.chatId, userId: m.userId, firstName: m.firstName || null, text: blankSensitive(m.text || "").text, messageId: m.messageId, replyTo: m.replyTo || null, media: m.media || null };
    if (!takeArrival(db, CHANNEL, id, kept, deps)) return { ok: true, handled: true, duplicate: true };
    // Not finished on a throw: tick() picks it up again.
    const reply = await answer(db, m);
    finishArrival(db, CHANNEL, id, deps);
    return reply;
  }

  let lastAlerts = 0, lastClean = 0;
  /** Finish what was cut off, resend what didn't arrive, tell owners who is waiting, clean up. */
  async function tick(now = deps.now?.() ?? Date.now()) {
    const db = getDb();
    if (!db) return;
    ensureOpsSchema(db);
    for (const { update_id, payload } of strandedArrivals(db, CHANNEL, deps)) {
      try { await answer(db, payload); finishArrival(db, CHANNEL, update_id, deps); } catch (err) { logger.error("channels", "Client message retry failed", { error: err.message }); }
    }
    await flushOutbox(db, deps);
    if (now - lastAlerts >= 60_000) { lastAlerts = now; await flushAlerts(db, publicBusiness, deps); }
    if (now - lastClean >= 6 * 3600_000) { lastClean = now; cleanClientRecords(db, deps); }
  }

  /** Run tick() on its own clock, on the one copy of the server that may write. */
  function start({ everyMs = 15_000 } = {}) {
    if (/^(?:1|true)$/i.test(process.env.CONCORD_READ_REPLICA || "") || skipOnSecondary("client_agent_messages")) return null;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try { await tick(); } catch (err) { logger.error("channels", "Client message upkeep failed", { error: err.message }); } finally { busy = false; }
    }, everyMs);
    timer.unref?.();
    return timer;
  }

  return { handle, say, tick, start, deps };
}
