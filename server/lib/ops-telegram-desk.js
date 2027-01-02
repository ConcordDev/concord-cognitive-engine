// Private Telegram chats with client agents: owners paired to a business, and customers who
// came in through its link. Each message is written down before work starts and each reply is
// kept until it arrives, so a restart, an outage or a slow network loses nothing. Visitors on
// a website's chat (ops-web-chat.js) share the same clock and the same way of sending.
import * as telegram from "../channels/telegram.js";
import logger from "../logger.js";
import { skipOnSecondary } from "./instance-role.js";
import { answerCustomerBusinessMessage, answerPairedBusinessMessage, customerBusinessActive, customerBusinessForIdentity, ensureOpsSchema, pairedBusinessForIdentity, publicBusiness } from "./ops-provisioning.js";
import { cleanClientRecords, dropFile, findCustomer, finishArrival, isVisitor, readFile, strandedArrivals, takeArrival } from "./ops-client-records.js";
import { blankSensitive } from "./ops-safe-text.js";
import { flushAlerts } from "./ops-escalations.js";
import { deliver, flushOutbox } from "./ops-outbox.js";
import { bookingClock } from "./ops-booking-talk.js";
import { chaseClock } from "./ops-chase.js";
import { papersClock } from "./ops-papers-talk.js";
import { queueDue } from "./ops-owner-reminders.js";
import { answerStranded } from "./ops-web-chat.js";
import { readIdentity, sendAtDoor } from "./ops-doors.js";
import { answerAtDoor } from "./ops-doors-in.js";

const CHANNEL = "telegram";
const chatOf = (identity) => /^telegram:(\d{1,20})$/.exec(String(identity || ""))?.[1] || null;

/** Send one outbox item to a private Telegram chat, "telegram:<id>", or a website visitor, "web:<id>". */
export const transmitFrom = (getDb, deps = {}) => async (to, { text, copy, buttons }) => {
  // A visitor's page reads the saved conversation, so being written down is being sent.
  if (isVisitor(to)) return copy ? { ok: false, error_code: 400, description: "no_files_on_the_website_chat" } : { ok: true };
  if (readIdentity(to)) return sendAtDoor(getDb(), to, { text, copy }, deps);
  const chat = chatOf(to);
  if (!chat) return { ok: false, error_code: 400, description: "not_a_telegram_chat" };
  if (copy?.from === "nowhere") return telegram.sendMessage(chat, "I can't pass that file on from where they sent it. Open the app they wrote from to see it, or ask them to describe it.", { parseMode: null });
  if (copy?.from !== "web") return copy ? telegram.copyMessage(chat, copy.from, copy.message) : telegram.sendMessage(chat, text, { parseMode: null, ...(buttons ? { replyMarkup: { inline_keyboard: [buttons.map(([label, data]) => ({ text: label, callback_data: data }))] } } : {}) });
  const photo = readFile(getDb(), copy.message);
  if (!photo) return { ok: false, error_code: 410, description: "photo_no_longer_kept" };
  const sent = await telegram.sendPhoto(chat, photo);
  if (sent?.ok) dropFile(getDb(), copy.message);
  return sent;
};

/** What a desk needs to send things, with anything tests want to replace. */
export function deskDeps(getDb, opsDeps = {}) {
  const transmit = transmitFrom(getDb, opsDeps);
  const notifyEscalation = async ({ owner_identity, text }) => {
    if (!chatOf(owner_identity)) return false;
    const sent = await transmit(owner_identity, { text });
    return sent?.ok === true ? { message_id: sent.result?.message_id ?? null } : false;
  };
  return { transmit, notifyEscalation, ...opsDeps };
}

/**
 * @param {{ getDb: () => any, opsDeps?: object }} options
 *   `opsDeps` may replace `transmit` and `notifyEscalation`, which tests do.
 */
export function createTelegramDesk({ getDb, opsDeps = {} }) {
  const deps = deskDeps(getDb, opsDeps);

  /** Say something in a private chat, trying until it arrives. */
  const say = (businessId, identity, text) => deliver(getDb(), { business_id: businessId || "", to: identity, payload: { text } }, deps);

  async function answer(db, m) {
    const identity = `${CHANNEL}:${m.userId}`;
    const file = m.media ? { kind: m.media.kind, from: m.chatId, message: m.messageId, album: m.media.album, contact: m.media.contact } : null;
    const paired = await answerPairedBusinessMessage(db, identity, m.text, deps, { replyTo: m.replyTo, file: file && { from: file.from, message: file.message }, tap: m.tap || null, edited: m.type === "edited_message" });
    const routed = paired || await answerCustomerBusinessMessage(db, identity, m.text, deps, { name: m.firstName, media: file });
    if (!routed) return null;
    if (routed.answer) {
      const customer = paired ? null : findCustomer(db, routed.business_id, identity);
      await deliver(db, { business_id: routed.business_id, customer_id: customer?.customer_id, to: identity, payload: { text: routed.answer, ...(routed.buttons ? { buttons: routed.buttons } : {}) } }, deps);
    }
    return { ok: true, handled: true, [paired ? "ops_agent" : "ops_customer"]: true, business_id: routed.business_id, escalated: !!routed.escalated };
  }

  /** A button under one of our questions to an owner. Anyone else's tap does nothing. */
  async function tapped(db, update, m) {
    const done = { ok: true, handled: true, ops_agent: true };
    const mine = String(m.chatId) === String(m.userId) && pairedBusinessForIdentity(db, `${CHANNEL}:${m.userId}`);
    await telegram.settleButtons(m.callbackId, mine ? { chatId: m.chatId, messageId: m.messageId } : {});
    const id = update?.update_id ?? `tap:${m.callbackId}`;
    const kept = { type: m.type, chatId: m.chatId, userId: m.userId, firstName: null, text: "", tap: m.callbackData };
    if (!mine || !takeArrival(db, CHANNEL, id, kept, deps)) return done;
    const reply = await answer(db, kept);
    finishArrival(db, CHANNEL, id, deps);
    return reply || done;
  }

  /**
   * Handle a private message. Returns the webhook's reply, or null when this person has no
   * business here, so the caller carries on. The caller has checked the webhook secret.
   */
  async function handle(update, m) {
    const db = getDb();
    if (db && m.type === "callback" && String(m.callbackData || "").startsWith("ops:")) return tapped(db, update, m);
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
    for (const { update_id, payload } of strandedArrivals(db, "web", deps)) {
      try { await answerStranded(db, payload, deps); finishArrival(db, "web", update_id, deps); } catch (err) { logger.error("channels", "Website message retry failed", { error: err.message }); }
    }
    for (const { update_id, payload } of strandedArrivals(db, "door", deps)) {
      try { if (payload.door_id) await answerAtDoor(db, payload, deps); finishArrival(db, "door", update_id, deps); } catch (err) { logger.error("channels", "Door message retry failed", { error: err.message }); }
    }
    const eachMinute = Math.abs(now - lastAlerts) >= 60_000;
    try { queueDue(db, { toBusiness: publicBusiness, active: customerBusinessActive, briefs: eachMinute }, deps); } catch (err) { logger.error("channels", "Reminders or morning briefs failed", { error: err.message }); }
    try { bookingClock(db, { toBusiness: publicBusiness, active: customerBusinessActive }, deps); } catch (err) { logger.error("channels", "Booking reminders failed", { error: err.message }); }
    try { papersClock(db, { toBusiness: publicBusiness, active: customerBusinessActive }, deps); } catch (err) { logger.error("channels", "Bill reminders failed", { error: err.message }); }
    if (eachMinute) { try { chaseClock(db, { toBusiness: publicBusiness, active: customerBusinessActive }, deps); } catch (err) { logger.error("channels", "Follow-ups failed", { error: err.message }); } }
    await flushOutbox(db, deps);
    if (eachMinute) { lastAlerts = now; await flushAlerts(db, publicBusiness, deps); }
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
