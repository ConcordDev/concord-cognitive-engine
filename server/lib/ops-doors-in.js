// What comes in through a shop's other doors: text messages, missed calls, Messenger, Instagram,
// WhatsApp, and mail its owner forwards. Each message is checked to be from the provider, written
// down, answered like any other customer's, and sent back the way it came.
import crypto from "node:crypto";
import logger from "../logger.js";
import { verifyTwilioSignature } from "./sms-provisioning.js";
import { answerVisitorMessage, customerBusinessActive, draftAnswer, publicBase, publicBusiness } from "./ops-provisioning.js";
import { customerFor, findCustomer, finishArrival, keepFile, noteContact, saveMessage, takeArrival } from "./ops-client-records.js";
import { blankSensitive } from "./ops-safe-text.js";
import { wantsNoFollowUp } from "./ops-agent-wording.js";
import { shopName, tellOwner } from "./ops-booking-talk.js";
import { deliver, enqueue } from "./ops-outbox.js";
import { doorAt, doorById, doorsOn, getPicture, hasStopped, identityAt, isNumber, KIND_NAME, lastCall, logDoor, roomToday, sendAtDoor } from "./ops-doors.js";

const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const shopOf = (db, door) => { const row = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(door.business_id); return row && customerBusinessActive(row) ? row : null; };
const same = (a, b) => { const x = crypto.createHash("sha256").update(String(a)).digest(), y = crypto.createHash("sha256").update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };

const W = {
  en: { missed: (s) => `Hi, this is ${s}. Sorry we missed your call! How can we help? You can text us right here.`, stop: "Reply STOP to get no more texts.", stopped: (s) => `You won't get any more texts from ${s}. Text START to change that.`, back: (s) => `Welcome back! Ask ${s} anything here.`, help: (s) => `This is ${s}. Ask a question here and we'll answer.` },
  es: { stop: "Responda STOP para no recibir más mensajes." }, fr: { stop: "Répondez STOP pour ne plus recevoir de messages." }, pt: { stop: "Responda STOP para não receber mais mensagens." },
  zh: { stop: "回复 STOP 即可停止接收短信。" }, vi: { stop: "Trả lời STOP để ngừng nhận tin nhắn." },
};
const stopLine = (lang) => (W[lang] || W.en).stop;

// ── One message ─────────────────────────────────────────────────────────────

/**
 * Answer one saved message. Called right after it arrives, and again by the clock if a restart
 * cut it off.
 * @param {{ door_id: string, person: string, text: string, name?: string, id: string, file?: { kind: string, url?: string, media_id?: string } }} m
 */
export async function answerAtDoor(db, m, deps = {}) {
  const door = doorById(db, m.door_id), row = door && shopOf(db, door);
  if (!row || !doorsOn(door.kind)) return null;
  const identity = identityAt(door, m.person), by = ["sms", "wa"].includes(door.kind) ? { phone: m.person } : {};
  let media = null;
  if (m.file) {
    const picture = m.file.kind === "photo" ? await getPicture(door, m.file) : null;
    media = picture ? { kind: "photo", from: "web", message: keepFile(db, { business_id: row.business_id, identity, ...picture }, deps) }
      : { kind: m.file.kind, from: "nowhere", message: `${KIND_NAME[door.kind]} ${m.id}`.slice(0, 120) };
  }
  // Their number is known before the answer, so an alert to the owner already carries it.
  const before = findCustomer(db, row.business_id, identity);
  noteContact(db, customerFor(db, row.business_id, identity, { name: m.name || null }, deps), { ...by, name: before?.name || m.name || null });
  const result = await answerVisitorMessage(db, row, identity, m.text, deps, { name: m.name || null, media });
  if (!result?.answer) return result;
  const customer = findCustomer(db, row.business_id, identity);
  const footer = door.kind === "sms" && !before && !result.forgotten ? `\n\n${stopLine(customer?.language)}` : "";
  await deliver(db, { business_id: row.business_id, customer_id: customer?.customer_id, to: identity, payload: { text: `${result.answer}${footer}` } }, deps);
  return result;
}

/** Write a message down, then answer it. Returns the work still going on, or null if it was seen before. */
function take(db, door, m, deps) {
  if (!shopOf(db, door)) return null;
  const kept = { door_id: door.door_id, person: m.person, name: m.name || null, id: String(m.id), text: blankSensitive(m.text || "").text.slice(0, 1000), ...(m.file ? { file: m.file } : {}) };
  const key = `${door.door_id}:${m.id}`;
  // Past the day's limit a message is dropped and noted in the server's log.
  if (!takeArrival(db, "door", key, kept, deps)) return null;
  if (!roomToday(db, door, "came", deps)) { finishArrival(db, "door", key, deps); logger.warn("doors", "Too many messages today through one door", { door: door.door_id }); return null; }
  logDoor(db, door, m.person, "wrote", String(m.id).slice(0, 120), deps);
  return answerAtDoor(db, kept, deps).then(() => finishArrival(db, "door", key, deps))
    .catch((err) => { logger.error("doors", "A message wasn't answered yet; it will be tried again", { error: err.message }); });
}

// ── Texts and calls ─────────────────────────────────────────────────────────

const STOP = /^\W*(?:stop|stop ?all|unsubscribe|cancel|end|quit|revoke|opt ?out)\W*$/i, START = /^\W*(?:start|unstop)\W*$/i, HELP = /^\W*(?:help|info)\W*$/i;
const fromTwilio = (req) => verifyTwilioSignature({ authToken: process.env.TWILIO_AUTH_TOKEN, url: `${publicBase()}${req.originalUrl}`, params: req.body || {}, signature: req.get("x-twilio-signature") });
const xml = (body = "") => ({ status: 200, type: "text/xml", body: `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>` });
const escapeXml = (s) => String(s).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const refuse = (status, error) => ({ status, body: { ok: false, error } });
/** Countries we text, by the start of the number. Others cost more and are a known way to run up a bill. */
const mayText = (number) => (process.env.OPS_TEXT_COUNTRIES || "+1").split(",").some((c) => number.startsWith(c.trim()));

export function textIn(db, req, deps) {
  if (!doorsOn("sms")) return refuse(404, "not_found");
  if (!fromTwilio(req)) return refuse(403, "forbidden");
  const p = req.body, door = doorAt(db, "sms", p.To), person = String(p.From || ""), said = String(p.Body || "").trim();
  if (!door || !isNumber(person) || !p.MessageSid) return xml();
  const row = shopOf(db, door), identity = identityAt(door, person), handled = String(p.OptOutType || "").toUpperCase();
  const before = hasStopped(db, door, person);
  if (handled === "STOP" || STOP.test(said) || wantsNoFollowUp(said)) {
    if (!takeArrival(db, "door", `${door.door_id}:${p.MessageSid}`, {}, deps)) return xml();
    db.transaction(() => {
      const customer = row && findCustomer(db, row.business_id, identity);
      logDoor(db, door, person, "stop", p.MessageSid, deps);
      finishArrival(db, "door", `${door.door_id}:${p.MessageSid}`, deps);
      // Nothing that was still waiting to go out to them goes out.
      db.prepare("UPDATE ops_outbox SET status = 'failed', finished_at = ?, error = 'they_texted_stop', payload_json = '{}', recipient = '' WHERE recipient = ? AND status = 'waiting'").run(nowSec(deps), identity);
      if (!customer) return;
      db.prepare("UPDATE ops_customers SET no_follow_up = 1, unreachable = 1 WHERE customer_id = ?").run(customer.customer_id);
      saveMessage(db, customer, "customer", said || "STOP", {}, deps);
      if (!before) tellOwner(db, publicBusiness(row), `${customer.name || "A customer"}, ${person}, texted STOP. I won't text them again. You can still call them.`, {}, deps);
    }).immediate();
    // Twilio confirms its own stop words. Anything else gets one line from us.
    if (handled || STOP.test(said) || !row || before) return xml();
    return { ...xml(), work: sendAtDoor(db, identity, { text: W.en.stopped(shopName(publicBusiness(row))) }, deps, { last: true }) };
  }
  if (!row) return xml();
  const name = shopName(publicBusiness(row));
  if (handled === "START" || START.test(said)) {
    logDoor(db, door, person, "start", p.MessageSid, deps);
    db.prepare("UPDATE ops_customers SET unreachable = 0 WHERE business_id = ? AND identity = ?").run(row.business_id, identity);
    return handled ? xml() : { ...xml(), work: sendAtDoor(db, identity, { text: W.en.back(name) }, deps) };
  }
  // They said stop and then wrote something else. Reading it is fine; answering needs START.
  if (before) return xml();
  if (handled === "HELP") return xml();
  if (HELP.test(said)) { logDoor(db, door, person, "wrote", p.MessageSid, deps); return { ...xml(), work: sendAtDoor(db, identity, { text: `${W.en.help(name)} ${stopLine("en")}` }, deps) }; }
  const type = String(p.MediaContentType0 || ""), file = Number(p.NumMedia) > 0 ? { kind: type.startsWith("image/") ? "photo" : type.startsWith("audio/") ? "voice" : "file", url: p.MediaUrl0 } : null;
  if (!said && !file) return xml();
  if (!mayText(person)) return xml();
  return { ...xml(), work: take(db, door, { person, id: p.MessageSid, text: said, file }, deps) };
}

/** A call the shop didn't pick up, passed on to this number: say so, hang up, and text them. */
export function callIn(db, req, deps) {
  if (!doorsOn("sms")) return refuse(404, "not_found");
  if (!fromTwilio(req)) return refuse(403, "forbidden");
  const p = req.body, door = doorAt(db, "sms", p.To), row = door?.calls ? shopOf(db, door) : null, person = String(p.From || "");
  if (!row || !p.CallSid) return xml("<Reject/>");
  const business = publicBusiness(row), name = shopName(business);
  const text = isNumber(person) && person !== door.address && mayText(person) && !hasStopped(db, door, person);
  const say = (line) => xml(`<Say>${escapeXml(line)}</Say><Hangup/>`);
  if (!text) return say(`Sorry, ${name} can't pick up right now. Please try again later.`);
  db.transaction(() => {
    // One text for a run of calls, however often they ring.
    if (lastCall(db, door, person) > nowSec(deps) - 12 * 3600 || !takeArrival(db, "door", `${door.door_id}:${p.CallSid}`, {}, deps)) return;
    finishArrival(db, "door", `${door.door_id}:${p.CallSid}`, deps);
    logDoor(db, door, person, "called", p.CallSid, deps);
    const identity = identityAt(door, person), customer = noteContact(db, customerFor(db, row.business_id, identity, {}, deps), { phone: person });
    const line = W.en.missed(name);
    saveMessage(db, customer, "customer", "(called, nobody picked up)", {}, deps);
    saveMessage(db, customer, "agent", line, {}, deps);
    enqueue(db, { business_id: row.business_id, customer_id: customer.customer_id, to: identity, payload: { text: `${line} ${stopLine("en")}` } }, deps);
    tellOwner(db, business, `Missed call from ${customer.name ? `${customer.name}, ` : ""}${person}. I texted them to ask how you can help.`, {}, deps);
  }).immediate();
  return say(`Sorry, ${name} can't pick up right now. We'll text you in a moment.`);
}

// ── Messenger, Instagram and WhatsApp ───────────────────────────────────────

/** Meta asks once, when the address is set up, whether it is really ours. */
export function metaHello(query) {
  const want = process.env.META_VERIFY_TOKEN;
  if (!doorsOn("fb")) return refuse(404, "not_found");
  return want && query["hub.mode"] === "subscribe" && same(query["hub.verify_token"], want) && /^\w{1,200}$/.test(String(query["hub.challenge"]))
    ? { status: 200, type: "text/plain", body: String(query["hub.challenge"]) } : refuse(403, "forbidden");
}

const FILE = { image: "photo", audio: "voice", video: "file", file: "file", document: "file", sticker: "sticker" };
/** Every customer message in one delivery, whichever of the three it came from. */
export function readMeta(body) {
  const out = [], entries = Array.isArray(body?.entry) ? body.entry.slice(0, 50) : [];
  if (body?.object === "whatsapp_business_account") {
    for (const { value } of entries.flatMap((e) => e?.changes || [])) {
      for (const m of (value?.messages || []).filter(Boolean)) {
        const kind = FILE[m.type], person = `+${String(m.from || "").replace(/\D/g, "")}`;
        if (!m.id || !isNumber(person)) continue;
        out.push({ kind: "wa", address: value.metadata?.phone_number_id, person, id: m.id, name: value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name || null, text: m.text?.body || m[m.type]?.caption || m.button?.text || "", file: kind ? { kind, media_id: m[m.type]?.id } : null });
      }
    }
  } else if (body?.object === "page" || body?.object === "instagram") {
    for (const e of entries) {
      for (const m of e?.messaging || []) {
        // Our own words come back as echoes.
        if (!m?.message?.mid || m.message.is_echo || m.message.is_deleted || !/^\d{3,40}$/.test(String(m.sender?.id))) continue;
        const a = m.message.attachments?.[0];
        out.push({ kind: body.object === "page" ? "fb" : "ig", address: e.id, person: String(m.sender.id), id: m.message.mid, name: null, text: m.message.text || "", file: a ? { kind: FILE[a.type] || "file", url: a.payload?.url } : null });
      }
    }
  }
  return out.filter((m) => m.text || m.file);
}

export function metaIn(db, req, deps) {
  if (!doorsOn("fb")) return refuse(404, "not_found");
  const secret = process.env.META_APP_SECRET, signed = String(req.get("x-hub-signature-256") || "");
  if (!secret || !req.rawBody || !same(signed, `sha256=${crypto.createHmac("sha256", secret).update(req.rawBody).digest("hex")}`)) return refuse(403, "forbidden");
  const work = [];
  for (const m of readMeta(req.body)) { const door = doorAt(db, m.kind, m.address); if (door) work.push(take(db, door, m, deps)); }
  return { status: 200, body: { ok: true }, work: Promise.all(work) };
}

// ── Mail the owner forwards ─────────────────────────────────────────────────

const plainMail = (f) => String(f.text || String(f.html || "").replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<(?:br|\/p|\/div)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
/** Who wrote a forwarded mail, what it was about, and the words themselves. */
export function readForwarded(fields) {
  const text = plainMail(fields);
  const head = /^[>\s*]*(?:-+\s*(?:forwarded message|original message)\s*-+|begin forwarded message:?)\s*$/im.exec(text);
  const part = head ? text.slice(head.index + head[0].length) : text;
  const line = (name) => new RegExp(`^[>\\s*]*${name}\\**:\\**\\s*(.+)$`, "im").exec(part)?.[1].replace(/\*/g, "").trim() || null;
  const from = head ? line("from") : null;
  const body = head ? part.replace(/^(?:[>\s*]*(?:from|date|sent|subject|to|cc|reply-to)\**:.*\n(?:[ \t]+\S.*\n)*)+/im, "") : part;
  return { from: (from || String(fields.from || "")).slice(0, 160), subject: ((head && line("subject")) || String(fields.subject || "").replace(/^(?:fwd?|fw):\s*/i, "")).slice(0, 200), body: body.replace(/^>\s?/gm, "").trim() };
}

/** Why this mail can't come in, or null. Asked before the mail itself is read. */
export function mailRefusal(key) {
  if (!doorsOn("mail")) return refuse(404, "not_found");
  return process.env.OPS_MAIL_KEY && same(key, process.env.OPS_MAIL_KEY) ? null : refuse(403, "forbidden");
}

/**
 * A mail to a shop's private address. Anyone could write to it and sign it with any name, so it
 * only ever leads to a draft in the owner's own chat. Nobody is mailed.
 */
export function mailIn(db, key, fields, deps) {
  const no = mailRefusal(key);
  if (no) return no;
  let to = [fields.to];
  try { to = [...(JSON.parse(fields.envelope || "{}").to || []), fields.to]; } catch { /* the plain line will do */ }
  const address = /\b([0-9a-f]{16})@/i.exec(to.join(" "))?.[1]?.toLowerCase(), door = address && doorAt(db, "mail", address), row = door && shopOf(db, door);
  if (!row) return { status: 200, body: { ok: true } };
  const id = crypto.createHash("sha256").update(`${/^message-id:\s*(.+)$/im.exec(fields.headers || "")?.[1] || ""}|${fields.subject}|${plainMail(fields)}`).digest("hex").slice(0, 40);
  if (!takeArrival(db, "mail", `${door.door_id}:${id}`, {}, deps)) return { status: 200, body: { ok: true } };
  finishArrival(db, "mail", `${door.door_id}:${id}`, deps);
  if (!roomToday(db, door, "came", deps)) return { status: 200, body: { ok: true } };
  return { status: 200, body: { ok: true }, work: draftReply(db, row, readForwarded(fields), deps).catch((err) => logger.error("doors", "A forwarded mail wasn't answered", { error: err.message })) };
}

async function draftReply(db, row, mail, deps) {
  const business = publicBusiness(row), body = blankSensitive(mail.body).text;
  if (!body) return tellOwner(db, business, `I got a mail about "${mail.subject}" but there were no words in it I could read.`, {}, deps);
  const draft = await draftAnswer(db, row, [mail.subject, body].filter(Boolean).join("\n").slice(0, 1000), deps);
  const first = /^["']?(\p{L}[\p{L}'’-]{1,30})(?=[\s,"'<]|$)/u.exec(mail.from.replace(/^\S+@\S+$/, ""))?.[1];
  tellOwner(db, business, `Mail from ${mail.from || "someone"}${mail.subject ? `, about "${mail.subject}"` : ""}:\n\n“${body.slice(0, 700)}${body.length > 700 ? "…" : ""}”\n\n${draft ? "Here's a reply you can copy. I haven't sent anything." : "I don't know the answer to this one, so it needs your own words. I haven't sent anything."}`, {}, deps);
  if (draft) enqueue(db, { business_id: row.business_id, to: db.prepare("SELECT redeemed_by FROM ops_pairings WHERE business_id = ? AND redeemed_by IS NOT NULL ORDER BY redeemed_at DESC, rowid DESC LIMIT 1").get(row.business_id)?.redeemed_by || "", payload: { text: `Hi${first ? ` ${first}` : ""},\n\n${draft}\n\n${shopName(business)}` } }, deps);
  return true;
}

