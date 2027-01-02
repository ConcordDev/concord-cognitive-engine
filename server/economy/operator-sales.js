// economy/operator-sales.js
//
// Services an operator sells to a business: the checkout order, and the
// operator's share of what the client really paid.
//
// Stripe is the source of truth. A signed webhook only tells us WHICH charge
// to look at; the amount, refunds and disputes are always read back from
// Stripe. One charge is one sale (charge id is the primary key), so a repeated
// or re-ordered event can never create a second one.
//
// The share is reconciled, not "sent once": the operator should hold
// share x (paid - refunded - disputed), and settleSale moves the difference.
// Every movement is written to ops_sale_moves BEFORE Stripe is called and
// carries an idempotency key, so a crash or retry finishes the same movement
// instead of paying again.
//
// New money is held before the operator's share is sent, so most refunds and
// disputes land while Concord still has it. settleWaitingSales pays what has
// come due; the server runs it every hour.
//
// Prices, minimums, the share and the hold come from OPS_SALES_JSON, or from
// DEFAULT_SALES when that is unset. A malformed value is logged and the
// defaults are used: a typo must not stop sales or payouts.
//   {"services":{"<id>":{"name":"...","min_cents":123,"list_cents":456}},
//    "hosting":{"name":"...","cents":123},"operator_share_bps":1234,
//    "hold_days":{"setup":7,"hosting":3}}
// list_cents is optional: the price when the operator doesn't name one.

import crypto from "node:crypto";
import { moneyLive } from "./money-gate.js";
import { servicesMoneyLive } from "./services-money.js";
import { economyAudit } from "./audit.js";
import { log } from "../logger.js";

export const OPS_SALE_PURPOSE = "OPS_SERVICE";
const MAX_CENTS = 99_999_999; // Stripe's largest USD charge
const MIN_CENTS = 50;         // Stripe's smallest USD charge
const STALE_MOVE_SEC = 600;
const DAY_SEC = 86_400;

/** Used whenever OPS_SALES_JSON is unset or malformed. */
export const DEFAULT_SALES = Object.freeze({
  services: Object.freeze({
    agent_setup: Object.freeze({ name: "AI agent setup", min_cents: 10_000 }),
    website_ai_bot: Object.freeze({ name: "Website and AI assistant", min_cents: 40_000, list_cents: 50_000 }),
    security_check: Object.freeze({ name: "Security check", min_cents: 60_000, list_cents: 75_000 }),
  }),
  hosting: Object.freeze({ name: "Monthly hosting", cents: 2_000 }),
  operator_share_bps: 5_000,
  hold_days: Object.freeze({ setup: 7, hosting: 3 }),
});

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS ops_operator_accounts (
    operator_id TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL UNIQUE,
    linked_by   TEXT NOT NULL,
    linked_at   INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ops_sales (
    charge_id      TEXT PRIMARY KEY,
    business_id    TEXT NOT NULL,
    operator_id    TEXT NOT NULL,
    plan           TEXT,
    currency       TEXT NOT NULL,
    amount_cents   INTEGER NOT NULL,
    refunded_cents INTEGER NOT NULL DEFAULT 0,
    disputed_cents INTEGER NOT NULL DEFAULT 0,
    share_bps      INTEGER NOT NULL,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_sales_operator ON ops_sales(operator_id, created_at);
  CREATE TABLE IF NOT EXISTS ops_sale_moves (
    move_id     TEXT PRIMARY KEY,
    charge_id   TEXT NOT NULL,
    seq         INTEGER NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('transfer', 'reversal')),
    cents       INTEGER NOT NULL CHECK (cents > 0),
    destination TEXT,
    parent_transfer_id TEXT,
    stripe_id   TEXT,
    status      TEXT NOT NULL CHECK (status IN ('pending', 'done', 'cancelled')),
    attempts    INTEGER NOT NULL DEFAULT 0,
    last_error  TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    UNIQUE (charge_id, seq)
  );
`;

export function ensureOperatorSalesSchema(db) {
  db.exec(SCHEMA_SQL);
  const have = new Set(db.prepare("PRAGMA table_info(ops_sales)").all().map((c) => c.name));
  // When the operator's share may be sent (unix seconds), and the hosting
  // subscription that billed the charge, if one did.
  for (const [name, sql] of [
    ["release_at", "ALTER TABLE ops_sales ADD COLUMN release_at INTEGER"],
    ["subscription_id", "ALTER TABLE ops_sales ADD COLUMN subscription_id TEXT"],
  ]) {
    if (have.has(name)) continue;
    try { db.exec(sql); } catch (e) {
      // Two processes starting together can both see it missing.
      if (!db.prepare("PRAGMA table_info(ops_sales)").all().some((c) => c.name === name)) throw e;
    }
  }
}

const nowSec = (deps = {}) => Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
// Only service sales are ever recorded here, so the services-only switch is enough.
const isLive = (deps = {}) => (deps.moneyLive !== undefined ? !!deps.moneyLive : moneyLive() || servicesMoneyLive());
const isCents = (n, min = 0) => Number.isSafeInteger(n) && n >= min && n <= MAX_CENTS;

const isDays = (n) => Number.isInteger(n) && n >= 0 && n <= 90;

/** What is wrong with these settings, or null when they can be used. */
function settingsProblem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "not_an_object";
  const bps = raw.operator_share_bps;
  if (bps !== undefined && (!Number.isInteger(bps) || bps < 0 || bps > 10_000)) return "operator_share_bps";
  const services = raw.services && typeof raw.services === "object" ? Object.entries(raw.services) : [];
  if (!services.length) return "services";
  for (const [id, s] of services) {
    if (!/^[a-z0-9_]{1,40}$/.test(id) || typeof s?.name !== "string" || !s.name.trim()
      || !isCents(s.min_cents, MIN_CENTS)
      || (s.list_cents !== undefined && !isCents(s.list_cents, s.min_cents))) return `services.${id.slice(0, 40)}`;
  }
  if (raw.hosting != null && (typeof raw.hosting.name !== "string" || !raw.hosting.name.trim()
    || !isCents(raw.hosting.cents, MIN_CENTS))) return "hosting";
  const hold = raw.hold_days;
  if (hold !== undefined && (!hold || typeof hold !== "object"
    || Object.keys(DEFAULT_SALES.hold_days).some((k) => hold[k] !== undefined && !isDays(hold[k])))) return "hold_days";
  return null;
}

let _reported = null;

/** The price settings in force: OPS_SALES_JSON, or the defaults. Never null. */
export function salesConfig(deps = {}) {
  let raw = deps.salesConfig;
  const text = String(process.env.OPS_SALES_JSON || "").trim();
  if (raw === undefined) {
    if (!text) return DEFAULT_SALES;
    try { raw = JSON.parse(text); } catch { raw = undefined; }
  }
  const problem = raw === undefined ? "not_json" : settingsProblem(raw);
  if (problem) {
    // Said once per bad value, and the value itself is never logged.
    if (_reported !== text) {
      _reported = text;
      log("error", "economy", "ops_sales_settings_invalid_using_defaults", { problem });
    }
    return DEFAULT_SALES;
  }
  return {
    ...raw,
    operator_share_bps: raw.operator_share_bps ?? DEFAULT_SALES.operator_share_bps,
    hold_days: { ...DEFAULT_SALES.hold_days, ...raw.hold_days },
  };
}

/**
 * Turn { service, setup_amount_usd, hosting } into checkout parameters.
 * The caller's price is accepted only at or above the server's minimum;
 * there is no maximum besides Stripe's own. With no price given, the list
 * price is used when there is one. Hosting has one price, set on the server.
 */
export function buildServiceOrder(args, deps = {}) {
  const cfg = salesConfig(deps);
  const id = typeof args.service === "string" ? args.service.trim() : "";
  if (!Object.hasOwn(cfg.services, id)) return { ok: false, error: "unknown_service" };
  const list = cfg.services[id].list_cents;
  const usd = args.setup_amount_usd === undefined && list ? list / 100 : args.setup_amount_usd;
  if (typeof usd !== "number" || !Number.isFinite(usd)) return { ok: false, error: "invalid_amount" };
  const cents = Math.round(usd * 100);
  if (Math.abs(usd * 100 - cents) > 1e-6 || !isCents(cents, MIN_CENTS)) return { ok: false, error: "invalid_amount" };
  if (cents < cfg.services[id].min_cents) return { ok: false, error: "below_minimum_price" };
  if (args.hosting !== undefined && typeof args.hosting !== "boolean") return { ok: false, error: "invalid_hosting" };
  if (args.hosting && !cfg.hosting) return { ok: false, error: "hosting_not_configured" };
  const item = (name, unit_amount, recurring) => ({
    quantity: 1,
    price_data: {
      currency: "usd", unit_amount, product_data: { name: name.trim() },
      ...(recurring ? { recurring: { interval: "month" } } : {}),
    },
  });
  const lineItems = [item(cfg.services[id].name, cents, false)];
  // A one-time price inside subscription mode is billed on the first invoice only.
  if (args.hosting) lineItems.push(item(cfg.hosting.name, cfg.hosting.cents, true));
  return {
    ok: true, mode: args.hosting ? "subscription" : "payment", lineItems,
    plan: `service:${id}:${cents}`,
    addOns: args.hosting ? [`hosting:${cfg.hosting.cents}`] : [],
  };
}

/** Say which Concord account receives an operator's payouts. Admin only. */
export function linkOperatorAccount(db, { operatorId, userId, by } = {}, deps = {}) {
  ensureOperatorSalesSchema(db);
  if (!operatorId || !userId || !by) return { ok: false, error: "operator_user_and_by_required" };
  if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) return { ok: false, error: "user_not_found" };
  const taken = db.prepare("SELECT operator_id FROM ops_operator_accounts WHERE user_id = ?").get(userId);
  if (taken && taken.operator_id !== operatorId) return { ok: false, error: "user_linked_to_another_operator" };
  db.prepare(`INSERT INTO ops_operator_accounts (operator_id, user_id, linked_by, linked_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(operator_id) DO UPDATE SET user_id = excluded.user_id, linked_by = excluded.linked_by,
      linked_at = excluded.linked_at`).run(operatorId, userId, by, nowSec(deps));
  return { ok: true, operator_id: operatorId, user_id: userId };
}

function payoutAccount(db, operatorId) {
  return db.prepare(`SELECT s.stripe_account_id AS id FROM ops_operator_accounts o
      JOIN stripe_connected_accounts s ON s.user_id = o.user_id
     WHERE o.operator_id = ? AND s.onboarding_complete = 1`).get(operatorId)?.id || null;
}

const saleOf = (db, chargeId) => db.prepare("SELECT * FROM ops_sales WHERE charge_id = ?").get(chargeId) || null;
const movesOf = (db, chargeId) => db.prepare("SELECT * FROM ops_sale_moves WHERE charge_id = ? ORDER BY seq").all(chargeId);

/** What the operator should hold for this sale right now. */
export function operatorShareCents(sale) {
  const kept = Math.max(0, sale.amount_cents - sale.refunded_cents - sale.disputed_cents);
  return Math.floor((kept * sale.share_bps) / 10_000);
}

function heldCents(moves) {
  return moves.filter((m) => m.status === "done")
    .reduce((sum, m) => sum + (m.kind === "transfer" ? m.cents : -m.cents), 0);
}

/** The one movement that brings the operator closer to the right amount. */
function nextMove(db, sale, moves, deps) {
  const diff = operatorShareCents(sale) - heldCents(moves);
  if (diff === 0) return { done: true };
  if (diff > 0) {
    if (!isLive(deps)) return { held: "money_off" };
    if (sale.release_at > nowSec(deps)) return { held: "on_hold" };
    const destination = payoutAccount(db, sale.operator_id);
    if (!destination) return { held: "payout_account_not_ready" };
    return { kind: "transfer", cents: diff, destination, parent: null };
  }
  for (const t of moves.filter((m) => m.kind === "transfer" && m.status === "done").reverse()) {
    const back = moves.filter((m) => m.kind === "reversal" && m.status === "done" && m.parent_transfer_id === t.stripe_id)
      .reduce((s, m) => s + m.cents, 0);
    if (t.cents > back) return { kind: "reversal", cents: Math.min(-diff, t.cents - back), destination: null, parent: t.stripe_id };
  }
  return { done: true };
}

/** Did an earlier try reach Stripe even though we never saw the answer? */
async function findLanded(stripe, move) {
  const params = { limit: 100 };
  if (move.kind === "transfer") {
    params.destination = move.destination;
    params.created = { gte: move.created_at - 300 };
  }
  for (;;) {
    const page = move.kind === "transfer"
      ? await stripe.transfers.list(params)
      : await stripe.transfers.listReversals(move.parent_transfer_id, params);
    const hit = page.data.find((x) => x.metadata?.ops_move_id === move.move_id);
    if (hit) return hit.id;
    if (!page.has_more || !page.data.length) return null;
    params.starting_after = page.data[page.data.length - 1].id;
  }
}

async function runMove(db, stripe, sale, move, deps) {
  const finish = (id) => db.prepare(
    "UPDATE ops_sale_moves SET status = 'done', stripe_id = ?, last_error = NULL, updated_at = ? WHERE move_id = ?",
  ).run(id, nowSec(deps), move.move_id);
  try {
    if (move.attempts > 0) {
      const landed = await findLanded(stripe, move);
      if (landed) { finish(landed); return { ok: true }; }
    }
    db.prepare("UPDATE ops_sale_moves SET attempts = attempts + 1, updated_at = ? WHERE move_id = ?")
      .run(nowSec(deps), move.move_id);
    const metadata = { ops_move_id: move.move_id, ops_charge_id: sale.charge_id };
    const options = { idempotencyKey: `ops_move:${move.move_id}` };
    const paidBefore = movesOf(db, sale.charge_id)
      .some((m) => m.seq < move.seq && m.kind === "transfer" && m.status === "done");
    const made = move.kind === "transfer"
      ? await stripe.transfers.create({
        amount: move.cents, currency: sale.currency, destination: move.destination, metadata,
        // The first payout is tied to the client's charge, so it waits for
        // that money instead of drawing on Concord's own balance.
        ...(paidBefore ? {} : { source_transaction: sale.charge_id }),
      }, options)
      : await stripe.transfers.createReversal(move.parent_transfer_id, { amount: move.cents, metadata }, options);
    if (!made?.id) throw new Error("no_id_returned");
    finish(made.id);
    return { ok: true };
  } catch (err) {
    db.prepare("UPDATE ops_sale_moves SET last_error = ?, updated_at = ? WHERE move_id = ?")
      .run(String(err?.code || err?.message || "error").slice(0, 200), nowSec(deps), move.move_id);
    return { ok: false, error: "operator_payout_failed" };
  }
}

/** Write the next movement down, or pick up the unfinished one. */
function planMove(db, chargeId, deps) {
  return db.transaction(() => {
    const sale = saleOf(db, chargeId);
    const moves = movesOf(db, chargeId);
    const want = nextMove(db, sale, moves, deps);
    const pending = moves.find((m) => m.status === "pending");
    if (pending) {
      const same = want.kind === pending.kind && want.cents === pending.cents
        && want.destination === pending.destination && want.parent === pending.parent_transfer_id;
      return { sale, move: pending, same, fresh: nowSec(deps) - pending.updated_at < STALE_MOVE_SEC };
    }
    if (!want.kind) return { sale, stop: want.held || "settled" };
    const ts = nowSec(deps);
    const move = {
      move_id: `opm_${crypto.randomBytes(12).toString("hex")}`, charge_id: chargeId, seq: moves.length + 1,
      kind: want.kind, cents: want.cents, destination: want.destination, parent_transfer_id: want.parent,
      attempts: 0, created_at: ts, updated_at: ts,
    };
    db.prepare(`INSERT INTO ops_sale_moves (move_id, charge_id, seq, kind, cents, destination, parent_transfer_id,
        status, created_at, updated_at)
      VALUES (@move_id, @charge_id, @seq, @kind, @cents, @destination, @parent_transfer_id, 'pending', @created_at, @updated_at)`)
      .run(move);
    return { sale, move, same: true };
  }).immediate();
}

const _chains = new Map();
/** One settlement at a time per sale inside this process. */
function oneAtATime(chargeId, fn) {
  const run = (_chains.get(chargeId) || Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  _chains.set(chargeId, tail);
  tail.then(() => { if (_chains.get(chargeId) === tail) _chains.delete(chargeId); });
  return run;
}

/** Bring the operator's share for one sale to exactly the right amount. */
export function settleSale(db, stripe, chargeId, deps = {}) {
  return oneAtATime(chargeId, async () => {
    for (let i = 0; i < 12; i += 1) {
      const step = planMove(db, chargeId, deps);
      if (step.stop) return { ok: true, state: step.stop };
      if (!step.same) {
        // The sale changed (refund, dispute) while a movement was unfinished.
        // Another process may still be sending it, so wait before replacing it.
        if (step.fresh) return { ok: false, error: "operator_payout_in_progress" };
        let landed;
        try { landed = step.move.attempts > 0 ? await findLanded(stripe, step.move) : null; } catch {
          return { ok: false, error: "operator_payout_failed" };
        }
        db.prepare("UPDATE ops_sale_moves SET status = ?, stripe_id = ?, updated_at = ? WHERE move_id = ? AND status = 'pending'")
          .run(landed ? "done" : "cancelled", landed, nowSec(deps), step.move.move_id);
        continue;
      }
      const r = await runMove(db, stripe, step.sale, step.move, deps);
      if (!r.ok) return r;
    }
    return { ok: false, error: "operator_payout_not_settled" };
  });
}

/** Pay out what was waiting for an operator (or everyone when omitted). */
export async function settleWaitingSales(db, stripe, { operatorId = null, skip = null, limit = 200 } = {}, deps = {}) {
  ensureOperatorSalesSchema(db);
  // A sale still on hold with nothing sent has nothing to do yet.
  const rows = db.prepare(`SELECT s.* FROM ops_sales s WHERE (? IS NULL OR s.operator_id = ?)
    AND (COALESCE(s.release_at, 0) <= ? OR EXISTS (SELECT 1 FROM ops_sale_moves h WHERE h.charge_id = s.charge_id))
    AND (EXISTS (SELECT 1 FROM ops_sale_moves m WHERE m.charge_id = s.charge_id AND m.status = 'pending')
      OR (CASE WHEN s.amount_cents - s.refunded_cents - s.disputed_cents > 0
            THEN (s.amount_cents - s.refunded_cents - s.disputed_cents) * s.share_bps / 10000 ELSE 0 END)
        != (SELECT COALESCE(SUM(CASE m.kind WHEN 'transfer' THEN m.cents ELSE -m.cents END), 0)
              FROM ops_sale_moves m WHERE m.charge_id = s.charge_id AND m.status = 'done'))
    ORDER BY s.created_at LIMIT ?`).all(operatorId, operatorId, nowSec(deps), limit);
  const out = { ok: true, checked: 0, settled: 0, waiting: 0, failed: 0 };
  for (const sale of rows) {
    if (sale.charge_id === skip) continue;
    out.checked += 1;
    const r = await settleSale(db, stripe, sale.charge_id, deps);
    if (!r.ok) out.failed += 1; else if (r.state === "settled") out.settled += 1; else out.waiting += 1;
  }
  return out;
}

/** Called when Stripe says a connected account can be paid. */
export async function settleForUser(db, stripe, userId, deps = {}) {
  ensureOperatorSalesSchema(db);
  const row = db.prepare("SELECT operator_id FROM ops_operator_accounts WHERE user_id = ?").get(userId);
  return row ? settleWaitingSales(db, stripe, { operatorId: row.operator_id }, deps) : null;
}

const idOf = (v) => (v && typeof v === "object" ? v.id : v) || null;

/** Record (or refresh) the sale behind a charge from Stripe's own numbers. */
async function recordCharge(db, stripe, chargeId, metadata, deps, { kind = "setup", subscriptionId = null } = {}) {
  const biz = db.prepare("SELECT business_id, operator_id FROM ops_businesses WHERE business_id = ?")
    .get(metadata.business_id || "");
  if (!biz || biz.operator_id !== metadata.operator_id) return { ok: true, handled: true, state: "business_mismatch" };
  const charge = await stripe.charges.retrieve(chargeId);
  if (charge?.status !== "succeeded" || charge.captured === false) return { ok: true, handled: true, state: "not_paid" };
  const amount = Number.isSafeInteger(charge.amount_captured) ? charge.amount_captured : charge.amount;
  if (!isCents(amount, 1)) return { ok: true, handled: true, state: "no_amount" };
  if (!saleOf(db, chargeId)) {
    const cfg = salesConfig(deps);
    const ts = nowSec(deps);
    // The hold runs from when the client paid, not from when we heard of it.
    const paidAt = Number.isSafeInteger(charge.created) ? Math.min(charge.created, ts) : ts;
    db.prepare(`INSERT OR IGNORE INTO ops_sales (charge_id, business_id, operator_id, plan, currency, amount_cents,
        refunded_cents, disputed_cents, share_bps, release_at, subscription_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(chargeId, biz.business_id, biz.operator_id, String(metadata.plan || "").slice(0, 80), charge.currency || "usd",
        amount, charge.amount_refunded || 0, charge.disputed ? amount : 0, cfg.operator_share_bps,
        paidAt + cfg.hold_days[kind] * DAY_SEC, subscriptionId, ts, ts);
  }
  return finishSale(db, stripe, chargeId, deps);
}

/** The charge a business is running on: its newest one. */
const currentSale = (db, businessId) => db.prepare(
  "SELECT * FROM ops_sales WHERE business_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
).get(businessId) || null;

/**
 * The client's assistant stops when what paid for it is refunded in full or
 * its hosting ends. The business can buy again from there; an owner's own
 * override still counts.
 */
function suspendBusiness(db, businessId, reason, deps) {
  const r = db.prepare("UPDATE ops_businesses SET payment_status = 'suspended', updated_at = ? WHERE business_id = ? AND payment_status = 'paid'")
    .run(nowSec(deps), businessId);
  if (r.changes) economyAudit(db, { action: "ops_business_suspended", details: { businessId, reason } });
}

/** A paid hosting invoice turns a suspended business back on. */
function resumeBusiness(db, businessId, deps) {
  const r = db.prepare("UPDATE ops_businesses SET payment_status = 'paid', updated_at = ? WHERE business_id = ? AND payment_status = 'suspended'")
    .run(nowSec(deps), businessId);
  if (r.changes) economyAudit(db, { action: "ops_business_resumed", details: { businessId } });
}

async function finishSale(db, stripe, chargeId, deps) {
  // Before the payout: a slow or failing Stripe must not keep a refunded
  // client's assistant running.
  const sale = saleOf(db, chargeId);
  if (sale.refunded_cents >= sale.amount_cents && currentSale(db, sale.business_id)?.charge_id === chargeId) {
    suspendBusiness(db, sale.business_id, "refunded", deps);
  }
  const r = await settleSale(db, stripe, chargeId, deps);
  if (!r.ok) return r;
  // Anything that was waiting for this operator gets another try; its own
  // failure must not make Stripe resend this event.
  if (r.state === "settled" || r.state === "on_hold") {
    try { await settleWaitingSales(db, stripe, { operatorId: saleOf(db, chargeId).operator_id, skip: chargeId, limit: 20 }, deps); } catch { /* stays recorded as waiting */ }
  }
  return { ok: true, handled: true, state: r.state };
}

/**
 * Handle a signature-checked platform event if it belongs to an operator
 * sale. Returns null when it doesn't, so the caller carries on as before.
 * { ok: false } leaves the event unprocessed and Stripe sends it again.
 */
export async function handleOperatorSaleEvent(db, stripe, event, deps = {}) {
  if (event.account) return null; // from someone's connected account, never ours
  const obj = event.data?.object || {};
  switch (event.type) {
  case "checkout.session.completed":
  case "checkout.session.async_payment_succeeded": {
    if (obj.metadata?.purpose !== OPS_SALE_PURPOSE) return null;
    ensureOperatorSalesSchema(db);
    const session = await stripe.checkout.sessions.retrieve(obj.id, { expand: ["payment_intent"] });
    if (session.payment_status !== "paid") return { ok: true, handled: true, state: "not_paid" };
    if (deps.refreshBusiness) await deps.refreshBusiness(session.metadata.business_id);
    // With hosting, the money arrives as an invoice and is recorded there.
    if (session.mode === "subscription") return { ok: true, handled: true, state: "invoice_follows" };
    const chargeId = idOf(session.payment_intent?.latest_charge);
    if (!chargeId) return { ok: false, error: "charge_not_ready" };
    return recordCharge(db, stripe, chargeId, session.metadata, deps);
  }
  case "invoice.paid":
  case "invoice.payment_succeeded": {
    if (!obj.subscription && !obj.parent?.subscription_details) return null;
    // Read it back: event payloads follow the endpoint's API version, the
    // client's reads follow ours.
    const invoice = await stripe.invoices.retrieve(obj.id);
    const subscriptionId = idOf(invoice.subscription);
    let metadata = invoice.subscription_details?.metadata;
    if (metadata?.purpose === undefined && subscriptionId) {
      metadata = (await stripe.subscriptions.retrieve(subscriptionId)).metadata;
    }
    if (metadata?.purpose !== OPS_SALE_PURPOSE) return null;
    ensureOperatorSalesSchema(db);
    const chargeId = idOf(invoice.charge);
    if (!chargeId) return { ok: true, handled: true, state: "no_charge" };
    // The first bill carries the setup; the ones after it are hosting alone.
    const monthly = invoice.billing_reason === "subscription_cycle";
    const r = await recordCharge(db, stripe, chargeId, metadata, deps, { kind: monthly ? "hosting" : "setup", subscriptionId });
    const sale = saleOf(db, chargeId);
    if (monthly && sale && sale.refunded_cents < sale.amount_cents
      && (await stripe.subscriptions.retrieve(subscriptionId))?.status === "active") resumeBusiness(db, sale.business_id, deps);
    return r;
  }
  case "customer.subscription.deleted":
  case "customer.subscription.updated": {
    // Read back like everything else. Cancelling at the end of the month
    // leaves it active until then, and a late card is retried by Stripe first.
    if (obj.metadata?.purpose !== OPS_SALE_PURPOSE) return null;
    ensureOperatorSalesSchema(db);
    const subscription = await stripe.subscriptions.retrieve(obj.id);
    const { business_id: businessId, operator_id: operatorId } = subscription.metadata || {};
    if (!["canceled", "unpaid", "incomplete_expired"].includes(subscription.status)) return { ok: true, handled: true, state: "hosting_running" };
    const biz = db.prepare("SELECT operator_id FROM ops_businesses WHERE business_id = ?").get(businessId || "");
    if (!biz || biz.operator_id !== operatorId) return { ok: true, handled: true, state: "business_mismatch" };
    // An old subscription ending says nothing about the one that replaced it.
    const current = currentSale(db, businessId);
    if (current && current.subscription_id !== obj.id) return { ok: true, handled: true, state: "not_current" };
    suspendBusiness(db, businessId, "hosting_ended", deps);
    return { ok: true, handled: true, state: "suspended" };
  }
  case "charge.refunded": {
    ensureOperatorSalesSchema(db);
    if (!saleOf(db, obj.id)) return null;
    const charge = await stripe.charges.retrieve(obj.id);
    db.prepare("UPDATE ops_sales SET refunded_cents = ?, updated_at = ? WHERE charge_id = ?")
      .run(charge.amount_refunded || 0, nowSec(deps), obj.id);
    return finishSale(db, stripe, obj.id, deps);
  }
  case "charge.dispute.created":
  case "charge.dispute.closed": {
    ensureOperatorSalesSchema(db);
    const chargeId = idOf(obj.charge);
    if (!chargeId || !saleOf(db, chargeId)) return null;
    const dispute = await stripe.disputes.retrieve(obj.id);
    // An inquiry (warning_*) or a won dispute leaves the money with us.
    const kept = dispute.status === "won" || String(dispute.status).startsWith("warning_");
    db.prepare("UPDATE ops_sales SET disputed_cents = ?, updated_at = ? WHERE charge_id = ?")
      .run(kept ? 0 : dispute.amount, nowSec(deps), chargeId);
    return finishSale(db, stripe, chargeId, deps);
  }
  default: return null;
  }
}

/** Sales with what each operator is owed and has received. Admin only. */
export function listOperatorSales(db, { operatorId = null, limit = 200 } = {}) {
  ensureOperatorSalesSchema(db);
  return db.prepare("SELECT * FROM ops_sales WHERE (? IS NULL OR operator_id = ?) ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .all(operatorId, operatorId, limit).map((s) => {
      const moves = movesOf(db, s.charge_id);
      const owed = operatorShareCents(s);
      const sent = heldCents(moves);
      const due = owed > sent && s.release_at <= nowSec();
      return {
        ...s, operator_owed_cents: owed, operator_sent_cents: sent, settled: owed === sent,
        on_hold: owed > sent && s.release_at > nowSec(),
        // Nowhere to send it: the hold is over and this much is owed by hand.
        pay_by_hand_cents: due && !payoutAccount(db, s.operator_id) ? owed - sent : 0,
        last_error: moves.find((m) => m.status === "pending")?.last_error || null,
      };
    });
}
