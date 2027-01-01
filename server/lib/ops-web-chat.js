// The chat box on a client's own website, and the page at /ask/<shop>. A visitor needs no
// account and no app: their browser makes a secret, and only its hash is kept here. From
// there it is the same customer, memory, handoff and owner replies as on Telegram.
import crypto from "node:crypto";
import { answerVisitorMessage, chatPage, customerBusinessActive, ensureOpsSchema, publicBusiness, welcome } from "./ops-provisioning.js";
import { customerFor, findCustomer, finishArrival, forgetCustomer, keepFile, messagesSince, noteContact, noteHere, saveMessage, takeArrival } from "./ops-client-records.js";
import { blankSensitive, cleanPhone, findContact } from "./ops-safe-text.js";
import { contactThanks } from "./ops-agent-wording.js";
import { tellContact } from "./ops-escalations.js";
import { shopClock } from "./ops-shop-clock.js";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const no = (status, error) => ({ status, body: { ok: false, error } });
const yes = (body) => ({ status: 200, body: { ok: true, ...body } });

/** The most one address, or one shop, can use. Counted in fixed windows. */
export const WEB_LIMITS = {
  address: { hello: [120, 60], poll: [600, 60], contact: [20, 3600], forget: [20, 3600], say: [30, 60], sayHour: [200, 3600], photo: [20, 3600], newcomers: [30, 3600] },
  shop: { say: [120, 60], sayDay: [2000, 86400], newcomers: [500, 86400] },
};
const counts = new Map();
/** Count one use. False when the window is full; a refused use is not counted. */
function room(key, [max, seconds], deps) {
  const now = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
  let c = counts.get(key);
  if (!c || now >= c.ends) {
    counts.delete(key);
    c = { n: 0, ends: now + seconds };
    counts.set(key, c);
    if (counts.size > 20000) for (const k of counts.keys()) { counts.delete(k); if (counts.size <= 18000) break; }
  }
  if (c.n >= max) return false;
  c.n += 1;
  return true;
}
export const _resetWebLimits = () => counts.clear();

const hostOf = (origin) => { try { const u = new URL(origin); return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : null; } catch { return null; } };
/** May a page at this origin show this shop's chat? Our own pages always; others only when listed for the shop. */
function mayShow(business, origin) {
  const host = hostOf(origin);
  if (!host) return false;
  const own = hostOf(chatPage(business.slug));
  if (host === own || host === `www.${own}`) return true;
  if (process.env.NODE_ENV !== "production" && /^(?:localhost|127\.0\.0\.1)$/.test(host)) return true;
  return (business.config.websites || []).includes(host.replace(/^www\./, ""));
}

const PHOTO_MAX = 2_500_000;
/** A photo as the page sends it, "data:image/jpeg;base64,...", checked by its first bytes. */
function readPhoto(raw) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(raw));
  if (!m || m[2].length > PHOTO_MAX * 1.4) return null;
  const bytes = Buffer.from(m[2], "base64");
  const real = bytes.length > 100 && bytes.length <= PHOTO_MAX && (
    (m[1] === "jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    || (m[1] === "png" && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    || (m[1] === "webp" && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP"));
  return real ? { mime: `image/${m[1]}`, bytes } : null;
}

const FROM = { customer: "you", agent: "assistant", owner: "team" };
const shown = (rows) => rows.map((m) => ({ id: m.id, from: FROM[m.role], text: m.body, at: m.created_at }));

/** What the page needs to draw the chat, and what was said before. */
function hello({ business, customer, db }, _said, deps) {
  const clock = shopClock({ hours: business.hours, timezone: business.config.timezone, now: deps.now?.() });
  const keep = Number(process.env.OPS_CUSTOMER_MESSAGES_DAYS);
  return yes({
    shop: business.config.branded_name || business.name,
    greeting: welcome(business),
    open: clock?.open ?? null,
    booking_url: business.config.booking_url || null,
    keep_days: keep > 0 ? keep : 90,
    messages: customer ? shown(messagesSince(db, customer)) : [],
    reachable: !!(customer?.phone || customer?.email),
  });
}

const since = (said) => (Number.isSafeInteger(said.after) && said.after > 0 ? said.after : 0);
function poll({ db, customer }, said, deps) {
  if (!customer) return yes({ messages: [] });
  noteHere(customer.customer_id, deps);
  return yes({ messages: shown(messagesSince(db, customer, since(said))) });
}

async function say(at, said, deps) {
  const { db, row, business, identity, address } = at;
  const text = typeof said.text === "string" ? said.text.trim().slice(0, 1000) : "";
  const photo = said.photo ? readPhoto(said.photo) : null;
  if (said.photo && !photo) return no(400, "photo_not_readable");
  if (!text && !photo) return no(400, "nothing_said");
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(said.id || "")) return no(400, "message_id_required");
  const L = WEB_LIMITS;
  const fits = (at.customer || (room(`n|${address}`, L.address.newcomers, deps) && room(`N|${row.business_id}`, L.shop.newcomers, deps)))
    && (!photo || room(`p|${address}`, L.address.photo, deps))
    && room(`h|${address}`, L.address.sayHour, deps)
    && room(`S|${row.business_id}`, L.shop.say, deps) && room(`D|${row.business_id}`, L.shop.sayDay, deps);
  if (!fits) return no(429, "too_many");

  const key = `${identity}:${said.id}`;
  const taken = db.prepare("SELECT 1 FROM ops_inbox WHERE channel = 'web' AND update_id = ?").get(key);
  let result = null;
  if (!taken) {
    const album = /^[A-Za-z0-9_-]{8,40}$/.test(said.batch || "") ? `${identity}|${said.batch}` : undefined;
    const media = photo ? { kind: "photo", from: "web", message: keepFile(db, { business_id: row.business_id, identity, ...photo }, deps), album } : null;
    takeArrival(db, "web", key, { business_id: row.business_id, identity, text: blankSensitive(text).text, media }, deps);
    result = await answerVisitorMessage(db, row, identity, text, deps, { media });
    finishArrival(db, "web", key, deps);
  }
  // Forgotten: nothing is left to read, and the page drops its secret too.
  if (result?.forgotten) return yes({ forgotten: true, notice: result.answer, messages: [] });
  const customer = findCustomer(db, row.business_id, identity);
  if (customer) noteHere(customer.customer_id, deps);
  return yes({
    messages: customer ? shown(messagesSince(db, customer, since(said))) : [],
    // Said on the spot and not kept: too fast, or a code that doesn't belong here.
    ...(result && !result.ok && result.answer ? { notice: result.answer } : {}),
    ask_contact: !!(result?.escalated && customer && !customer.phone && !customer.email),
    shop: business.config.branded_name || business.name,
  });
}

/** Finish a visitor's message that a restart cut off. Their page shows the answer when it next looks. */
export async function answerStranded(db, { business_id, identity, text, media }, deps) {
  const row = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(business_id);
  if (row) await answerVisitorMessage(db, row, identity, text, deps, { media });
}

/** A name and a phone number or email, from the small form under a question that went to the owner. */
async function contact({ db, row, business, identity }, said, deps) {
  const words = (v, n) => (typeof v === "string" ? blankSensitive(v.replace(/\s+/g, " ").trim().slice(0, n)).text : "");
  const reach = words(said.reach, 200);
  const email = findContact(reach).email;
  const phone = email ? null : cleanPhone(reach);
  if (!email && !phone) return no(400, "not_a_phone_or_email");
  const name = words(said.name, 80).replace(/[^\p{L}\p{M}\s.'’-]/gu, "").trim();
  const customer = noteContact(db, customerFor(db, row.business_id, identity, {}, deps), { name, phone, email });
  saveMessage(db, customer, "customer", [name, phone || email].filter(Boolean).join(", "), {}, deps);
  const sent = await tellContact(db, business, customer, deps);
  saveMessage(db, customer, "agent", contactThanks(customer.language, name, { sent }), {}, deps);
  return yes({ messages: shown(messagesSince(db, customer, since(said))) });
}

function forget({ db, row, identity }) {
  forgetCustomer(db, row.business_id, identity);
  return yes({ forgotten: true });
}

const DO = { hello, poll, say, contact, forget };
export const WEB_CHAT_ACTIONS = Object.keys(DO);

/**
 * Handle one request from a chat page.
 * @param {{ slug: string, action: string, origin?: string, address: string, said: object }} request
 *   `said.visitor` is the secret the page made for this person.
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function webChat(db, { slug, action, origin, address, said }, deps = {}) {
  if (!db || !DO[action]) return no(404, "not_found");
  ensureOpsSchema(db);
  const row = db.prepare("SELECT * FROM ops_businesses WHERE slug = ?").get(String(slug));
  // One answer for no such shop, a shop that isn't live and a site it doesn't list.
  if (!customerBusinessActive(row)) return no(404, "chat_unavailable");
  const business = publicBusiness(row);
  if (!mayShow(business, origin)) return no(404, "chat_unavailable");
  if (!room(`${action}|${address}`, WEB_LIMITS.address[action], deps)) return no(429, "too_many");
  const secret = String(said?.visitor || "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) return no(400, "visitor_required");
  const identity = `web:${sha(`${row.business_id}|${secret}`).slice(0, 40)}`;
  const customer = findCustomer(db, row.business_id, identity);
  return DO[action]({ db, row, business, identity, customer, address }, said, deps);
}
