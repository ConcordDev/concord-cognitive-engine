// Quotes and invoices a client's agent writes for the shop: what is on them, and the only ways
// they can change. Amounts are whole cents and come from the owner or the shop's own price list,
// never from the AI. No card is charged here and no pay link is made: a customer pays the shop
// the way the shop says, and the owner says when the money arrived.
import crypto from "node:crypto";
import { addDays, localNow, secondsAt } from "./ops-days.js";

export const PAPERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS ops_papers (
    paper_id    TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    customer_id TEXT,
    kind        TEXT NOT NULL CHECK (kind IN ('quote', 'invoice')),
    ref         INTEGER NOT NULL,
    lines_json  TEXT NOT NULL,
    total       INTEGER NOT NULL CHECK (total > 0),
    state       TEXT NOT NULL CHECK (state IN ('draft', 'sent', 'accepted', 'declined', 'expired', 'paid', 'void')),
    name        TEXT,
    phone       TEXT,
    email       TEXT,
    booking_id  TEXT,
    quote_id    TEXT,
    last_day    TEXT,
    remind_at   INTEGER,
    reminded    INTEGER NOT NULL DEFAULT 0,
    said_paid_at INTEGER,
    sent_at     INTEGER,
    created_at  INTEGER NOT NULL,
    changed_at  INTEGER NOT NULL,
    UNIQUE (business_id, kind, ref)
  );
  -- One job, or one accepted quote, can be billed once.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_papers_job ON ops_papers(booking_id) WHERE kind = 'invoice' AND state != 'void' AND booking_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_papers_quote ON ops_papers(quote_id) WHERE kind = 'invoice' AND state != 'void' AND quote_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_ops_papers_shop ON ops_papers(business_id, state, kind);
  CREATE INDEX IF NOT EXISTS idx_ops_papers_customer ON ops_papers(customer_id) WHERE customer_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_ops_papers_remind ON ops_papers(remind_at) WHERE state = 'sent' AND remind_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_ops_papers_age ON ops_papers(created_at);
  CREATE TABLE IF NOT EXISTS ops_paid_rules (
    business_id TEXT PRIMARY KEY,
    how_to_pay  TEXT,
    due_days    INTEGER NOT NULL DEFAULT 7,
    review_url  TEXT,
    follow      TEXT NOT NULL DEFAULT 'off' CHECK (follow IN ('off', 'ask', 'auto')),
    updated_at  INTEGER NOT NULL
  );
  -- Where each quiet lead is in the follow-ups: after one, three and seven days.
  CREATE TABLE IF NOT EXISTS ops_chases (
    customer_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    since       INTEGER NOT NULL,
    step        INTEGER NOT NULL DEFAULT 0,
    batch       INTEGER,
    over        INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_ops_chases_batch ON ops_chases(business_id, batch) WHERE batch IS NOT NULL;
`;

/** Columns on tables that were there before. */
export function ensurePapers(db) {
  db.exec(PAPERS_SCHEMA);
  const jobs = new Set(db.prepare("PRAGMA table_info(ops_bookings)").all().map((c) => c.name));
  if (!jobs.has("outcome")) db.exec("ALTER TABLE ops_bookings ADD COLUMN outcome TEXT");
  if (!jobs.has("asked_done")) db.exec("ALTER TABLE ops_bookings ADD COLUMN asked_done INTEGER NOT NULL DEFAULT 0");
  const people = new Set(db.prepare("PRAGMA table_info(ops_customers)").all().map((c) => c.name));
  if (!people.has("review_at")) db.exec("ALTER TABLE ops_customers ADD COLUMN review_at INTEGER");
  if (!people.has("review_asked_at")) db.exec("ALTER TABLE ops_customers ADD COLUMN review_asked_at INTEGER");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ops_customers_review ON ops_customers(review_at) WHERE review_at IS NOT NULL");
}

export const tzOf = (business) => business.config?.timezone || "UTC";
const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const MOST = 10_000_000; // $100,000
const QUOTE_DAYS = 14;
const LATE = [3, 10, 21]; // days after the last day to pay

// ── How this shop gets paid ─────────────────────────────────────────────────

const NONE = { how_to_pay: null, due_days: 7, review_url: null, follow: "off" };
export const paidRules = (db, businessId) => db.prepare("SELECT how_to_pay, due_days, review_url, follow FROM ops_paid_rules WHERE business_id = ?").get(businessId) || { ...NONE };

/** An https address, or null. */
export function webAddress(raw) {
  try { const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); return u.protocol === "https:" && u.hostname.includes(".") && !u.username && u.href.length <= 300 ? u.href : null; } catch { return null; }
}

/** Change some of the settings. Null, and no change, when one makes no sense. */
export function setPaidRules(db, businessId, change, deps = {}) {
  const next = { ...paidRules(db, businessId), ...Object.fromEntries(Object.entries(change).filter(([k, v]) => k in NONE && v !== undefined)) };
  if (next.how_to_pay !== null) { next.how_to_pay = String(next.how_to_pay).replace(/\s+/g, " ").trim(); if (next.how_to_pay.length < 2 || next.how_to_pay.length > 300) return null; }
  if (next.review_url !== null && !(next.review_url = webAddress(next.review_url))) return null;
  if (!Number.isInteger(next.due_days) || next.due_days < 0 || next.due_days > 90 || !["off", "ask", "auto"].includes(next.follow)) return null;
  db.prepare(`INSERT INTO ops_paid_rules (business_id, how_to_pay, due_days, review_url, follow, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (business_id) DO UPDATE SET how_to_pay = excluded.how_to_pay, due_days = excluded.due_days, review_url = excluded.review_url, follow = excluded.follow, updated_at = excluded.updated_at`)
    .run(businessId, next.how_to_pay, next.due_days, next.review_url, next.follow, nowSec(deps));
  return next;
}

// ── Amounts ─────────────────────────────────────────────────────────────────

export const sayMoney = (cents) => `$${Math.floor(cents / 100).toLocaleString("en-US")}${cents % 100 ? `.${String(cents % 100).padStart(2, "0")}` : ""}`;
/** "$180" or "1,200.50" in cents. Null for anything less exact, like "from $180". */
export function exactCents(text) {
  const m = /^\s*\$?\s?(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{2}))?\s*$/.exec(String(text ?? ""));
  return m ? Number(m[1].replace(/,/g, "")) * 100 + Number(m[2] || 0) : null;
}
const PRICE = /\$\s?(\d+(?:\.\d{2})?)(?![\d.]*\d)|\b(\d+(?:\.\d{2})?)\s*(?:dollars|bucks)\b|(?:^|\s)(\d+(?:\.\d{2})?)\s*$/i;

/**
 * "Full detail $180, clay bar and wax 60" as lines. What has no price is looked up in the
 * shop's own services.
 * @returns {{ lines: { what: string, cents: number }[] } | { missing: string } | null}
 */
export function readLines(text, services = []) {
  const s = String(text ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1").trim();
  if (!s) return null;
  const known = (w) => services.find((x) => x.name.toLowerCase() === w.toLowerCase());
  const parts = s.split(/(\s*[,;\n+]\s*(?:and\s+)?|\s+(?:and|plus)\s+)/i), lines = [];
  let held = "";
  for (let i = 0; i < parts.length; i += 2) {
    const piece = held + parts[i].trim(), m = PRICE.exec(piece);
    held = "";
    if (!piece) continue;
    const what = (m ? piece.slice(0, m.index) + piece.slice(m.index + m[0].length) : piece).replace(/^(?:(?:for|a|an|the)\s+)+/i, "").replace(/\s*(?:[:=–—-]|\bat|\bis|\bfor)\s*$/i, "").replace(/\s+/g, " ").trim();
    const cents = m ? Math.round(Number(m[1] || m[2] || m[3]) * 100) : exactCents(known(what)?.price);
    // No price yet: "wash and wax $80" is one thing, so it joins the next piece.
    if (!cents) { if (i + 2 < parts.length) { held = `${piece}${/[,;\n+]/.test(parts[i + 1]) ? ", " : parts[i + 1]}`; continue; } return { missing: what.slice(0, 80) }; }
    lines.push({ what: (known(what)?.name || what || "Service").slice(0, 120).replace(/^./, (c) => c.toUpperCase()), cents });
  }
  const total = lines.reduce((n, l) => n + l.cents, 0);
  return lines.length && lines.length <= 20 && total > 0 && total <= MOST ? { lines } : null;
}

// ── The papers themselves ───────────────────────────────────────────────────

const LETTER = { quote: "Q", invoice: "I" };
export const nameOfPaper = (p) => `${LETTER[p.kind]}${p.ref}`;
const open = (row) => row && { ...row, lines: JSON.parse(row.lines_json) };
export const paperByRef = (db, businessId, kind, ref) => open(db.prepare("SELECT * FROM ops_papers WHERE business_id = ? AND kind = ? AND ref = ?").get(businessId, kind, ref)) || null;
export const papersOf = (db, businessId, kind, state, limit = 50) => db.prepare("SELECT * FROM ops_papers WHERE business_id = ? AND kind = ? AND state = ? ORDER BY ref LIMIT ?").all(businessId, kind, state, limit).map(open);
export const papersFor = (db, customerId, kind, state) => db.prepare("SELECT * FROM ops_papers WHERE customer_id = ? AND kind = ? AND state = ? ORDER BY ref DESC").all(customerId, kind, state).map(open);
export const invoiceForJob = (db, bookingId) => open(db.prepare("SELECT * FROM ops_papers WHERE booking_id = ? AND kind = 'invoice' AND state != 'void'").get(bookingId)) || null;

/** Write one down as a draft. Nobody has seen it yet. Null when this job or quote is already billed. */
export function draftPaper(db, business, { kind, customer, lines, booking = null, quote = null }, deps = {}) {
  const now = nowSec(deps), total = lines.reduce((n, l) => n + l.cents, 0);
  if (!lines.length || lines.some((l) => !Number.isInteger(l.cents) || l.cents <= 0) || total > MOST) throw new Error("bad_lines");
  const taken = kind === "invoice" && db.prepare("SELECT 1 FROM ops_papers WHERE kind = 'invoice' AND state != 'void' AND (booking_id = ? OR quote_id = ?)").get(booking?.booking_id ?? null, quote?.paper_id ?? null);
  if (taken) return null;
  return open(db.prepare(`INSERT INTO ops_papers (paper_id, business_id, customer_id, kind, ref, lines_json, total, state, name, phone, email, booking_id, quote_id, created_at, changed_at)
    SELECT ?, ?, ?, ?, COALESCE(MAX(ref), 0) + 1, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ? FROM ops_papers WHERE business_id = ? AND kind = ? RETURNING *`)
    .get(`pap_${crypto.randomBytes(10).toString("hex")}`, business.business_id, customer.customer_id, kind, JSON.stringify(lines), total,
      customer.name, customer.phone, customer.email, booking?.booking_id ?? null, quote?.paper_id ?? null, now, now, business.business_id, kind));
}

/** Change a draft's lines. Once sent, a paper never changes. */
export const redraft = (db, paper, lines, deps = {}) => open(db.prepare("UPDATE ops_papers SET lines_json = ?, total = ?, changed_at = ? WHERE paper_id = ? AND state = 'draft' RETURNING *")
  .get(JSON.stringify(lines), lines.reduce((n, l) => n + l.cents, 0), nowSec(deps), paper.paper_id)) || null;

/** Move a paper on, if it is still where we think it is. Returns it, or null when somebody was first. */
function step(db, paper, from, to, deps) {
  const now = nowSec(deps);
  return open(db.prepare(`UPDATE ops_papers SET state = ?, changed_at = ?, remind_at = NULL WHERE paper_id = ? AND state IN (SELECT value FROM json_each(?)) RETURNING *`).get(to, now, paper.paper_id, JSON.stringify(from))) || null;
}
/** Ten in the morning there, so nobody hears about money at night. */
export const tenOn = (business, day) => secondsAt(tzOf(business), day, 600);

export function sendPaper(db, business, paper, deps = {}) {
  const p = step(db, paper, ["draft"], "sent", deps);
  if (!p) return null;
  const today = localNow(tzOf(business), nowSec(deps) * 1000).day;
  const last = addDays(today, p.kind === "quote" ? QUOTE_DAYS : paidRules(db, business.business_id).due_days);
  return open(db.prepare("UPDATE ops_papers SET sent_at = ?, last_day = ?, remind_at = ? WHERE paper_id = ? RETURNING *")
    .get(nowSec(deps), last, tenOn(business, addDays(last, p.kind === "quote" ? 1 : LATE[0])), p.paper_id));
}
export const acceptPaper = (db, p, deps) => step(db, p, ["sent"], "accepted", deps);
export const declinePaper = (db, p, deps) => step(db, p, ["sent"], "declined", deps);
export const expirePaper = (db, p, deps) => step(db, p, ["sent"], "expired", deps);
/** Money in hand. A bill that was never sent can be settled too: they paid on the spot. */
export const payPaper = (db, p, deps) => step(db, p, ["draft", "sent"], "paid", deps);
export const voidPaper = (db, p, deps) => step(db, p, ["draft", "sent"], "void", deps);

/** Count a reminder and plan the next. False when another copy of the server was first. */
export function countReminder(db, business, p, deps = {}) {
  const next = LATE[p.reminded + 1];
  return db.prepare("UPDATE ops_papers SET reminded = reminded + 1, remind_at = ? WHERE paper_id = ? AND state = 'sent' AND reminded = ?")
    .run(next ? tenOn(business, addDays(p.last_day, next)) : null, p.paper_id, p.reminded).changes === 1;
}
export const isLastReminder = (p) => p.reminded + 1 >= LATE.length;
export const dueReminders = (db, deps = {}) => db.prepare("SELECT * FROM ops_papers WHERE state = 'sent' AND remind_at IS NOT NULL AND remind_at <= ? ORDER BY remind_at LIMIT 200").all(nowSec(deps)).map(open);
export const stopReminding = (db, p) => db.prepare("UPDATE ops_papers SET remind_at = NULL WHERE paper_id = ? AND state = 'sent'").run(p.paper_id).changes === 1;
/** They say they paid: nothing more about it for three days, while the owner checks. */
export function saidPaid(db, p, deps = {}) {
  const now = nowSec(deps);
  return db.prepare("UPDATE ops_papers SET said_paid_at = ?, remind_at = CASE WHEN remind_at IS NULL THEN NULL ELSE MAX(remind_at, ?) END WHERE paper_id = ? AND state = 'sent' AND (said_paid_at IS NULL OR said_paid_at < ?)").run(now, now + 3 * 86400, p.paper_id, now - 86400).changes === 1;
}

export const setCustomer = (db, p, c) => open(db.prepare("UPDATE ops_papers SET customer_id = ?, name = ?, phone = ?, email = ? WHERE paper_id = ? AND state = 'draft' AND customer_id IS NULL RETURNING *").get(c.customer_id, c.name, c.phone, c.email, p.paper_id)) || null;
/** Drafts for the same thing that were never sent make way for a new one. */
export const dropDrafts = (db, customerId, kind) => db.prepare("DELETE FROM ops_papers WHERE customer_id = ? AND kind = ? AND state = 'draft' AND booking_id IS NULL AND quote_id IS NULL").run(customerId, kind).changes;

/** Mark a booked job as done or missed, once. */
export const finishJob = (db, booking, outcome) => db.prepare("UPDATE ops_bookings SET outcome = ? WHERE booking_id = ? AND state = 'booked' AND outcome IS NULL").run(outcome, booking.booking_id).changes === 1;

/** What a job comes to: the quote they accepted, or else the booked service's exact price. */
export function linesForJob(db, booking) {
  const open = booking.customer_id ? papersFor(db, booking.customer_id, "quote", "accepted").filter((q) => !db.prepare("SELECT 1 FROM ops_papers WHERE quote_id = ? AND state != 'void'").get(q.paper_id)) : [];
  const quote = open.find((q) => q.lines.some((l) => l.what.toLowerCase() === booking.service.toLowerCase())) || (open.length === 1 && booking.created_at >= open[0].changed_at ? open[0] : null);
  if (quote) return { lines: quote.lines, quote };
  const cents = exactCents(booking.price);
  return cents ? { lines: [{ what: booking.service, cents }], quote: null } : null;
}

/** Their name comes off, the amounts stay for the shop's books. Anything unsent or unpaid stops. */
export function forgetPapers(db, customerId) {
  db.prepare("DELETE FROM ops_chases WHERE customer_id = ?").run(customerId);
  db.prepare("DELETE FROM ops_papers WHERE customer_id = ? AND state = 'draft'").run(customerId);
  db.prepare("UPDATE ops_papers SET customer_id = NULL, name = NULL, phone = NULL, email = NULL, remind_at = NULL WHERE customer_id = ?").run(customerId);
}
