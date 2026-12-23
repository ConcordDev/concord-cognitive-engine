// Envelope Desk honesty pins (Tier 2 #2, money off).
// Written failing-first against the defects named in the approved look:
// envelope fill must come from recorded transactions, bills/subscriptions
// are records (no payment/cancellation is sent), forecasts must not assume
// a pay day, estimates carry assumptions + not-advice, no assumed tax rate.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFinanceActions from "../domains/finance.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`finance.${name}`);
  assert.ok(fn, `finance.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerFinanceActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const thisMonth = new Date().toISOString().slice(0, 7);

describe("envelopes fill only from recorded transactions", () => {
  it("typed plan alone spends nothing; recorded debit in category fills it", () => {
    call("envelopes-create", ctxA, { category: "Groceries", monthlyTarget: 600 });
    let env = call("envelopes-list", ctxA, {}).result.envelopes[0];
    assert.equal(env.spentThisMonth, 0);
    assert.equal(env.remaining, 600);
    call("transactions-ingest", ctxA, { description: "TEST market", amount: -123.45, category: "Groceries", date: `${thisMonth}-05` });
    call("transactions-ingest", ctxA, { description: "TEST other", amount: -50, category: "Dining", date: `${thisMonth}-06` });
    call("transactions-ingest", ctxA, { description: "TEST old", amount: -999, category: "Groceries", date: "2020-01-05" });
    call("transactions-ingest", ctxA, { description: "TEST refund", amount: 20, category: "Groceries", date: `${thisMonth}-07` });
    env = call("envelopes-list", ctxA, {}).result.envelopes[0];
    // 123.45 spent less the 20 refunded
    assert.equal(env.spentThisMonth, 103.45);
    assert.equal(env.remaining, 496.55);
    assert.equal(env.planned, 600);
    // Planned = Spent + Remaining reconciles
    assert.equal(Math.round((env.spentThisMonth + env.remaining) * 100) / 100, env.planned);
  });
  it("rejects a negative envelope target instead of clamping it", () => {
    assert.equal(call("envelopes-create", ctxA, { category: "X", monthlyTarget: -5 }).ok, false);
  });
});

describe("bills-pay and subscriptions-cancel are records, not payments", () => {
  it("bills-pay says no payment was sent", () => {
    const b = call("bills-add", ctxA, { name: "TEST Electric", amount: 120, dueDay: 15 }).result.bill;
    const paid = call("bills-pay", ctxA, { id: b.id });
    assert.equal(paid.result.recordOnly, true);
    assert.match(paid.result.note, /no payment was sent/i);
  });
  it("subscriptions-cancel says Concord did not cancel with the merchant", () => {
    call("transactions-ingest", ctxA, { description: "TESTSTREAM", amount: -15, date: "2026-10-05" });
    call("transactions-ingest", ctxA, { description: "TESTSTREAM", amount: -15, date: "2026-11-05" });
    call("transactions-ingest", ctxA, { description: "TESTSTREAM", amount: -15, date: "2026-12-05" });
    const subs = call("subscriptions-detect", ctxA, {}).result.subscriptions;
    assert.equal(subs.length, 1);
    const r = call("subscriptions-cancel", ctxA, { id: subs[0].id });
    assert.equal(r.result.recordOnly, true);
    assert.match(r.result.note, /did not cancel/i);
  });
});

describe("cashflow forecast does not assume a pay day", () => {
  it("income excluded until incomeDay is stated; basis + range shown", () => {
    call("monthly-income-set", ctxA, { monthlyIncome: 5000 });
    call("bills-add", ctxA, { name: "TEST Rent", amount: 2000, dueDay: 1 });
    const r = call("cashflow-forecast", ctxA, { startBalance: 1000, horizonDays: 60 });
    assert.equal(r.result.estimate, true);
    assert.ok(r.result.range.from && r.result.range.to);
    assert.ok(r.result.basis.some((b) => /pay day not stated/i.test(b)));
    assert.equal(r.result.series.reduce((s, d) => s + d.credit, 0), 0);
    const r2 = call("cashflow-forecast", ctxA, { startBalance: 1000, horizonDays: 60, incomeDay: 15 });
    assert.ok(r2.result.series.reduce((s, d) => s + d.credit, 0) >= 5000);
    assert.ok(r2.result.basis.some((b) => /day 15/.test(b)));
  });
});

describe("estimates carry assumptions and are not advice", () => {
  it("tax-estimate: estimate flag, assumptions, factual withholding note", () => {
    const r = call("tax-estimate", ctxA, { wages: 60000, withholding: 20000, filing: "single" });
    assert.equal(r.result.estimate, true);
    assert.match(r.result.disclaimer, /not.*advice/i);
    assert.ok(Array.isArray(r.result.assumptions) && r.result.assumptions.length > 0);
    assert.doesNotMatch(r.result.withholdingRecommendation, /consider|should|loan/i);
  });
  it("retirement: estimate flag + assumptions echo inputs, no guarantee", () => {
    const r = call("retirement-monte-carlo", ctxA, {
      currentAge: 40, retireAge: 65, currentSavings: 10000, annualContribution: 6000,
      expectedReturn: 0.05, volatility: 0.15, annualSpendInRetirement: 40000, paths: 200,
    });
    assert.equal(r.result.estimate, true);
    assert.match(r.result.disclaimer, /not.*advice|no.*guarantee/i);
    assert.equal(r.result.assumptions.expectedReturn, 0.05);
    assert.equal(r.result.assumptions.livesTo, 95);
  });
  it("tax-loss: no assumed 24% bracket — benefit null until rate stated", () => {
    call("holdings-add", ctxA, { symbol: "TESTX", shares: 100, price: 50 });
    call("holdings-update-price", ctxA, { id: call("holdings-list", ctxA, {}).result.holdings[0].id, price: 30 });
    const r = call("tax-loss-candidates", ctxA, {});
    assert.equal(r.result.totalHarvestableLoss, 2000);
    assert.equal(r.result.estimatedTaxBenefit, null);
    const r2 = call("tax-loss-candidates", ctxA, { taxRate: 0.24 });
    assert.equal(r2.result.estimatedTaxBenefit, 480);
  });
  it("investment-checkup: allocation sums to 100 incl. non-target classes, factual observations", () => {
    call("holdings-add", ctxA, { symbol: "TESTA", shares: 10, price: 100, assetClass: "equity_us" });
    call("holdings-add", ctxA, { symbol: "TESTB", shares: 10, price: 100, assetClass: "crypto" });
    const r = call("investment-checkup", ctxA, {});
    const sum = r.result.allocation.reduce((s, a) => s + a.current, 0);
    assert.ok(Math.abs(sum - 100) < 0.2, `allocation sums ${sum}`);
    assert.ok(r.result.allocation.some((a) => a.assetClass === "crypto"));
    for (const rec of r.result.recommendations) assert.doesNotMatch(rec, /consider|trim|top up|aim for/i);
    assert.match(r.result.disclaimer, /not.*advice/i);
  });
  it("credit report: user-reported label, factual observations", () => {
    call("credit-score-record", ctxA, { score: 700, utilisationPct: 45, date: "2026-12-01" });
    const r = call("credit-score-report", ctxA, {});
    assert.match(r.result.source, /reported by you/i);
    for (const a of r.result.advice) assert.doesNotMatch(a, /pay down|pause new/i);
  });
});

describe("accounts: no invented mask, no fake sync", () => {
  it("mask is null unless the user typed last digits; status is manual", () => {
    const a = call("accounts-link", ctxA, { institution: "TEST Bank", name: "Everyday", kind: "checking", balance: 100 }).result.account;
    assert.equal(a.mask, null);
    assert.equal(a.status, "manual");
    const b = call("accounts-sync-link", ctxA, { institution: "TEST Bank", name: "Import acct", kind: "checking", balance: 0 }).result.account;
    assert.equal(b.provider, "manual-import");
    assert.equal(b.lastSyncedAt, null);
  });
  it("accounts totals reconcile Assets − Debts = Net worth", () => {
    call("accounts-link", ctxA, { institution: "T", name: "Checking", kind: "checking", balance: 1250.5 });
    call("accounts-link", ctxA, { institution: "T", name: "Card", kind: "credit", balance: -250 });
    const r = call("accounts-list", ctxA, {}).result;
    assert.equal(r.totalAssets - r.totalLiabilities, r.netWorth);
    assert.equal(r.count, 2);
  });
});

describe("goals: on-track only from recorded contributions", () => {
  it("contributions are recorded with dates; plan alone is not on-track", () => {
    const g = call("goals-create", ctxA, { name: "TEST Trip", target: 1200, monthlyContribution: 100 }).result.goal;
    let listed = call("goals-list", ctxA, {}).result.goals[0];
    assert.equal(listed.contributionCount, 0);
    assert.equal(listed.onTrack, null);
    call("goals-contribute", ctxA, { id: g.id, amount: 100 });
    listed = call("goals-list", ctxA, {}).result.goals[0];
    assert.equal(listed.contributionCount, 1);
    assert.ok(listed.lastContributionAt);
    assert.equal(listed.saved, 100);
  });
});

describe("input validation is not silent clamping", () => {
  it("bill amount, goal target, holding price, transaction date", () => {
    assert.equal(call("bills-add", ctxA, { name: "X", amount: 0 }).ok, false);
    assert.equal(call("goals-create", ctxA, { name: "X", target: 0 }).ok, false);
    assert.equal(call("holdings-add", ctxA, { symbol: "TESTZ", shares: 1, price: 0 }).ok, false);
    assert.equal(call("transactions-ingest", ctxA, { description: "X", amount: -1, date: "2026-13-40" }).ok, false);
  });
});
