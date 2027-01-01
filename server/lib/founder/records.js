// What the founder's screens say about people, clients, services, operators and the machines.
// Every number is counted from a record at the moment of asking. Nothing is estimated, and a
// record that can't be read comes back as null, never as zero.
import fs from "node:fs";
import { salesConfig, ensureOperatorSalesSchema } from "../../economy/operator-sales.js";
import logger from "../../logger.js";
import { summarizeDatedDbBackups } from "../backup-retention.js";
import { ensureGuardianSchema } from "../guardian/store.js";
import { aggregateInferenceCosts } from "../inference-metering.js";
import { redactLogValue } from "../log-access.js";
import { aiUsageReport, capMicros, ensureAiBudgetSchema } from "../ops-ai-budget.js";
import { addDays, localNow, secondsAt } from "../ops-days.js";
import { LABEL, nameOf } from "../ops-escalations.js";
import { ensureOpsSchema, chatPage } from "../ops-provisioning.js";
import { isTestUser } from "../presence-idle.js";
import { serviceName, usd } from "./money.js";

const DAY = 86400;
/** SQLite's own clock writes "2026-12-31 15:00:00", in UTC and without saying so. */
const seconds = (text) => {
  const s = String(text || "");
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(" ", "T")}${s.length > 10 ? "Z" : ""}`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};
const json = (text) => { try { const v = JSON.parse(text); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
const byKey = (rows, key) => new Map(rows.map((r) => [r[key], r]));
function ensure(db) { ensureOpsSchema(db); ensureAiBudgetSchema(db); ensureOperatorSalesSchema(db); }

// ── People ──────────────────────────────────────────────────────────────────

/** Accounts the site made for itself, like its helper bot's, have an address nobody can write to. */
const OWN_BOT = /@[^@]*\.internal$/i;

/** Sign-ups and people coming back. Bots, agents, test accounts and closed accounts are left out. */
export function usersReport(db, { tz, now = Date.now(), recentSessions = null }) {
  const today = localNow(tz, now).day;
  const start = (back) => secondsAt(tz, addDays(today, -back), 0);
  const seen = new Map(db.prepare("SELECT user_id, MAX(created_at) AS at FROM sessions GROUP BY user_id").all().map((r) => [r.user_id, seconds(r.at)]));
  const people = [];
  let tests = 0;
  for (const u of db.prepare("SELECT * FROM users").iterate()) {
    if (Number(u.is_agent) === 1 || Number(u.is_active) === 0 || u.merged_into || OWN_BOT.test(u.email || "")) continue;
    if (isTestUser(u)) { tests += 1; continue; }
    const joined = seconds(u.created_at);
    if (joined === null || joined > now / 1000 + DAY) continue;
    people.push({ name: u.username, joined, last: Math.max(seconds(u.last_login_at) || 0, seen.get(u.id) || 0) || null });
  }
  const joinedSince = (t) => people.filter((p) => p.joined >= t).length;
  const dayOf = (t) => localNow(tz, t * 1000).day;
  const days = Array.from({ length: 30 }, (_, i) => ({ day: addDays(today, i - 29), count: 0 }));
  const slot = byKey(days, "day");
  for (const p of people) if (p.joined >= start(29)) { const d = slot.get(dayOf(p.joined)); if (d) d.count += 1; }
  people.sort((a, b) => b.joined - a.joined);
  return {
    today: joinedSince(start(0)), week: joinedSince(start(6)), month: joinedSince(start(29)), all: people.length,
    returning: people.filter((p) => p.last && dayOf(p.last) > dayOf(p.joined)).length,
    signed_in_week: people.filter((p) => p.last >= start(6)).length,
    open_now: recentSessions ? recentSessions(5 * 60_000) : null,
    days, newest: people.slice(0, 20), tests,
  };
}

// ── Clients ─────────────────────────────────────────────────────────────────

const STEPS = [
  ["paid", "Paid, or turned on by you", "get paid"], ["facts", "The agent knows the business", "teach the agent the business"], ["owner", "The owner is connected", "connect the owner"],
];

export function clientsReport(db, { now = Date.now() } = {}) {
  ensure(db);
  const ts = Math.floor(now / 1000);
  const count = (sql, ...args) => byKey(db.prepare(sql).all(...args), "business_id");
  const facts = count("SELECT business_id, COUNT(*) AS n FROM ops_knowledge GROUP BY business_id");
  const owners = count("SELECT business_id, MAX(redeemed_at) AS at FROM ops_pairings WHERE redeemed_by IS NOT NULL GROUP BY business_id");
  const waiting = count("SELECT business_id, COUNT(*) AS n, MIN(created_at) AS oldest FROM ops_escalations WHERE status = 'open' AND customer_id IS NOT NULL GROUP BY business_id");
  const busy = count("SELECT business_id, COUNT(*) AS n, COUNT(DISTINCT customer_id) AS people, MAX(created_at) AS last FROM ops_messages WHERE role = 'customer' AND created_at >= ? GROUP BY business_id", ts - 7 * DAY);
  const spent = count("SELECT business_id, micros FROM ops_ai_spend WHERE month = ?", new Date(now).toISOString().slice(0, 7));
  const sold = count("SELECT business_id, SUM(amount_cents - refunded_cents - disputed_cents) AS cents FROM ops_sales GROUP BY business_id");
  return db.prepare("SELECT * FROM ops_businesses ORDER BY created_at DESC").all().map((b) => {
    const has = { paid: b.payment_status === "paid" || !!b.payment_override_by, facts: !!facts.get(b.business_id), owner: !!owners.get(b.business_id) };
    const sites = json(b.config_json).websites;
    return {
      id: b.business_id, name: b.name, type: b.type, operator: b.operator_id, since: b.created_at,
      paid: b.payment_status === "paid", turned_on: !!b.payment_override_by, on: has.paid, paid_cents: sold.get(b.business_id)?.cents ?? 0,
      steps: STEPS.map(([id, name]) => ({ id, name, done: has[id] })), ready: STEPS.every(([id]) => has[id]),
      websites: Array.isArray(sites) ? sites.filter((s) => typeof s === "string").slice(0, 5) : [], chat_page: chatPage(b.slug),
      facts: facts.get(b.business_id)?.n || 0, waiting: waiting.get(b.business_id)?.n || 0, waiting_since: waiting.get(b.business_id)?.oldest || null,
      week: { messages: busy.get(b.business_id)?.n || 0, people: busy.get(b.business_id)?.people || 0 }, last_message: busy.get(b.business_id)?.last || null,
      ai: { spent_micros: spent.get(b.business_id)?.micros || 0, cap_micros: capMicros(db, b.business_id) },
    };
  });
}

/** Every customer question no one has answered yet, longest wait first. */
export function openQuestions(db, { limit = 50 } = {}) {
  ensure(db);
  return db.prepare(`SELECT e.id, e.ref, e.question, e.kind, e.created_at, e.business_id, b.name AS business, c.name AS customer, c.identity
      FROM ops_escalations e JOIN ops_businesses b ON b.business_id = e.business_id JOIN ops_customers c ON c.customer_id = e.customer_id
     WHERE e.status = 'open' ORDER BY e.created_at, e.rowid LIMIT ?`).all(limit).map((r) => ({
    id: r.id, number: r.ref, question: r.question, kind: r.kind, label: LABEL[r.kind] || LABEL.question, since: r.created_at,
    business_id: r.business_id, business: r.business, customer: nameOf({ name: r.customer, identity: r.identity }),
  }));
}

// ── Services ────────────────────────────────────────────────────────────────

const AUDIT_STAGE = { scoped: "sold", authorized: "sold", scanning: "working", verifying: "working", reported: "delivered", closed: "delivered" };
const AUDIT_NEXT = { scoped: "Needs the client's signed permission", authorized: "Ready to start", scanning: "Testing", verifying: "Checking what was found", reported: "Report is ready", closed: "Finished" };

/** What was sold, and where each job stands. Security audits are the founder's own: Guardian shows an audit only to whoever runs it. */
export function servicesReport(db, { userId, now = Date.now() }) {
  ensure(db);
  const cfg = salesConfig();
  const sales = new Map();
  for (const s of db.prepare("SELECT plan, amount_cents, refunded_cents, disputed_cents, created_at FROM ops_sales").all()) {
    const name = serviceName(s, cfg);
    const row = sales.get(name) || { name, count: 0, cents: 0, month_count: 0, month_cents: 0 };
    const cents = s.amount_cents - s.refunded_cents - s.disputed_cents;
    row.count += 1; row.cents += cents;
    if (s.created_at >= now / 1000 - 30 * DAY) { row.month_count += 1; row.month_cents += cents; }
    sales.set(name, row);
  }
  const agents = clientsReport(db, { now }).map((c) => {
    const left = c.steps.filter((s) => !s.done);
    return { id: c.id, kind: "agent", client: c.name, operator: c.operator, stage: !c.on ? "unpaid" : left.length ? "working" : "delivered",
      next: left.length ? `Still to do: ${left.map((s) => STEPS.find(([id]) => id === s.id)[2]).join(", ")}` : "Answering customers", cents: c.paid_cents || null, since: c.since, due: null };
  });
  ensureGuardianSchema(db);
  const ms = (t) => (t ? Math.floor(t / 1000) : null);
  const audits = db.prepare(`SELECT e.id, e.title, e.state, e.created_at, e.window_end, c.name AS client,
      (SELECT COUNT(*) FROM guardian_findings f WHERE f.engagement_id = e.id AND f.status = 'verified') AS found
      FROM guardian_engagements e JOIN guardian_clients c ON c.id = e.client_id WHERE e.owner_user_id = ? ORDER BY e.created_at DESC LIMIT 200`).all(userId)
    .map((e) => ({ id: e.id, kind: "audit", client: e.client, operator: null, stage: AUDIT_STAGE[e.state] || "working", next: `${AUDIT_NEXT[e.state] || e.state}${e.found ? `, ${e.found} proven problem${e.found === 1 ? "" : "s"}` : ""}`, cents: null, since: ms(e.created_at), due: ms(e.window_end) }));
  return { sold: [...sales.values()].sort((a, b) => b.cents - a.cents), jobs: [...audits, ...agents] };
}

// ── Operators ───────────────────────────────────────────────────────────────

const KEPT = "MAX(0, s.amount_cents - s.refunded_cents - s.disputed_cents)";
/** Per operator: what came in, their share, what they've been sent. Same arithmetic as the payout itself. */
export const shares = (db) => { ensureOperatorSalesSchema(db); return db.prepare(`
  SELECT operator_id, COUNT(*) AS sales, SUM(kept) AS kept, SUM(owed) AS owed, SUM(sent) AS sent, SUM(owed > sent) AS unpaid, MAX(created_at) AS last_sale, MAX(problem) AS problem FROM (
    SELECT s.operator_id, s.created_at, ${KEPT} AS kept, ${KEPT} * s.share_bps / 10000 AS owed,
      (SELECT COALESCE(SUM(CASE m.kind WHEN 'transfer' THEN m.cents ELSE -m.cents END), 0) FROM ops_sale_moves m WHERE m.charge_id = s.charge_id AND m.status = 'done') AS sent,
      (SELECT m.last_error FROM ops_sale_moves m WHERE m.charge_id = s.charge_id AND m.status = 'pending' LIMIT 1) AS problem
    FROM ops_sales s) GROUP BY operator_id`).all(); };

export function operatorsReport(db, { live }) {
  ensure(db);
  const keys = db.prepare("SELECT operator_id, label, revoked_at, last_used_at, created_at FROM ops_operator_keys ORDER BY created_at").all();
  const clients = byKey(db.prepare("SELECT operator_id, COUNT(*) AS n, SUM(payment_status = 'paid' OR payment_override_by IS NOT NULL) AS active FROM ops_businesses GROUP BY operator_id").all(), "operator_id");
  const money = byKey(shares(db), "operator_id");
  const accounts = byKey(db.prepare(`SELECT o.operator_id, u.username, COALESCE(s.onboarding_complete, 0) AS ready FROM ops_operator_accounts o
      LEFT JOIN users u ON u.id = o.user_id LEFT JOIN stripe_connected_accounts s ON s.user_id = o.user_id`).all(), "operator_id");
  const ids = [...new Set([...keys.map((k) => k.operator_id), ...clients.keys(), ...money.keys(), ...accounts.keys()])];
  return ids.map((id) => {
    const mine = keys.filter((k) => k.operator_id === id), open = mine.filter((k) => !k.revoked_at);
    const m = money.get(id), account = accounts.get(id), waiting = Math.max(0, (m?.owed || 0) - (m?.sent || 0));
    return {
      id, label: open.at(-1)?.label || mine.at(-1)?.label || null, keys: open.length, access: open.length > 0, since: mine[0]?.created_at || null,
      last_used: Math.max(0, ...mine.map((k) => k.last_used_at || 0)) || null, clients: clients.get(id)?.n || 0, active_clients: clients.get(id)?.active || 0,
      sales: m?.sales || 0, sold_cents: m?.kept || 0, share_cents: m?.owed || 0, sent_cents: m?.sent || 0, waiting_cents: waiting, last_sale: m?.last_sale || null,
      account: account ? { username: account.username || "(deleted account)", ready: !!account.ready } : null,
      held: !waiting ? null : !live ? "Payments are switched off." : !account ? "No Concord account is linked for payouts." : !account.ready ? "They haven't finished Stripe's payout sign-up." : m.problem ? "Stripe refused the last try." : "Ready to send.",
    };
  }).sort((a, b) => Number(b.access) - Number(a.access) || b.sold_cents - a.sold_cents || a.id.localeCompare(b.id));
}

// ── The machines ────────────────────────────────────────────────────────────

const maybe = async (fn) => { try { return await fn(); } catch { return null; } };

export async function systemReport(db, { backupDir, dataDir, live, stripeOn, env = process.env, now = Date.now() }) {
  ensure(db);
  const ts = Math.floor(now / 1000);
  const errors = new Map();
  let hour = 0, total = 0;
  for (const e of logger.getBuffer()) {
    if (e.level !== "error" && e.level !== "fatal") continue;
    const at = Math.floor(Date.parse(e.timestamp) / 1000);
    if (at < ts - DAY) continue;
    total += 1;
    if (at >= ts - 3600) hour += 1;
    const text = String(redactLogValue(e.message)).slice(0, 200), key = `${e.source}: ${text}`;
    const row = errors.get(key) || { source: e.source, text, count: 0, last: 0 };
    row.count += 1; row.last = Math.max(row.last, at);
    errors.set(key, row);
  }
  const oldest = logger.getBuffer()[0]?.timestamp;
  const disk = await maybe(async () => { const s = await fs.promises.statfs(dataDir); return { free: s.bavail * s.bsize, size: s.blocks * s.bsize }; });
  const backup = await maybe(() => summarizeDatedDbBackups(backupDir, now));
  const messages = (status, since) => db.prepare(`SELECT COUNT(*) AS n FROM ops_outbox WHERE status = ? AND ${status === "waiting" ? "created_at <= ?" : "finished_at >= ?"}`).get(status, since).n;
  const agents = aiUsageReport(db, { now: () => now });
  const site = await maybe(() => aggregateInferenceCosts(db, { sinceHours: 24 }));
  return {
    up_since: ts - Math.floor(process.uptime()), memory: process.memoryUsage().rss,
    database: await maybe(() => db.prepare("SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()").get().n), disk,
    backup: backup && { last: backup.backups[0]?.mtime ? seconds(backup.backups[0].mtime) : null, bytes: backup.backups[0]?.size || null, healthy: backup.healthy, skipped: !!backup.skippedLowDisk, count: backup.totalBackups },
    errors: { hour, day: total, since: oldest ? Math.max(seconds(oldest), ts - DAY) : null, top: [...errors.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, 8) },
    messages: { stuck: messages("waiting", ts - 120), failed: messages("failed", ts - DAY) },
    ai: { agents_month_usd: agents.spent_usd, pool_usd: agents.pool_estimate_usd, site_day_calls: site?.calls ?? null, site_day_usd: site?.costUsd ?? null },
    switches: [
      { name: "Payments", on: live, off: "People can't pay yet." },
      { name: "Stripe connected", on: stripeOn, off: "No Stripe key on the server." },
      { name: "Service prices", on: !!salesConfig(), off: "No price settings on the server, so operators can't make a checkout link." },
      { name: "Client bot", on: !!env.TELEGRAM_BOT_TOKEN && !!env.OPS_TELEGRAM_BOT_USERNAME, off: "The bot's token or name isn't set, so owners can't connect." },
      { name: "Client AI", on: !!(env.OPS_AGENT_PRIMARY_API_KEY && env.OPS_AGENT_PRIMARY_MODEL), off: "No model is set, so agents answer only from saved facts." },
    ],
  };
}

// ── What needs the founder ──────────────────────────────────────────────────

const LATE = 3600;
/** Problems worth a look, worst first. Each says what it is, which screen deals with it and, when it's one thing, which one (`focus`). */
export function needsYou({ money, questions, operators, system, now = Date.now() }) {
  const ts = now / 1000, out = [];
  const add = (level, screen, text, since = null, { button = "Look", focus = null, due = null } = {}) => out.push({ level, screen, text, since, due, button, focus });
  const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  if (money?.state === "on") {
    for (const d of money.disputes) add("urgent", "money", "A customer is disputing a payment", null, { due: d.answer_by });
    for (const p of money.payouts) if (p.status === "failed" && p.created > ts - 14 * DAY) add("urgent", "money", "A payout to your bank failed", p.created);
  }
  if (money?.state === "unreachable") add("soon", "money", "Stripe can't be reached");
  const urgent = questions.filter((q) => q.kind === "emergency" || q.kind === "complaint");
  for (const q of urgent.slice(0, 3)) add("urgent", "clients", `${q.customer} at ${q.business} has ${q.kind === "emergency" ? "something urgent" : "a complaint"}`, q.since, { button: "Reply", focus: q.id });
  const late = questions.filter((q) => !urgent.includes(q) && ts - q.since > LATE);
  if (late.length) add("soon", "clients", late.length === 1 ? `${late[0].customer} at ${late[0].business} is still waiting` : `${late.length} customers waiting over an hour for an answer`, late[0].since, { button: "Answer", focus: late[0].id });
  const ready = operators.filter((o) => o.held === "Ready to send." || o.held === "Stripe refused the last try.");
  if (ready.length) add("soon", "operators", ready.length === 1 ? `${ready[0].label || ready[0].id} has a ${usd(ready[0].waiting_cents).replace(/\.00$/, "")} share ready to send` : `${ready.length} operators have shares ready to send`, null, { button: "Review" });
  if (system) {
    if (system.backup && !system.backup.healthy) add("urgent", "system", system.backup.last ? "No fresh backup in over a day" : "There is no backup", system.backup.last);
    if (system.disk && system.disk.free / system.disk.size < 0.05) add("urgent", "system", "The server's disk is almost full");
    if (system.messages.stuck) add("soon", "system", `${many(system.messages.stuck, "message")} to customers or owners not delivered yet`);
    if (system.errors.hour >= 20) add("soon", "system", `${system.errors.hour} errors in the last hour`);
    if (system.ai.pool_usd !== null && system.ai.pool_usd < (Number(process.env.OPS_AGENT_POOL_LOW_USD) || 10)) add("soon", "system", "AI credit for client agents is running low");
  }
  return out.sort((a, b) => Number(b.level === "urgent") - Number(a.level === "urgent"));
}
