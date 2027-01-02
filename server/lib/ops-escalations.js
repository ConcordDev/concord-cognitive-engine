// Questions a client's agent couldn't settle, kept per customer until the owner deals with
// them, and the alerts that tell the owner. An alert that doesn't get through is tried again
// by flushAlerts(), together with whatever else is waiting by then.
import crypto from "node:crypto";
import { ago } from "./ops-days.js";
import { isVisitor } from "./ops-client-records.js";
import { deliver } from "./ops-outbox.js";
import { isUrgent } from "./ops-safe-text.js";

const sec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const setting = (value, name, fallback) => {
  if (value) return value;
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};
const MAX_PER_CUSTOMER = 5;
const MAX_IN_ALERT = 10;

const chains = new Map();
/** Run work for one key strictly one at a time, in the order asked. */
export function inOrder(key, fn) {
  const run = (chains.get(key) || Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  chains.set(key, tail);
  tail.then(() => { if (chains.get(key) === tail) chains.delete(key); });
  return run;
}

/** Old rows go, and closed ones beyond the newest cap. An open question from a customer stays its full time. */
function prune(db, businessId, deps) {
  const days = setting(deps.escalationRetentionDays, "OPS_ESCALATION_RETENTION_DAYS", 90);
  const maxRows = setting(deps.escalationMaxRows, "OPS_ESCALATION_MAX_ROWS", 500);
  try {
    db.prepare("DELETE FROM ops_escalations WHERE business_id = ? AND created_at < ?").run(businessId, sec(deps) - days * 86400);
    db.prepare(`DELETE FROM ops_escalations WHERE business_id = ? AND (status != 'open' OR customer_id IS NULL)
      AND rowid NOT IN (SELECT rowid FROM ops_escalations WHERE business_id = ? ORDER BY rowid DESC LIMIT ?)`).run(businessId, businessId, maxRows);
  } catch { /* clean-up must not get in the way of the answer */ }
}

const keyOf = (question) => question.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || question.toLowerCase();

/**
 * Record a question for the owner. The same question from the same person stays one row.
 * @returns {{ id: string | null, capped: boolean, notified: boolean }}
 */
export function openQuestion(db, { businessId, operatorId, question, customer = null, kind = "question", media = null }, deps) {
  prune(db, businessId, deps);
  const who = customer?.customer_id || "";
  const save = db.transaction(() => {
    if (media) {
      // Photos sent together belong to one row.
      const recent = db.prepare("SELECT id, notified_at, media_json, question FROM ops_escalations WHERE business_id = ? AND customer_id = ? AND kind = 'media' AND status = 'open' AND created_at > ? ORDER BY rowid DESC LIMIT 1")
        .get(businessId, who, sec(deps) - 600);
      const files = JSON.parse(recent?.media_json || "[]");
      if (recent && files.length < 20) {
        const words = question.startsWith("(") || recent.question.includes(question) ? recent.question : `${recent.question}\n${question}`.slice(-2000);
        db.prepare("UPDATE ops_escalations SET media_json = ?, question = ? WHERE id = ?").run(JSON.stringify([...files, media]), words, recent.id);
        return { id: recent.id, capped: false, notified: !!recent.notified_at };
      }
    }
    const key = media ? `file ${media.message}` : keyOf(question);
    const same = db.prepare("SELECT id, notified_at FROM ops_escalations WHERE business_id = ? AND COALESCE(customer_id, '') = ? AND (question_key = ? OR question = ?) AND status = 'open' ORDER BY created_at LIMIT 1")
      .get(businessId, who, key, question);
    if (same) return { id: same.id, capped: false, notified: !!same.notified_at };
    const open = db.prepare("SELECT COUNT(*) AS n FROM ops_escalations WHERE business_id = ? AND COALESCE(customer_id, '') = ? AND status = 'open'").get(businessId, who).n;
    if (customer && open >= MAX_PER_CUSTOMER) {
      // Nobody's words are turned away: the newest open row takes the rest, and the owner is told again.
      const last = db.prepare("SELECT id, question, media_json FROM ops_escalations WHERE business_id = ? AND customer_id = ? AND status = 'open' ORDER BY rowid DESC LIMIT 1").get(businessId, who);
      const files = [...JSON.parse(last.media_json || "[]"), ...(media ? [media] : [])].slice(-20);
      db.prepare("UPDATE ops_escalations SET question = ?, media_json = ?, notified_at = NULL WHERE id = ?").run(`${last.question}\n${question}`.slice(-2000), JSON.stringify(files), last.id);
      return { id: last.id, capped: false, notified: false };
    }
    if (!customer && open >= setting(deps.escalationMaxOpen, "OPS_ESCALATION_MAX_OPEN", 100)) return { id: null, capped: true, notified: false };
    const id = `esc_${crypto.randomBytes(12).toString("hex")}`;
    const ref = customer ? db.prepare("SELECT COALESCE(MAX(ref), 0) + 1 AS n FROM ops_escalations WHERE business_id = ?").get(businessId).n : null;
    db.prepare(`INSERT INTO ops_escalations (id, business_id, operator_id, question, question_key, status, created_at, ref, customer_id, kind, media_json)
                VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`)
      .run(id, businessId, operatorId, question, key, sec(deps), ref, customer?.customer_id || null, media ? "media" : kind, media ? JSON.stringify([media]) : null);
    return { id, capped: false, notified: false };
  });
  return save();
}

// ── Telling the owner ───────────────────────────────────────────────────────

/** The owner paired most recently, such as "telegram:123", or null. */
export const ownerOf = (db, businessId) => db.prepare(
  "SELECT redeemed_by FROM ops_pairings WHERE business_id = ? AND redeemed_by IS NOT NULL ORDER BY redeemed_at DESC, rowid DESC LIMIT 1").get(businessId)?.redeemed_by || null;

export const LABEL = { emergency: "URGENT", complaint: "Complaint", callback: "Wants to hear from you", booking: "Wants to book", quote: "Wants a quote", media: "Sent a file", question: "Question" };
export const nameOf = (customer) => customer?.name || (isVisitor(customer?.identity) ? "A website visitor" : "A customer");
export const quoted = (text, max) => `“${String(text).slice(0, max)}${String(text).length > max ? "…" : ""}”`;

function describe(db, row, { full, now = null }) {
  const customer = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(row.customer_id);
  const reach = [customer?.phone && `Phone: ${customer.phone}`, customer?.email && `Email: ${customer.email}`].filter(Boolean).join("  ");
  const before = full ? db.prepare("SELECT body FROM ops_messages WHERE customer_id = ? AND role = 'customer' ORDER BY id DESC LIMIT 4").all(row.customer_id)
    .map((m) => m.body).filter((b) => !row.question.includes(b)).slice(0, 2).reverse() : [];
  return [
    `#${row.ref} ${LABEL[row.kind] || LABEL.question} · ${nameOf(customer)}${now ? ` · ${ago(row.created_at, now)}` : ""}`,
    quoted(row.question, full ? 1500 : 250),
    before.length ? `Earlier: ${before.map((b) => quoted(b, 200)).join(" ")}` : "",
    reach,
  ].filter(Boolean).join("\n");
}

/** Open questions from customers, newest work last. */
export const waitingQuestions = (db, businessId, limit = MAX_IN_ALERT) => db.prepare(
  "SELECT * FROM ops_escalations WHERE business_id = ? AND customer_id IS NOT NULL AND status = 'open' ORDER BY rowid LIMIT ?").all(businessId, limit);

export const waitingCount = (db, businessId) => db.prepare(
  "SELECT COUNT(*) AS n FROM ops_escalations WHERE business_id = ? AND customer_id IS NOT NULL AND status = 'open'").get(businessId).n;

export function waitingList(db, businessId, deps) {
  const rows = waitingQuestions(db, businessId);
  if (!rows.length) return "Nobody is waiting on you.";
  const total = waitingCount(db, businessId);
  return [`Waiting on you: ${total}`, ...rows.map((r) => describe(db, r, { full: false, now: sec(deps) })), `To answer, send the number, a colon and your answer, like "${rows[0].ref}: yes, Saturday works".`].join("\n\n");
}

function claimWindow(db, businessId, deps) {
  const now = sec(deps);
  const window = setting(deps.escalationAlertWindowSec, "OPS_ESCALATION_ALERT_WINDOW_SEC", 600);
  return db.prepare(`INSERT INTO ops_alert_claims (business_id, claimed_at) VALUES (?, ?)
    ON CONFLICT(business_id) DO UPDATE SET claimed_at = excluded.claimed_at WHERE ops_alert_claims.claimed_at <= ?`).run(businessId, now, now - window).changes === 1;
}

/**
 * Tell the owner about everything waiting. Ordinary questions share one alert per window.
 * An urgent one goes at once, unless the same person set off an alert in the last two minutes.
 * @returns {Promise<boolean>} whether the owner now has `escalationId` (or anything, without one)
 */
export const alertOwner = (db, business, { escalationId = null, askerIdentity = null } = {}, deps = {}) => inOrder(`alert:${business.business_id}`, async () => {
  const about = escalationId ? db.prepare("SELECT * FROM ops_escalations WHERE id = ?").get(escalationId) : null;
  if (escalationId && !about) return false;
  const owner = ownerOf(db, business.business_id);
  if (!owner || owner === askerIdentity || typeof deps.notifyEscalation !== "function") return !!about?.notified_at;
  if (about?.notified_at) { await forwardFiles(db, business.business_id, about, owner, deps); return true; }

  const recentlyAlerted = about?.customer_id && db.prepare("SELECT 1 FROM ops_escalations WHERE customer_id = ? AND notified_at > ? LIMIT 1").get(about.customer_id, sec(deps) - 120);
  // However many strangers shout at once, the owner's phone buzzes a few times in ten minutes, not for
  // each one. The rest share the next alert. Emergencies get more room before they have to share.
  const buzzes = db.prepare(`SELECT COUNT(DISTINCT COALESCE(substr(alert_message_id, 2, instr(substr(alert_message_id, 2), ',') - 1), notified_at)) AS n
    FROM ops_escalations WHERE business_id = ? AND notified_at > ?`).get(business.business_id, sec(deps) - 600).n;
  const atOnce = about && (about.kind === "emergency" ? buzzes < 10 : isUrgent(about.kind) && !recentlyAlerted && buzzes < 5);
  if (!atOnce && !claimWindow(db, business.business_id, deps)) return false;

  const rows = db.prepare("SELECT * FROM ops_escalations WHERE business_id = ? AND customer_id IS NOT NULL AND status = 'open' AND notified_at IS NULL ORDER BY (id = ?) DESC, rowid LIMIT ?")
    .all(business.business_id, escalationId || "", MAX_IN_ALERT);
  if (!rows.length) return false;
  const first = rows[0];
  const text = [
    business.name,
    ...rows.map((r) => describe(db, r, { full: rows.length === 1 })),
    rows.length === 1 ? `Reply to this message to answer them, or send "${first.ref}: your answer".` : `To answer, send the number, a colon and your answer, like "${first.ref}: yes, Saturday works".`,
  ].join("\n\n").slice(0, 4000);
  let told;
  try {
    told = await deps.notifyEscalation({ business, escalation_id: first.id, question: first.question, owner_identity: owner, text });
  } catch { told = false; }
  if (!told) return false;
  const mark = db.prepare("UPDATE ops_escalations SET notified_at = ?, alert_message_id = ? WHERE id = ?");
  for (const r of rows) mark.run(sec(deps), told.message_id ? `,${told.message_id},` : null, r.id);
  for (const r of rows) await forwardFiles(db, business.business_id, r, owner, deps);
  return true;
});

/** Copy the customer's photos and files into the owner's chat. */
async function forwardFiles(db, businessId, row, owner, deps) {
  const files = JSON.parse(row.media_json || "[]");
  if (!files.length || typeof deps.transmit !== "function") return;
  db.prepare("UPDATE ops_escalations SET media_json = '[]' WHERE id = ?").run(row.id);
  for (const copy of files) {
    const out = await deliver(db, { business_id: businessId, customer_id: row.customer_id, to: owner, payload: { copy } }, deps);
    // So a reply to the picture finds its customer too.
    if (out.message_id) db.prepare("UPDATE ops_escalations SET alert_message_id = COALESCE(alert_message_id, ',') || ? WHERE id = ?").run(`${out.message_id},`, row.id);
  }
}

/**
 * A customer who was already passed on has now left a way to reach them: tell the owner,
 * even if they answered already.
 * @returns {Promise<boolean>} whether the owner has it
 */
export async function tellContact(db, business, customer, deps = {}) {
  const row = db.prepare("SELECT ref, notified_at FROM ops_escalations WHERE customer_id = ? ORDER BY (status = 'open') DESC, rowid DESC LIMIT 1").get(customer.customer_id);
  const owner = ownerOf(db, business.business_id);
  // Not told about them yet: the alert that is still to come carries the details.
  if (!row?.notified_at || !owner || typeof deps.transmit !== "function") return false;
  const reach = [customer.phone && `Phone: ${customer.phone}`, customer.email && `Email: ${customer.email}`].filter(Boolean).join("\n");
  const out = await deliver(db, { business_id: business.business_id, customer_id: customer.customer_id, to: owner, payload: { text: `#${row.ref} ${nameOf(customer)} left a way to reach them.\n${reach}` } }, deps);
  return out.state === "sent";
}

/** Alert owners about anything still waiting to be told. */
export async function flushAlerts(db, toBusiness, deps) {
  const due = db.prepare("SELECT DISTINCT b.* FROM ops_escalations e JOIN ops_businesses b ON b.business_id = e.business_id WHERE e.status = 'open' AND e.customer_id IS NOT NULL AND e.notified_at IS NULL LIMIT 50").all();
  let told = 0;
  for (const row of due) if (await alertOwner(db, toBusiness(row), {}, deps)) told += 1;
  return told;
}
