// Other ways a customer can reach a shop's agent: text messages, Facebook Messenger, Instagram
// and WhatsApp. A "door" ties one phone number or page to one shop. This file keeps the doors
// and sends through them; ops-doors-in.js takes what comes in.
//
// Nobody is written to unless they wrote or called first. Someone who texts STOP is never
// texted again until they text START, even after their record here is deleted.
//
// Every kind is off until its name is in OPS_DOORS, like OPS_DOORS="sms,meta,mail".
import crypto from "node:crypto";
import logger from "../logger.js";
import { isAirgapEnabled, airgapOfflineResult } from "./airgap.js";
import { decryptSecret, encryptSecret } from "./connector-tokens.js";
import { fetchPublicUrl } from "./public-fetch.js";

export const DOORS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS ops_doors (
    door_id     TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('sms', 'fb', 'ig', 'wa', 'mail')),
    address     TEXT NOT NULL,
    via         TEXT,
    secret      TEXT,
    calls       INTEGER NOT NULL DEFAULT 0,
    open        INTEGER NOT NULL DEFAULT 1,
    day         INTEGER NOT NULL DEFAULT 0,
    came        INTEGER NOT NULL DEFAULT 0,
    went        INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
  );
  -- A number or a page opens onto one shop.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_doors_address ON ops_doors(kind, address) WHERE open = 1;
  CREATE INDEX IF NOT EXISTS idx_ops_doors_shop ON ops_doors(business_id);
  -- Proof of who wrote or called first, and who said stop. The person is kept as a hash, so it
  -- can be checked against a number without listing anyone's.
  CREATE TABLE IF NOT EXISTS ops_door_log (
    id          INTEGER PRIMARY KEY,
    door_id     TEXT NOT NULL,
    person      TEXT NOT NULL,
    what        TEXT NOT NULL CHECK (what IN ('wrote', 'called', 'stop', 'start')),
    provider_id TEXT,
    at          INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_door_log_person ON ops_door_log(door_id, person, id);
`;

export const KIND_NAME = { sms: "text message", fb: "Messenger", ig: "Instagram", wa: "WhatsApp", mail: "email" };
const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const group = (kind) => (["fb", "ig", "wa"].includes(kind) ? "meta" : kind);
/** Has the site's owner switched this kind on? */
export const doorsOn = (kind, env = process.env) => String(env.OPS_DOORS || "").split(",").map((s) => s.trim()).includes(group(kind));

export const isNumber = (v) => /^\+[1-9]\d{6,14}$/.test(String(v || ""));
export const identityAt = (door, person) => `${door.kind}:${person}:${door.door_id}`;
/** The door and the person in "sms:+15551234567:door_…", or null for any other kind of customer. */
export function readIdentity(identity) {
  const m = /^(sms|fb|ig|wa):([+\w.-]{1,80}):(door_[0-9a-f]{16})$/.exec(String(identity || ""));
  return m ? { kind: m[1], person: m[2], door_id: m[3] } : null;
}
export const doorById = (db, id) => db.prepare("SELECT * FROM ops_doors WHERE door_id = ? AND open = 1").get(id) || null;
export const doorAt = (db, kind, address) => db.prepare("SELECT * FROM ops_doors WHERE kind = ? AND address = ? AND open = 1").get(kind, String(address || "")) || null;

// ── Who may be written to ───────────────────────────────────────────────────

const personKey = (door, person) => crypto.createHash("sha256").update(`${door.door_id}|${person}`).digest("hex");
export function logDoor(db, door, person, what, providerId = null, deps = {}) {
  db.prepare("INSERT INTO ops_door_log (door_id, person, what, provider_id, at) VALUES (?, ?, ?, ?, ?)").run(door.door_id, personKey(door, person), what, providerId, nowSec(deps));
}
/** Their latest stop or start decides. */
export const hasStopped = (db, door, person) => db.prepare("SELECT what FROM ops_door_log WHERE door_id = ? AND person = ? AND what IN ('stop', 'start') ORDER BY id DESC LIMIT 1").get(door.door_id, personKey(door, person))?.what === "stop";
export const knownAt = (db, door, person) => !!db.prepare("SELECT 1 FROM ops_door_log WHERE door_id = ? AND person = ? AND what IN ('wrote', 'called') LIMIT 1").get(door.door_id, personKey(door, person));
export const lastCall = (db, door, person) => db.prepare("SELECT MAX(at) AS at FROM ops_door_log WHERE door_id = ? AND person = ? AND what = 'called'").get(door.door_id, personKey(door, person)).at || 0;

const most = (name, fallback) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : fallback; };
/** Count one message through a door today. False when the day's limit is reached. */
export function roomToday(db, door, way, deps = {}) {
  const day = Math.floor(nowSec(deps) / 86400), max = way === "went" ? most("OPS_DOOR_SENDS_PER_DAY", 300) : most("OPS_DOOR_MESSAGES_PER_DAY", 1000);
  return db.transaction(() => {
    db.prepare("UPDATE ops_doors SET day = ?, came = 0, went = 0 WHERE door_id = ? AND day != ?").run(day, door.door_id, day);
    return (way === "went" ? db.prepare("UPDATE ops_doors SET went = went + 1 WHERE door_id = ? AND went < ?") : db.prepare("UPDATE ops_doors SET came = came + 1 WHERE door_id = ? AND came < ?")).run(door.door_id, max).changes === 1;
  }).immediate();
}

// ── Talking to the providers ────────────────────────────────────────────────

const META = () => `${process.env.META_GRAPH_BASE_URL || "https://graph.facebook.com"}/${process.env.META_GRAPH_VERSION || "v27.0"}`;
const TWILIO = () => `${process.env.TWILIO_API_BASE_URL || "https://api.twilio.com"}/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}`;
const twilioKey = () => `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}`;
export const twilioReady = () => !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);

async function call(url, { headers = {}, form = null, json = null } = {}) {
  const res = await fetchPublicUrl(url, {
    method: form || json ? "POST" : "GET", timeoutMs: 15_000,
    headers: { ...headers, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : json ? { "content-type": "application/json" } : {}) },
    ...(form ? { body: new URLSearchParams(form).toString() } : json ? { body: JSON.stringify(json) } : {}),
  });
  let body = null;
  try { body = await res.json(); } catch { /* an empty or broken answer */ }
  return { status: res.status, body: body || {} };
}
export const meta = (path, token, json = null) => call(`${META()}/${path}`, { headers: { authorization: `Bearer ${token}` }, json });

const never = (description) => ({ ok: false, error_code: 400, description });
const later = (description, seconds = 60) => ({ ok: false, error_code: 429, description, parameters: { retry_after: seconds } });

async function sendText(door, person, body) {
  const r = await call(`${TWILIO()}/Messages.json`, { headers: { authorization: twilioKey() }, form: { To: person, From: door.address, Body: body } });
  if (r.status < 300) return { ok: true, result: { message_id: r.body.sid || null } };
  if (r.body.code === 21610) return { ...never("they_texted_stop"), stopped: true };
  // A wrong key or an outage is ours to fix, so the message waits. A bad number never works.
  return r.status === 429 ? later("too_fast") : r.status === 401 || r.status === 403 || r.status >= 500 ? { ok: false, error: `texts_${r.status}` } : never(`texts_${r.body.code || r.status}`);
}

async function sendMeta(door, person, body) {
  const token = decryptSecret(door.secret);
  if (!token) return { ok: false, error: "page_key_missing" };
  const r = door.kind === "wa"
    ? await meta(`${door.address}/messages`, token, { messaging_product: "whatsapp", to: person.replace(/^\+/, ""), type: "text", text: { body } })
    : await meta(`${door.via || door.address}/messages`, token, { recipient: { id: person }, messaging_type: "RESPONSE", message: { text: body } });
  if (r.status < 300 && !r.body.error) return { ok: true, result: { message_id: r.body.message_id || r.body.messages?.[0]?.id || null } };
  const code = Number(r.body.error?.code) || 0;
  if (code === 131047 || (code === 10 && r.body.error?.error_subcode === 2534022)) return never("more_than_a_day_since_they_wrote");
  if ([4, 17, 32, 613, 80006, 80007, 130429].includes(code) || r.status === 429) return later("too_fast", 120);
  if (code === 190 || r.status >= 500 || r.status === 401) { if (code === 190) logger.warn("doors", "A page's key no longer works", { door: door.door_id }); return { ok: false, error: `meta_${code || r.status}` }; }
  return never(`meta_${code || r.status}`);
}

const LONGEST = { sms: 1500, fb: 1900, ig: 900, wa: 4000 };
/** Cut long words into pieces at the end of a line or sentence. */
export function pieces(text, max) {
  const out = [];
  let rest = String(text).trim();
  while (Buffer.byteLength(rest) > max && out.length < 5) {
    let end = Math.min(rest.length, max);
    while (Buffer.byteLength(rest.slice(0, end)) > max) end -= 10;
    const cut = rest.slice(0, end), at = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". ") + 1, cut.lastIndexOf(" "));
    out.push(rest.slice(0, at > end / 3 ? at : end).trim());
    rest = rest.slice(at > end / 3 ? at : end).trim();
  }
  return rest ? [...out, rest.slice(0, max)] : out;
}

/**
 * Send words to a customer through their door. Answers the way Telegram does, so the outbox
 * knows whether to try again. `last` lets through the one line that confirms a STOP.
 */
export async function sendAtDoor(db, identity, { text, copy }, deps = {}, { last = false } = {}) {
  const at = readIdentity(identity), door = at && doorById(db, at.door_id);
  if (!door || door.kind !== at.kind) return never("no_such_door");
  if (!doorsOn(door.kind)) return never("this_door_is_switched_off");
  if (isAirgapEnabled()) return airgapOfflineResult(door.kind);
  if (copy || !text) return never("no_files_through_this_door");
  if (door.kind === "sms") {
    if (!twilioReady()) return { ok: false, error: "texts_not_set_up" };
    if (!last && hasStopped(db, door, at.person)) return never("they_texted_stop");
  }
  if (!last && !knownAt(db, door, at.person)) return never("they_never_wrote_first");
  const person = at.person, parts = pieces(text, LONGEST[door.kind]);
  let first = null;
  for (const [i, part] of parts.entries()) {
    if (!roomToday(db, door, "went", deps)) return i ? first : later("enough_for_today", 3600);
    const send = () => (door.kind === "sms" ? sendText(door, person, part) : sendMeta(door, person, part));
    let r = await send();
    // The first part is there already, so the whole message can't be tried again later.
    if (!r.ok && i && r.error_code !== 400) r = await send();
    if (r.stopped) logDoor(db, door, person, "stop", null, deps);
    if (!r.ok) { if (i) { logger.warn("doors", "Part of a long message didn't arrive", { door: door.door_id }); return first; } return r; }
    first ||= r;
  }
  return first || never("nothing_to_say");
}

// ── Pictures ────────────────────────────────────────────────────────────────

const PICTURE_MAX = 5_000_000;
const PICTURE_HOSTS = /^(?:api\.twilio\.com|(?:[a-z0-9-]+\.)*(?:fbcdn\.net|fbsbx\.com|cdninstagram\.com))$/;
function pictureType(b) {
  if (b.length < 100) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null;
}
/** Fetch a picture a customer sent, or null. Only from the providers' own addresses. */
export async function getPicture(door, { url = null, media_id = null }) {
  try {
    const headers = door.kind === "sms" ? { authorization: twilioKey() } : door.kind === "wa" ? { authorization: `Bearer ${decryptSecret(door.secret)}` } : {};
    let from = url;
    if (media_id) from = (await meta(encodeURIComponent(media_id), decryptSecret(door.secret))).body.url;
    const u = new URL(from), pretend = door.kind === "sms" ? process.env.TWILIO_API_BASE_URL : process.env.META_GRAPH_BASE_URL;
    if (!(u.protocol === "https:" && PICTURE_HOSTS.test(u.hostname)) && !(pretend && process.env.NODE_ENV === "test" && u.origin === new URL(pretend).origin)) return null;
    const res = await fetchPublicUrl(u.href, { headers, timeoutMs: 20_000, maxBytes: PICTURE_MAX });
    if (!res.ok || Number(res.headers.get("content-length")) > PICTURE_MAX) return null;
    const got = [];
    let size = 0;
    for await (const part of res.body) { size += part.length; if (size > PICTURE_MAX) return null; got.push(part); }
    const bytes = Buffer.concat(got), mime = pictureType(bytes);
    return mime ? { mime, bytes } : null;
  } catch { return null; }
}

// ── Opening and closing a door ──────────────────────────────────────────────

/**
 * Tie a number or page to a shop. For the site's owner only: a wrong one here would send a
 * stranger's customers to this shop, so the provider is asked whether it is really ours.
 * @param {{ business_id: string, kind: string, address?: string, key?: string, calls?: boolean }} ask
 *   `address` is a phone number for sms, a page id for fb and ig, a phone number id for wa.
 */
export async function openDoor(db, { business_id, kind, address = "", key = null, calls = false }, deps = {}) {
  const no = (error) => ({ ok: false, error });
  if (!KIND_NAME[kind]) return no("kind_is_sms_fb_ig_wa_or_mail");
  if (!db.prepare("SELECT 1 FROM ops_businesses WHERE business_id = ?").get(business_id)) return no("business_not_found");
  let at = String(address).trim(), via = null;
  if (kind === "mail") at = crypto.randomBytes(8).toString("hex");
  else if (kind === "sms") {
    if (!isNumber(at)) return no("write_the_number_like_+15551234567");
    if (!twilioReady()) return no("TWILIO_ACCOUNT_SID_and_TWILIO_AUTH_TOKEN_missing");
    const r = await call(`${TWILIO()}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(at)}`, { headers: { authorization: twilioKey() } });
    if (!r.body.incoming_phone_numbers?.some((n) => n.phone_number === at)) return no("that_number_is_not_in_our_account");
  } else {
    if (!/^\d{5,25}$/.test(at)) return no("that_id_should_be_all_digits");
    if (!key) return no("the_page_key_is_missing");
    if (process.env.NODE_ENV === "production" && !(process.env.CONCORD_CONNECTOR_TOKEN_KEY || process.env.JWT_SECRET)) return no("no_way_to_lock_up_the_key");
    const r = await meta(`${at}?fields=${kind === "ig" ? "id,instagram_business_account" : kind === "fb" ? "id,name" : "id,display_phone_number"}`, key);
    if (r.status >= 300 || String(r.body.id) !== at) return no("that_key_does_not_open_that_page");
    if (kind !== "wa") {
      const sub = await meta(`${at}/subscribed_apps`, key, { subscribed_fields: "messages" });
      if (!sub.body.success) return no("the_page_would_not_connect");
    }
    if (kind === "ig") { via = at; at = String(r.body.instagram_business_account?.id || ""); if (!at) return no("no_instagram_account_on_that_page"); }
  }
  const door_id = `door_${crypto.randomBytes(8).toString("hex")}`;
  try {
    db.prepare("INSERT INTO ops_doors (door_id, business_id, kind, address, via, secret, calls, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(door_id, business_id, kind, at, via, key ? encryptSecret(key) : null, kind === "sms" && calls ? 1 : 0, nowSec(deps));
  } catch (err) { if (/UNIQUE/.test(err.message)) return no("already_open_for_a_shop"); throw err; }
  return { ok: true, door_id, kind, address: at, switched_on: doorsOn(kind) };
}
/** Close a door and drop its key. What was said stays with the shop. */
export const closeDoor = (db, doorId) => db.prepare("UPDATE ops_doors SET open = 0, secret = NULL WHERE door_id = ? AND open = 1").run(doorId).changes === 1;
export const listDoors = (db) => db.prepare("SELECT d.door_id, d.kind, d.address, d.calls, d.open, d.came, d.went, b.name AS shop, d.business_id FROM ops_doors d LEFT JOIN ops_businesses b ON b.business_id = d.business_id ORDER BY d.created_at").all();
