// What a client's agent remembers about each customer: who they are, how to reach them, and
// what was said. Card and ID numbers are blanked before anything here is written.
import crypto from "node:crypto";
import { BOOKING_SCHEMA } from "./ops-booking.js";
import { WAITLIST_SCHEMA } from "./ops-waitlist.js";
import { ensurePapers, forgetPapers } from "./ops-papers.js";
import { DOORS_SCHEMA } from "./ops-doors.js";
import { CLIENT_PAGE_SCHEMA } from "./ops-client-page.js";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS ops_customers (
    customer_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    identity    TEXT NOT NULL,
    name        TEXT,
    phone       TEXT,
    email       TEXT,
    language    TEXT,
    first_seen  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL,
    UNIQUE (business_id, identity)
  );
  CREATE INDEX IF NOT EXISTS idx_ops_customers_seen ON ops_customers(last_seen);
  CREATE TABLE IF NOT EXISTS ops_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    business_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    role        TEXT NOT NULL CHECK (role IN ('customer', 'agent', 'owner')),
    kind        TEXT NOT NULL DEFAULT 'text',
    body        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_messages_customer ON ops_messages(customer_id, id);
  CREATE INDEX IF NOT EXISTS idx_ops_messages_created ON ops_messages(created_at);
  -- Messages that arrived but aren't answered yet, so a restart loses none. Emptied when done.
  CREATE TABLE IF NOT EXISTS ops_inbox (
    channel      TEXT NOT NULL,
    update_id    TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    tries        INTEGER NOT NULL DEFAULT 1,
    started_at   INTEGER NOT NULL,
    done_at      INTEGER,
    PRIMARY KEY (channel, update_id)
  );
  CREATE INDEX IF NOT EXISTS idx_ops_inbox_open ON ops_inbox(started_at) WHERE done_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_ops_inbox_done ON ops_inbox(done_at) WHERE done_at IS NOT NULL;
  -- Messages waiting to go out, kept until the other side has them. Emptied once sent.
  CREATE TABLE IF NOT EXISTS ops_outbox (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    business_id  TEXT NOT NULL,
    customer_id  TEXT,
    recipient    TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sent', 'failed')),
    tries        INTEGER NOT NULL DEFAULT 0,
    next_at      INTEGER NOT NULL,
    created_at   INTEGER NOT NULL,
    finished_at  INTEGER,
    error        TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ops_outbox_due ON ops_outbox(next_at) WHERE status = 'waiting';
  CREATE INDEX IF NOT EXISTS idx_ops_outbox_done ON ops_outbox(finished_at) WHERE status != 'waiting';
  -- Photos sent from a website chat, kept only until the owner has them.
  CREATE TABLE IF NOT EXISTS ops_files (
    id          TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    identity    TEXT NOT NULL,
    mime        TEXT NOT NULL,
    bytes       BLOB NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_files_created ON ops_files(created_at);
  CREATE INDEX IF NOT EXISTS idx_ops_files_person ON ops_files(business_id, identity);
  CREATE INDEX IF NOT EXISTS idx_ops_messages_business ON ops_messages(business_id, created_at);
  -- Days that differ from the usual hours. Both times empty means closed.
  CREATE TABLE IF NOT EXISTS ops_special_days (
    business_id TEXT NOT NULL,
    day         TEXT NOT NULL,
    open_min    INTEGER,
    close_min   INTEGER,
    reason      TEXT,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (business_id, day)
  );
  CREATE TABLE IF NOT EXISTS ops_reminders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    business_id TEXT NOT NULL,
    identity    TEXT NOT NULL,
    body        TEXT NOT NULL,
    due_at      INTEGER NOT NULL,
    repeat      TEXT CHECK (repeat IN ('daily', 'weekly')),
    status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sent', 'cancelled')),
    created_at  INTEGER NOT NULL,
    done_at     INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_ops_reminders_due ON ops_reminders(due_at) WHERE status = 'waiting';
  CREATE INDEX IF NOT EXISTS idx_ops_reminders_business ON ops_reminders(business_id, status);
  -- What the assistant asked the owner, and what it changed, with how to put it back.
  CREATE TABLE IF NOT EXISTS ops_owner_asks (
    id           TEXT PRIMARY KEY,
    business_id  TEXT NOT NULL,
    identity     TEXT NOT NULL,
    kind         TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    undo_json    TEXT,
    created_at   INTEGER NOT NULL,
    done_at      INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_ops_owner_asks_who ON ops_owner_asks(business_id, identity, created_at);
  CREATE INDEX IF NOT EXISTS idx_ops_owner_asks_age ON ops_owner_asks(created_at);
  CREATE TABLE IF NOT EXISTS ops_owner_settings (
    business_id  TEXT PRIMARY KEY,
    brief_on     INTEGER NOT NULL DEFAULT 1,
    brief_minute INTEGER NOT NULL DEFAULT 420,
    brief_day    TEXT,
    briefs       INTEGER NOT NULL DEFAULT 0
  );
`;

const sec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const days = (name, fallback) => {
  const n = Number(process.env[name]);
  return (Number.isFinite(n) && n > 0 ? n : fallback) * 86400;
};

/** Called by ensureOpsSchema. Adds the tables, and the columns that tie a question to a person. */
export function ensureClientRecordsSchema(db) {
  db.exec(SCHEMA);
  db.exec(BOOKING_SCHEMA);
  db.exec(WAITLIST_SCHEMA);
  const has = new Set(db.prepare("PRAGMA table_info(ops_escalations)").all().map((c) => c.name));
  if (!has.has("ref")) db.exec("ALTER TABLE ops_escalations ADD COLUMN ref INTEGER");
  if (!has.has("customer_id")) db.exec("ALTER TABLE ops_escalations ADD COLUMN customer_id TEXT");
  if (!has.has("kind")) db.exec("ALTER TABLE ops_escalations ADD COLUMN kind TEXT");
  if (!has.has("media_json")) db.exec("ALTER TABLE ops_escalations ADD COLUMN media_json TEXT");
  if (!has.has("answer")) db.exec("ALTER TABLE ops_escalations ADD COLUMN answer TEXT");
  if (!has.has("closed_at")) db.exec("ALTER TABLE ops_escalations ADD COLUMN closed_at INTEGER");
  if (!has.has("alert_message_id")) db.exec("ALTER TABLE ops_escalations ADD COLUMN alert_message_id TEXT");
  const out = new Set(db.prepare("PRAGMA table_info(ops_outbox)").all().map((c) => c.name));
  // What a message was about, and its number in the chat, so a reply to it finds its way back.
  if (!out.has("about")) db.exec("ALTER TABLE ops_outbox ADD COLUMN about TEXT");
  if (!out.has("sent_id")) db.exec("ALTER TABLE ops_outbox ADD COLUMN sent_id TEXT");
  const known = new Set(db.prepare("PRAGMA table_info(ops_customers)").all().map((c) => c.name));
  if (!known.has("booked_at")) db.exec("ALTER TABLE ops_customers ADD COLUMN booked_at INTEGER");
  if (!known.has("followed_up_at")) db.exec("ALTER TABLE ops_customers ADD COLUMN followed_up_at INTEGER");
  if (!known.has("no_follow_up")) db.exec("ALTER TABLE ops_customers ADD COLUMN no_follow_up INTEGER NOT NULL DEFAULT 0");
  ensurePapers(db);
  db.exec(DOORS_SCHEMA);
  db.exec(CLIENT_PAGE_SCHEMA);
  if (!known.has("unreachable")) db.exec("ALTER TABLE ops_customers ADD COLUMN unreachable INTEGER NOT NULL DEFAULT 0");
  // One open row per question per person. The old rule was per question, so a second customer
  // with the same words was silently folded into the first one's and never got an answer.
  db.exec(`
    DROP INDEX IF EXISTS idx_ops_escalations_open_question;
    DROP INDEX IF EXISTS idx_ops_escalations_open_key;
    CREATE INDEX IF NOT EXISTS idx_ops_escalations_customer ON ops_escalations(customer_id) WHERE customer_id IS NOT NULL;
  `);
  try {
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_escalations_open_person ON ops_escalations(business_id, COALESCE(customer_id, ''), question_key) WHERE status = 'open' AND question_key IS NOT NULL");
  } catch { /* duplicate open rows from before: dedupe stays best-effort */ }
}

// ── Customers and what was said ─────────────────────────────────────────────

export function findCustomer(db, businessId, identity) {
  return db.prepare("SELECT * FROM ops_customers WHERE business_id = ? AND identity = ?").get(businessId, identity) || null;
}

/** The customer's record at this business, made on their first message. */
export function customerFor(db, businessId, identity, { name = null } = {}, deps = {}) {
  const now = sec(deps);
  db.prepare(`INSERT INTO ops_customers (customer_id, business_id, identity, name, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (business_id, identity) DO UPDATE SET last_seen = excluded.last_seen, name = COALESCE(name, excluded.name)`)
    .run(`cust_${crypto.randomBytes(12).toString("hex")}`, businessId, identity, name ? String(name).slice(0, 80) : null, now, now);
  return findCustomer(db, businessId, identity);
}

/** Save contact details the customer gave. Newer ones win; nothing given changes nothing. */
export function noteContact(db, customer, { name, phone, email, language } = {}) {
  const next = { name: name || customer.name, phone: phone || customer.phone, email: email || customer.email, language: language || customer.language };
  if (["name", "phone", "email", "language"].every((k) => next[k] === customer[k])) return customer;
  db.prepare("UPDATE ops_customers SET name = ?, phone = ?, email = ?, language = ? WHERE customer_id = ?")
    .run(next.name, next.phone, next.email, next.language, customer.customer_id);
  return { ...customer, ...next };
}

export function saveMessage(db, customer, role, body, { kind = "text" } = {}, deps = {}) {
  const text = String(body ?? "").trim().slice(0, 4000);
  if (!text) return;
  db.prepare("INSERT INTO ops_messages (business_id, customer_id, role, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(customer.business_id, customer.customer_id, role, kind, text, sec(deps));
}

/** Messages after one number, oldest first. Without a number, the newest `limit`. */
export function messagesSince(db, customer, after = 0, limit = 60) {
  return after
    ? db.prepare("SELECT id, role, kind, body, created_at FROM ops_messages WHERE customer_id = ? AND id > ? ORDER BY id LIMIT ?").all(customer.customer_id, after, limit)
    : db.prepare("SELECT id, role, kind, body, created_at FROM ops_messages WHERE customer_id = ? ORDER BY id DESC LIMIT ?").all(customer.customer_id, limit).reverse();
}

const _here = new Map();
/** Website visitors whose chat is open. Kept in memory: it is only true for a moment. */
export function noteHere(customerId, deps = {}) {
  _here.delete(customerId);
  _here.set(customerId, sec(deps));
  if (_here.size > 5000) _here.delete(_here.keys().next().value);
}
export const isHere = (customerId, deps = {}) => sec(deps) - (_here.get(customerId) ?? -Infinity) < 45;
/** A person in a website's chat box. They can only be answered while they, or their browser, are there. */
export const isVisitor = (identity) => String(identity || "").startsWith("web:");
/**
 * Can we write to this customer first, without them being there? Not on a web page, not after
 * they texted STOP, and not on Messenger, Instagram or WhatsApp once a day has passed since
 * they last wrote: Meta refuses it.
 */
export const canWriteFirst = (customer, now = Math.floor(Date.now() / 1000)) => !!customer && !isVisitor(customer.identity) && !customer.unreachable
  && !(/^(?:fb|ig|wa):/.test(customer.identity) && customer.last_seen < now - 23 * 3600);

// ── Photos from a website ───────────────────────────────────────────────────

export function keepFile(db, { business_id, identity, mime, bytes }, deps = {}) {
  const id = `file_${crypto.randomBytes(12).toString("hex")}`;
  db.prepare("INSERT INTO ops_files (id, business_id, identity, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, business_id, identity, mime, bytes, sec(deps));
  return id;
}
export const readFile = (db, id) => db.prepare("SELECT mime, bytes FROM ops_files WHERE id = ?").get(id) || null;
export const dropFile = (db, id) => db.prepare("DELETE FROM ops_files WHERE id = ?").run(id).changes;

/** The last few messages, oldest first, from the past week. */
export function recentMessages(db, customer, { limit = 12 } = {}, deps = {}) {
  return db.prepare("SELECT role, kind, body FROM ops_messages WHERE customer_id = ? AND created_at > ? ORDER BY id DESC LIMIT ?")
    .all(customer.customer_id, sec(deps) - 7 * 86400, limit).reverse();
}

/** Delete everything kept about this person at this business. Returns how many messages went, or null if unknown. */
export function forgetCustomer(db, businessId, identity) {
  const customer = findCustomer(db, businessId, identity);
  if (!customer) return null;
  return db.transaction(() => {
    const { changes } = db.prepare("DELETE FROM ops_messages WHERE customer_id = ?").run(customer.customer_id);
    db.prepare("DELETE FROM ops_escalations WHERE customer_id = ?").run(customer.customer_id);
    db.prepare("DELETE FROM ops_outbox WHERE customer_id = ? OR (recipient = ? AND business_id = ?)").run(customer.customer_id, identity, businessId);
    db.prepare("DELETE FROM ops_files WHERE business_id = ? AND identity = ?").run(businessId, identity);
    db.prepare("DELETE FROM ops_customer_routes WHERE identity = ? AND business_id = ?").run(identity, businessId);
    db.prepare("UPDATE ops_audit SET actor_id = NULL WHERE actor_id = ? AND business_id = ?").run(identity, businessId);
    db.prepare("DELETE FROM ops_booking_drafts WHERE customer_id = ?").run(customer.customer_id);
    db.prepare("DELETE FROM ops_waitlist WHERE customer_id = ?").run(customer.customer_id);
    // The shop keeps the time it set aside, without whose it was.
    db.prepare("UPDATE ops_bookings SET customer_id = NULL, name = NULL, phone = NULL, email = NULL, note = NULL WHERE customer_id = ?").run(customer.customer_id);
    forgetPapers(db, customer.customer_id);
    db.prepare("DELETE FROM ops_customers WHERE customer_id = ?").run(customer.customer_id);
    return changes;
  })();
}

/** Drop what is past its keep date. Each table is asked through an index on its date. */
export function cleanClientRecords(db, deps = {}) {
  const now = sec(deps);
  const drop = (sql, before) => db.prepare(sql).run(before).changes;
  return {
    ops_messages: drop("DELETE FROM ops_messages WHERE rowid IN (SELECT rowid FROM ops_messages WHERE created_at < ? LIMIT 2000)", now - days("OPS_CUSTOMER_MESSAGES_DAYS", 90)),
    ops_customers: drop("DELETE FROM ops_customers WHERE rowid IN (SELECT rowid FROM ops_customers WHERE last_seen < ? LIMIT 2000)", now - days("OPS_CUSTOMER_RECORDS_DAYS", 730)),
    ops_inbox: drop("DELETE FROM ops_inbox WHERE rowid IN (SELECT rowid FROM ops_inbox WHERE done_at IS NOT NULL AND done_at < ? LIMIT 2000)", now - 7 * 86400),
    ops_outbox: drop("DELETE FROM ops_outbox WHERE rowid IN (SELECT rowid FROM ops_outbox WHERE status != 'waiting' AND finished_at < ? LIMIT 2000)", now - 30 * 86400),
    // A photo outlives the day of retries only if nobody is paired to get it.
    ops_files: drop("DELETE FROM ops_files WHERE rowid IN (SELECT rowid FROM ops_files WHERE created_at < ? LIMIT 200)", now - 30 * 86400),
    ops_owner_asks: drop("DELETE FROM ops_owner_asks WHERE rowid IN (SELECT rowid FROM ops_owner_asks WHERE created_at < ? LIMIT 2000)", now - 30 * 86400),
    ops_reminders: drop("DELETE FROM ops_reminders WHERE rowid IN (SELECT rowid FROM ops_reminders WHERE status != 'waiting' AND done_at < ? LIMIT 2000)", now - 30 * 86400),
    ops_bookings: drop("DELETE FROM ops_bookings WHERE rowid IN (SELECT rowid FROM ops_bookings WHERE start_at < ? LIMIT 2000)", now - days("OPS_CUSTOMER_RECORDS_DAYS", 730)),
    ops_papers: drop("DELETE FROM ops_papers WHERE rowid IN (SELECT rowid FROM ops_papers WHERE created_at < ? LIMIT 2000)", now - days("OPS_PAPERS_DAYS", 2557)),
    ops_door_log: drop("DELETE FROM ops_door_log WHERE rowid IN (SELECT rowid FROM ops_door_log WHERE at < ? AND what IN ('wrote', 'called') LIMIT 2000)", now - days("OPS_DOOR_PROOF_DAYS", 1826)),
    ops_chases: drop("DELETE FROM ops_chases WHERE rowid IN (SELECT rowid FROM ops_chases WHERE since < ? LIMIT 2000)", now - 60 * 86400),
    ops_booking_drafts: drop("DELETE FROM ops_booking_drafts WHERE rowid IN (SELECT rowid FROM ops_booking_drafts WHERE updated_at < ? LIMIT 2000)", now - 86400),
    ops_waitlist: drop("DELETE FROM ops_waitlist WHERE rowid IN (SELECT rowid FROM ops_waitlist WHERE ends_at < ? LIMIT 2000)", now - 30 * 86400),
    ops_booking_cells: drop("DELETE FROM ops_booking_cells WHERE (business_id, place, cell) IN (SELECT business_id, place, cell FROM ops_booking_cells WHERE booking_id IN (SELECT booking_id FROM ops_bookings WHERE end_at < ?) LIMIT 5000)", now - 7 * 86400),
    ops_special_days: drop("DELETE FROM ops_special_days WHERE rowid IN (SELECT rowid FROM ops_special_days WHERE day < date(?, 'unixepoch') LIMIT 2000)", now - 30 * 86400),
  };
}

// ── Arrivals ────────────────────────────────────────────────────────────────

/** Note an arriving message before work starts. False means it was already taken. */
export function takeArrival(db, channel, updateId, payload, deps = {}) {
  return db.prepare("INSERT INTO ops_inbox (channel, update_id, payload_json, started_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(channel, String(updateId), JSON.stringify(payload), sec(deps)).changes === 1;
}
export function finishArrival(db, channel, updateId, deps = {}) {
  db.prepare("UPDATE ops_inbox SET done_at = ?, payload_json = '{}' WHERE channel = ? AND update_id = ?").run(sec(deps), channel, String(updateId));
}
/** Messages whose work was cut off, such as by a restart. Each is handed out at most three times. */
export function strandedArrivals(db, channel, deps = {}, { afterSec = 180 } = {}) {
  const now = sec(deps);
  const rows = db.prepare(`UPDATE ops_inbox SET started_at = ?, tries = tries + 1
    WHERE rowid IN (SELECT rowid FROM ops_inbox WHERE done_at IS NULL AND started_at < ? AND channel = ? AND tries < 3 LIMIT 20) RETURNING update_id, payload_json`)
    .all(now, now - afterSec, channel);
  db.prepare("UPDATE ops_inbox SET done_at = ?, payload_json = '{}' WHERE done_at IS NULL AND started_at < ? AND tries >= 3").run(now, now - afterSec);
  return rows.map((r) => ({ update_id: r.update_id, payload: JSON.parse(r.payload_json) }));
}
