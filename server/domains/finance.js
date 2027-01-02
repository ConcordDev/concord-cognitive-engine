// server/domains/finance.js
// Domain actions for the finance lens.
//
// Two layers:
//   1) Analytical (portfolioAnalysis, budgetTracker, compoundInterest,
//      debtPayoff) — pre-existing, deterministic, operate on artifact.data.
//   2) Personal-finance OS (net worth snapshots, envelope budgets,
//      investment checkup, tax estimate, retirement Monte Carlo,
//      subscription detector, AI categorisation + weekly commentary) —
//      added in the parity sprint.
//
// All write-side state lives under STATE.financeLens.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { getFrankfurterLatest } from "../lib/market-feed-sources.js";
import {
  plaidConfig, createPlaidClient, encryptFinanceSecret, decryptFinanceSecret,
  mapPlaidAccount, mapPlaidTransaction, PlaidError,
} from "../lib/finance-plaid.js";
import { runPython } from "../lib/python-sandbox.js";
import { pythonExecEnabled } from "./code.js";

import { needNums, notComputed } from "../lib/lens-inputs.js";
import * as desk from "../lib/finance-desk.js";
import { ownFile, fileCard, tell } from "../lib/market-hall.js";
import { retrieveArtifact } from "../lib/artifact-store.js";
import { resolveUserByHandle } from "../lib/user-identity.js";

const ACCOUNT_KINDS = ["checking", "savings", "credit", "investment", "loan", "mortgage", "crypto", "property"];
const CATEGORIES = ["Groceries", "Dining", "Bills", "Transportation", "Gas", "Shopping", "Entertainment", "Subscriptions", "Health", "Travel", "Home", "Income", "Transfer", "Investments", "Other"];
const finRound = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100 || 0;

function finIsoDate(value) {
  if (value == null || value === "") return null;
  const s = String(value).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return s;
}

function finEps(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function finPayDates(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const day = finIsoDate(item);
    if (day && !out.includes(day)) out.push(day);
    if (out.length >= 24) break;
  }
  return out;
}

/** Seeded unit interval. Same seed replays the same retirement paths. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
import { assertPayable } from "../lib/money-guards.js";
import { finiteOrNull, boundedNum, moneyOrNull, badNumber, MAX_MONEY } from "../lib/finite-input.js";
import { bindWave1 } from "../lib/lens-input-schemas-wave1.js";

export default function registerFinanceActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction = bindWave1(registerLensAction);
  // ─── Pre-existing analytical macros ─────────────────────────────────

  registerLensAction("finance", "portfolioAnalysis", (ctx, artifact, _params) => {
    const holdings = artifact.data?.holdings || [];
    if (holdings.length === 0) return { ok: true, result: { message: "Add portfolio holdings to analyze." } };
    const totalValue = holdings.reduce((s, h) => s + (parseFloat(h.value || h.marketValue) || 0), 0);
    const analyzed = holdings.map(h => { const val = parseFloat(h.value || h.marketValue) || 0; return { symbol: h.symbol || h.name, shares: parseFloat(h.shares) || 0, value: val, allocation: totalValue > 0 ? Math.round((val / totalValue) * 10000) / 100 : 0, gainLoss: parseFloat(h.gainLoss) || 0, type: h.type || "equity" }; });
    const byType = {};
    for (const h of analyzed) { byType[h.type] = (byType[h.type] || 0) + h.allocation; }
    const totalGainLoss = analyzed.reduce((s, h) => s + h.gainLoss, 0);
    return { ok: true, result: { holdings: analyzed, totalValue: Math.round(totalValue * 100) / 100, totalGainLoss: Math.round(totalGainLoss * 100) / 100, returnPercent: totalValue > 0 ? Math.round((totalGainLoss / (totalValue - totalGainLoss)) * 10000) / 100 : 0, allocationByType: byType, diversificationScore: Object.keys(byType).length >= 4 ? "well-diversified" : Object.keys(byType).length >= 2 ? "moderate" : "concentrated" } };
  });

  registerLensAction("finance", "budgetTracker", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    // Same rule as monthly-income-set (owner, Oct 28): a negative or
    // non-finite income is a validation error, never silently clamped.
    const income = moneyOrNull(data.monthlyIncome, 0);
    if (income === null) return badNumber("monthlyIncome", "must be a finite amount >= 0");
    const categories = data.categories || [];
    const spent = categories.reduce((s, c) => s + (parseFloat(c.spent) || 0), 0);
    const budgeted = categories.reduce((s, c) => s + (parseFloat(c.budget) || 0), 0);
    const tracked = categories.map(c => { const b = parseFloat(c.budget) || 0; const s = parseFloat(c.spent) || 0; return { category: c.name, budget: b, spent: s, remaining: Math.round((b - s) * 100) / 100, percentUsed: b > 0 ? Math.round((s / b) * 100) : 0, status: s > b ? "over-budget" : s > b * 0.9 ? "near-limit" : "on-track" }; });
    return { ok: true, result: { monthlyIncome: income, totalBudgeted: budgeted, totalSpent: Math.round(spent * 100) / 100, remaining: Math.round((income - spent) * 100) / 100, savingsRate: income > 0 ? Math.round(((income - spent) / income) * 100) : 0, categories: tracked, overBudget: tracked.filter(c => c.status === "over-budget").map(c => c.category) } };
  });

  registerLensAction("finance", "compoundInterest", (ctx, artifact, _params) => {
    const _req = needNums(artifact?.data, ["principal>=0", "annualRate", "years>0"]);
    if (_req.missing.length) return notComputed(_req.missing, "Compound interest needs principal, an annual rate (decimal, e.g. 0.05) and years — no return rate is assumed.", { formula: "B_m = B_{m-1}·(1 + r/12) + PMT, monthly compounding" });
    const principal = _req.values.principal;
    const rate = _req.values.annualRate;
    const years = Math.trunc(_req.values.years);
    const monthly = parseFloat(artifact.data?.monthlyContribution) || 0;
    const periods = years * 12;
    const monthlyRate = rate / 12;
    let balance = principal;
    const timeline = [];
    for (let y = 1; y <= years; y++) {
      for (let m = 0; m < 12; m++) { balance = balance * (1 + monthlyRate) + monthly; }
      timeline.push({ year: y, balance: Math.round(balance * 100) / 100 });
    }
    const totalContributed = principal + monthly * periods;
    const totalInterest = balance - totalContributed;
    return { ok: true, result: { principal, monthlyContribution: monthly, annualRate: `${(rate * 100).toFixed(1)}%`, years, finalBalance: Math.round(balance * 100) / 100, totalContributed: Math.round(totalContributed * 100) / 100, totalInterest: Math.round(totalInterest * 100) / 100, interestPercent: Math.round((totalInterest / balance) * 100), timeline } };
  });

  registerLensAction("finance", "debtPayoff", (ctx, artifact, _params) => {
    const debts = artifact.data?.debts || [];
    if (debts.length === 0) return { ok: true, result: { message: "Add debts with balance, rate, and minimum payment." } };
    const analyzed = debts.map(d => {
      const r = needNums(d, ["balance>=0", "rate>=0", "minimumPayment>0"]);
      if (r.missing.length) return { name: d?.name, status: "NOT_COMPUTED", missingInputs: r.missing, rate: null };
      const { balance, rate, minimumPayment } = r.values, monthly = rate / 12;
      const row = { name: d.name, balance, rate: `${(rate * 100).toFixed(1)}%`, minimumPayment };
      // A payment that does not cover the interest never clears the debt.
      if (balance > 0 && minimumPayment <= balance * monthly) return { ...row, status: "NEVER_CLEARS", monthsToPayoff: null, totalInterest: null, interestPerMonth: finRound(balance * monthly) };
      const monthsToPayoff = balance === 0 ? 0 : monthly === 0 ? Math.ceil(balance / minimumPayment) : Math.ceil(Math.log(1 / (1 - balance * monthly / minimumPayment)) / Math.log(1 + monthly));
      // Walk the schedule so the last, smaller payment is counted as what it is.
      let owed = balance, interest = 0;
      for (let m = 0; m < monthsToPayoff && owed > 0; m++) { const due = owed * monthly; interest += due; owed = Math.max(0, owed + due - minimumPayment); }
      return { ...row, monthsToPayoff, totalInterest: monthly === 0 ? 0 : finRound(interest) };
    }).sort((a, b) => (parseFloat(b.rate) || -1) - (parseFloat(a.rate) || -1));
    const computed = analyzed.filter(d => d.status !== "NOT_COMPUTED"), cleared = computed.filter(d => d.status !== "NEVER_CLEARS");
    const notComputedCount = analyzed.length - computed.length, all = !notComputedCount && cleared.length === computed.length;
    return { ok: true, result: { debts: analyzed, notComputed: notComputedCount, totalDebt: notComputedCount ? null : finRound(computed.reduce((s, d) => s + d.balance, 0)), totalInterest: all ? finRound(cleared.reduce((s, d) => s + d.totalInterest, 0)) : null, strategy: "Avalanche method — pay highest rate first", firstTarget: computed[0]?.name, monthsToDebtFree: all && computed.length ? Math.max(...cleared.map(d => d.monthsToPayoff)) : null } };
  });

  // ─── Parity-sprint: personal-finance OS ─────────────────────────────

  function getFinState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.financeLens) {
      STATE.financeLens = {
        envelopes: new Map(),       // userId → envelope[]
        snapshots: new Map(),       // userId → snapshot[]
        subscriptions: new Map(),   // userId → subscription[]
        monthlyIncome: new Map(),   // userId → number
        holdings: new Map(),        // userId → holding[]
      };
    }
    return STATE.financeLens;
  }

  function saveStateIfAvailable() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  /**
   * monthly-income-set / -get — Per-user monthly income, persisted.
   */
  registerLensAction("finance", "monthly-income-set", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    // Saying only the pay day leaves the amount as it was.
    const value = moneyOrNull(params.monthlyIncome, state.monthlyIncome.get(userId) || 0);
    if (value === null) return badNumber("monthlyIncome", "must be a finite amount >= 0");
    if (params.monthlyIncome === undefined && params.payDay === undefined) return { ok: false, error: "Type what comes in each month." };
    let payDay;
    if (params.payDay !== undefined) {
      payDay = params.payDay === null || params.payDay === "" ? null : Number(params.payDay);
      if (payDay !== null && !(Number.isInteger(payDay) && payDay >= 1 && payDay <= 31)) return { ok: false, error: "The pay day is a day of the month, 1 to 31." };
    }
    state.monthlyIncome.set(userId, value);
    if (payDay !== undefined) setPrefs(state, userId, { payDay });
    saveStateIfAvailable();
    return { ok: true, result: { monthlyIncome: value, payDay: prefsOf(state, userId).payDay ?? null } };
  });

  /**
   * envelopes-list / -create / -delete — YNAB-style envelope budgets.
   */
  registerLensAction("finance", "envelopes-list", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(params.month || "")) ? params.month : desk.todayOf(params).slice(0, 7);
    // An envelope fills only from recorded transactions. A typed plan moves nothing.
    return { ok: true, result: { ...envelopeView(state, userId, month), spentByDay: desk.spentByDay(peek(state, "ledger", userId), month, desk.todayOf(params)), monthlyIncome: state.monthlyIncome.get(userId) || 0, payDay: prefsOf(state, userId).payDay ?? null } };
  });

  registerLensAction("finance", "envelopes-create", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const category = String(params.category || "").trim().slice(0, 60);
    const monthlyTarget = moneyOrNull(params.monthlyTarget, 0);
    if (!category) return { ok: false, error: "category required" };
    if (monthlyTarget === null) return badNumber("monthlyTarget", "must be a finite amount >= 0");
    const list = ensureBucket(state, "envelopes", userId);
    // Two envelopes on one category would each count the same receipts.
    if (list.some((e) => e.category.toLowerCase() === category.toLowerCase())) return { ok: false, error: `You already have a ${category} envelope.` };
    const env = {
      id: uid("env"), category, monthlyTarget,
      rolloverEnabled: params.rolloverEnabled !== false,
      startMonth: desk.todayOf(params).slice(0, 7),
      createdAt: new Date().toISOString(),
    };
    list.push(env);
    saveStateIfAvailable();
    return { ok: true, result: { envelope: env } };
  });

  // A new plan counts from the month it is changed. Finished months keep the plan they had.
  registerLensAction("finance", "envelopes-update", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const list = peek(state, "envelopes", userId);
    const env = list.find((e) => e.id === String(params.id || ""));
    if (!env) return { ok: false, error: "envelope not found" };
    const target = params.monthlyTarget === undefined ? undefined : moneyOrNull(params.monthlyTarget, null);
    if (target === null) return badNumber("monthlyTarget", "must be a finite amount >= 0");
    const category = params.category === undefined ? env.category : String(params.category).trim().slice(0, 60);
    if (!category) return { ok: false, error: "category required" };
    if (list.some((e) => e !== env && e.category.toLowerCase() === category.toLowerCase())) return { ok: false, error: `You already have a ${category} envelope.` };
    const month = desk.todayOf(params).slice(0, 7);
    if (target !== undefined && target !== env.monthlyTarget) {
      const first = String(env.startMonth || env.createdAt || month).slice(0, 7);
      const plans = env.plans?.length ? env.plans : [{ from: first, amount: env.monthlyTarget }];
      env.plans = [...plans.filter((p) => p.from !== month), { from: month, amount: target }].sort((a, b) => a.from.localeCompare(b.from));
      env.monthlyTarget = target;
    }
    let moved = 0;
    if (category !== env.category) {
      // Receipts follow the envelope to its new name, or it would look empty.
      for (const t of peek(state, "ledger", userId)) if (String(t.category || "").toLowerCase() === env.category.toLowerCase()) { t.category = category; moved++; }
      for (const r of peek(state, "rules", userId)) if (r.category.toLowerCase() === env.category.toLowerCase()) r.category = category;
      env.category = category;
    }
    if (params.rolloverEnabled !== undefined) env.rolloverEnabled = params.rolloverEnabled === true;
    env.updatedAt = new Date().toISOString();
    saveStateIfAvailable();
    return { ok: true, result: { envelope: env, transactionsMoved: moved } };
  });

  registerLensAction("finance", "envelopes-delete", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const list = peek(state, "envelopes", userId);
    const idx = list.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "envelope not found" };
    list.splice(idx, 1);
    const rules = peek(state, "rolloverRules", userId), at = rules.findIndex((r) => r.envelopeId === id);
    if (at >= 0) rules.splice(at, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  /**
   * net-worth-snapshot — Capture a point-in-time snapshot.
   */
  registerLensAction("finance", "net-worth-snapshot", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    // FIX-finance-005: refuse junk in words instead of silently clamping it
    // to 0 — a negative field used to be recorded as 0 with no message, and
    // an all-empty submit recorded a $0 snapshot.
    const NW_FIELDS = [["cash", "Cash"], ["investments", "Investments"], ["realEstate", "Real estate"], ["crypto", "Crypto"], ["liabilities", "Liabilities"]];
    const nwValues = {};
    for (const [key, label] of NW_FIELDS) {
      const raw = params[key];
      if (raw === undefined || raw === null || raw === "") { nwValues[key] = 0; continue; }
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) return { ok: false, error: `${label} can't be negative.` };
      nwValues[key] = n;
    }
    const { cash, investments, realEstate, crypto, liabilities } = nwValues;
    if (cash + investments + realEstate + crypto + liabilities === 0) {
      return { ok: false, error: "Enter at least one value to record a snapshot." };
    }
    const total = cash + investments + realEstate + crypto - liabilities;
    if (!state.snapshots.has(userId)) state.snapshots.set(userId, []);
    // A bare YYYY-MM-DD is the client's local calendar day. Do not run it
    // through Date (UTC midnight shifts the day). PR #1123's shared
    // local-day helper is the client source once that PR merges; until
    // then the finance client sends localCalendarDay(). Omitted date
    // stays the UTC day, matching the previous server fallback.
    const rawDay = params.date ?? params.today;
    const date = (typeof rawDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawDay.trim()))
      ? rawDay.trim()
      : new Date().toISOString().slice(0, 10);
    const snap = {
      date,
      cash, investments, realEstate, crypto, liabilities, total,
    };
    state.snapshots.get(userId).push(snap);
    // Keep only latest per date
    const byDate = new Map();
    for (const s of state.snapshots.get(userId)) byDate.set(s.date, s);
    state.snapshots.set(userId, [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)));
    saveStateIfAvailable();
    return { ok: true, result: { snapshot: snap } };
  });

  /**
   * net-worth-history — User's real net-worth snapshot trajectory.
   * Returns empty array if the user hasn't logged any snapshots yet
   * (per "everything must be real" directive — no synthetic seeding).
   */
  registerLensAction("finance", "net-worth-history", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const all = state.snapshots.get(userId) || [];
    const range = String(params.range || "1Y");
    const filtered = filterByRange(all, range);
    return {
      ok: true,
      result: {
        snapshots: filtered, range, total: all.length,
        notes: all.length === 0 ? "Nothing yet. Add an account and the line starts today." : undefined,
      },
    };
  });

  /**
   * net-worth-snapshot-delete — drop the caller's snapshot for one date.
   * One row per date. Unknown date is an error, not a silent success.
   */
  registerLensAction("finance", "net-worth-snapshot-delete", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const date = String(params.date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "date required" };
    const list = state.snapshots.get(userId) || [];
    const next = list.filter((s) => s.date !== date);
    if (next.length === list.length) return { ok: false, error: "snapshot not found" };
    state.snapshots.set(userId, next);
    saveStateIfAvailable();
    return { ok: true, result: { date, deleted: true, remaining: next.length } };
  });

  /**
   * investment-checkup — Empower-style allocation drift + concentration +
   * fee benchmarking + Health Score. Returns error if user has no holdings
   * (per "everything must be real" directive — no SAMPLE_PORTFOLIO).
   */
  registerLensAction("finance", "investment-checkup", (ctx, _artifact, _params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = state.holdings.get(userId);
    if (!holdings || holdings.length === 0) {
      return {
        ok: false,
        error: "No holdings yet. Add positions first.",
      };
    }
    const totalValue = holdings.reduce((s, h) => s + h.value, 0);

    // Aggregate by asset class
    const byClass = {};
    for (const h of holdings) {
      byClass[h.assetClass] = (byClass[h.assetClass] || 0) + h.value;
    }
    // Example target is a compiled assumption, labelled as such; every
    // recorded class appears so current allocation sums to 100.
    const TARGET = { equity_us: 50, equity_intl: 20, bonds: 20, reits: 5, cash: 5 };
    const classes = [...new Set([...Object.keys(TARGET), ...Object.keys(byClass)])];
    const allocation = classes.map(k => {
      const current = totalValue > 0 ? (byClass[k] || 0) / totalValue * 100 : 0;
      const target = TARGET[k] ?? null;
      const drift = target == null ? null : current - target;
      const rebalanceAction = drift == null ? "no example target"
        : drift > 2 ? "above example target" : drift < -2 ? "below example target" : "near example target";
      const rebalanceAmount = drift == null ? null : Math.round((drift / 100) * totalValue);
      return { assetClass: k, current: Math.round(current * 10) / 10, target, drift: drift == null ? null : Math.round(drift * 10) / 10, rebalanceAction, rebalanceAmount };
    });

    const worstDrift = Math.max(0, ...allocation.filter(a => a.drift != null).map(a => Math.abs(a.drift)));

    const sorted = [...holdings].sort((a, b) => b.value - a.value);
    const topHoldingPct = totalValue > 0 ? (sorted[0]?.value || 0) / totalValue * 100 : 0;
    const topThreePct = totalValue > 0 ? sorted.slice(0, 3).reduce((s, h) => s + h.value, 0) / totalValue * 100 : 0;
    // Sector max — assume each holding has a sector field
    const bySector = {};
    for (const h of holdings) { bySector[h.sector || "Other"] = (bySector[h.sector || "Other"] || 0) + h.value; }
    const sectorMax = totalValue > 0 ? Math.max(0, ...Object.entries(bySector).filter(([k]) => k !== "Other").map(([, v]) => v)) / totalValue * 100 : 0; // no sector typed is not a sector

    const FEE_BENCH = { large_blend: 0.0003, total_market: 0.0003, total_intl: 0.0008, total_bond: 0.0005, reit: 0.0007, money_market: 0.0010 };
    const fees = holdings
      .filter(h => h.expenseRatio != null)
      .map(h => {
        const benchmark = FEE_BENCH[h.feeCategory] || 0.0005;
        return {
          symbol: h.symbol, expenseRatio: h.expenseRatio,
          category: h.feeCategory || "unknown",
          benchmark, delta: h.expenseRatio - benchmark,
        };
      });
    const totalAnnualFeeUsd = fees.reduce((s, f) => {
      const h = holdings.find(x => x.symbol === f.symbol);
      return s + (h?.value || 0) * f.expenseRatio;
    }, 0);

    // Factual observations only — no buy/sell/rebalance advice.
    const recommendations = [];
    if (worstDrift > 5) recommendations.push(`The largest gap from the example mix is ${worstDrift.toFixed(1)} percentage points.`);
    if (topHoldingPct > 30) recommendations.push(`One holding is ${topHoldingPct.toFixed(0)}% of everything you recorded.`);
    if (sectorMax > 35) recommendations.push(`One sector is ${sectorMax.toFixed(0)}% of everything you recorded.`);
    fees.filter(f => f.delta > 0.005).forEach(f => recommendations.push(`${f.symbol} recorded expense ratio (${(f.expenseRatio * 100).toFixed(2)}%) is ${((f.delta) * 100).toFixed(2)}% above the compiled ${f.category} benchmark assumption.`));

    let score = 100;
    score -= Math.min(40, worstDrift * 3);
    score -= Math.max(0, (topHoldingPct - 20) * 1.5);
    score -= Math.min(20, totalAnnualFeeUsd / 100);
    score = Math.max(0, Math.min(100, Math.round(score)));

    return {
      ok: true,
      result: {
        allocation,
        drift: { worst: worstDrift, categories: allocation.filter(a => Math.abs(a.drift) > 2).length },
        concentrationRisk: { topHoldingPct, topThreePct, sectorMax },
        fees,
        totalAnnualFeeUsd: Math.round(totalAnnualFeeUsd * 100) / 100,
        recommendations,
        targetBasis: "Example target compiled in this macro (US equity 50 / intl 20 / bonds 20 / REITs 5 / cash 5) — an assumption for comparison, not a recommendation.",
        disclaimer: "Recorded holdings only — not financial advice. No buy, sell or trade happens here.",
        score,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * tax-estimate — IRS 2026 brackets per Tax Foundation + OBBBA updates.
   */
  registerLensAction("finance", "tax-estimate", (_ctx, _artifact, params = {}) => {
  try {
    for (const f of ["wages", "otherIncome", "longTermGains", "shortTermGains", "deductions", "withholding"]) {
      if (moneyOrNull(params[f], 0) === null) return badNumber(f, "must be a finite amount >= 0");
    }
    const wages = moneyOrNull(params.wages, 0), otherIncome = moneyOrNull(params.otherIncome, 0);
    const longTermGains = moneyOrNull(params.longTermGains, 0), shortTermGains = moneyOrNull(params.shortTermGains, 0);
    const itemized = moneyOrNull(params.deductions, 0), withholding = moneyOrNull(params.withholding, 0);
    const T = desk.TAX_2026;
    const filing = T.standard[params.filing] ? params.filing : "single";
    const standard = T.standard[filing], deductionUsed = Math.max(itemized, standard);
    const t = desk.tax2026({ filing, ordinary: wages + otherIncome + shortTermGains, gains: longTermGains, deduction: deductionUsed });
    const gross = wages + otherIncome + longTermGains + shortTermGains;
    const gap = Math.round(withholding - t.total);
    const refund = gap > 0 ? gap : null, owed = gap < 0 ? -gap : null;
    const usd = (n) => `$${n.toLocaleString("en-US")}`;
    const status = { single: "Single", married_jointly: "Married, filing together", married_separately: "Married, filing separately", head_of_household: "Head of household" }[filing];
    return {
      ok: true,
      result: {
        taxYear: T.year, source: T.source, filing,
        taxableIncome: Math.round(t.taxable), taxableGains: Math.round(t.taxedGains),
        ordinaryTax: t.ordinaryTax, totalTax: t.total,
        effectiveRate: gross > 0 ? Math.round((t.total / gross) * 1000) / 1000 : 0,
        marginalRate: t.marginal, brackets: t.brackets, refund, owed,
        withholdingRecommendation: refund != null ? `Recorded withholding exceeds this estimated tax by ${usd(refund)}.`
          : owed != null ? `This estimated tax exceeds recorded withholding by ${usd(owed)}.`
          : "Recorded withholding equals this estimated tax.",
        deductionUsed, standardDeduction: standard, itemizedUsed: itemized > standard,
        ltcgRate: t.gainsRate, ltcgTax: t.gainsTax, gainsAt: t.gainsAt,
        estimate: true,
        assumptions: [
          `US federal income tax for ${T.year} (${T.source})`,
          `Filing status: ${status}`,
          itemized > standard ? `Your own deductions of ${usd(itemized)}, because they are more than the standard ${usd(standard)}`
            : `The standard deduction of ${usd(standard)}${itemized > 0 ? `, because it is more than the ${usd(itemized)} you entered` : ""}`,
          "Long-term gains sit on top of other income and are taxed at 0%, 15% or 20%",
          "Not included: state tax, Social Security and Medicare, self-employment tax, credits, and the 3.8% tax on investment income",
        ],
        disclaimer: "Estimate from your inputs — not tax or financial advice.",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * retirement-monte-carlo — Geometric-Brownian-motion paths.
   * params: { currentAge, retireAge, currentSavings, annualContribution,
   *           expectedReturn, volatility, annualSpendInRetirement, paths }
   */
  registerLensAction("finance", "retirement-monte-carlo", (_ctx, _artifact, params = {}) => {
  try {
    const _req = needNums(params, ["currentAge>0", "retireAge>0", "expectedReturn", "volatility", "annualSpendInRetirement"]);
    if (_req.missing.length) return notComputed(_req.missing, "Retirement simulation needs ages, expected annual return, volatility and retirement spending — none are assumed (previously 35/67/7%/15%/$60k).");
    const currentAge = Math.max(18, Math.min(90, Number(params.currentAge)));
    const retireAge = Math.max(currentAge + 1, Math.min(100, Number(params.retireAge)));
    const currentSavings = Math.max(0, Number(params.currentSavings) || 0);
    const annualContribution = Math.max(0, Number(params.annualContribution) || 0);
    const mu = Math.max(-0.5, Math.min(0.5, Number(params.expectedReturn)));
    const sigma = Math.max(0, Math.min(0.6, Number(params.volatility)));
    const annualSpend = Math.max(0, Number(params.annualSpendInRetirement));
    const paths = Math.max(100, Math.min(5000, Number(params.paths) || 1000));
    const seedRaw = Number(params.seed);
    const seed = Number.isInteger(seedRaw) ? (seedRaw >>> 0) : 1;
    const rand = mulberry32(seed);
    const livesTo = 95;
    const years = livesTo - currentAge;

    const trajectories = [];
    let successes = 0;
    const finals = [];
    const shortfallYears = [];

    for (let p = 0; p < paths; p++) {
      const path = [];
      let bal = currentSavings;
      let shortfallYear = null;
      for (let y = 0; y < years; y++) {
        // Sample annual return: N(mu, sigma²) via Box-Muller
        const u1 = rand() || 1e-12;
        const u2 = rand();
        const z = Math.sqrt(-2 * Math.log(u1 || 0.0001)) * Math.cos(2 * Math.PI * u2);
        const r = mu + sigma * z;
        const age = currentAge + y;
        if (age < retireAge) {
          bal = bal * (1 + r) + annualContribution;
        } else {
          bal = bal * (1 + r) - annualSpend;
          if (bal < 0) {
            bal = 0;
            if (shortfallYear == null) shortfallYear = age;
          }
        }
        path.push(Math.max(0, bal));
      }
      trajectories.push(path);
      finals.push(path[path.length - 1] || 0);
      if (shortfallYear == null) successes++;
      else shortfallYears.push(shortfallYear);
    }

    const successProbability = successes / paths;
    finals.sort((a, b) => a - b);
    const pct = (p) => finals[Math.floor(p * finals.length)];

    // Sample 100 paths for the fan chart so the response stays small
    const sampledPaths = trajectories.filter((_, i) => i % Math.ceil(paths / 100) === 0);

    return {
      ok: true,
      result: {
        successProbability,
        medianFinalBalance: pct(0.5),
        p10Final: pct(0.10), p25Final: pct(0.25), p75Final: pct(0.75), p90Final: pct(0.90),
        shortfallYear: shortfallYears.length > 0 ? Math.round(shortfallYears.sort((a, b) => a - b)[Math.floor(shortfallYears.length / 2)]) : null,
        trajectories: sampledPaths.map(p => p.map(v => Math.round(v))),
        years,
        paths,
        seed,
        estimate: true,
        assumptions: { currentAge, retireAge, currentSavings, annualContribution, expectedReturn: mu, volatility: sigma, annualSpendInRetirement: annualSpend, livesTo, paths, seed },
        disclaimer: "Estimate from your inputs and the return/volatility you stated — not financial advice, and no outcome is guaranteed.",
        method: "seeded_geometric_brownian",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * cashflow-projection-python — a real pandas/numpy-powered month-by-month
   * savings trajectory, distinct from the two macros above: `compoundInterest`
   * is a single flat-rate path with no support for irregular cash flows, and
   * `retirement-monte-carlo` is a stochastic (random-return) simulation. This
   * one is DETERMINISTIC — a fixed monthly contribution plus arbitrary
   * one-time events (a bonus, a large expense) at specific months, compounded
   * at a fixed monthly rate — which is exactly the "map out my exact savings
   * trajectory" shape from the pandas/numpy capability this macro exists to
   * exercise (real DataFrame, real cumulative-sum vectorization), not a
   * duplicate of the existing JS calculators.
   *
   * Honest by construction: numpy/pandas are vendored offline (never
   * CDN-fetched — see lib/pyodide-packages.js's header) via
   * `npm run fetch-pyodide-packages`. If they haven't been vendored on this
   * deployment, this macro returns a real, legible failure naming exactly
   * what's missing — it NEVER falls back to a JS approximation and passes
   * it off as the pandas-computed result.
   *
   * params: { startingBalance, months, monthlyContribution, annualReturnRate,
   *           oneTimeEvents: [{ month, amount, label? }] }
   */
  registerLensAction("finance", "cashflow-projection-python", async (_ctx, _artifact, params = {}) => {
    if (!pythonExecEnabled()) {
      return { ok: false, error: "python_exec_disabled", message: "Live Python execution is disabled in this environment. Enable with CONCORD_PYTHON_EXEC_ENABLED=1." };
    }
    const _req = needNums(params, ["months>0", "annualReturnRate"]);
    if (_req.missing.length) return notComputed(_req.missing, "Cash-flow projection needs a horizon in months and an annual return rate — none are assumed.");
    const startingBalance = Number(params.startingBalance) || 0;
    const months = Math.max(1, Math.min(600, Math.round(Number(params.months) || 120)));
    const monthlyContribution = Number(params.monthlyContribution) || 0;
    const annualReturnRate = Math.max(-0.5, Math.min(0.5, Number(params.annualReturnRate) || 0.07));
    const oneTimeEvents = Array.isArray(params.oneTimeEvents) ? params.oneTimeEvents : [];
    // month -> summed amount, JS-side validated/coerced (never raw strings
    // interpolated into the Python source below).
    const oneTimeByMonth = {};
    for (const ev of oneTimeEvents) {
      const m = Math.round(Number(ev?.month));
      const amt = Number(ev?.amount);
      if (!Number.isFinite(m) || m < 1 || m > months || !Number.isFinite(amt)) continue;
      oneTimeByMonth[m] = (oneTimeByMonth[m] || 0) + amt;
    }

    // Every interpolated value above is a JS number (or a plain {int: number}
    // map of them) coerced via Number()/Math.round() — JSON.stringify on
    // these types is always safe Python-literal syntax (dict/list/number),
    // never a code-injection path for arbitrary user-supplied strings.
    const code = [
      "import pandas as pd, numpy as np, json",
      `starting_balance = ${JSON.stringify(startingBalance)}`,
      `months = ${JSON.stringify(months)}`,
      `monthly_contribution = ${JSON.stringify(monthlyContribution)}`,
      `monthly_rate = ${JSON.stringify(annualReturnRate)} / 12.0`,
      `one_time_by_month = ${JSON.stringify(oneTimeByMonth)}`,
      "df = pd.DataFrame({'month': np.arange(1, months + 1)})",
      "df['one_time'] = df['month'].astype(str).map(one_time_by_month).fillna(0.0)",
      "df['net_flow'] = monthly_contribution + df['one_time']",
      "balances = []",
      "bal = starting_balance",
      "for flow in df['net_flow']:",
      "    bal = bal * (1 + monthly_rate) + float(flow)",
      "    balances.append(bal)",
      "df['balance'] = balances",
      "df['total_contributed'] = starting_balance + df['net_flow'].cumsum()",
      "df['total_growth'] = df['balance'] - df['total_contributed']",
      "summary = {",
      "    'finalBalance': round(float(df['balance'].iloc[-1]), 2),",
      "    'totalContributed': round(float(df['total_contributed'].iloc[-1]), 2),",
      "    'totalGrowth': round(float(df['total_growth'].iloc[-1]), 2),",
      "}",
      "timeline = [{'month': int(r['month']), 'balance': round(float(r['balance']), 2)} for _, r in df.iterrows()]",
      "json.dumps({'summary': summary, 'timeline': timeline})",
    ].join("\n");

    const r = await runPython(code, { packages: ["pandas", "numpy"] });
    if (!r.ok) {
      if (r.error === "python_package_not_vendored") {
        return { ok: false, error: r.error, message: `Package(s) not vendored: ${(r.missing || []).join(", ")}. An operator must run \`npm run fetch-pyodide-packages\` first.`, missing: r.missing };
      }
      return { ok: false, error: r.error || "python_exec_failed", message: r.stderr || "cashflow projection failed" };
    }
    let parsed;
    try {
      parsed = JSON.parse(r.result);
    } catch (e) {
      return { ok: false, error: "unparseable_result", message: String(e?.message || e), raw: r.result };
    }
    return { ok: true, result: { ...parsed.summary, timeline: parsed.timeline, months, monthlyContribution, annualReturnRate } };
  });

  /**
   * subscriptions-detect — Detect recurring charges from the user's real
   * transaction ledger. Groups same-merchant debits, looks for ≥2 charges
   * at a regular cadence, and surfaces them as candidate subscriptions.
   * No synthetic seed — empty ledger returns an empty list.
   */
  registerLensAction("finance", "subscriptions-detect", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const subscriptions = subscriptionView(state, userId, desk.todayOf(params));
    const live = subscriptions.filter((s) => s.status !== "cancelled" && !s.lapsed && !s.billId);
    return { ok: true, result: { subscriptions, monthlyTotal: finRound(live.reduce((s, x) => s + x.monthlyAmount, 0)), yearlyTotal: finRound(live.reduce((s, x) => s + x.monthlyAmount * 12, 0)), liveCount: live.length } };
  });

  // What the person decided about a repeating charge: keep it, look at it, or "I cancelled it".
  registerLensAction("finance", "subscriptions-mark", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return markSubscription(state, userId, params);
  });

  registerLensAction("finance", "subscriptions-cancel", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return markSubscription(state, userId, { ...params, status: "cancelled" });
  });

  /**
   * categorize-transaction — Utility-brain auto-categorisation (Copilot
   * Money parity; targets ~90% first-pass accuracy on US merchant names).
   */
  registerLensAction("finance", "categorize-transaction", async (ctx, _artifact, params = {}) => {
    const description = String(params.description || "").trim();
    const amount = Number(params.amount) || 0;
    if (!description) return { ok: false, error: "description required" };
    if (!ctx?.llm?.chat) {
      const fallback = ruleBasedCategorize(description);
      return { ok: true, result: { category: fallback, confidence: null, confidenceSource: null, source: "rules", suggestionOnly: true } };
    }
    const sys = `Categorise this personal-finance transaction. Output ONLY JSON: {"category":"...","confidence":0.0-1.0}
Categories: Groceries, Dining, Transportation, Gas, Shopping, Entertainment, Subscriptions, Bills, Travel, Health, Income, Transfer, Investments, Other`;
    try {
      const out = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `Description: ${description}\nAmount: $${amount.toFixed(2)}` },
        ],
        temperature: 0.1, maxTokens: 64, slot: "utility",
      });
      const text = String(out?.text || out?.content || "").trim();
      const parsed = extractJsonFin(text);
      if (parsed?.category) {
        return { ok: true, result: { category: parsed.category, confidence: Number.isFinite(Number(parsed.confidence)) ? Math.min(1, Math.max(0, Number(parsed.confidence))) : null, confidenceSource: "model-reported", source: "utility-brain", suggestionOnly: true } };
      }
    } catch (_e) { /* fall through */ }
    return { ok: true, result: { category: ruleBasedCategorize(description), confidence: null, confidenceSource: null, source: "rules", suggestionOnly: true } };
  });

  /**
   * weekly-summary (legacy name weekly-commentary) — deterministic summary
   * computed ONLY from the recorded ledger. Caller-supplied totals are
   * ignored; no LLM narrative, so no number can be invented and no advice
   * is given. Window: 7 days ending params.endDate or today (UTC).
   */
  registerLensAction("finance", "weekly-commentary", async (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const endDate = finIsoDate(params.endDate) || desk.todayOf(params);
    const startDate = desk.addDays(endDate, -6);
    const rows = peek(state, "ledger", userId).filter(t => String(t.date) >= startDate && String(t.date) <= endDate);
    const { income: totalIncome, spend: totalSpent, byCategory } = desk.flows(rows);
    const topCategories = byCategory.slice(0, 5);
    const fmt = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const text = rows.length === 0
      ? `No transactions recorded ${startDate} to ${endDate}, so there is nothing to summarise yet.`
      : `From ${rows.length} recorded transaction${rows.length === 1 ? "" : "s"}, ${startDate} to ${endDate}: ${fmt(totalSpent)} spent and ${fmt(totalIncome)} recorded in.`
        + (topCategories.length ? ` Largest spending categories: ${topCategories.map(c => `${c.category} ${fmt(c.amount)}`).join(", ")}.` : "")
        + " Figures are from your records only — not financial advice.";
    return { ok: true, result: {
      text, week: params.week || null, startDate, endDate,
      totalSpent, totalIncome, net: finRound(totalIncome - totalSpent),
      transactionCount: rows.length, topCategories,
      basis: "Recorded transactions in the 7-day window only; caller-supplied totals are ignored.",
      source: "recorded-ledger",
    } };
  });

  // ─── Full-app parity sprint: bills, goals, recurring invest,
  // dividends, holdings CRUD, accounts, spending insights, rules,
  // tax-loss harvest, earnings/dividend calendar, AI assistant ──

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function ensureBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }

  // ── Shared by every room ───────────────────────────────────────

  /** A person's list to read. Looking never creates anything. */
  function peek(state, key, userId) { return state[key]?.get?.(userId) || []; }
  const prefsOf = (state, userId) => state.preferences?.get?.(userId) || {};
  function setPrefs(state, userId, next) { if (!state.preferences) state.preferences = new Map(); state.preferences.set(userId, { ...prefsOf(state, userId), ...next }); }
  function callLens(ctx, key, params) {
    const fn = globalThis.__concordLensActions?.get?.(key);
    return typeof fn === "function" ? fn(ctx, { id: null, data: params, meta: {} }, params) : null;
  }
  const nameOf = (ctx) => String(ctx?.actor?.displayName || ctx?.actor?.username || "").split("@")[0].slice(0, 80);
  const runsServer = (ctx) => ["owner", "admin", "sovereign", "founder"].includes(ctx?.actor?.role) || ctx?.actor?.isAdmin === true;

  // A card or loan is money owed, however it was typed. "In credit" is the exception.
  const signed = (kind, n, inCredit) => (desk.isDebtKind(kind) ? (inCredit ? Math.abs(n) : -Math.abs(n)) : n) || 0;
  const accountRows = (state, userId) => peek(state, "accounts", userId).map((a) => (a.provider === "plaid" ? a : { ...a, balance: signed(a.kind, Number(a.balance) || 0, a.inCredit) }));
  const publicAccount = ({ plaidAccountId: _p, plaidItemLocalId: _l, accessTokenEnc: _t, previousBalance: _b, ...rest }) => rest;
  function readAccount(params, prev) {
    const kind = params.kind === undefined ? prev.kind || "checking" : ACCOUNT_KINDS.includes(params.kind) ? params.kind : "checking";
    const name = String(params.name ?? prev.name ?? "").trim().slice(0, 80);
    const institution = String(params.institution ?? prev.institution ?? "").trim().slice(0, 80) || (kind === "property" ? "Owned" : "");
    if (!institution || !name) return { ok: false, error: "institution and name required" };
    const typed = params.balance !== undefined && params.balance !== null && params.balance !== "";
    const raw = boundedNum(typed ? params.balance : prev.balance, { min: -MAX_MONEY, max: MAX_MONEY }, 0);
    if (raw === null) return badNumber("balance", "must be a finite amount");
    const inCredit = params.inCredit === undefined ? prev.inCredit === true : params.inCredit === true;
    const currency = String(params.currency || prev.currency || "USD").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "The currency is three letters, like USD or EUR." };
    // Last digits only if the person typed them. No account number is accepted or stored.
    const mask = params.mask === undefined ? prev.mask ?? null : String(params.mask || "").replace(/\D/g, "").slice(-4) || null;
    return { fields: { institution, name, kind, mask, balance: signed(kind, raw, inCredit), currency, inCredit: desk.isDebtKind(kind) && inCredit ? true : undefined } };
  }
  const worthOf = (state, userId) => desk.worth(accountRows(state, userId), peek(state, "holdings", userId), { holdingsInAccounts: prefsOf(state, userId).holdingsInAccounts });
  /** Keeps today's point on the net worth line in step with the records. A point typed by hand is left alone. */
  function markWorth(state, userId, day) {
    const list = ensureBucket(state, "snapshots", userId), had = list.find((s) => s.date === day);
    if (had && !had.auto) return;
    const rest = list.filter((s) => s !== had);
    if (peek(state, "accounts", userId).length || peek(state, "holdings", userId).length) {
      const w = worthOf(state, userId);
      rest.push({ date: day, cash: w.cash, investments: w.invested, realEstate: finRound(w.assets - w.cash - w.invested), crypto: 0, liabilities: w.debts, total: w.netWorth, auto: true });
    }
    state.snapshots.set(userId, rest.sort((a, b) => a.date.localeCompare(b.date)));
  }

  function envelopeView(state, userId, month) {
    const ledger = peek(state, "ledger", userId), rules = peek(state, "rolloverRules", userId);
    const envelopes = peek(state, "envelopes", userId).map((env) => {
      const rule = rules.find((r) => r.envelopeId === env.id) || null, m = desk.envelopeMonth(env, rule, ledger, month);
      const receipts = ledger.filter((t) => String(t.date).startsWith(month) && String(t.category || "").toLowerCase() === env.category.toLowerCase());
      return { ...env, planned: m.planned, monthlyTarget: env.monthlyTarget, noPlan: m.noPlan || false, carriedIn: m.carriedIn, spentThisMonth: m.spent, remaining: m.remaining, savedToGoal: m.savedToGoal, rule, receiptCount: receipts.length, spentBasis: `recorded transactions in ${month} categorised ${env.category}` };
    });
    const sum = (k) => finRound(envelopes.reduce((s, e) => s + e[k], 0));
    const names = new Set(envelopes.map((e) => e.category.toLowerCase()));
    const loose = desk.flows(ledger.filter((t) => String(t.date).startsWith(month) && !names.has(String(t.category || "Other").toLowerCase())));
    return { envelopes, month, totals: { planned: sum("planned"), carriedIn: sum("carriedIn"), spent: sum("spentThisMonth"), remaining: sum("remaining") }, outside: loose.byCategory, outsideTotal: loose.spend };
  }

  const billView = (b, today) => ({ ...b, firstDue: desk.firstDue(b), payments: desk.paymentsOf(b), ...desk.billState(b, today), monthlyCost: desk.monthlyCost(b) });
  function readBill(params, prev) {
    const name = String(params.name ?? prev.name ?? "").trim().slice(0, 80);
    const amount = moneyOrNull(params.amount ?? prev.amount, 0);
    if (amount === null || amount <= 0) return badNumber("amount", "must be a finite amount > 0");
    if (!name) return { ok: false, error: "name required" };
    const cadence = ["monthly", "annual", "weekly", "biweekly"].includes(params.cadence) ? params.cadence : prev.cadence || "monthly";
    const firstDue = params.firstDue ? finIsoDate(params.firstDue) : null;
    if (params.firstDue && !firstDue) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD)" };
    const dueDay = firstDue ? Number(firstDue.slice(8)) : Math.max(1, Math.min(31, Math.round(Number(params.dueDay ?? prev.dueDay)) || 1));
    return { fields: { name, amount, dueDay, cadence, firstDue: firstDue || prev.firstDue || null, autopay: params.autopay === undefined ? prev.autopay === true : params.autopay === true, category: String(params.category ?? prev.category ?? "Bills").trim().slice(0, 60) || "Bills" } };
  }

  function readGoal(params, prev) {
    const name = String(params.name ?? prev.name ?? "").trim().slice(0, 80);
    if (!name) return { ok: false, error: "name required" };
    const target = moneyOrNull(params.target ?? prev.target, 0), monthlyContribution = moneyOrNull(params.monthlyContribution ?? prev.monthlyContribution, 0);
    if (target === null || target <= 0) return badNumber("target", "must be a finite amount > 0");
    if (monthlyContribution === null) return badNumber("monthlyContribution", "must be a finite amount >= 0");
    const raw = params.targetDate === undefined ? prev.targetDate : params.targetDate, targetDate = raw ? finIsoDate(raw) : null;
    if (raw && !targetDate) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD)" };
    return { fields: { name, target, monthlyContribution, targetDate, category: String(params.category ?? prev.category ?? "general").slice(0, 60) } };
  }
  function goalView(state, userId, today) {
    return peek(state, "goals", userId).map((g) => {
      const remaining = finRound(Math.max(0, g.target - g.saved)), contributions = Array.isArray(g.contributions) ? g.contributions : [];
      const monthsAtRate = g.monthlyContribution > 0 ? Math.ceil(remaining / g.monthlyContribution) : null;
      const dayOf = (c) => c.day || String(c.at).slice(0, 10), from = desk.addDays(today, -35);
      const recentTotal = finRound(contributions.filter((c) => dayOf(c) >= from).reduce((s, c) => s + c.amount, 0));
      const monthsLeft = g.targetDate ? Math.max(0, desk.daysBetween(today, g.targetDate) / 30.44) : null;
      const neededPerMonth = monthsLeft == null || remaining <= 0 ? null : finRound(remaining / Math.max(1, monthsLeft));
      // On track is claimed only from what was put in, never from the plan alone.
      const onTrack = !g.targetDate || !contributions.length ? null : remaining <= 0 ? true : monthsLeft > 0 && recentTotal >= neededPerMonth;
      return { ...g, contributions, remaining, monthsAtRate, etaDate: monthsAtRate != null ? `${desk.addMonths(today.slice(0, 7), monthsAtRate)}-01` : null, progressPct: g.target > 0 ? Math.min(100, Math.round((g.saved / g.target) * 1000) / 10) : 0, contributionCount: contributions.length, lastContributionAt: contributions.at(-1)?.at || null, recentTotal, neededPerMonth, onTrack };
    });
  }

  function subscriptionView(state, userId, today) {
    const decisions = new Map(peek(state, "subscriptionDecisions", userId).map((d) => [d.id, d]));
    // Before decisions were kept on their own, "cancelled" lived on the detected list.
    for (const s of peek(state, "subscriptions", userId)) if (s.status === "cancelled" && !decisions.has(s.id)) decisions.set(s.id, { status: "cancelled", on: null });
    const bills = peek(state, "bills", userId);
    return detectRecurringCharges(peek(state, "ledger", userId)).map((s) => {
      // Rent that is already a bill is one payment, not a bill and a subscription.
      const bill = bills.find((b) => desk.sameCharge(b, s));
      const d = decisions.get(s.id), last = s.lastChargedAt.slice(0, 10), next = s.nextEstimated.slice(0, 10);
      const grace = { weekly: 7, biweekly: 10, monthly: 20, annual: 45 }[s.cadence];
      return { ...s, billId: bill?.id || null, billName: bill?.name || null, status: d?.status || "active", decidedOn: d?.on || null, chargedAfterCancel: d?.status === "cancelled" && !!d.on && last > d.on, lapsed: desk.daysBetween(next, today) > grace };
    });
  }
  function markSubscription(state, userId, params) {
    const id = String(params.id || ""), status = params.status;
    if (!["keep", "review", "cancelled", "active"].includes(status)) return { ok: false, error: "Choose keep, review or cancelled." };
    if (!detectRecurringCharges(peek(state, "ledger", userId)).some((s) => s.id === id)) return { ok: false, error: "subscription not found" };
    const list = ensureBucket(state, "subscriptionDecisions", userId), at = list.findIndex((d) => d.id === id);
    const d = { id, status, on: desk.todayOf(params) };
    if (at >= 0) list[at] = d; else list.push(d);
    saveStateIfAvailable();
    return { ok: true, result: { id, status, recordOnly: true, ...(status === "cancelled" ? { note: "Marked here only — Concord did not cancel anything with the merchant." } : {}) } };
  }

  const sortedRules = (state, userId) => [...peek(state, "rules", userId)].sort((a, b) => a.priority - b.priority);
  function readTransaction(state, userId, params, prev) {
    const description = String(params.description ?? prev.description ?? "").trim().slice(0, 200);
    if (!description) return { ok: false, error: "description required" };
    const amount = params.amount === undefined || params.amount === "" ? prev.amount : Number(params.amount);
    if (amount === undefined || Number.isNaN(amount)) return { ok: false, error: "amount required" };
    if (!Number.isFinite(amount) || Math.abs(amount) > MAX_MONEY) return badNumber("amount", "must be a finite amount");
    const date = params.date ? finIsoDate(params.date) : prev.date || desk.todayOf(params);
    if (!date) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD)" };
    const accountId = params.accountId === undefined ? prev.accountId ?? null : params.accountId ? String(params.accountId) : null;
    const given = String(params.category || "").trim().slice(0, 60);
    if (!given && prev.category) return { fields: { date, description, amount: finRound(amount), accountId } };
    const hit = given ? null : applyRules(sortedRules(state, userId), description);
    return { fields: { date, description, amount: finRound(amount), accountId, category: given || hit || ruleBasedCategorize(description), autoCategorised: !given, categorySource: given ? "manual" : hit ? "user_rule" : "rules" } };
  }
  /** Moves a typed account's balance by one transaction, or back again. */
  function moveBalance(state, userId, tx, today, way = 1) {
    const a = tx.accountId ? peek(state, "accounts", userId).find((x) => x.id === tx.accountId) : null;
    if (!a) return way > 0 ? { ok: false, error: "Choose the account to change." } : null;
    if (a.provider === "plaid") return { ok: false, error: "Your bank keeps this balance up to date." };
    a.balance = finRound(signed(a.kind, a.balance, a.inCredit) + way * tx.amount);
    if (desk.isDebtKind(a.kind)) a.inCredit = a.balance > 0 || undefined;
    a.balanceDay = today; tx.movedBalance = way > 0 || undefined;
    markWorth(state, userId, today);
    return null;
  }
  function dropTransaction(state, userId, id, today) {
    const ledger = peek(state, "ledger", userId), at = ledger.findIndex((t) => t.id === id);
    if (at < 0) return false;
    if (ledger[at].movedBalance) moveBalance(state, userId, ledger[at], today, -1);
    ledger.splice(at, 1);
    return true;
  }
  /** Rows from a statement into the ledger. A row already there, by hand or by an earlier file, is not added again. */
  function takeIn(state, userId, accountId, incoming, { dry = false, batchId = null, label = "Manual import — rows you supplied, not a bank sync" } = {}) {
    const ledger = dry ? [...peek(state, "ledger", userId)] : ensureBucket(state, "ledger", userId), rules = sortedRules(state, userId);
    const kind = peek(state, "accounts", userId).find((a) => a.id === accountId)?.kind, envelopes = peek(state, "envelopes", userId);
    const seen = new Set(ledger.map((t) => t.externalId).filter(Boolean)), counts = new Map(), adopted = new Set(), rejectedReasons = [], transactions = [];
    let deduped = 0, matched = 0, rejected = 0;
    const typed = ledger.filter((t) => !t.externalId && (!t.accountId || t.accountId === accountId));
    const words = (s) => String(s).toLowerCase().match(/[a-z]{4,}/g) || [];
    for (const raw of incoming) {
      const description = String(raw?.description || "").trim(), amount = Number(raw?.amount), date = raw?.date ? finIsoDate(raw.date) : null;
      const reason = !description ? "description required"
        : !Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_MONEY ? "amount must be a finite non-zero amount"
        : !date ? "date must be a real calendar date (YYYY-MM-DD)" : null;
      if (reason) { rejected++; if (rejectedReasons.length < 10) rejectedReasons.push(reason); continue; }
      // Two equal purchases on one day are two purchases, so each gets its own number.
      const base = `manual-import:${accountId}:${date}:${description}:${amount}`, nth = counts.get(base) || 0;
      if (!raw.externalId) counts.set(base, nth + 1);
      const externalId = raw.externalId ? String(raw.externalId) : nth ? `${base}#${nth}` : base;
      if (seen.has(externalId)) { deduped++; continue; }
      seen.add(externalId);
      const mine = typed.find((t) => !adopted.has(t.id) && t.amount === finRound(amount) && Math.abs(desk.daysBetween(t.date, date)) <= 5 && words(t.description).some((w) => words(description).includes(w)));
      if (mine) { adopted.add(mine.id); matched++; if (!dry) Object.assign(mine, { externalId, accountId, confirmedByStatement: true }); continue; }
      const given = raw.category ? String(raw.category).slice(0, 60) : "", hit = applyRules(rules, description), known = ruleBasedCategorize(description);
      const own = envelopes.find((e) => e.category.toLowerCase() === given.toLowerCase())?.category;
      const paidCard = kind === "credit" && amount > 0 && /payment|thank you/i.test(description);
      // The person's own choice first, then their rules, then what the words say, then the bank's label.
      const category = (!batchId && !dry && given) || own || hit || (paidCard ? "Transfer" : known !== "Other" ? known : given || "Other");
      const t = {
        id: uid("tx"), externalId, accountId, date, description, amount: finRound(amount), category,
        autoCategorised: !given, categorySource: given && category === given ? "manual" : hit ? "user_rule" : "rules",
        source: "manual-import", sourceLabel: label, ...(batchId ? { batchId } : {}), ingestedAt: new Date().toISOString(),
      };
      ledger.push(t); transactions.push(t);
    }
    return { added: transactions.length, deduped, matched, rejected, rejectedReasons, transactions };
  }

  function holdingDetails(h, params) {
    if (params.name) h.name = String(params.name).trim().slice(0, 80);
    if (["equity_us", "equity_intl", "bonds", "reits", "reit", "commodity", "cash", "crypto", "other"].includes(params.assetClass) || (params.assetClass && !h.value)) h.assetClass = String(params.assetClass).slice(0, 40);
    if (params.sector) h.sector = String(params.sector).slice(0, 40);
    if (params.feeCategory) h.feeCategory = String(params.feeCategory).slice(0, 40);
    for (const k of ["expenseRatio", "dividendYield"]) if (params[k] != null && params[k] !== "") { const n = Number(params[k]); if (n >= 0 && n <= 1) h[k] = n; }
    if (Array.isArray(params.dividendPayDates)) h.dividendPayDates = finPayDates(params.dividendPayDates);
    if (params.earningsDate != null) h.earningsDate = finIsoDate(params.earningsDate);
    if (params.earningsSession != null) h.earningsSession = ["before_market", "after_market"].includes(params.earningsSession) ? params.earningsSession : null;
    if (params.estimateEps != null) h.estimateEps = finEps(params.estimateEps);
  }

  function householdView(hh, month, userId) {
    const joined = new Map(hh.members.map((m) => [m.userId, m.name || "Someone"]));
    return {
      ...hh, mine: hh.ownerId === userId,
      members: hh.members.map((m) => ({ ...m, status: m.status || "joined", you: m.userId === userId })),
      sharedBudgets: hh.sharedBudgets.map((b) => {
        const rows = b.contributions.filter((c) => (c.day || String(c.at)).slice(0, 7) === month), spent = finRound(rows.reduce((s, c) => s + c.amount, 0));
        return { ...b, month, spent, remaining: finRound(b.monthlyTarget - spent), contributions: rows.map((c) => ({ ...c, name: joined.get(c.memberId) || "Someone who left", you: c.memberId === userId })) };
      }),
    };
  }

  function reviewOf(state, userId, today, asked) {
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(asked || "")) ? asked : today.slice(0, 7), last = month === today.slice(0, 7) ? today : desk.addDays(`${desk.addMonths(month, 1)}-01`, -1);
    const rows = peek(state, "ledger", userId).filter((t) => String(t.date).startsWith(month)), f = desk.flows(rows), env = envelopeView(state, userId, month);
    const unsorted = rows.filter((t) => t.autoCategorised && (t.category || "Other") === "Other"), over = env.envelopes.filter((e) => e.remaining < 0);
    const late = peek(state, "bills", userId).map((b) => billView(b, today)).filter((b) => b.status === "overdue");
    const subs = subscriptionView(state, userId, today).filter((s) => s.chargedAfterCancel || (!s.lapsed && !s.billId && (s.status === "review" || (s.status === "active" && s.priceChange))));
    const stale = peek(state, "accounts", userId).filter((a) => a.provider !== "plaid" && desk.daysBetween(String(a.balanceDay || a.updatedAt || a.linkedAt).slice(0, 10), today) > 30);
    const step = (id, room, label, list, name) => ({ id, room, label, count: list.length, names: list.slice(0, 4).map(name) });
    const saved = peek(state, "reviews", userId).find((r) => r.month === month) || null;
    return {
      month, through: last, income: f.income, spend: f.spend, net: finRound(f.income - f.spend), byCategory: f.byCategory, transactionCount: rows.length,
      netWorth: worthOf(state, userId).netWorth, envelopes: env.totals, saved, past: peek(state, "reviews", userId).slice(-12),
      steps: [
        step("sort", "budgets", "Sort transactions", unsorted, (t) => t.description),
        step("late", "bills", "Settle overdue bills", late, (b) => b.name),
        step("over", "budgets", "Look at envelopes over plan", over, (e) => e.category),
        step("subs", "subscriptions", "Decide on repeating charges", subs, (s) => s.merchant),
        step("stale", "overview", "Update balances older than a month", stale, (a) => a.name),
      ],
    };
  }

  // ── Bills + cash flow ──────────────────────────────────────────

  registerLensAction("finance", "bills-list", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params), ledger = peek(state, "ledger", userId);
    const bills = peek(state, "bills", userId).map((b) => { const v = billView(b, today); return { ...v, likelyPayment: desk.likelyPayment(b, v.nextDue, ledger) }; })
      .sort((a, b) => String(a.nextDue || "9999").localeCompare(String(b.nextDue || "9999")));
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(params.month || "")) ? params.month : today.slice(0, 7);
    const calendar = peek(state, "bills", userId).flatMap((b) => {
      const paid = new Set(desk.paymentsOf(b).map((p) => p.due)), end = desk.addDays(`${desk.addMonths(month, 1)}-01`, -1);
      return desk.dueDays(b, `${month}-01`, end).map((day) => ({ day, billId: b.id, name: b.name, amount: b.amount, paid: paid.has(day), overdue: day < today && !paid.has(day) && !b.autopay }));
    }).sort((x, y) => x.day.localeCompare(y.day));
    return { ok: true, result: { bills, today, calendar, monthlyTotal: finRound(bills.reduce((s, b) => s + b.monthlyCost, 0)) } };
  });

  registerLensAction("finance", "bills-add", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const b = readBill(params, {});
    if (b.error) return b;
    const bill = { id: uid("bill"), ...b.fields, payments: [], paidThisCycle: false, lastPaidAt: null, createdAt: new Date().toISOString() };
    if (!bill.firstDue) bill.firstDue = desk.firstDue({ ...bill, createdAt: desk.todayOf(params) });
    ensureBucket(state, "bills", userId).push(bill);
    saveStateIfAvailable();
    return { ok: true, result: { bill: billView(bill, desk.todayOf(params)) } };
  });

  registerLensAction("finance", "bills-update", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const bill = peek(state, "bills", userId).find(x => x.id === String(params.id || ""));
    if (!bill) return { ok: false, error: "bill not found" };
    const today = desk.todayOf(params), b = readBill(params, bill);
    if (b.error) return b;
    // Settled days are fixed first, so changing the date cannot rewrite what was already paid.
    const payments = desk.paymentsOf(bill), moved = b.fields.dueDay !== bill.dueDay || b.fields.cadence !== bill.cadence || (params.firstDue && b.fields.firstDue !== bill.firstDue);
    Object.assign(bill, b.fields, { payments });
    if (moved) {
      const lastPaid = payments.map((p) => p.due).sort().at(-1);
      if (!params.firstDue) bill.firstDue = desk.firstDue({ ...bill, firstDue: null, createdAt: lastPaid && lastPaid >= today ? desk.addDays(lastPaid, 1) : today });
    }
    saveStateIfAvailable();
    return { ok: true, result: { bill: billView(bill, today) } };
  });

  registerLensAction("finance", "bills-pay", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params);
    const b = peek(state, "bills", userId).find(x => x.id === String(params.id || ""));
    if (!b) return { ok: false, error: "bill not found" };
    const recordNote = "Recorded as paid here — no payment was sent. Pay the biller through your usual channel.";
    const now = desk.billState(b, today);
    // The next bill can be recorded early, but only by naming the day it is due.
    if (now.paidThisCycle && !params.due) return { ok: true, unchanged: true, result: { bill: billView(b, today), recordOnly: true, note: recordNote } };
    if (params.amount != null && params.amount !== "") {
      const payable = assertPayable(b.amount, params.amount);
      if (!payable.ok) return payable;
    }
    // Some bills change every time. This is what it really came to.
    const actual = params.actualAmount == null || params.actualAmount === "" ? null : moneyOrNull(params.actualAmount, null);
    if (params.actualAmount != null && params.actualAmount !== "" && !(actual > 0)) return badNumber("actualAmount", "must be a finite amount > 0");
    const due = params.due ? finIsoDate(params.due) : now.nextDue;
    const payments = desk.paymentsOf(b);
    if (!due || !desk.dueDays(b, due, due).length) return { ok: false, error: "That is not a day this bill is due." };
    if (payments.some((p) => p.due === due)) return { ok: true, unchanged: true, result: { bill: billView(b, today), recordOnly: true, note: recordNote } };
    const paidOn = params.paidOn ? finIsoDate(params.paidOn) : today;
    if (!paidOn || paidOn > desk.addDays(today, 1)) return { ok: false, error: "The day it was paid can't be in the future." };
    const amount = actual ?? (Number(params.amount) || b.amount);
    const ledger = ensureBucket(state, "ledger", userId);
    const payment = { due, paidAt: new Date().toISOString(), paidOn, amount: finRound(amount), txId: null };
    let transaction = null;
    if (params.txId) {
      transaction = ledger.find((t) => t.id === String(params.txId));
      if (!transaction) return { ok: false, error: "transaction not found" };
      payment.txId = transaction.id; payment.paidOn = transaction.date; payment.amount = finRound(Math.abs(transaction.amount));
    } else if (params.recordTransaction === true) {
      const acct = params.accountId ? peek(state, "accounts", userId).find((a) => a.id === String(params.accountId)) : null;
      if (params.accountId && !acct) return { ok: false, error: "account not found" };
      transaction = { id: uid("tx"), date: paidOn, description: b.name, amount: -payment.amount, category: b.category, autoCategorised: false, categorySource: "manual", accountId: acct?.id || null, source: "bill-paid", billId: b.id, sourceLabel: "From a bill you marked paid", ingestedAt: new Date().toISOString() };
      if (params.adjustBalance === true) moveBalance(state, userId, transaction, today);
      ledger.push(transaction); payment.txId = transaction.id; payment.madeTx = true;
    }
    b.payments = [...payments, payment].sort((x, z) => x.due.localeCompare(z.due)).slice(-240);
    b.lastPaidAt = payment.paidAt; delete b.snoozedUntil;
    b.paidThisCycle = desk.billState(b, today).paidThisCycle;
    saveStateIfAvailable();
    return { ok: true, result: { bill: { ...billView(b, today), paidThisCycle: true }, payment, transaction, recordOnly: true, note: recordNote } };
  });

  // Take back a payment recorded by mistake, with the transaction it made.
  registerLensAction("finance", "bills-unpay", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params);
    const b = peek(state, "bills", userId).find(x => x.id === String(params.id || ""));
    if (!b) return { ok: false, error: "bill not found" };
    const payments = desk.paymentsOf(b), p = params.due ? payments.find((x) => x.due === params.due) : payments.at(-1);
    if (!p) return { ok: false, error: "No payment is recorded for that day." };
    if (p.madeTx) dropTransaction(state, userId, p.txId, today);
    b.payments = payments.filter((x) => x !== p);
    b.lastPaidAt = b.payments.at(-1)?.paidAt || null;
    b.paidThisCycle = desk.billState(b, today).paidThisCycle;
    saveStateIfAvailable();
    return { ok: true, result: { bill: billView(b, today), removed: p.due } };
  });

  registerLensAction("finance", "bills-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const bills = peek(state, "bills", userId);
    const idx = bills.findIndex(b => b.id === id);
    if (idx < 0) return { ok: false, error: "bill not found" };
    bills.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // A wallet receipt is a record of a transfer the ledger already accepted.
  // Recording it does not move Concord Coin again.
  registerLensAction("finance", "receipt-record", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const citedDtuId = String(params.citedDtuId || "").trim();
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(citedDtuId)) {
      return { ok: false, error: "citedDtuId required" };
    }
    const amount = Math.round((Number(params.amount) || 0) * 100) / 100;
    if (!(amount > 0)) return { ok: false, error: "amount must be positive" };
    const batchId = String(params.batchId || "").trim();
    if (!batchId) return { ok: false, error: "batchId required" };
    const source = String(params.source || "").trim();
    if (!["wallet-request", "wallet-schedule", "wallet-split", "marketplace-order"].includes(source)) {
      return { ok: false, error: "source invalid" };
    }
    const sourceId = String(params.sourceId || "").trim();
    if (!sourceId) return { ok: false, error: "sourceId required" };
    const receipt = {
      id: uid("rcpt"),
      citedDtuId,
      amount,
      batchId,
      source,
      sourceId,
      counterparty: String(params.counterparty || "").trim(),
      note: String(params.note || "").trim(),
      recordedAt: new Date().toISOString(),
    };
    ensureBucket(state, "receipts", userId).push(receipt);
    saveStateIfAvailable();
    return { ok: true, result: { receipt } };
  });

  registerLensAction("finance", "receipt-list", (ctx, _a, _params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const receipts = [...peek(state, "receipts", userId)]
      .sort((a, b) => (b.recordedAt || "").localeCompare(a.recordedAt || ""));
    return { ok: true, result: { receipts, count: receipts.length } };
  });

  registerLensAction("finance", "cashflow-forecast", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params), horizonDays = Math.floor(Math.max(7, Math.min(180, Number(params.horizonDays) || 60)));
    const typed = params.startBalance !== undefined && params.startBalance !== null && params.startBalance !== "";
    const w = worthOf(state, userId);
    const cashAccounts = peek(state, "accounts", userId).filter((a) => ["checking", "savings"].includes(a.kind) && (a.currency || "USD") === "USD");
    const startBalance = typed ? moneyOrNull(params.startBalance, 0) : finRound(cashAccounts.filter((a) => a.kind === "checking").reduce((s, a) => s + a.balance, 0));
    if (startBalance === null) return badNumber("startBalance", "must be a finite amount >= 0");
    const monthlyIncome = state.monthlyIncome.get(userId) || 0;
    const stated = Number(params.incomeDay ?? prefsOf(state, userId).payDay);
    const incomeDay = Number.isInteger(stated) && stated >= 1 && stated <= 31 ? stated : null;
    const bills = peek(state, "bills", userId), subs = subscriptionView(state, userId, today).filter((s) => s.status !== "cancelled" && !s.lapsed && !s.billId).map((s) => ({ ...s, status: "active" }));
    const series = desk.forecast({ start: startBalance, today, days: horizonDays, income: monthlyIncome, payDay: incomeDay, bills, subs, ledger: peek(state, "ledger", userId) });
    const lowestBalance = Math.min(...series.map((s) => s.balance)), lowestDate = series.find((s) => s.balance === lowestBalance)?.date;
    const usd = (n) => `$${n.toLocaleString("en-US")}`;
    return {
      ok: true,
      result: {
        series, startBalance, finalBalance: series.at(-1).balance, lowestBalance, lowestDate, cashOnRecord: w.cash,
        alert: lowestBalance < 0 ? `Projected negative balance on ${lowestDate}` : null,
        needsPayDay: monthlyIncome > 0 && incomeDay == null,
        estimate: true,
        range: { from: series[0].date, to: series.at(-1).date, horizonDays },
        basis: [
          typed ? `Starting balance ${usd(startBalance)} as entered` : `Starting with ${usd(startBalance)} in your checking accounts`,
          monthlyIncome > 0
            ? (incomeDay != null ? `Recorded monthly income ${usd(monthlyIncome)} credited on day ${incomeDay} as you stated`
              : "Pay day not stated — recorded monthly income is excluded from this estimate until you state the day it arrives")
            : "No monthly income recorded — none is included",
          `${bills.length} bill${bills.length === 1 ? "" : "s"} on the days they are due, and ${subs.length} repeating charge${subs.length === 1 ? "" : "s"} seen in your transactions`,
          "Estimate only — everyday spending is not in it, and real dates and amounts will differ. No money moves here.",
        ],
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Savings goals ──────────────────────────────────────────────

  registerLensAction("finance", "goals-list", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const goals = goalView(state, userId, desk.todayOf(params));
    return { ok: true, result: { goals, totalSaved: finRound(goals.reduce((s, g) => s + g.saved, 0)), totalTarget: finRound(goals.reduce((s, g) => s + g.target, 0)) } };
  });

  registerLensAction("finance", "goals-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const g = readGoal(params, {});
    if (g.error) return g;
    const saved = moneyOrNull(params.initialSaved, 0);
    if (saved === null) return badNumber("initialSaved", "must be a finite amount >= 0");
    const goal = { id: uid("goal"), ...g.fields, saved, contributions: [], createdAt: new Date().toISOString() };
    ensureBucket(state, "goals", userId).push(goal);
    saveStateIfAvailable();
    return { ok: true, result: { goal } };
  });

  registerLensAction("finance", "goals-update", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const goal = peek(state, "goals", userId).find(x => x.id === String(params.id || ""));
    if (!goal) return { ok: false, error: "goal not found" };
    const g = readGoal(params, goal);
    if (g.error) return g;
    Object.assign(goal, g.fields, { updatedAt: new Date().toISOString() });
    saveStateIfAvailable();
    return { ok: true, result: { goal } };
  });

  registerLensAction("finance", "goals-contribute", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const amount = Number(params.amount);
    const g = peek(state, "goals", userId).find(x => x.id === String(params.id || ""));
    if (!g) return { ok: false, error: "goal not found" };
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_MONEY) return badNumber("amount", "must be a finite non-zero amount");
    if (g.saved + amount < 0) return { ok: false, error: `Only $${g.saved.toLocaleString("en-US")} is saved in this goal.` };
    const day = params.date ? finIsoDate(params.date) : desk.todayOf(params);
    if (!day || day > desk.addDays(desk.todayOf(params), 1)) return { ok: false, error: "The day can't be in the future." };
    g.saved = finRound(g.saved + amount);
    if (!Array.isArray(g.contributions)) g.contributions = [];
    const contribution = { id: uid("con"), amount: finRound(amount), at: new Date().toISOString(), day, note: String(params.note || "").slice(0, 120), recordOnly: true };
    g.contributions.push(contribution);
    saveStateIfAvailable();
    return { ok: true, result: { goal: g, contribution, recordOnly: true, note: "Contribution recorded here — no money was moved." } };
  });

  registerLensAction("finance", "goals-contribution-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const g = peek(state, "goals", userId).find(x => x.id === String(params.id || ""));
    const i = (g?.contributions || []).findIndex((c) => c.id && c.id === String(params.contributionId || ""));
    if (i < 0) return { ok: false, error: "contribution not found" };
    if (g.saved - g.contributions[i].amount < 0) return { ok: false, error: "Take back the later withdrawal first." };
    g.saved = finRound(g.saved - g.contributions[i].amount);
    g.contributions.splice(i, 1);
    saveStateIfAvailable();
    return { ok: true, result: { goal: g, deleted: true } };
  });

  registerLensAction("finance", "goals-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const goals = peek(state, "goals", userId);
    const idx = goals.findIndex(g => g.id === id);
    if (idx < 0) return { ok: false, error: "goal not found" };
    goals.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Recurring investments (DCA) ────────────────────────────────

  registerLensAction("finance", "recurring-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const plans = peek(state, "recurringPlans", userId);
    return { ok: true, result: { plans } };
  });

  registerLensAction("finance", "recurring-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const symbol = String(params.symbol || "").trim().toUpperCase();
    const amount = Math.max(0, Number(params.amount) || 0);
    if (!symbol || amount <= 0) return { ok: false, error: "symbol and amount required" };
    const cadence = ["weekly", "biweekly", "monthly"].includes(params.cadence) ? params.cadence : "monthly";
    const plan = {
      id: uid("dca"), symbol, amount, cadence,
      startDate: params.startDate || new Date().toISOString().slice(0, 10),
      status: "active",
      executedCount: 0,
      totalInvested: 0,
      averagePrice: null,
      createdAt: new Date().toISOString(),
    };
    ensureBucket(state, "recurringPlans", userId).push(plan);
    saveStateIfAvailable();
    return { ok: true, result: { plan } };
  });

  registerLensAction("finance", "recurring-pause", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const plans = peek(state, "recurringPlans", userId);
    const p = plans.find(x => x.id === id);
    if (!p) return { ok: false, error: "plan not found" };
    p.status = p.status === "active" ? "paused" : "active";
    saveStateIfAvailable();
    return { ok: true, result: { plan: p } };
  });

  registerLensAction("finance", "recurring-cancel", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const plans = peek(state, "recurringPlans", userId);
    const idx = plans.findIndex(p => p.id === id);
    if (idx < 0) return { ok: false, error: "plan not found" };
    plans.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Holdings CRUD (so investment-checkup is reachable) ─────────

  registerLensAction("finance", "holdings-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = peek(state, "holdings", userId).map((h) => ({ ...h, gain: finRound(h.value - h.shares * h.costBasis), gainPct: h.costBasis > 0 ? Math.round((h.price / h.costBasis - 1) * 1000) / 10 : null }));
    const totalValue = finRound(holdings.reduce((s, h) => s + h.value, 0)), totalCost = finRound(holdings.reduce((s, h) => s + h.shares * h.costBasis, 0));
    // The largest share is adjusted by the rounding, so the parts add up to 100.
    const by = new Map(); for (const h of holdings) by.set(h.assetClass, (by.get(h.assetClass) || 0) + h.value);
    const allocation = [...by].map(([assetClass, value]) => ({ assetClass, value: finRound(value), pct: totalValue > 0 ? Math.round((value / totalValue) * 1000) / 10 : 0 })).sort((a, b) => b.value - a.value);
    if (allocation.length && totalValue > 0) allocation[0].pct = Math.round((allocation[0].pct + 100 - allocation.reduce((s, a) => s + a.pct, 0)) * 10) / 10;
    return { ok: true, result: { holdings, totalValue, totalCost, totalGain: finRound(totalValue - totalCost), allocation, insideAccounts: !worthOf(state, userId).holdingsCounted && totalValue > 0 } };
  });

  registerLensAction("finance", "holdings-add", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const symbol = String(params.symbol || "").trim().toUpperCase().slice(0, 24);
    const shares = Number(params.shares) || 0;
    const price = Number(params.price) || 0;
    if (!symbol || !(shares > 0) || !(price > 0)) return { ok: false, error: "symbol, shares and a recorded price above 0 are required — no price is assumed" };
    if (shares * price > MAX_MONEY || !Number.isFinite(shares * price)) return badNumber("shares", "the value is too large");
    const paid = moneyOrNull(params.costBasis, price);
    if (paid === null) return badNumber("costBasis", "must be a finite amount >= 0");
    const holdings = ensureBucket(state, "holdings", userId);
    const priceAsOf = desk.todayOf(params);
    let holding = holdings.find(h => h.symbol === symbol);
    if (holding) {
      const totalCost = holding.shares * holding.costBasis + shares * paid;
      holding.shares += shares;
      holding.costBasis = totalCost / holding.shares;
      // The price just typed is the newest one known, so the whole position uses it.
      Object.assign(holding, { price, priceAsOf });
    } else {
      holding = { id: uid("hold"), symbol, name: symbol, shares, costBasis: paid, price, priceAsOf, assetClass: "equity_us", sector: "Other", feeCategory: "large_blend", expenseRatio: null, dividendYield: 0, dividendPayDates: [], earningsDate: null, earningsSession: null, estimateEps: null, addedAt: new Date().toISOString() };
      holdings.push(holding);
    }
    holdingDetails(holding, params);
    holding.value = holding.shares * holding.price;
    markWorth(state, userId, priceAsOf);
    saveStateIfAvailable();
    return { ok: true, result: { holdings, holding } };
  });

  registerLensAction("finance", "holdings-update", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const h = peek(state, "holdings", userId).find(x => x.id === String(params.id || ""));
    if (!h) return { ok: false, error: "holding not found" };
    const next = {};
    for (const k of ["shares", "price", "costBasis"]) {
      if (params[k] === undefined || params[k] === "") continue;
      const n = Number(params[k]);
      if (!Number.isFinite(n) || n < 0 || (k !== "costBasis" && n === 0) || n > MAX_MONEY) return badNumber(k, "must be a number above 0");
      next[k] = n;
    }
    Object.assign(h, next); if (next.price) h.priceAsOf = desk.todayOf(params);
    holdingDetails(h, params);
    h.value = h.shares * h.price;
    markWorth(state, userId, desk.todayOf(params));
    saveStateIfAvailable();
    return { ok: true, result: { holding: h } };
  });

  registerLensAction("finance", "holdings-remove", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const holdings = peek(state, "holdings", userId);
    const idx = holdings.findIndex(h => h.id === id);
    if (idx < 0) return { ok: false, error: "holding not found" };
    holdings.splice(idx, 1);
    markWorth(state, userId, desk.todayOf(params));
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("finance", "holdings-update-price", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const price = Number(params.price);
    if (price < 0) return { ok: false, error: "price must be non-negative" };
    if (!(price > 0) || price > MAX_MONEY) return { ok: false, error: "Enter the price of one share. If you no longer own it, remove it." };
    const h = peek(state, "holdings", userId).find(x => x.id === String(params.id || ""));
    if (!h) return { ok: false, error: "holding not found" };
    Object.assign(h, { price, value: h.shares * price, priceAsOf: desk.todayOf(params) });
    markWorth(state, userId, h.priceAsOf);
    saveStateIfAvailable();
    return { ok: true, result: { holding: h } };
  });

  // ── Dividends ──────────────────────────────────────────────────

  registerLensAction("finance", "dividends-summary", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = state.holdings.get(userId) || [];
    const perHolding = holdings.map(h => {
      const annualDiv = h.value * (h.dividendYield || 0);
      return {
        symbol: h.symbol, value: Math.round(h.value * 100) / 100,
        yieldPct: Math.round((h.dividendYield || 0) * 10000) / 100,
        annualDividend: Math.round(annualDiv * 100) / 100,
        monthlyDividend: Math.round((annualDiv / 12) * 100) / 100,
      };
    }).filter(p => p.annualDividend > 0).sort((a, b) => b.annualDividend - a.annualDividend);
    const totalAnnual = perHolding.reduce((s, p) => s + p.annualDividend, 0);
    const totalValue = holdings.reduce((s, h) => s + h.value, 0);
    const portfolioYield = totalValue > 0 ? totalAnnual / totalValue : 0;
    return {
      ok: true,
      result: {
        perHolding,
        totalAnnual: Math.round(totalAnnual * 100) / 100,
        monthlyAverage: Math.round((totalAnnual / 12) * 100) / 100,
        portfolioYieldPct: Math.round(portfolioYield * 10000) / 100,
      },
    };
  });

  registerLensAction("finance", "dividends-calendar", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = state.holdings.get(userId) || [];
    const days = Math.max(30, Math.min(365, Number(params.days) || 90));
    const today = new Date().toISOString().slice(0, 10);
    const todayMs = Date.parse(`${today}T00:00:00Z`);
    const events = [];
    let yieldWithoutDates = 0;
    for (const h of holdings) {
      if (!h.dividendYield || h.dividendYield <= 0) continue;
      const dates = finPayDates(h.dividendPayDates);
      if (!dates.length) { yieldWithoutDates += 1; continue; }
      const annualDiv = h.value * h.dividendYield;
      const each = annualDiv / dates.length;
      for (const date of dates) {
        const dayOffset = (Date.parse(`${date}T00:00:00Z`) - todayMs) / 86400000;
        if (dayOffset < 0 || dayOffset > days) continue;
        events.push({
          date,
          symbol: h.symbol,
          amount: Math.round(each * 100) / 100,
          kind: "dividend",
          amountBasis: "holding_yield",
        });
      }
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    const unavailable = events.length === 0 && yieldWithoutDates > 0
      ? "no dividend pay dates on file"
      : null;
    return { ok: true, result: { events, days, unavailable } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Earnings dates come from the holding. A missing date is not invented.

  registerLensAction("finance", "earnings-calendar", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = state.holdings.get(userId) || [];
    const days = Math.max(30, Math.min(180, Number(params.days) || 90));
    const today = new Date().toISOString().slice(0, 10);
    const todayMs = Date.parse(`${today}T00:00:00Z`);
    const events = [];
    let undated = 0;
    for (const h of holdings) {
      const date = finIsoDate(h.earningsDate);
      if (!date) { undated += 1; continue; }
      const dayOffset = (Date.parse(`${date}T00:00:00Z`) - todayMs) / 86400000;
      if (dayOffset < 0 || dayOffset > days) continue;
      const when = h.earningsSession === "before_market" || h.earningsSession === "after_market" ? h.earningsSession : null;
      const estimateEps = finEps(h.estimateEps);
      events.push({ date, symbol: h.symbol, name: h.name, when, estimateEps });
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    const unavailable = events.length === 0 && undated > 0 ? "no earnings dates on file" : null;
    return { ok: true, result: { events, days, unavailable } };
  });

  // ── Spending insights (MoM trends + anomalies) ─────────────────

  registerLensAction("finance", "spending-insights", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    let rows = peek(state, "ledger", userId);
    if (Array.isArray(params.transactions)) {
      const given = params.transactions.slice(0, 5000).map((t) => ({ date: finIsoDate(t?.date || t?.timestamp), amount: Number(t?.amount) || 0, category: String(t?.category || ruleBasedCategorize(String(t?.description || ""))) }));
      // A list with no minus signs is a list of purchases.
      rows = given.every((t) => t.amount >= 0) ? given.map((t) => ({ ...t, amount: -t.amount })) : given;
    }
    const c = desk.compareMonths(rows, desk.todayOf(params));
    return {
      ok: true,
      result: {
        latestMonth: c.latest, priorMonth: c.prior, partial: c.partial, comparedThrough: c.through || null,
        trends: c.trends, anomalies: c.trends.filter(t => t.anomaly),
        topGrowth: c.trends.filter(t => t.delta > 0).slice(0, 5),
        topShrink: c.trends.filter(t => t.delta < 0).slice(0, 5),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── User categorisation rules ─────────────────────────────────

  registerLensAction("finance", "rules-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const rules = peek(state, "rules", userId);
    return { ok: true, result: { rules } };
  });

  registerLensAction("finance", "rules-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const matchText = String(params.matchText || "").trim().toLowerCase().slice(0, 80);
    const category = String(params.category || "").trim().slice(0, 60);
    if (!matchText || !category) return { ok: false, error: "matchText and category required" };
    const rule = {
      id: uid("rule"), matchText, category,
      matchKind: ["contains", "starts_with", "regex"].includes(params.matchKind) ? params.matchKind : "contains",
      priority: Number(params.priority) || 100,
      createdAt: new Date().toISOString(),
    };
    if (rule.matchKind === "regex" && !safePattern(matchText)) return { ok: false, error: "That pattern is not one Finance can run. Try plain words instead." };
    const rules = ensureBucket(state, "rules", userId);
    if (rules.length >= 300) return { ok: false, error: "That is the most rules one person can keep (300)." };
    if (rules.some((r) => r.matchText === matchText && r.matchKind === rule.matchKind && r.category === category)) return { ok: false, error: "You already have that rule." };
    rules.push(rule);
    let changed = 0;
    if (params.applyToPast === true) {
      for (const t of peek(state, "ledger", userId)) {
        if (t.categorySource === "manual" || !applyRules([rule], t.description) || t.category === category) continue;
        t.category = category; t.categorySource = "user_rule"; changed++;
      }
    }
    saveStateIfAvailable();
    return { ok: true, result: { rule, changed } };
  });

  registerLensAction("finance", "rules-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const rules = peek(state, "rules", userId);
    const idx = rules.findIndex(r => r.id === id);
    if (idx < 0) return { ok: false, error: "rule not found" };
    rules.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("finance", "rules-apply", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const description = String(params.description || "");
    for (const r of sortedRules(state, userId)) {
      if (applyRules([r], description)) return { ok: true, result: { category: r.category, source: "user_rule", ruleId: r.id } };
    }
    return { ok: true, result: { category: ruleBasedCategorize(description), source: "rules" } };
  });

  // ── Tax-loss harvest candidates ────────────────────────────────

  registerLensAction("finance", "tax-loss-candidates", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = state.holdings.get(userId) || [];
    const minLoss = Math.max(0, Number(params.minLoss) || 100);
    const washSaleDays = 30;
    const today = new Date();
    const candidates = holdings.map(h => {
      const unrealised = (h.price - h.costBasis) * h.shares;
      const addedAt = new Date(h.addedAt || today.toISOString());
      const heldDays = Math.max(0, Math.floor((today.getTime() - addedAt.getTime()) / 86400000));
      const longTerm = heldDays >= 365;
      const lastSold = h.lastSoldAt ? new Date(h.lastSoldAt) : null;
      const washSaleClear = !lastSold || ((today.getTime() - lastSold.getTime()) / 86400000) > washSaleDays;
      return {
        id: h.id, symbol: h.symbol, shares: h.shares,
        costBasis: h.costBasis, price: h.price,
        unrealisedLoss: Math.round(unrealised * 100) / 100,
        longTerm, heldDays, washSaleClear,
      };
    }).filter(c => c.unrealisedLoss < 0 && c.unrealisedLoss <= -minLoss && c.washSaleClear)
      .sort((a, b) => a.unrealisedLoss - b.unrealisedLoss);
    const totalHarvestable = candidates.reduce((s, c) => s + Math.abs(c.unrealisedLoss), 0);
    // No assumed tax bracket: benefit is computed only at a rate the user states.
    const taxRateRaw = params.taxRate;
    const taxRate = taxRateRaw == null || taxRateRaw === "" ? null : Number(taxRateRaw);
    if (taxRate != null && (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1)) return badNumber("taxRate", "must be a decimal between 0 and 1");
    return {
      ok: true,
      result: {
        candidates,
        totalHarvestableLoss: Math.round(totalHarvestable * 100) / 100,
        estimatedTaxBenefit: taxRate == null ? null : Math.round(totalHarvestable * taxRate * 100) / 100,
        taxRate,
        disclaimer: taxRate == null
          ? "No tax rate stated, so no benefit is estimated. Recorded losses only — not tax advice, and nothing is sold here."
          : `Estimate at the ${(taxRate * 100).toFixed(1)}% rate you stated — not tax advice, and nothing is sold here.`,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Linked accounts (institutional aggregation primitive) ──────

  registerLensAction("finance", "accounts-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const w = worthOf(state, userId), accounts = accountRows(state, userId);
    return {
      ok: true,
      result: {
        // Bank-link identifiers and any token material never leave the server.
        accounts: accounts.map(publicAccount), count: accounts.length,
        totalAssets: w.assets, totalLiabilities: w.debts, netWorth: w.netWorth, worth: w,
      },
    };
  });

  registerLensAction("finance", "accounts-link", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const a = readAccount(params, {});
    if (a.error) return a;
    const acct = { id: uid("acct"), ...a.fields, status: "manual", linkedAt: new Date().toISOString(), balanceDay: desk.todayOf(params) };
    ensureBucket(state, "accounts", userId).push(acct);
    markWorth(state, userId, desk.todayOf(params));
    saveStateIfAvailable();
    return { ok: true, result: { account: acct, note: "Manual record only — nothing is synced from a bank and no credentials are stored." } };
  });

  registerLensAction("finance", "accounts-update", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const acct = peek(state, "accounts", userId).find(x => x.id === String(params.id || ""));
    if (!acct) return { ok: false, error: "account not found" };
    if (acct.provider === "plaid") return { ok: false, error: "This account comes from your bank, so its details are kept up to date for you." };
    const a = readAccount(params, acct);
    if (a.error) return a;
    const changed = a.fields.balance !== acct.balance;
    Object.assign(acct, a.fields, { updatedAt: new Date().toISOString() });
    if (changed) acct.balanceDay = desk.todayOf(params);
    markWorth(state, userId, desk.todayOf(params));
    saveStateIfAvailable();
    return { ok: true, result: { account: publicAccount(acct) } };
  });

  registerLensAction("finance", "accounts-unlink", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const accounts = peek(state, "accounts", userId);
    const idx = accounts.findIndex(a => a.id === id);
    if (idx < 0) return { ok: false, error: "account not found" };
    if (accounts[idx].provider === "plaid") return { ok: false, error: "This account is linked via Plaid — disconnect the institution to revoke access and choose whether to keep its records." };
    accounts.splice(idx, 1);
    // Its transactions stay, because envelopes and past months are built from them.
    const kept = peek(state, "ledger", userId).filter((t) => t.accountId === id).length;
    markWorth(state, userId, desk.todayOf(params));
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true, transactionsKept: kept } };
  });

  registerLensAction("finance", "accounts-update-balance", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const raw = params.balance === undefined || params.balance === "" ? null : boundedNum(params.balance, { min: -MAX_MONEY, max: MAX_MONEY });
    if (raw === null) return { ok: false, error: "balance required" };
    const a = peek(state, "accounts", userId).find(x => x.id === String(params.id || ""));
    if (!a) return { ok: false, error: "account not found" };
    if (a.provider === "plaid") return { ok: false, error: "Linked balances come from Plaid sync with an as-of time; they are not hand-edited. Disconnect to keep it as a manual record." };
    a.balance = signed(a.kind, raw, params.inCredit === true); a.inCredit = params.inCredit === true || undefined;
    a.updatedAt = new Date().toISOString(); a.balanceDay = desk.todayOf(params);
    markWorth(state, userId, a.balanceDay);
    saveStateIfAvailable();
    return { ok: true, result: { account: a } };
  });

  // ── AI finance assistant (Monarch 2026-style) ──────────────────

  const AI_SILENT = "The AI couldn't answer just now. Try again in a minute. Everything else in Finance works without it.";
  registerLensAction("finance", "assistant-ask", async (ctx, _a, params = {}) => {
    const question = String(params.question || "").trim();
    if (!question) return { ok: false, error: "question required" };
    const state = getFinState();
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params), usd = (n) => `$${Number(n).toLocaleString("en-US")}`;
    const w = state ? worthOf(state, userId) : null, r = state ? reviewOf(state, userId, today) : null;
    const bills = state ? peek(state, "bills", userId).map((b) => billView(b, today)) : [], goals = state ? goalView(state, userId, today) : [];
    const summary = !state ? "Nothing recorded" : [
      `Today: ${today}`,
      `Assets ${usd(w.assets)}, debts ${usd(w.debts)}, net worth ${usd(w.netWorth)}, cash ${usd(w.cash)}, invested ${usd(w.invested)}`,
      `Portfolio value: ${usd(w.holdingsValue)}`,
      `This month so far: ${usd(r.income)} in, ${usd(r.spend)} out. Largest: ${r.byCategory.slice(0, 6).map((c) => `${c.category} ${usd(c.amount)}`).join(", ") || "none"}`,
      `Envelopes: ${envelopeView(state, userId, today.slice(0, 7)).envelopes.map((e) => `${e.category} ${usd(e.spentThisMonth)} of ${usd(e.planned + e.carriedIn)}`).join(", ") || "none"}`,
      `Bills: ${bills.map((b) => `${b.name} ${usd(b.amount)} ${b.status} ${b.nextDue || ""}`).join(", ") || "none"}`,
      `Goals: ${goals.map((g) => `${g.name} ${usd(g.saved)} of ${usd(g.target)}`).join(", ") || "none"}`,
    ].map((l) => `- ${l}`).join("\n");

    if (!ctx?.llm?.chat) {
      return {
        ok: true,
        result: {
          answer: `AI isn't available right now. Everything else in Finance works without it. This is what your question would have used:
${summary}`,
          source: "fallback",
        },
      };
    }
    const sys = `You are a personal finance assistant inside the Concord finance lens. Be concise, specific, and grounded in the user's actual numbers. Never invent figures. If you don't have enough data, say so. Describe recorded numbers only — do not give financial advice, buy/sell recommendations, or return predictions. Say estimates are not advice.`;
    try {
      const out = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `${summary}\n\nQuestion: ${question}` },
        ],
        temperature: 0.4, maxTokens: 500, slot: "conscious",
      });
      const text = String(out?.text || out?.content || "").trim();
      if (text) return { ok: true, result: { answer: text, source: "conscious-brain" } };
      // A failed call comes back without throwing. A spent daily allowance has its own words.
      const spent = String(out?.error || "").startsWith("ai_allowance") && out.message;
      return { ok: false, error: spent ? out.error : "ai_unavailable", message: spent || AI_SILENT };
    } catch {
      return { ok: false, error: "ai_unavailable", message: AI_SILENT };
    }
  });

  // ── Combined dashboard summary (FinanceShell data source) ──────

  registerLensAction("finance", "dashboard-summary", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params), w = worthOf(state, userId);
    const bills = peek(state, "bills", userId).map((b) => billView(b, today));
    const prior = (state.snapshots.get(userId) || []).filter((s) => s.date < today).at(-1) || null;
    const delta = prior ? finRound(w.netWorth - prior.total) : 0;
    const env = envelopeView(state, userId, today.slice(0, 7));
    return {
      ok: true,
      result: {
        netWorth: w.netWorth, delta, deltaSince: prior?.date || null,
        deltaPct: prior && prior.total !== 0 ? finRound((delta / Math.abs(prior.total)) * 100) : 0,
        breakdown: { cash: w.cash, investments: w.invested, credit: w.credit, loans: w.loans },
        worth: w, buyingPower: w.cash,
        budgetUsedPct: env.totals.planned > 0 ? Math.round((env.totals.spent / env.totals.planned) * 100) : 0,
        upcomingBills: bills.filter((b) => b.status !== "paid" && b.nextDue).sort((a, b) => a.nextDue.localeCompare(b.nextDue)).slice(0, 5),
        activeGoalCount: peek(state, "goals", userId).length,
        accountCount: peek(state, "accounts", userId).length,
        positionCount: peek(state, "holdings", userId).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══ Parity backlog (Monarch / Empower gap) ════════════════════════
  // Seven buildable items: bank aggregation, auto-categorised ingest,
  // household shared budgets, credit-score monitoring, cash-flow Sankey,
  // bill reminders, custom rollover rules. All per-user, real-input only.

  // ── Item 1: Bank aggregation (Plaid/MX-style link + auto-sync) ─────
  //
  // No fake account data. accounts-sync-link records a real user-named
  // institution as a "synced" account; accounts-sync-pull ingests the
  // user-supplied transaction batch from that institution and feeds it
  // through the same auto-categorisation pipeline as a real aggregator.

  registerLensAction("finance", "accounts-sync-link", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const a = readAccount(params, {});
    if (a.error) return a;
    const acct = {
      id: uid("acct"), ...a.fields, status: "manual-import",
      synced: true, // rows arrive from files the person exports; not a bank connection
      provider: "manual-import", lastSyncedAt: null,
      linkedAt: new Date().toISOString(), balanceDay: desk.todayOf(params),
    };
    ensureBucket(state, "accounts", userId).push(acct);
    markWorth(state, userId, desk.todayOf(params));
    saveStateIfAvailable();
    return { ok: true, result: { account: acct, syncEnabled: true } };
  });

  registerLensAction("finance", "accounts-sync-pull", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const acct = peek(state, "accounts", userId).find(a => a.id === String(params.accountId || ""));
    if (!acct) return { ok: false, error: "account not found" };
    if (!acct.synced) return { ok: false, error: "account is not sync-enabled — use accounts-sync-link" };
    const incoming = Array.isArray(params.transactions) ? params.transactions : [];
    if (incoming.length === 0) return { ok: false, error: "no transactions supplied to import" };
    if (incoming.length > 2000) return { ok: false, error: "manual import batch too large (max 2000 rows)" };
    const r = takeIn(state, userId, acct.id, incoming);
    acct.lastImportedAt = new Date().toISOString();
    acct.lastSyncedAt = acct.lastImportedAt; // legacy field; UI labels it manual import
    saveStateIfAvailable();
    return { ok: true, result: { ...r, accountId: acct.id, manualImport: true, note: "Manual import recorded from rows you supplied. Nothing was pulled from a bank and no credentials were used." } };
  });

  // A statement the person downloaded from their bank: pasted, picked from this
  // device, or already in Files. Look first (preview), then add.
  registerLensAction("finance", "statement-import", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const acct = peek(state, "accounts", userId).find(a => a.id === String(params.accountId || ""));
    if (!acct) return { ok: false, error: "Choose the account this statement is for." };
    if (acct.provider === "plaid") return { ok: false, error: "This account already brings in its own transactions from your bank." };
    let text = String(params.text || ""), name = String(params.name || "Pasted statement").slice(0, 120);
    if (params.fileId) {
      const dtu = ownFile(globalThis._concordSTATE, userId, params.fileId);
      if (!dtu) return { ok: false, error: "That file isn't in your Files." };
      const bytes = retrieveArtifact(dtu.id, dtu.artifact);
      if (!bytes) return { ok: false, error: "That file can't be opened right now." };
      text = bytes.toString("utf8"); name = fileCard(dtu).name;
    }
    if (!text.trim()) return { ok: false, error: "The statement is empty." };
    if (text.length > 4_000_000) return { ok: false, error: "That file is too large. Export a shorter date range." };
    if (text.startsWith("%PDF") || text.slice(0, 2000).includes("\u0000")) return { ok: false, error: "Finance reads CSV, OFX and QFX statements. In your bank, choose one of those when you download." };
    const s = desk.readStatement(text, { dateOrder: ["mdy", "dmy"].includes(params.dateOrder) ? params.dateOrder : null, flip: params.flip === true });
    // Which way round the dates are is a question for the person, not a failure.
    if (!s.ok && s.askDateOrder && params.preview === true) return { ok: true, result: { name, askDateOrder: true } };
    if (!s.ok) return s;
    if (s.rows.length > 5000) return { ok: false, error: "That is more than 5,000 transactions. Export a shorter date range." };
    const days = s.rows.map((r) => r.date).sort();
    const rows = s.rows.map((r) => ({ date: r.date, description: r.description.slice(0, 200), amount: r.amount, category: r.category, externalId: r.id ? `stmt:${acct.id}:${r.id}` : null }));
    const about = { name, kind: s.kind, from: days[0], to: days.at(-1), skipped: s.skipped.length, skippedRows: s.skipped.slice(0, 10), closingBalance: s.balance, closingDay: s.balanceDay, allPositive: !!s.allPositive };
    if (params.preview === true) {
      const r = takeIn(state, userId, acct.id, rows, { dry: true });
      return { ok: true, result: { ...about, ...r, transactions: undefined, sample: r.transactions.slice(0, 8) } };
    }
    const batchId = uid("stmt"), r = takeIn(state, userId, acct.id, rows, { batchId, label: `From ${name}` });
    if (params.useClosingBalance === true && s.balance != null) {
      acct.previousBalance = { batchId, balance: acct.balance, balanceDay: acct.balanceDay || null, inCredit: acct.inCredit };
      acct.balance = finRound(s.balance); acct.balanceDay = s.balanceDay || desk.todayOf(params);
      if (desk.isDebtKind(acct.kind)) acct.inCredit = acct.balance > 0 || undefined;
      markWorth(state, userId, desk.todayOf(params));
    }
    acct.lastImportedAt = new Date().toISOString();
    if (r.added) { const log = ensureBucket(state, "statements", userId); log.push({ id: batchId, accountId: acct.id, name, from: about.from, to: about.to, added: r.added, at: acct.lastImportedAt }); if (log.length > 60) log.splice(0, log.length - 60); }
    saveStateIfAvailable();
    return { ok: true, result: { ...about, ...r, transactions: undefined, batchId: r.added ? batchId : null } };
  });

  registerLensAction("finance", "statement-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const files = [];
    for (const dtu of globalThis._concordSTATE?.dtus?.values?.() || []) {
      if (!dtu?.artifact?.diskPath || (dtu.ownerId || dtu.createdBy) !== userId || !/\.(csv|ofx|qfx|tsv)$/i.test(fileCard(dtu).name)) continue;
      files.push(fileCard(dtu)); if (files.length >= 60) break;
    }
    return { ok: true, result: { statements: [...peek(state, "statements", userId)].reverse(), files } };
  });

  registerLensAction("finance", "statement-undo", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const log = peek(state, "statements", userId), i = log.findIndex((s) => s.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "statement not found" };
    const [s] = log.splice(i, 1), ledger = peek(state, "ledger", userId), before = ledger.length;
    state.ledger.set(userId, ledger.filter((t) => t.batchId !== s.id));
    const acct = peek(state, "accounts", userId).find((a) => a.id === s.accountId), old = acct?.previousBalance;
    if (old?.batchId === s.id) { Object.assign(acct, { balance: old.balance, balanceDay: old.balanceDay, inCredit: old.inCredit }); delete acct.previousBalance; markWorth(state, userId, desk.todayOf(params)); }
    saveStateIfAvailable();
    return { ok: true, result: { id: s.id, removed: before - peek(state, "ledger", userId).length } };
  });

  // ── Item 2: Transaction feed + AI auto-categorisation at ingest ────

  registerLensAction("finance", "transactions-list", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const ledger = peek(state, "ledger", userId);
    const limit = Math.max(1, Math.min(500, Number(params.limit) || 200));
    const q = String(params.query || "").trim().toLowerCase(), cat = String(params.category || "").trim().toLowerCase(), month = String(params.month || ""), acct = String(params.accountId || "");
    const hits = ledger.filter((t) => (!q || `${t.description} ${t.category} ${Math.abs(t.amount)}`.toLowerCase().includes(q))
      && (!cat || String(t.category || "").toLowerCase() === cat) && (!month || String(t.date).startsWith(month)) && (!acct || t.accountId === acct));
    const f = desk.flows(hits);
    return {
      ok: true,
      result: {
        transactions: [...hits].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.ingestedAt || "").localeCompare(String(a.ingestedAt || ""))).slice(0, limit),
        count: ledger.length, matched: hits.length, totalSpend: f.spend, totalIncome: f.income,
        categories: [...new Set([...CATEGORIES, ...peek(state, "envelopes", userId).map((e) => e.category), ...ledger.map((t) => String(t.category || "Other"))])],
      },
    };
  });

  registerLensAction("finance", "transactions-ingest", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const t = readTransaction(state, userId, params, {});
    if (t.error) return t;
    const tx = { id: uid("tx"), ...t.fields, ingestedAt: new Date().toISOString() };
    if (params.adjustBalance === true) { const r = moveBalance(state, userId, tx, desk.todayOf(params)); if (r?.error) return r; }
    ensureBucket(state, "ledger", userId).push(tx);
    saveStateIfAvailable();
    return { ok: true, result: { transaction: tx } };
  });

  registerLensAction("finance", "transactions-update", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const tx = peek(state, "ledger", userId).find(x => x.id === String(params.id || ""));
    if (!tx) return { ok: false, error: "transaction not found" };
    if (tx.source === "linked-plaid" && ["amount", "date", "accountId"].some((k) => params[k] !== undefined && String(params[k]) !== String(tx[k]))) return { ok: false, error: "The bank sets the date and amount of this one. You can change its category and name." };
    const t = readTransaction(state, userId, params, tx);
    if (t.error) return t;
    const today = desk.todayOf(params), moved = tx.movedBalance;
    if (moved) moveBalance(state, userId, tx, today, -1);
    Object.assign(tx, t.fields);
    if (moved && tx.accountId) moveBalance(state, userId, tx, today);
    saveStateIfAvailable();
    return { ok: true, result: { transaction: tx } };
  });

  registerLensAction("finance", "transactions-recategorise", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const category = String(params.category || "").trim();
    if (!category) return { ok: false, error: "category required" };
    const ledger = peek(state, "ledger", userId);
    const t = ledger.find(x => x.id === id);
    if (!t) return { ok: false, error: "transaction not found" };
    t.category = category;
    t.autoCategorised = false;
    t.categorySource = "manual";
    saveStateIfAvailable();
    return { ok: true, result: { transaction: t } };
  });

  registerLensAction("finance", "transactions-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    if (!dropTransaction(state, userId, id, desk.todayOf(params))) return { ok: false, error: "transaction not found" };
    // A bill settled by this transaction stays paid; it only loses the link.
    for (const b of peek(state, "bills", userId)) for (const p of b.payments || []) if (p.txId === id) { p.txId = null; delete p.madeTx; }
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // One transaction into the books. Accounting keeps the entry; Finance remembers it was sent.
  registerLensAction("finance", "transactions-to-books", async (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const t = peek(state, "ledger", userId).find(x => x.id === String(params.id || ""));
    if (!t) return { ok: false, error: "transaction not found" };
    if (t.bookEntryId) return { ok: true, result: { already: true, entryId: t.bookEntryId, transaction: t } };
    if (desk.isMove(t)) return { ok: false, error: "Moving money between your own accounts is not income or an expense." };
    const books = ((await callLens(ctx, "accounting.coa-list", {}))?.result?.accounts || []).filter((a) => !a.archived);
    const cash = books.find((a) => a.code === "1000") || books.find((a) => a.category === "asset"), spent = t.amount < 0;
    const pool = books.filter((a) => a.category === (spent ? "expense" : "revenue"));
    const word = String(t.category || "").toLowerCase();
    const other = pool.find((a) => a.id === params.bookAccountId) || pool.find((a) => word.length > 3 && a.name.toLowerCase().includes(word)) || pool.find((a) => a.code === (spent ? "6000" : "4000")) || pool[0];
    if (!cash || !other) return { ok: false, error: "Accounting is not available right now" };
    if (params.preview === true) return { ok: true, result: { choices: pool.map((a) => ({ id: a.id, name: a.name })), suggested: other.id } };
    const amount = finRound(Math.abs(t.amount)), leg = (a, debit) => ({ accountId: a.id, debit: debit ? amount : 0, credit: debit ? 0 : amount, memo: t.description.slice(0, 120) });
    const r = await callLens(ctx, "accounting.je-post", { date: t.date, memo: t.description, source: "finance", sourceId: t.id, lines: [leg(other, spent), leg(cash, !spent)] });
    if (!r?.ok) return { ok: false, error: r?.error || "Accounting is not available right now" };
    t.bookEntryId = r.result.entry?.id || "posted"; t.bookAccount = other.name;
    saveStateIfAvailable();
    return { ok: true, result: { entryId: t.bookEntryId, bookAccount: other.name, transaction: t } };
  });

  // ── Item 3: Joint / household shared budgets ───────────────────────
  //
  // A household is kept under the person who started it. Others are invited
  // by username, see nothing until they accept, then add to the same budgets.

  function getHousehold(state, userId) {
    const own = state.households?.get(userId);
    return own || [...(state.households?.values() || [])].find((h) => h.members.some((m) => m.userId === userId && m.status !== "invited")) || null;
  }

  registerLensAction("finance", "household-get", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const month = desk.todayOf(params).slice(0, 7), hh = getHousehold(state, userId);
    const invites = [...(state.households?.values() || [])].filter((h) => h.members.some((m) => m.userId === userId && m.status === "invited"))
      .map((h) => ({ householdId: h.id, name: h.name, from: h.members.find((m) => m.role === "owner")?.name || "Someone" }));
    return { ok: true, result: { household: hh ? householdView(hh, month, userId) : null, invites } };
  });

  registerLensAction("finance", "household-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const name = String(params.name || "").trim().slice(0, 80);
    if (!name) return { ok: false, error: "name required" };
    if (!state.households) state.households = new Map();
    if (getHousehold(state, userId)) return { ok: false, error: "household already exists" };
    const hh = {
      id: uid("hh"), name, ownerId: userId,
      members: [{ userId, name: nameOf(ctx), role: "owner", status: "joined", joinedAt: new Date().toISOString() }],
      sharedBudgets: [],
      createdAt: new Date().toISOString(),
    };
    state.households.set(userId, hh);
    saveStateIfAvailable();
    return { ok: true, result: { household: householdView(hh, desk.todayOf(params).slice(0, 7), userId) } };
  });

  registerLensAction("finance", "household-add-member", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household — create one first" };
    if (hh.ownerId !== userId) return { ok: false, error: "Only the person who started this household can invite people." };
    const handle = String(params.memberId || params.username || "").trim();
    if (!handle) return { ok: false, error: "memberId required" };
    let memberId = handle, name = handle;
    if (ctx?.db) {
      const found = resolveUserByHandle(ctx.db, handle);
      if (found?.userId) { memberId = found.userId; name = found.displayName || found.username || handle; }
      else if (found?.error && found.error !== "unknown user") return { ok: false, error: found.error };
      else if (params.username) return { ok: false, error: "Nobody on Concord has that username." };
    }
    if (hh.members.some(m => m.userId === memberId)) return { ok: false, error: "member already in household" };
    if (hh.members.length >= 12) return { ok: false, error: "A household can have up to 12 people." };
    // Nobody sees or joins shared money until they say yes.
    const member = { userId: memberId, name, role: "member", status: "invited", invitedAt: new Date().toISOString() };
    hh.members.push(member);
    tell(globalThis._concordSTATE, memberId, userId, `${nameOf(ctx) || "Someone"} invited you to share budgets in "${hh.name}". Open Finance, then Budgets, to answer.`);
    saveStateIfAvailable();
    return { ok: true, result: { household: householdView(hh, desk.todayOf(params).slice(0, 7), userId), member } };
  });

  registerLensAction("finance", "household-respond", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = [...(state.households?.values() || [])].find((h) => h.id === String(params.householdId || ""));
    const me = hh?.members.find((m) => m.userId === userId && m.status === "invited");
    if (!me) return { ok: false, error: "That invitation is no longer open." };
    if (typeof params.accept !== "boolean") return { ok: false, error: "Say yes or no to the invitation." };
    if (params.accept) {
      if (getHousehold(state, userId)) return { ok: false, error: "You already share a household. Leave it first." };
      Object.assign(me, { status: "joined", joinedAt: new Date().toISOString(), name: nameOf(ctx) || me.name });
    } else hh.members.splice(hh.members.indexOf(me), 1);
    tell(globalThis._concordSTATE, hh.ownerId, userId, `${nameOf(ctx) || me.name} ${params.accept ? "joined" : "said no to"} "${hh.name}".`);
    saveStateIfAvailable();
    return { ok: true, result: { accepted: params.accept, household: params.accept ? householdView(hh, desk.todayOf(params).slice(0, 7), userId) : null } };
  });

  registerLensAction("finance", "household-remove-member", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household" };
    const memberId = String(params.memberId || "");
    if (memberId === hh.ownerId) return { ok: false, error: "cannot remove the household owner" };
    if (userId !== hh.ownerId && memberId !== userId) return { ok: false, error: "Only the person who started this household can remove someone else." };
    const idx = hh.members.findIndex(m => m.userId === memberId);
    if (idx < 0) return { ok: false, error: "member not found" };
    hh.members.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { household: memberId === userId ? null : householdView(hh, desk.todayOf(params).slice(0, 7), userId), left: memberId === userId } };
  });

  registerLensAction("finance", "household-delete", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = state.households?.get(userId);
    if (!hh) return { ok: false, error: "Only the person who started a household can close it." };
    for (const m of hh.members) if (m.status !== "invited") tell(globalThis._concordSTATE, m.userId, userId, `"${hh.name}" was closed, so its shared budgets are gone.`);
    state.households.delete(userId);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("finance", "household-budget-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household — create one first" };
    const category = String(params.category || "").trim().slice(0, 60);
    const monthlyTarget = moneyOrNull(params.monthlyTarget, 0);
    if (!category) return { ok: false, error: "category required" };
    if (monthlyTarget === null) return badNumber("monthlyTarget", "must be a finite amount >= 0");
    if (hh.sharedBudgets.some((b) => b.category.toLowerCase() === category.toLowerCase())) return { ok: false, error: `Your household already shares a ${category} budget.` };
    const budget = {
      id: uid("shb"), category, monthlyTarget,
      contributions: [], spent: 0,
      createdBy: userId,
      createdAt: new Date().toISOString(),
    };
    hh.sharedBudgets.push(budget);
    saveStateIfAvailable();
    return { ok: true, result: { budget } };
  });

  registerLensAction("finance", "household-budget-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId), i = (hh?.sharedBudgets || []).findIndex((b) => b.id === String(params.budgetId || ""));
    if (i < 0) return { ok: false, error: "shared budget not found" };
    const budget = hh.sharedBudgets[i];
    if (params.entryId) {
      const j = budget.contributions.findIndex((c) => c.id === String(params.entryId));
      if (j < 0) return { ok: false, error: "entry not found" };
      if (budget.contributions[j].memberId !== userId && hh.ownerId !== userId) return { ok: false, error: "You can take back only what you added." };
      budget.contributions.splice(j, 1);
    } else {
      if (budget.createdBy !== userId && hh.ownerId !== userId) return { ok: false, error: "Only the person who made this budget can delete it." };
      hh.sharedBudgets.splice(i, 1);
    }
    saveStateIfAvailable();
    return { ok: true, result: { deleted: true, household: householdView(hh, desk.todayOf(params).slice(0, 7), userId) } };
  });

  registerLensAction("finance", "household-budget-spend", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household" };
    const budget = hh.sharedBudgets.find(b => b.id === String(params.budgetId || ""));
    if (!budget) return { ok: false, error: "shared budget not found" };
    const amount = moneyOrNull(params.amount, 0);
    if (!(amount > 0)) return { ok: false, error: "amount must be positive" };
    const day = params.date ? finIsoDate(params.date) : desk.todayOf(params);
    if (!day) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD)" };
    budget.contributions.push({ id: uid("she"), memberId: userId, amount: finRound(amount), note: String(params.note || "").slice(0, 120), day, at: new Date().toISOString() });
    const view = householdView(hh, day.slice(0, 7), userId).sharedBudgets.find((b) => b.id === budget.id);
    budget.spent = view.spent;
    saveStateIfAvailable();
    return { ok: true, result: { budget: view, remaining: view.remaining, overBudget: view.spent > view.monthlyTarget } };
  });

  // ── Item 4: Credit-score monitoring ───────────────────────────────
  //
  // Real user-reported scores (from their bureau / card issuer). No fake
  // pulls. record-score logs a dated reading; report computes the trend
  // and surfaces the standard five-factor mix the user can input.

  registerLensAction("finance", "credit-score-record", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const score = Math.round(Number(params.score));
    if (Number.isNaN(score) || score < 300 || score > 850) return { ok: false, error: "score must be 300-850" };
    const bureau = ["equifax", "experian", "transunion", "vantagescore", "fico"].includes(params.bureau) ? params.bureau : "fico";
    const history = ensureBucket(state, "creditScores", userId);
    const entry = {
      id: uid("cs"), score, bureau,
      date: params.date || new Date().toISOString().slice(0, 10),
      factors: {
        paymentHistoryPct: clampPct(params.paymentHistoryPct),
        utilisationPct: clampPct(params.utilisationPct),
        creditAgeMonths: Math.max(0, Number(params.creditAgeMonths) || 0),
        inquiries12mo: Math.max(0, Number(params.inquiries12mo) || 0),
        accountMix: Math.max(0, Number(params.accountMix) || 0),
      },
      recordedAt: new Date().toISOString(),
    };
    history.push(entry);
    history.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("finance", "credit-score-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const history = peek(state, "creditScores", userId);
    const idx = history.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "entry not found" };
    history.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("finance", "credit-score-report", (ctx, _a, _p = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const history = peek(state, "creditScores", userId);
    if (history.length === 0) {
      return { ok: true, result: { history: [], latest: null, notes: "No credit-score readings logged yet." } };
    }
    const latest = history[history.length - 1];
    const first = history[0];
    const delta = latest.score - first.score;
    const prior = history.length >= 2 ? history[history.length - 2] : null;
    const band = latest.score >= 800 ? "exceptional"
      : latest.score >= 740 ? "very good"
      : latest.score >= 670 ? "good"
      : latest.score >= 580 ? "fair" : "poor";
    const advice = [];
    const f = latest.factors || {};
    if (f.utilisationPct != null && f.utilisationPct > 30) advice.push(`Recorded utilisation is ${f.utilisationPct}%, above the 30% level commonly cited in scoring models.`);
    if (f.inquiries12mo != null && f.inquiries12mo >= 3) advice.push(`${f.inquiries12mo} hard inquiries recorded in 12 months.`);
    if (f.paymentHistoryPct != null && f.paymentHistoryPct < 100) advice.push(`Recorded on-time payment rate is ${f.paymentHistoryPct}%.`);
    return {
      ok: true,
      result: {
        history,
        source: "Scores reported by you from your bureau or issuer — Concord does not pull credit reports.",
        latest, band,
        delta, deltaFromPrior: prior ? latest.score - prior.score : 0,
        advice,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Item 5: Cash-flow Sankey + month-over-month trend ─────────────
  //
  // Built from the user's real ledger. Sankey: Income → Net → category
  // outflows. monthly-trend: per-month income/spend/net series.

  registerLensAction("finance", "cashflow-sankey", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const month = params.month ? String(params.month) : null;
    const txns = peek(state, "ledger", userId).filter(t => !month || String(t.date).slice(0, 7) === month);
    const { income, spend: totalSpend, byCategory } = desk.flows(txns);
    const nodes = [{ id: "income", label: "Income" }], links = [];
    const left = finRound(income - totalSpend), shortfall = finRound(Math.max(0, totalSpend - income)), fromIncome = finRound(Math.min(income, totalSpend));
    if (totalSpend > 0) nodes.push({ id: "spending", label: "Spending" });
    if (fromIncome > 0) links.push({ source: "income", target: "spending", value: fromIncome });
    if (left > 0) { nodes.push({ id: "savings", label: "Left over" }); links.push({ source: "income", target: "savings", value: left }); }
    if (shortfall > 0) {
      // Spending beyond recorded income has its own source, so the flows add up
      // without inventing income that is not in the records.
      nodes.push({ id: "shortfall", label: "Beyond recorded income" });
      links.push({ source: "shortfall", target: "spending", value: shortfall });
    }
    for (const c of byCategory) { nodes.push({ id: `cat:${c.category}`, label: c.category }); links.push({ source: "spending", target: `cat:${c.category}`, value: c.amount }); }
    return {
      ok: true,
      result: { nodes, links, income, totalSpend, netCashFlow: left, shortfall, transactionCount: txns.length, basis: month ? `Recorded transactions in ${month}.` : "All recorded transactions.", month },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("finance", "monthly-trend", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const months = Math.max(2, Math.min(24, Number(params.months) || 12)), now = desk.todayOf(params).slice(0, 7);
    const byMonth = new Map();
    for (const t of peek(state, "ledger", userId)) {
      const m = String(t.date).slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m)) continue;
      if (!byMonth.has(m)) byMonth.set(m, []);
      byMonth.get(m).push(t);
    }
    const series = [...byMonth].sort((a, b) => a[0].localeCompare(b[0])).slice(-months).map(([month, rows]) => {
      const { income, spend } = desk.flows(rows);
      return { month, income, spend, net: finRound(income - spend), savingsRate: income > 0 ? Math.round(((income - spend) / income) * 1000) / 10 : null, partial: month === now };
    });
    // A month that is still running would drag the average down.
    const full = series.some((s) => !s.partial) ? series.filter((s) => !s.partial) : series;
    const avg = (k) => full.length ? full.reduce((s, m) => s + m[k], 0) / full.length : 0;
    return { ok: true, result: { series, avgMonthlySpend: finRound(avg("spend")), avgMonthlyIncome: finRound(avg("income")), avgNet: finRound(avg("income") - avg("spend")) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Item 6: Bill-pay reminders + payment notifications ────────────

  registerLensAction("finance", "bill-reminders", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params), leadDays = Math.max(0, Math.min(31, Number(params.leadDays ?? 5) || 0));
    const reminders = [];
    for (const bill of peek(state, "bills", userId)) {
      const b = billView(bill, today);
      const status = b.status === "overdue" ? "overdue" : b.paidThisCycle ? "paid" : b.daysUntil != null && b.daysUntil <= leadDays ? "due_soon" : "scheduled";
      if (status === "scheduled") continue;
      const snoozed = !!bill.snoozedUntil && String(bill.snoozedUntil).slice(0, 10) > today, n = Math.abs(b.daysUntil ?? 0), cost = `$${b.amount.toFixed(2)}`;
      reminders.push({
        billId: b.id, name: b.name, amount: b.amount, dueDate: status === "paid" ? b.lastPayment.due : b.nextDue, daysUntil: b.daysUntil, status,
        autopay: !!b.autopay, snoozed,
        notify: !b.autopay && !snoozed && status !== "paid",
        message: status === "overdue" ? `${b.name} was due ${n} day${n === 1 ? "" : "s"} ago, ${cost}`
          : status === "paid" ? `${b.name} is paid`
          : n === 0 ? `${b.name} is due today, ${cost}` : `${b.name} is due in ${n} day${n === 1 ? "" : "s"}, ${cost}`,
      });
    }
    reminders.sort((a, b) => a.daysUntil - b.daysUntil);
    return {
      ok: true,
      result: {
        reminders, actionable: reminders.filter(r => r.notify),
        overdueCount: reminders.filter(r => r.status === "overdue").length,
        dueSoonCount: reminders.filter(r => r.status === "due_soon").length,
        leadDays,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("finance", "bill-reminder-snooze", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const days = Math.max(1, Math.min(14, Math.round(Number(params.days)) || 3));
    const b = peek(state, "bills", userId).find(x => x.id === String(params.id || ""));
    if (!b) return { ok: false, error: "bill not found" };
    b.snoozedUntil = desk.addDays(desk.todayOf(params), days);
    saveStateIfAvailable();
    return { ok: true, result: { bill: b, snoozedUntil: b.snoozedUntil } };
  });

  // A bill, repeating charge or goal date onto the person's Calendar, once.
  registerLensAction("finance", "add-to-calendar", async (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = desk.todayOf(params), id = String(params.id || ""), usd = (n) => `$${Number(n).toFixed(2)}`;
    const links = ensureBucket(state, "calendarLinks", userId);
    let day, title, description, recurrence = null;
    const bill = peek(state, "bills", userId).find((b) => b.id === id), goal = bill ? null : peek(state, "goals", userId).find((g) => g.id === id);
    const sub = bill || goal ? null : subscriptionView(state, userId, today).find((s) => s.id === id);
    if (bill) {
      day = desk.billState(bill, today).nextDue; title = `${bill.name} due, ${usd(bill.amount)}`;
      description = bill.autopay ? "Set to pay itself. From Finance." : "Pay it the way you usually do. From Finance.";
      recurrence = { weekly: { freq: "weekly" }, biweekly: { freq: "weekly", interval: 2 }, monthly: { freq: "monthly" }, annual: { freq: "yearly" } }[bill.cadence];
    } else if (goal) {
      day = goal.targetDate; title = `${goal.name}: ${usd(goal.target)} by today`; description = "Savings goal from Finance.";
      if (!day) return { ok: false, error: "Give this goal a date first." };
    } else if (sub) {
      day = desk.addDays(String(sub.nextEstimated).slice(0, 10), -2); if (day < today) day = today;
      title = `Decide on ${sub.merchant}`; description = `About ${usd(sub.chargeAmount)} is expected on ${String(sub.nextEstimated).slice(0, 10)}. From Finance.`;
    } else return { ok: false, error: "That is not in your Finance." };
    const had = links.find((l) => l.id === id && l.day === day);
    if (had) return { ok: true, result: { already: true, date: had.day, eventId: had.eventId } };
    const r = await callLens(ctx, "calendar.events-create", { title, description, start: `${day}T09:00:00.000Z`, end: `${day}T09:00:00.000Z`, allDay: true, recurrence });
    if (!r?.ok) return { ok: false, error: r?.error || "Calendar is not available right now" };
    links.push({ id, day, eventId: r.result.event.id });
    if (links.length > 500) links.splice(0, links.length - 500);
    if (bill) bill.calendarEventId = r.result.event.id;
    saveStateIfAvailable();
    return { ok: true, result: { date: day, eventId: r.result.event.id, repeats: !!recurrence } };
  });

  // ── Item 7: Custom budget rollover rules + category goals ─────────
  //
  // Each rule attaches to an envelope: rollover mode (full / capped /
  // reset) + an optional savings goal. apply-rollover runs the period
  // close, moving leftover into the next cycle per the rule.

  registerLensAction("finance", "rollover-rules-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const rules = peek(state, "rolloverRules", userId);
    return { ok: true, result: { rules } };
  });

  registerLensAction("finance", "rollover-rule-set", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const envelopeId = String(params.envelopeId || "").trim();
    if (!envelopeId) return { ok: false, error: "envelopeId required" };
    if (!peek(state, "envelopes", userId).some(e => e.id === envelopeId)) return { ok: false, error: "envelope not found" };
    const mode = ["full", "capped", "reset"].includes(params.mode) ? params.mode : "full";
    const cap = moneyOrNull(params.cap, 0), goalTarget = moneyOrNull(params.goalTarget, 0);
    if (cap === null) return badNumber("cap", "must be a finite amount >= 0");
    if (goalTarget === null) return badNumber("goalTarget", "must be a finite amount >= 0");
    const rules = ensureBucket(state, "rolloverRules", userId);
    let rule = rules.find(r => r.envelopeId === envelopeId);
    if (rule) Object.assign(rule, { mode, cap, goalTarget, updatedAt: new Date().toISOString() });
    else rules.push(rule = { id: uid("rr"), envelopeId, mode, cap, goalTarget, createdAt: new Date().toISOString() });
    saveStateIfAvailable();
    return { ok: true, result: { rule } };
  });

  registerLensAction("finance", "rollover-rule-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const rules = peek(state, "rolloverRules", userId);
    const idx = rules.findIndex(r => r.id === id);
    if (idx < 0) return { ok: false, error: "rule not found" };
    rules.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // What each envelope would carry into next month if this month ended now. It
  // is worked out from the records, so asking twice never adds anything twice.
  registerLensAction("finance", "rollover-apply", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(params.month || "")) ? params.month : desk.todayOf(params).slice(0, 7);
    const rules = peek(state, "rolloverRules", userId), ledger = peek(state, "ledger", userId);
    const applied = peek(state, "envelopes", userId).map((env) => {
      const rule = rules.find(r => r.envelopeId === env.id), m = desk.envelopeMonth(env, rule, ledger, month);
      const { carried, toGoal } = desk.splitLeftover(env, rule, m.remaining), accumulated = finRound(m.savedToGoal + toGoal);
      return {
        envelopeId: env.id, category: env.category, leftover: m.remaining, carried, toGoal,
        mode: rule ? rule.mode : (env.rolloverEnabled ? "full" : "reset"), newBalance: carried,
        goalProgress: rule && rule.goalTarget > 0 ? { accumulated, target: rule.goalTarget, pct: Math.min(100, Math.round((accumulated / rule.goalTarget) * 1000) / 10) } : null,
      };
    });
    return { ok: true, result: { applied, month, envelopesProcessed: applied.length } };
  });

  // ── Plaid account linking (read-only, private, fail-closed) ─────────
  // Owner 2026-12-23: "actually link to peoples account privately and
  // securely". Architecture: Plaid Link in the browser (bank password goes
  // to Plaid, never Concord) → public_token → server exchange → access
  // token encrypted AES-256-GCM at rest, never returned to the client.
  // Products: transactions (+ balances via accounts/get). No payment
  // initiation exists. Not configured → honest state, manual still works.
  // There is no webhook: sync runs when the person opens Finance or asks.

  function finUserId(ctx) { return ctx?.actor?.userId || ctx?.userId || null; }
  function plaidItems(state, userId) { return ensureBucket(state, "plaidItems", userId); }
  function financeAudit(state, userId, event, detail = {}) {
    const log = ensureBucket(state, "financeAudit", userId);
    log.push({ event, at: new Date().toISOString(), ...detail });
    if (log.length > 100) log.splice(0, log.length - 100);
  }
  function sanitizePlaidItem(state, userId, item) {
    const accounts = ensureBucket(state, "accounts", userId)
      .filter(a => a.plaidItemLocalId === item.id)
      .map(({ plaidAccountId, plaidItemLocalId, accessTokenEnc, ...rest }) => rest);
    return {
      id: item.id,
      institutionName: item.institutionName,
      environment: item.environment,
      sandbox: item.environment === "sandbox",
      status: item.status,
      createdAt: item.createdAt,
      lastSyncAt: item.lastSyncAt || null,
      lastError: item.lastError || null,
      accounts,
    };
  }
  function upsertPlaidAccounts(state, userId, item, plaidAccounts, asOf) {
    const accounts = ensureBucket(state, "accounts", userId);
    const out = [];
    for (const raw of plaidAccounts || []) {
      const mapped = mapPlaidAccount(raw, { itemLocalId: item.id, institutionName: item.institutionName, asOf });
      let acct = accounts.find(a => a.plaidItemLocalId === item.id && a.plaidAccountId === mapped.plaidAccountId);
      if (!acct) {
        acct = { id: uid("acct"), linkedAt: asOf };
        accounts.push(acct);
      }
      Object.assign(acct, mapped);
      out.push(acct);
    }
    return out;
  }
  function plaidNotConfigured() {
    return {
      ok: false,
      error: "Linking a bank isn't available here yet. You can import a statement or add accounts yourself.",
      code: "PLAID_NOT_CONFIGURED",
    };
  }

  registerLensAction("finance", "plaid-status", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx);
    const cfg = plaidConfig();
    return { ok: true, result: {
      configured: cfg.configured,
      // Setting names are for whoever runs the server, not for everyone.
      missing: runsServer(ctx) ? cfg.missing : [],
      environment: cfg.environment,
      sandbox: cfg.sandbox,
      products: ["transactions", "balances"],
      readOnly: true,
      consent: "Concord reads balances and transactions only. Your bank password goes to Plaid, never to Concord. Concord cannot move money, pay bills, or trade. Revoke anytime; disconnecting deletes the stored access token.",
      items: userId ? peek(state, "plaidItems", userId).map(i => sanitizePlaidItem(state, userId, i)) : [],
      audit: userId ? peek(state, "financeAudit", userId).slice(-20) : [],
    } };
  });

  registerLensAction("finance", "plaid-link-token", async (ctx, _a, _p = {}) => {
    const userId = finUserId(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "Sign in to link an account." };
    const client = createPlaidClient();
    if (!client.config.configured) return plaidNotConfigured();
    try {
      const r = await client.linkTokenCreate(userId);
      return { ok: true, result: {
        linkToken: r.link_token, expiration: r.expiration || null,
        environment: client.config.environment, sandbox: client.config.sandbox,
      } };
    } catch (e) {
      return { ok: false, error: e.message, code: e.code || "PLAID_ERROR" };
    }
  });

  registerLensAction("finance", "plaid-exchange", async (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "Sign in to link an account." };
    const publicToken = String(params.publicToken || "").trim();
    if (!publicToken) return { ok: false, error: "publicToken required" };
    const client = createPlaidClient();
    // Fail closed BEFORE consuming the public token: no encryption key,
    // no exchange, nothing stored in plaintext.
    if (!client.config.configured) return plaidNotConfigured();
    try {
      const exchanged = await client.exchangePublicToken(publicToken);
      const enc = encryptFinanceSecret(exchanged.access_token);
      if (!enc) return { ok: false, error: "Encryption key unavailable — refusing to store a Plaid access token in plaintext.", code: "ENCRYPTION_UNAVAILABLE" };
      const institutionName = String(params.institution?.name || "Linked institution").slice(0, 120);
      const items = plaidItems(state, userId);
      let item = items.find(i => i.plaidItemId === exchanged.item_id);
      const now = new Date().toISOString();
      if (!item) {
        item = { id: uid("plink"), plaidItemId: exchanged.item_id, createdAt: now, cursor: null };
        items.push(item);
      }
      item.institutionName = institutionName;
      item.institutionId = params.institution?.institutionId ? String(params.institution.institutionId).slice(0, 80) : null;
      item.environment = client.config.environment;
      item.status = "linked";
      item.accessTokenEnc = enc;
      item.lastError = null;
      const acctRes = await client.accountsGet(exchanged.access_token);
      const accounts = upsertPlaidAccounts(state, userId, item, acctRes.accounts, now);
      item.lastSyncAt = now;
      markWorth(state, userId, desk.todayOf(params));
      financeAudit(state, userId, "link", { itemId: item.id, institutionName, environment: item.environment, accountCount: accounts.length });
      saveStateIfAvailable();
      const clean = sanitizePlaidItem(state, userId, item);
      return { ok: true, result: {
        item: clean, accounts: clean.accounts,
        note: item.environment === "sandbox"
          ? "Sandbox institution linked (test data, not a real bank). Balances are as reported by Plaid at link time; sync to pull transactions."
          : "Institution linked read-only via Plaid. Balances are as reported by Plaid at link time; sync to pull transactions.",
      } };
    } catch (e) {
      return { ok: false, error: e.message, code: e.code || "PLAID_ERROR" };
    }
  });

  registerLensAction("finance", "plaid-sync", async (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "Sign in to sync." };
    const item = plaidItems(state, userId).find(i => i.id === String(params.itemId || ""));
    if (!item) return { ok: false, error: "Linked institution not found for your account." };
    const client = createPlaidClient();
    if (!client.config.configured) return plaidNotConfigured();
    const accessToken = decryptFinanceSecret(item.accessTokenEnc);
    if (!accessToken) return { ok: false, error: "Stored Plaid token could not be decrypted (encryption key changed or missing). Disconnect and link again.", code: "TOKEN_UNREADABLE" };
    try {
      const now = new Date().toISOString();
      const acctRes = await client.accountsGet(accessToken);
      upsertPlaidAccounts(state, userId, item, acctRes.accounts, now);
      const accounts = ensureBucket(state, "accounts", userId);
      const localIdByPlaid = new Map(accounts.filter(a => a.plaidItemLocalId === item.id).map(a => [a.plaidAccountId, a.id]));
      const ledger = ensureBucket(state, "ledger", userId);
      let added = 0, modified = 0, removed = 0, cursor = item.cursor || null, pages = 0;
      let hasMore = true;
      while (hasMore && pages < 20) {
        const page = await client.transactionsSync(accessToken, cursor);
        pages++;
        for (const raw of page.added || []) {
          const mapped = mapPlaidTransaction(raw, { localAccountId: localIdByPlaid.get(String(raw.account_id)) || null });
          if (mapped.pendingTransactionId) {
            const pi = ledger.findIndex(t => t.externalId === mapped.pendingTransactionId);
            if (pi >= 0) ledger.splice(pi, 1);
          }
          const existing = ledger.find(t => t.externalId === mapped.externalId);
          if (existing) {
            const keepCategory = existing.categorySource === "manual" ? existing.category : mapped.category;
            Object.assign(existing, mapped, { id: existing.id, category: keepCategory, categorySource: existing.categorySource === "manual" ? "manual" : mapped.categorySource, ingestedAt: existing.ingestedAt, syncedAt: now });
            modified++;
          } else {
            ledger.push({ id: uid("tx"), ...mapped, ingestedAt: now, syncedAt: now });
            added++;
          }
        }
        for (const raw of page.modified || []) {
          const mapped = mapPlaidTransaction(raw, { localAccountId: localIdByPlaid.get(String(raw.account_id)) || null });
          const existing = ledger.find(t => t.externalId === mapped.externalId);
          if (existing) {
            const keepCategory = existing.categorySource === "manual" ? existing.category : mapped.category;
            Object.assign(existing, mapped, { id: existing.id, category: keepCategory, categorySource: existing.categorySource === "manual" ? "manual" : mapped.categorySource, ingestedAt: existing.ingestedAt, syncedAt: now });
            modified++;
          } else {
            ledger.push({ id: uid("tx"), ...mapped, ingestedAt: now, syncedAt: now });
            added++;
          }
        }
        for (const rem of page.removed || []) {
          const idx = ledger.findIndex(t => t.externalId === `plaid:${rem.transaction_id}`);
          if (idx >= 0) { ledger.splice(idx, 1); removed++; }
        }
        cursor = page.next_cursor || cursor;
        item.cursor = cursor;
        hasMore = !!page.has_more;
      }
      item.lastSyncAt = now;
      item.status = "linked";
      item.lastError = null;
      markWorth(state, userId, desk.todayOf(params));
      financeAudit(state, userId, "sync", { itemId: item.id, added, modified, removed });
      saveStateIfAvailable();
      return { ok: true, result: {
        added, modified, removed, syncedAt: now,
        item: sanitizePlaidItem(state, userId, item),
        note: "Balances and transactions synced read-only via Plaid. Pending rows are labelled pending until they post.",
      } };
    } catch (e) {
      item.status = e.code === "ITEM_LOGIN_REQUIRED" ? "needs_reauth" : "sync_error";
      item.lastError = { code: e.code || "PLAID_ERROR", message: e.message, at: new Date().toISOString() };
      financeAudit(state, userId, "sync_error", { itemId: item.id, code: item.lastError.code });
      saveStateIfAvailable();
      return { ok: false, error: e.message, code: e.code || "PLAID_ERROR" };
    }
  });

  async function plaidDisconnectOne(state, userId, item, deleteImported) {
    const client = createPlaidClient();
    let plaidRemoved = false, plaidError = null;
    const accessToken = decryptFinanceSecret(item.accessTokenEnc);
    if (accessToken && client.config.configured) {
      try { await client.itemRemove(accessToken); plaidRemoved = true; }
      catch (e) { plaidError = { code: e.code || "PLAID_ERROR", message: e.message }; }
    } else {
      plaidError = { code: "TOKEN_UNREADABLE_OR_NOT_CONFIGURED", message: "Could not call Plaid item/remove; local token deleted anyway at your request." };
    }
    const accounts = ensureBucket(state, "accounts", userId);
    const itemAccountIds = accounts.filter(a => a.plaidItemLocalId === item.id).map(a => a.id);
    let deletedAccounts = 0, deletedTransactions = 0;
    if (deleteImported) {
      const ledger = ensureBucket(state, "ledger", userId);
      for (let i = ledger.length - 1; i >= 0; i--) {
        if (itemAccountIds.includes(ledger[i].accountId) && ledger[i].source === "linked-plaid") { ledger.splice(i, 1); deletedTransactions++; }
      }
      for (let i = accounts.length - 1; i >= 0; i--) {
        if (accounts[i].plaidItemLocalId === item.id) { accounts.splice(i, 1); deletedAccounts++; }
      }
    } else {
      for (const a of accounts) {
        if (a.plaidItemLocalId !== item.id) continue;
        a.provider = "manual";
        a.status = "manual";
        a.convertedFromPlaidAt = new Date().toISOString();
        delete a.plaidAccountId;
        delete a.plaidItemLocalId;
      }
      const ledger = ensureBucket(state, "ledger", userId);
      for (const t of ledger) {
        if (itemAccountIds.includes(t.accountId) && t.source === "linked-plaid") {
          t.sourceLabel = "Imported via Plaid (disconnected — kept at your choice)";
        }
      }
    }
    const items = plaidItems(state, userId);
    const idx = items.findIndex(i => i.id === item.id);
    if (idx >= 0) items.splice(idx, 1); // deletes accessTokenEnc with the item
    financeAudit(state, userId, "revoke", { itemId: item.id, plaidRemoved, deleteImported: !!deleteImported, deletedAccounts, deletedTransactions });
    saveStateIfAvailable();
    return { plaidRemoved, plaidError, deletedAccounts, deletedTransactions };
  }

  registerLensAction("finance", "plaid-disconnect", async (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "Sign in to disconnect." };
    const item = plaidItems(state, userId).find(i => i.id === String(params.itemId || ""));
    if (!item) return { ok: false, error: "Linked institution not found for your account." };
    const r = await plaidDisconnectOne(state, userId, item, !!params.deleteImported);
    return { ok: true, result: {
      ...r,
      note: r.plaidRemoved
        ? "Disconnected at Plaid and the stored access token was deleted from Concord."
        : "Removed from Concord and the stored access token was deleted, but Plaid removal was not confirmed — revoke Concord in your bank/Plaid settings too.",
    } };
  });

  registerLensAction("finance", "plaid-delete-all-data", async (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "Sign in first." };
    if (params.confirm !== "DELETE") return { ok: false, error: "Type DELETE to confirm deleting linked financial data." };
    const items = [...plaidItems(state, userId)];
    let deletedAccounts = 0, deletedTransactions = 0, plaidRemovedCount = 0;
    for (const item of items) {
      const r = await plaidDisconnectOne(state, userId, item, true);
      deletedAccounts += r.deletedAccounts;
      deletedTransactions += r.deletedTransactions;
      if (r.plaidRemoved) plaidRemovedCount++;
    }
    financeAudit(state, userId, "delete_all_linked_data", { items: items.length, deletedAccounts, deletedTransactions });
    saveStateIfAvailable();
    return { ok: true, result: {
      itemsDisconnected: items.length, plaidRemovedCount, deletedAccounts, deletedTransactions,
      note: "All linked institutions disconnected, stored tokens deleted, and imported linked accounts/transactions deleted. Manual records were not touched.",
    } };
  });

  // ── Insights: factual, traceable, no advice ─────────────────────────
  registerLensAction("finance", "finance-insights", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx) || "anon";
    const today = desk.todayOf(params), month = today.slice(0, 7), prefs = prefsOf(state, userId);
    const accounts = accountRows(state, userId), ledger = peek(state, "ledger", userId);
    const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
    const lowThreshold = num(params.lowBalanceThreshold) ?? num(prefs.lowBalance), largeThreshold = num(params.largeTransactionThreshold) ?? num(prefs.largeTransaction);
    const warnPct = Math.min(100, Math.max(1, num(params.envelopeWarnPct) ?? 90));
    const fmt = (n) => `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const sayDay = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...(String(d).slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
    const insights = [], say = (kind, severity, room, title, detail, basis, records) => insights.push({ kind, severity, room, title, detail, basis, records });
    const ready = accounts.filter((a) => a.kind === "checking" || a.kind === "savings");

    const bills = peek(state, "bills", userId).map((b) => billView(b, today));
    for (const b of bills.filter((x) => x.status === "overdue" && !(x.snoozedUntil > today))) say("bill_overdue", "attention", "bills", `${b.name} was due ${sayDay(b.nextDue)}`, `${fmt(b.amount)} with no payment recorded for that day.`, "The bill's due days against the payments you recorded.", [{ bill: b.name, due: b.nextDue, amount: b.amount }]);
    // Every payment due in the next two weeks, so a weekly bill counts each time.
    const until = desk.addDays(today, 14), upcoming = [];
    for (const raw of peek(state, "bills", userId)) {
      const paid = new Set(desk.paymentsOf(raw).map((p) => p.due));
      for (const due of desk.dueDays(raw, today, until)) if (!paid.has(due)) upcoming.push({ name: raw.name, amount: raw.amount, dueDate: due, daysUntil: desk.daysBetween(today, due) });
    }
    const upcomingTotal = finRound(upcoming.reduce((s, b) => s + b.amount, 0)), liquid = finRound(ready.reduce((s, a) => s + Math.max(0, a.balance), 0));
    if (upcoming.length && upcomingTotal > liquid) {say("bills_vs_balance", "attention", "bills", `Bills due in 14 days come to ${fmt(upcomingTotal)}; checking and savings hold ${fmt(liquid)}`,
      `${upcoming.map(b => `${b.name} ${fmt(b.amount)} due ${sayDay(b.dueDate)}`).join("; ")}. The gap is ${fmt(upcomingTotal - liquid)}. Pay still to come is not counted.`,
      "Unpaid bills due within 14 days, against the checking and savings balances on record.", upcoming);}
    if (lowThreshold != null) {for (const a of ready.filter((x) => x.balance < lowThreshold)) {say("low_balance", "attention", "overview", `${a.name} is at ${a.balance < 0 ? "-" : ""}${fmt(a.balance)}, under your ${fmt(lowThreshold)} line`,
      `${a.institution}${a.mask ? ` ····${a.mask}` : ""}, balance ${a.provider === "plaid" ? `from your bank on ${String(a.balanceAsOf || "").slice(0, 10)}` : "as you recorded it"}.`,
      "The line you set, against the balance on record.", [{ account: a.name, balance: a.balance, balanceAsOf: a.balanceAsOf || null }]);}}

    for (const e of envelopeView(state, userId, month).envelopes) {
      const room = finRound(e.planned + e.carriedIn);
      if (room <= 0) continue;
      const rec = [{ category: e.category, planned: e.planned, carriedIn: e.carriedIn, spent: e.spentThisMonth }], basis = `Transactions in ${month} sorted into ${e.category}, with refunds taken off.`;
      if (e.remaining < 0) say("envelope_overspend", "attention", "budgets", `${e.category} is ${fmt(e.remaining)} over`, `${fmt(e.spentThisMonth)} spent from ${fmt(room)}${e.carriedIn ? ", including what came over from last month" : ""}.`, basis, rec);
      else if (e.spentThisMonth >= room * warnPct / 100) say("envelope_near_limit", "info", "budgets", `${e.category} is ${Math.round(e.spentThisMonth / room * 100)}% used`, `${fmt(e.remaining)} left of ${fmt(room)} this month.`, basis, rec);
    }

    const since = desk.addDays(today, -30), recent = ledger.filter(t => String(t.date) >= since), groups = new Map();
    for (const t of recent) {
      const key = `${t.date}|${t.amount}|${t.accountId || ""}|${String(t.description || "").toLowerCase().replace(/\s+/g, " ").trim()}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    for (const rows of groups.values()) {
      if (rows.length < 2 || (rows.length === 2 && rows.some(t => t.pending) && rows.some(t => !t.pending))) continue; // a pending charge and its final one are the same purchase
      say("possible_duplicate", "info", "budgets", `${rows[0].description} ${fmt(rows[0].amount)} appears ${rows.length} times on ${sayDay(rows[0].date)}`, "It may be a real repeat purchase or the same one twice.", "Same day, amount, account and description in the last 30 days.",
        rows.map(t => ({ id: t.id, date: t.date, description: t.description, amount: t.amount, source: t.source || "manual" })));
    }
    // Rent and pay are large every month. Only a large amount nobody expects is worth a look.
    const known = subscriptionView(state, userId, today), pays = new Set(bills.flatMap((b) => desk.paymentsOf(b).map((p) => p.txId)).filter(Boolean));
    const expected = (t) => pays.has(t.id) || known.some((k) => k.ids.includes(t.id))
      || (t.amount > 0 && ledger.some((o) => o.amount > 0 && o.date < t.date && normaliseMerchant(o.description) === normaliseMerchant(t.description) && Math.abs(o.amount - t.amount) <= t.amount * 0.1));
    if (largeThreshold > 0) {for (const t of recent.filter(t => Math.abs(t.amount) >= largeThreshold && !desk.isMove(t) && !expected(t)).slice(0, 5)) {say("large_transaction", "info", "budgets", `${t.description} ${fmt(t.amount)} on ${sayDay(t.date)}`,
      `${t.amount < 0 ? "Spending" : "Money in"} at or above your ${fmt(largeThreshold)} line, in ${t.category || "Other"}${t.pending ? ", still pending" : ""}.`, "The line you set, over the last 30 days.", [{ id: t.id, date: t.date, description: t.description, amount: t.amount, category: t.category || null, pending: !!t.pending }]);}}

    for (const g of goalView(state, userId, today)) {
      if (!g.contributionCount || g.remaining <= 0) continue;
      say("goal_pacing", "info", "goals", `${g.name}: ${fmt(g.saved)} of ${fmt(g.target)} saved`,
        g.recentTotal > 0 ? `${fmt(g.recentTotal)} added in the last 35 days. At that pace it takes about ${Math.ceil(g.remaining / g.recentTotal)} more month${Math.ceil(g.remaining / g.recentTotal) === 1 ? "" : "s"}, an estimate and not a promise.` : "Nothing added in the last 35 days, so no pace is worked out.",
        "What you recorded putting in. The monthly plan is not counted as progress.", [{ goal: g.name, saved: g.saved, target: g.target, contributions: g.contributionCount }]);
    }
    const debts = accounts.filter(a => a.balance < 0);
    if (debts.length) {say("debt_on_record", "info", "estimates", `${fmt(debts.reduce((s, a) => s + a.balance, 0))} owed across ${debts.length} account${debts.length === 1 ? "" : "s"}`,
      `${debts.map(a => `${a.name} ${fmt(a.balance)}${a.creditLimit ? ` of ${fmt(a.creditLimit)} limit` : ""}`).join("; ")}.`, "Balances on record. No interest rate is assumed.", debts.map(a => ({ account: a.name, balance: a.balance, creditLimit: a.creditLimit || null })));}

    const subs = subscriptionView(state, userId, today), live = subs.filter((s) => s.status !== "cancelled" && !s.lapsed && !s.billId);
    for (const s of subs.filter((x) => x.chargedAfterCancel)) say("charged_after_cancel", "attention", "subscriptions", `${s.merchant} charged you again on ${sayDay(s.lastChargedAt)}`, `You marked it cancelled on ${sayDay(s.decidedOn)}.`, "A charge dated after the day you marked it cancelled.", [{ merchant: s.merchant, lastChargedAt: s.lastChargedAt }]);
    for (const s of live.filter((x) => x.priceChange)) say("subscription_price", "attention", "subscriptions", `${s.merchant} went from ${fmt(s.priceChange.from)} to ${fmt(s.priceChange.to)}`, `The new price first came out on ${sayDay(s.priceChange.on)}.`, "The last two amounts on record for this charge.", [{ merchant: s.merchant, ...s.priceChange }]);
    if (live.length) {say("subscriptions_detected", "info", "subscriptions", `${live.length} repeating charge${live.length === 1 ? "" : "s"}, about ${fmt(live.reduce((s, x) => s + x.monthlyAmount, 0))} a month`,
      live.slice(0, 5).map(s => `${s.merchant} ${fmt(s.monthlyAmount)}`).join("; ") + ".", "Two or more charges at a regular gap and a steady amount.", live.map(s => ({ merchant: s.merchant, monthlyAmount: s.monthlyAmount, occurrences: s.occurrences })));}
    insights.sort((a, b) => (a.severity === "attention" ? 0 : 1) - (b.severity === "attention" ? 0 : 1));
    return { ok: true, result: {
      insights, preferences: prefs, generatedAt: new Date().toISOString(),
      disclaimer: "These describe your own records and are not financial advice. Nothing here moves money.",
    } };
  });

  registerLensAction("finance", "preferences-set", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx) || "anon", next = {};
    for (const k of ["lowBalance", "largeTransaction"]) {
      if (params[k] === undefined) continue;
      const v = params[k] === null || params[k] === "" ? null : moneyOrNull(params[k], null);
      if (v === null && params[k] !== null && params[k] !== "") return badNumber(k, "must be a finite amount >= 0");
      next[k] = v;
    }
    if (params.holdingsInAccounts !== undefined) next.holdingsInAccounts = params.holdingsInAccounts === null ? null : params.holdingsInAccounts === true;
    setPrefs(state, userId, next);
    if (next.holdingsInAccounts !== undefined) markWorth(state, userId, desk.todayOf(params));
    saveStateIfAvailable();
    return { ok: true, result: { preferences: prefsOf(state, userId) } };
  });

  // The month in one look: what came in, what went out, and what still needs a person.
  registerLensAction("finance", "month-review", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx) || "anon";
    return { ok: true, result: reviewOf(state, userId, desk.todayOf(params), params.month) };
  });
  registerLensAction("finance", "month-review-save", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx) || "anon", r = reviewOf(state, userId, desk.todayOf(params), params.month);
    if (!r.transactionCount && !peek(state, "accounts", userId).length) return { ok: false, error: "There is nothing recorded to review yet." };
    const list = ensureBucket(state, "reviews", userId), at = list.findIndex((x) => x.month === r.month);
    const review = { month: r.month, income: r.income, spend: r.spend, net: r.net, netWorth: r.netWorth, open: r.steps.reduce((s, x) => s + x.count, 0), note: String(params.note || "").trim().slice(0, 500), reviewedOn: desk.todayOf(params) };
    if (at >= 0) list[at] = review; else list.push(review);
    list.sort((a, b) => a.month.localeCompare(b.month)); if (list.length > 240) list.shift();
    saveStateIfAvailable();
    return { ok: true, result: { review } };
  });

  // ── FX reference rates (read-only, sourced, timestamped) ────────────
  registerLensAction("finance", "fx-rates", async (ctx, _a, params = {}) => {
    const base = String(params.base || "USD").toUpperCase().slice(0, 3);
    const symbols = Array.isArray(params.symbols) && params.symbols.length
      ? params.symbols.map(s => String(s).toUpperCase().slice(0, 3)).slice(0, 20)
      : ["EUR", "GBP", "JPY", "CAD", "AUD", "CHF", "CNY", "MXN"];
    const r = await getFrankfurterLatest({ base, symbols });
    if (!r.ok || !r.data?.rates) {
      return { ok: false, error: "ECB reference rates are unavailable right now — no rate is shown rather than a stale or invented one.", code: "FX_UNAVAILABLE" };
    }
    return { ok: true, result: {
      base: r.data.base || base,
      date: r.data.date || null,
      retrievedAt: new Date().toISOString(),
      source: "European Central Bank reference rates via Frankfurter",
      rates: r.data.rates,
      note: "Reference rates for information only — not a quote, not advice, and no currency is exchanged here.",
    } };
  });

  // feed — ingest real ECB foreign-exchange reference rates from the
  // Frankfurter API as visible DTUs. Free, no key.
  registerLensAction("finance", "feed", async (ctx, _a, params = {}) => {
    const s = getFinState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 12)));
    try {
      // Shared feed-cache read (ECB rates change once a day: 1 h TTL). Each DTU carries ECB's own publication
      // date (data.date), so a stale cache entry is still labelled with its true "as of" date.
      const r = await getFrankfurterLatest({ base: "USD" });
      if (!r.ok) return { ok: false, error: `frankfurter ${r.httpStatus ?? r.reason}` };
      const data = r.data;
      const rates = data?.rates && typeof data.rates === "object" ? data.rates : {};
      const entries = Object.entries(rates).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const [code, rate] of entries) {
        const id = `fx_USD_${code}_${data.date}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const title = `FX rate: USD/${code} = ${rate} (${data.date})`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\n1 USD = ${rate} ${code}\nAs of: ${data.date}\nSource: European Central Bank reference rates (Frankfurter API)`,
          tags: ["finance", "feed", "forex", "ecb"],
          source: "frankfurter-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { base: "USD", quote: code, rate, date: data.date },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveStateIfAvailable();
      return { ok: true, result: { ingested, skipped, source: "ecb-fx-rates", dtuIds } };
    } catch (e) {
      return { ok: false, error: `frankfurter unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}

// ─── helpers ──────────────────────────────────────────────────────────

function filterByRange(snapshots, range) {
  const days = range === "1M" ? 30 : range === "6M" ? 180 : range === "1Y" ? 365 : range === "5Y" ? 365 * 5 : Infinity;
  if (days === Infinity) return snapshots;
  const from = desk.addDays(new Date().toISOString().slice(0, 10), -days);
  return snapshots.filter(s => s.date >= from);
}


// detectRecurringCharges — finds recurring subscriptions from a real
// transaction ledger. Groups debits by normalised merchant name; a group
// of ≥2 charges with a roughly-regular gap (monthly / annual / weekly /
// biweekly) and a stable amount is surfaced as a subscription candidate.
function detectRecurringCharges(ledger) {
  const debits = (Array.isArray(ledger) ? ledger : [])
    .filter(t => Number(t.amount) < 0 && t.description && !desk.isMove(t))
    .map(t => ({
      id: t.id || null,
      merchant: normaliseMerchant(t.description),
      raw: String(t.description),
      amount: Math.abs(Number(t.amount)),
      date: t.date || (t.ingestedAt || "").slice(0, 10),
      category: t.category || ruleBasedCategorize(t.description || ""),
    }))
    .filter(t => t.merchant && /^\d{4}-\d{2}-\d{2}$/.test(t.date));

  const groups = new Map();
  for (const d of debits) {
    if (!groups.has(d.merchant)) groups.set(d.merchant, []);
    groups.get(d.merchant).push(d);
  }

  const subs = [];
  for (const [merchant, charges] of groups.entries()) {
    if (charges.length < 2) continue;
    charges.sort((a, b) => a.date.localeCompare(b.date));
    // Median inter-charge gap in days.
    const gaps = [];
    for (let i = 1; i < charges.length; i++) {
      gaps.push((new Date(charges[i].date).getTime() - new Date(charges[i - 1].date).getTime()) / 86400000);
    }
    gaps.sort((a, b) => a - b);
    const medianGap = gaps[Math.floor(gaps.length / 2)];
    let cadence = null;
    if (medianGap >= 5 && medianGap <= 9) cadence = "weekly";
    else if (medianGap >= 11 && medianGap <= 18) cadence = "biweekly";
    else if (medianGap >= 25 && medianGap <= 38) cadence = "monthly";
    else if (medianGap >= 330 && medianGap <= 400) cadence = "annual";
    if (!cadence) continue;
    // Amounts should be stable (within 15% of the median).
    const amounts = charges.map(c => c.amount).sort((a, b) => a - b);
    const medianAmount = amounts[Math.floor(amounts.length / 2)];
    // One price rise in a run of steady charges is still the same subscription.
    const jumps = charges.slice(1).filter((c, i) => Math.abs(c.amount - charges[i].amount) > charges[i].amount * 0.15 + 0.01).length;
    const stable = jumps === 0 || (charges.length >= 3 && jumps <= Math.max(1, Math.floor(charges.length / 6)));
    if (!stable || medianAmount <= 0) continue;
    const last = charges[charges.length - 1];
    const next = desk.nextOn(last.date, cadence);
    const before = charges[charges.length - 2];
    // Only a charge that had been steady has a price to change. Power bills move every month.
    const differs = (x, y) => Math.abs(x.amount - y.amount) > Math.max(0.01, y.amount * 0.01);
    const earlier = charges[charges.length - 3];
    const changed = differs(last, before) && (!earlier || before.amount === earlier.amount);
    // What it costs now is the latest charge, not the middle of old ones.
    const charge = last.amount;
    const monthlyAmount = cadence === "annual" ? charge / 12 : cadence === "weekly" ? charge * 52 / 12 : cadence === "biweekly" ? charge * 26 / 12 : charge;
    subs.push({
      id: `sub_${normaliseMerchant(merchant).replace(/[^a-z0-9]/g, "_")}`,
      merchant: last.raw,
      monthlyAmount: Math.round(monthlyAmount * 100) / 100,
      chargeAmount: Math.round(charge * 100) / 100,
      cadence,
      occurrences: charges.length,
      lastChargedAt: new Date(last.date).toISOString(),
      nextEstimated: new Date(next).toISOString(),
      priceChange: changed ? { from: before.amount, to: last.amount, on: last.date } : null,
      category: last.category,
      status: "active",
      // Evidence: the exact recorded charges this detection came from.
      ids: charges.map(c => c.id).filter(Boolean),
      evidence: charges.map(c => ({ date: c.date, amount: Math.round(c.amount * 100) / 100, description: c.raw })),
    });
  }
  return subs.sort((a, b) => b.monthlyAmount - a.monthlyAmount);
}

// normaliseMerchant — strips trailing transaction codes / store numbers /
// dates so "NETFLIX.COM 8009999999" and "Netflix.com" collapse together.
function normaliseMerchant(desc) {
  return String(desc || "")
    .toLowerCase()
    .replace(/[#*]/g, " ")
    .replace(/\b\d{2,}\b/g, " ")
    .replace(/\b(inc|llc|com|co|ltd|recurring|payment|autopay|subscription)\b/g, " ")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Whole words only, so "attic" is not a phone bill and "Barton" is not a train.
const WORDS = [
  ["Transfer", /\b(transfer|xfer|zelle|venmo cashout|(credit )?card payment|payment (- )?thank you|autopay payment|epayment)\b/],
  ["Income", /\b(payroll|salary|direct dep(osit)?|deposit|wages|interest paid|tax ref(und)?)\b/],
  ["Groceries", /\b(whole foods|trader joe'?s?|safeway|kroger|walmart|costco|aldi|publix|wegmans|albertsons|h-?e-?b|food lion|sprouts|grocery|groceries|supermarket|tesco|sainsbury'?s?|lidl)\b/],
  ["Dining", /\b(restaurant|cafe|coffee|starbucks|dunkin|pizza|sushi|mcdonald'?s?|chipotle|doordash|uber eats|grubhub|taqueria|bakery|burger|diner)\b/],
  ["Transportation", /\b(uber|lyft|taxi|bart|caltrain|mta|metro|parking|toll|amtrak)\b/],
  ["Gas", /\b(shell|chevron|exxon|mobil|bp|arco|sunoco|gas station|gas|fuel)\b/],
  ["Entertainment", /\b(netflix|spotify|disney|disneyplus|hulu|hbo|youtube premium|steam|playstation|xbox|cinema|theater|amc)\b/],
  ["Subscriptions", /\b(aws|google cloud|github|notion|figma|adobe|dropbox|icloud|patreon)\b/],
  ["Bills", /\b(electric|electricity|water|power|energy|comcast|xfinity|verizon|at&t|att|t-mobile|internet|rent|mortgage|insurance|geico|utilities|utility)\b/],
  ["Travel", /\b(united airlines|united air|delta air|delta airlines|american airlines|southwest air|jetblue|airbnb|hotel|marriott|hilton|expedia|airlines?)\b/],
  ["Health", /\b(cvs|walgreens|kaiser|aetna|gym|fitness|pharmacy|dental|dentist|clinic|doctor|hospital)\b/],
  ["Shopping", /\b(amazon|amzn|target|ebay|etsy|best buy|ikea|macy'?s|nike)\b/],
  ["Home", /\b(home depot|lowe'?s|ace hardware)\b/],
  ["Investments", /\b(vanguard|fidelity|schwab|robinhood|investment)\b/],
];
function ruleBasedCategorize(desc) {
  const d = String(desc || "").toLowerCase().slice(0, 300);
  return WORDS.find(([, re]) => re.test(d))?.[0] || "Other";
}

function extractJsonFin(text) {
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const first = body.indexOf("{");
  const last = body.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try { return JSON.parse(body.slice(first, last + 1)); } catch { return null; }
}

// A person's own pattern runs on the server, so one that could run for ever
// (a repeat inside a repeat, or a long chain of them) is refused.
function safePattern(text) {
  if (text.length > 80 || /\)[*+{?]|\\\d/.test(text) || (text.match(/[*+{]/g) || []).length > 3) return false;
  try { new RegExp(text, "i"); return true; } catch { return false; }
}

// The first of a person's rules that fits a description, or null.
function applyRules(rules, description) {
  const lower = String(description || "").toLowerCase().slice(0, 200);
  for (const r of rules) {
    if (r.matchKind === "regex" ? safePattern(r.matchText) && new RegExp(r.matchText, "i").test(lower)
      : r.matchKind === "starts_with" ? lower.startsWith(r.matchText) : lower.includes(r.matchText)) return r.category;
  }
  return null;
}

// clampPct — coerce a possibly-undefined percentage into [0,100] or null.
function clampPct(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (Number.isNaN(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

