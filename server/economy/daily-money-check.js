// economy/daily-money-check.js
// Once a day: run the three reconciliations, then tell the founder if coins are
// not fully backed, if a payout is stuck, or if a check could not run.
//
// It reads and records. The one thing it may change is a purchase left half
// finished (reconciliation.js), and only while money is on.

import { randomUUID } from "crypto";
import { getStripe } from "../lib/stripe.js";
import { CREDIT_ROW_PREDICATE } from "./balances.js";
import { moneyLive } from "./money-gate.js";
import { runReconciliation } from "./reconciliation.js";
import { runStripeReconciliation } from "./recon-worker.js";
import {
  adaptStripeReconciliationWindow,
  readStripeReconciliationWindow,
} from "./stripe-reconciliation-adapter.js";
import { ensureTreasuryOpsTables, treasuryAudit } from "./treasury-ops.js";
import { runTreasuryReconciliation } from "./treasury-reconciliation.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A cash-out that has not finished this long after it was asked for. */
export const STUCK_CASH_OUT_MS = 48 * HOUR;
/** One operator payment written down but never confirmed by Stripe. */
export const STUCK_TRANSFER_MS = DAY;
/** An operator's share still unsent: past the longest refund hold (7 days) plus a day. */
export const UNSENT_SHARE_MS = 8 * DAY;

const ENTITY = "daily_money_check";
const ACTOR = { id: ENTITY, role: "admin" };

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tableExists = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/**
 * Dollars held against coins owed. Every balance above zero is owed; an
 * account below zero never cancels out what somebody else is owed.
 */
export function reserveCoverage(db) {
  const owedCents = db.prepare(`
    SELECT COALESCE(SUM(cents), 0) AS c FROM (
      SELECT SUM(cents) AS cents FROM (
        SELECT to_user_id AS account, CAST(ROUND(net * 100) AS INTEGER) AS cents FROM economy_ledger
          WHERE to_user_id IS NOT NULL AND status = 'complete' AND ${CREDIT_ROW_PREDICATE}
        UNION ALL
        SELECT from_user_id, -CAST(ROUND(amount * 100) AS INTEGER) FROM economy_ledger
          WHERE from_user_id IS NOT NULL AND status = 'complete'
      ) GROUP BY account
    ) WHERE cents > 0`).get().c;
  const heldCents = Math.round((db.prepare("SELECT total_usd FROM treasury WHERE id = 'treasury_main'").get()?.total_usd || 0) * 100);
  return { heldCents, owedCents, covered: heldCents >= owedCents, ratio: owedCents > 0 ? heldCents / owedCents : 1 };
}

/** Cash-outs and operator payments that should have finished by now. */
export function stuckPayouts(db, now = Date.now()) {
  const cashOuts = db.prepare(`
    SELECT id, status, net FROM economy_withdrawals
    WHERE status IN ('pending', 'approved', 'processing') AND julianday(created_at) <= julianday(?)
    ORDER BY created_at`).all(new Date(now - STUCK_CASH_OUT_MS).toISOString());
  // The operator-sale tables are made on the first sale.
  if (!tableExists(db, "ops_sales") || !tableExists(db, "ops_sale_moves")) return { cashOuts, operatorSales: [] };
  const sec = (ms) => Math.floor((now - ms) / 1000);
  const operatorSales = db.prepare(`
    SELECT s.charge_id FROM ops_sales s
    WHERE EXISTS (SELECT 1 FROM ops_sale_moves m
        WHERE m.charge_id = s.charge_id AND m.status = 'pending' AND m.created_at <= ?)
      OR (s.created_at <= ? AND
        MAX(0, s.amount_cents - s.refunded_cents - s.disputed_cents) * s.share_bps / 10000
        > (SELECT COALESCE(SUM(CASE m.kind WHEN 'transfer' THEN m.cents ELSE -m.cents END), 0)
             FROM ops_sale_moves m WHERE m.charge_id = s.charge_id AND m.status = 'done'))
    ORDER BY s.created_at`).all(sec(STUCK_TRANSFER_MS), sec(UNSENT_SHARE_MS));
  return { cashOuts, operatorSales };
}

/** Run every check now and write the result down. */
export async function runDailyMoneyCheck(db, { now = Date.now(), stripeClient = undefined } = {}) {
  const problems = [];
  const report = {};
  const step = async (name, label, fn) => {
    try {
      const r = await fn();
      if (r?.ok === false) throw new Error(r.error || "not_ok");
      report[name] = r;
    } catch (err) {
      report[name] = { error: String(err?.message || err).slice(0, 200) };
      problems.push(`The ${label} check could not run.`);
    }
  };

  await step("purchases", "purchase", () => {
    const r = runReconciliation(db, { dryRun: !moneyLive() });
    // Its own failures come back in a list, not as a throw.
    if (r.errors.length) problems.push(`${count(r.errors.length, "purchase")} could not be put right.`);
    return { actions: r.actions.length, errors: r.errors.length };
  });
  await step("treasury", "treasury", () => {
    const r = runTreasuryReconciliation(db);
    return { id: r.reconciliationId, alert: r.alert, drifts: r.reconciliation.drifts };
  });
  await step("stripe", "Stripe", async () => {
    const stripe = stripeClient === undefined ? await getStripe() : stripeClient;
    const stripeWindow = await readStripeReconciliationWindow(stripe, { now });
    const events = adaptStripeReconciliationWindow(db, stripeWindow);
    const windowStart = new Date(stripeWindow.sinceSeconds * 1000)
      .toISOString().replace("T", " ").replace("Z", "");
    const r = runStripeReconciliation(db, { actor: ACTOR, events, windowStart });
    if (!r.ok) return r;
    const { diffs } = r;
    const names = [...new Set(diffs.map((diff) => diff.kind))];
    if (diffs.length) {
      problems.push(`Stripe reconciliation found ${count(diffs.length, "open difference")}: ${names.join(", ")}.`);
    }
    return {
      eventsRead: stripeWindow.events.length,
      balanceTransactionsRead: stripeWindow.balanceTransactions.length,
      eventsReconciled: events.length,
      openDiffs: diffs.length,
      diffKinds: names,
    };
  });
  await step("coverage", "reserve", () => {
    const c = reserveCoverage(db);
    if (!c.covered) {
      problems.push(`Coins are only ${(Math.floor(c.ratio * 1000) / 10).toFixed(1)}% backed: `
        + `${dollars(c.heldCents)} held for ${dollars(c.owedCents)} owed.`);
    }
    return c;
  });
  await step("payouts", "payout", () => {
    const { cashOuts, operatorSales } = stuckPayouts(db, now);
    if (cashOuts.length) problems.push(`${count(cashOuts.length, "cash-out")} waiting more than 2 days.`);
    if (operatorSales.length) problems.push(`${count(operatorSales.length, "operator payout")} stuck.`);
    return { cashOuts: cashOuts.map((w) => w.id), operatorSales: operatorSales.map((s) => s.charge_id) };
  });

  // No names, ids or accounts: this text leaves the server.
  const alert = problems.length ? `Concord money check:\n- ${problems.join("\n- ")}` : null;
  return { ok: true, alert, report };
}

// Kept in the append-only treasury audit log, one entity for the whole job.
function lastEntry(db, action) {
  ensureTreasuryOpsTables(db);
  const row = db.prepare(
    "SELECT entity_id, details_json FROM treasury_audit_log WHERE entity = ? AND action = ? ORDER BY rowid DESC LIMIT 1",
  ).get(ENTITY, action);
  return row ? { id: row.entity_id, ...JSON.parse(row.details_json) } : null;
}

/**
 * What the hourly job calls. Runs the check when the last one is a day old, and
 * keeps trying to deliver its alert each hour until it lands. Never throws.
 *
 * @param {object} db
 * @param {{ now?: number, alertFounder?: (text: string) => Promise<boolean>,
 * stripeClient?: object }} deps
 */
export async function dailyMoneyCheckDue(db, {
  now = Date.now(), alertFounder = null, stripeClient = undefined,
} = {}) {
  try {
    if (!db) return { ok: false, error: "no_db" };
    let ran = false;
    let last = lastEntry(db, "ran");
    // Half an hour's slack keeps an hourly job from sliding later every day.
    if (!last || now - last.at >= DAY - HOUR / 2) {
      const { alert, report } = await runDailyMoneyCheck(db, { now, stripeClient });
      last = { id: randomUUID(), at: now, alert };
      treasuryAudit(db, { entity: ENTITY, entityId: last.id, action: "ran", actor: ENTITY, details: { at: now, alert, report } });
      ran = true;
    }
    if (!last.alert || lastEntry(db, "alert_sent")?.id === last.id) return { ok: true, ran, alerted: false };
    const landed = typeof alertFounder === "function" && (await alertFounder(last.alert)) === true;
    if (!landed) {
      console.error(`[MONEY CHECK] alert not delivered, will try again next hour: ${last.alert}`);
      return { ok: true, ran, alerted: false, undelivered: true };
    }
    treasuryAudit(db, { entity: ENTITY, entityId: last.id, action: "alert_sent", actor: ENTITY, details: { at: now } });
    return { ok: true, ran, alerted: true };
  } catch (err) {
    console.error("[MONEY CHECK] failed:", err?.message || err);
    return { ok: false, error: "daily_money_check_failed" };
  }
}
