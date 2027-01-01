// Concord's money, straight from Stripe. The totals add up Stripe's own ledger (balance
// transactions), so they can be checked line by line against Stripe's reports. If Stripe is off
// or can't be reached, this says so and gives no numbers. Card details are never read out.
import { salesConfig } from "../../economy/operator-sales.js";
import { addDays, localNow, secondsAt } from "../ops-days.js";

const DAYS = 30, PAGE = 100, MAX_PAGES = 20, KEEP_MS = 60_000;
const QUICK = { timeout: 10_000, maxNetworkRetries: 1 };
export const usd = (cents, currency = "usd") => new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);

/** A time zone the browser named, or New York when it isn't one. */
export function zone(raw) {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: String(raw || "") || "America/New_York" }).resolvedOptions().timeZone; } catch { return "America/New_York"; }
}

// Stripe's reporting categories, in the founder's words. Anything new lands in `other`, so the
// parts always add up to what really moved.
const KIND = {
  charge: "in", refund: "refunded", refund_failure: "refunded", partial_capture_reversal: "refunded",
  dispute: "disputed", dispute_reversal: "disputed", fee: "fees", tax: "fees",
  transfer: "sent", transfer_reversal: "sent", payout: "payout", payout_reversal: "payout",
};
const blank = () => ({ in: 0, refunded: 0, disputed: 0, fees: 0, sent: 0, other: 0, kept: 0, payments: 0 });

/** Add ledger lines up. Money out is negative, so the parts sum to `kept`. Bank payouts only move money that's already ours. */
export function addUp(lines) {
  const sum = blank();
  for (const t of lines) {
    const kind = KIND[t.reporting_category] || "other";
    if (kind === "payout") { sum.fees -= t.fee; sum.kept -= t.fee; continue; }
    sum[kind] += t.amount;
    sum.fees -= t.fee;
    sum.kept += t.net;
    if (kind === "in") sum.payments += 1;
  }
  return sum;
}

async function all(list, params) {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const got = await list({ limit: PAGE, ...params, ...(rows.length ? { starting_after: rows.at(-1).id } : {}) }, QUICK);
    rows.push(...got.data);
    if (!got.has_more || !got.data.length) return { rows, complete: true };
  }
  return { rows, complete: false };
}

const kept = new WeakMap();
export const forgetMoney = (db) => kept.delete(db);

async function fromStripe(stripe, since) {
  const [balance, ledger, charges, payouts, disputes] = await Promise.all([
    stripe.balance.retrieve({}, QUICK),
    all((p, o) => stripe.balanceTransactions.list(p, o), { created: { gte: since } }),
    all((p, o) => stripe.charges.list(p, o), { created: { gte: since } }),
    stripe.payouts.list({ limit: 10 }, QUICK),
    stripe.disputes.list({ limit: 50 }, QUICK),
  ]);
  return { balance, ledger, charges, payouts: payouts.data, disputes: disputes.data };
}

/** What a sale was for. Monthly hosting keeps the plan it was sold with, but costs less than that plan's set-up price did. */
export function serviceName({ plan, amount_cents }, cfg) {
  const [, id, setup] = /^service:([a-z0-9_]+):(\d+)$/.exec(String(plan || "")) || [];
  if (!id) return "Service";
  return amount_cents < Number(setup) ? cfg?.hosting?.name || "Monthly hosting" : cfg?.services?.[id]?.name || id.replace(/_/g, " ");
}

/** Who and what a payment was for, from our own sale record when there is one. */
export function describeCharge(db, charge, cfg = salesConfig()) {
  let sale = null;
  try {
    sale = db.prepare(`SELECT s.plan, s.amount_cents, s.operator_id, b.name FROM ops_sales s LEFT JOIN ops_businesses b ON b.business_id = s.business_id WHERE s.charge_id = ?`).get(charge.id);
  } catch { /* no sales table yet */ }
  return {
    who: sale?.name || charge.billing_details?.name || charge.billing_details?.email || "Someone",
    what: sale ? serviceName(sale, cfg) : charge.description || "Payment",
    operator: sale?.operator_id || null,
  };
}

/** Everything the money screen shows, with days counted in the founder's own time zone. */
export async function moneyReport({ db, stripe, tz, live, now = Date.now() }) {
  if (!stripe) return { state: "off", message: "Stripe isn't connected on the server, so there are no numbers to show." };
  const today = localNow(tz, now).day;
  const start = (back) => secondsAt(tz, addDays(today, -back), 0);
  // A day more than shown, so the same copy serves any time zone.
  let copy = kept.get(db);
  if (!copy || now - copy.at > KEEP_MS || now < copy.at) {
    try {
      copy = { at: now, ...(await fromStripe(stripe, start(DAYS + 1))) };
      kept.set(db, copy);
    } catch (err) {
      return { state: "unreachable", message: "Stripe didn't answer, so there are no numbers to show. Try again in a minute.", why: String(err?.type || err?.code || "error").slice(0, 60) };
    }
  }
  const currency = copy.balance.available?.[0]?.currency || "usd";
  const mine = copy.ledger.rows.filter((t) => t.currency === currency);
  const from = (back) => addUp(mine.filter((t) => t.created >= start(back)));
  const days = Array.from({ length: DAYS }, (_, i) => {
    const day = addDays(today, i - DAYS + 1);
    const a = secondsAt(tz, day, 0), b = secondsAt(tz, addDays(day, 1), 0);
    return { day, ...addUp(mine.filter((t) => t.created >= a && t.created < b)) };
  });
  const cfg = salesConfig();
  const payments = copy.charges.rows.map((c) => ({
    id: c.id, created: c.created, cents: c.amount, currency: c.currency, refunded: c.amount_refunded || 0,
    status: c.disputed ? "disputed" : c.status === "succeeded" ? (c.captured === false ? "held" : c.refunded ? "refunded" : "paid") : c.status,
    why: c.status === "failed" ? String(c.failure_message || c.failure_code || "The card was refused.").slice(0, 200) : null,
    ...describeCharge(db, c, cfg),
  }));
  const failed = payments.filter((p) => p.status === "failed" && p.created >= start(DAYS - 1));
  return {
    state: "on", currency, test: copy.balance.livemode === false, switched_on: live, checked_at: Math.floor(copy.at / 1000),
    complete: copy.ledger.complete && copy.charges.complete,
    other_currencies: [...new Set(copy.ledger.rows.map((t) => t.currency))].filter((c) => c !== currency),
    balance: {
      available: (copy.balance.available || []).filter((b) => b.currency === currency).reduce((s, b) => s + b.amount, 0),
      pending: (copy.balance.pending || []).filter((b) => b.currency === currency).reduce((s, b) => s + b.amount, 0),
    },
    today: from(0), week: from(6), month: from(DAYS - 1), days,
    failed: { count: failed.length, cents: failed.reduce((s, p) => s + p.cents, 0) },
    payments: payments.slice(0, 100),
    payouts: copy.payouts.map((p) => ({ id: p.id, cents: p.amount, currency: p.currency, status: p.status, created: p.created, arrives: p.arrival_date, why: p.failure_message || null })),
    disputes: copy.disputes.filter((d) => !["won", "lost", "warning_closed"].includes(d.status)).map((d) => ({
      id: d.id, charge: typeof d.charge === "string" ? d.charge : d.charge?.id, cents: d.amount, currency: d.currency, reason: d.reason, status: d.status, answer_by: d.evidence_details?.due_by || null,
    })),
  };
}
