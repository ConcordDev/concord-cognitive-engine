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
    // Same rule as monthly-income-set (Ramaj, Oct 28): a negative or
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
    const analyzed = debts.map(d => { const _r = needNums(d, ["balance>=0", "rate>=0", "minimumPayment>0"]); if (_r.missing.length) return { name: d?.name, status: "NOT_COMPUTED", missingInputs: _r.missing, rate: null }; const bal = _r.values.balance; const rate = _r.values.rate; const minPay = _r.values.minimumPayment; const monthsToPayoff = minPay > 0 ? Math.ceil(Math.log(1 / (1 - bal * (rate / 12) / minPay)) / Math.log(1 + rate / 12)) : Infinity; const totalInterest = (monthsToPayoff * minPay) - bal; return { name: d.name, balance: bal, rate: `${(rate * 100).toFixed(1)}%`, minimumPayment: minPay, monthsToPayoff: isFinite(monthsToPayoff) ? monthsToPayoff : 999, totalInterest: Math.round(totalInterest * 100) / 100 }; }).sort((a, b) => (parseFloat(b.rate) || -1) - (parseFloat(a.rate) || -1));
    const computed = analyzed.filter(d => d.status !== "NOT_COMPUTED");
    const notComputedCount = analyzed.length - computed.length;
    const totalDebt = computed.reduce((s, d) => s + d.balance, 0);
    const totalInterest = computed.reduce((s, d) => s + d.totalInterest, 0);
    return { ok: true, result: { debts: analyzed, notComputed: notComputedCount, totalDebt: notComputedCount ? null : Math.round(totalDebt * 100) / 100, totalInterest: notComputedCount ? null : Math.round(totalInterest * 100) / 100, strategy: "Avalanche method — pay highest rate first", firstTarget: computed[0]?.name, monthsToDebtFree: notComputedCount || !computed.length ? null : Math.max(...computed.map(d => d.monthsToPayoff)) } };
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
    const value = moneyOrNull(params.monthlyIncome, 0);
    if (value === null) return badNumber("monthlyIncome", "must be a finite amount >= 0");
    state.monthlyIncome.set(userId, value);
    saveStateIfAvailable();
    return { ok: true, result: { monthlyIncome: value } };
  });

  /**
   * envelopes-list / -create / -delete — YNAB-style envelope budgets.
   */
  registerLensAction("finance", "envelopes-list", (ctx, _artifact, _params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    // Envelope Desk signature: an envelope fills only from recorded
    // transactions — a typed plan moves nothing. Spent is derived here
    // from this month's recorded debits in the envelope's category, so
    // Planned = Spent + Remaining always reconciles.
    const month = new Date().toISOString().slice(0, 7);
    const ledger = (state.ledger && state.ledger.get(userId)) || [];
    const envelopes = (state.envelopes.get(userId) || []).map((env) => {
      const spent = ledger
        .filter((t) => Number(t.amount) < 0
          && String(t.date || "").slice(0, 7) === month
          && String(t.category || "").trim().toLowerCase() === String(env.category).trim().toLowerCase())
        .reduce((sum, t) => sum + Math.abs(Number(t.amount)), 0);
      const spentThisMonth = Math.round(spent * 100) / 100;
      env.spentThisMonth = spentThisMonth;
      return {
        ...env,
        planned: env.monthlyTarget,
        spentThisMonth,
        remaining: Math.round((env.monthlyTarget - spentThisMonth) * 100) / 100,
        spentBasis: `recorded transactions in ${month} categorised ${env.category}`,
      };
    });
    return { ok: true, result: { envelopes, month, monthlyIncome: state.monthlyIncome.get(userId) || 0 } };
  });

  registerLensAction("finance", "envelopes-create", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const category = String(params.category || "").trim();
    const monthlyTarget = moneyOrNull(params.monthlyTarget, 0);
    if (!category) return { ok: false, error: "category required" };
    if (monthlyTarget === null) return badNumber("monthlyTarget", "must be a finite amount >= 0");
    if (!state.envelopes.has(userId)) state.envelopes.set(userId, []);
    const env = {
      id: `env_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      category, monthlyTarget,
      rolloverEnabled: params.rolloverEnabled !== false,
      currentBalance: 0, spentThisMonth: 0,
      createdAt: new Date().toISOString(),
    };
    state.envelopes.get(userId).push(env);
    saveStateIfAvailable();
    return { ok: true, result: { envelope: env } };
  });

  registerLensAction("finance", "envelopes-delete", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const list = state.envelopes.get(userId) || [];
    const idx = list.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "envelope not found" };
    list.splice(idx, 1);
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
        notes: all.length === 0 ? "No snapshots yet. Record one to start tracking net worth." : undefined,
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
    const sectorMax = totalValue > 0 ? Math.max(...Object.values(bySector)) / totalValue * 100 : 0;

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
    if (worstDrift > 5) recommendations.push(`Largest gap from the example target is ${worstDrift.toFixed(1)} percentage points.`);
    if (topHoldingPct > 30) recommendations.push(`Top holding is ${topHoldingPct.toFixed(0)}% of recorded holdings value.`);
    if (sectorMax > 35) recommendations.push(`Largest recorded sector is ${sectorMax.toFixed(0)}% of recorded holdings value.`);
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
    const wages = moneyOrNull(params.wages, 0);
    const otherIncome = moneyOrNull(params.otherIncome, 0);
    const longTermGains = moneyOrNull(params.longTermGains, 0);
    const shortTermGains = moneyOrNull(params.shortTermGains, 0);
    const itemized = moneyOrNull(params.deductions, 0);
    const withholding = moneyOrNull(params.withholding, 0);
    const filing = ["single", "married_jointly", "married_separately", "head_of_household"].includes(params.filing) ? params.filing : "single";

    const STANDARD = {
      single: 16100, married_jointly: 32200, married_separately: 16100, head_of_household: 24150,
    };
    const BRACKETS = {
      single: [
        { rate: 0.10, from: 0, to: 11700 },
        { rate: 0.12, from: 11700, to: 47750 },
        { rate: 0.22, from: 47750, to: 102000 },
        { rate: 0.24, from: 102000, to: 195000 },
        { rate: 0.32, from: 195000, to: 248000 },
        { rate: 0.35, from: 248000, to: 640600 },
        { rate: 0.37, from: 640600, to: null },
      ],
      married_jointly: [
        { rate: 0.10, from: 0, to: 23400 },
        { rate: 0.12, from: 23400, to: 95500 },
        { rate: 0.22, from: 95500, to: 204000 },
        { rate: 0.24, from: 204000, to: 390000 },
        { rate: 0.32, from: 390000, to: 496000 },
        { rate: 0.35, from: 496000, to: 768600 },
        { rate: 0.37, from: 768600, to: null },
      ],
      married_separately: [
        { rate: 0.10, from: 0, to: 11700 },
        { rate: 0.12, from: 11700, to: 47750 },
        { rate: 0.22, from: 47750, to: 102000 },
        { rate: 0.24, from: 102000, to: 195000 },
        { rate: 0.32, from: 195000, to: 248000 },
        { rate: 0.35, from: 248000, to: 384300 },
        { rate: 0.37, from: 384300, to: null },
      ],
      head_of_household: [
        { rate: 0.10, from: 0, to: 16700 },
        { rate: 0.12, from: 16700, to: 63700 },
        { rate: 0.22, from: 63700, to: 102000 },
        { rate: 0.24, from: 102000, to: 195000 },
        { rate: 0.32, from: 195000, to: 248000 },
        { rate: 0.35, from: 248000, to: 640600 },
        { rate: 0.37, from: 640600, to: null },
      ],
    };

    const ordinaryIncome = wages + otherIncome + shortTermGains;
    const deductionUsed = itemized > 0 ? itemized : STANDARD[filing];
    const taxableOrdinary = Math.max(0, ordinaryIncome - deductionUsed);
    const brackets = BRACKETS[filing];
    let remaining = taxableOrdinary;
    let totalTax = 0;
    let marginalRate = 0;
    const bracketBreakdown = [];
    for (const b of brackets) {
      const top = b.to == null ? Infinity : b.to;
      const slice = Math.max(0, Math.min(remaining, top - b.from));
      const taxOnSlice = slice * b.rate;
      bracketBreakdown.push({ rate: b.rate, from: b.from, to: b.to, amount: slice, taxOnSlice });
      totalTax += taxOnSlice;
      if (slice > 0) marginalRate = b.rate;
      remaining = Math.max(0, remaining - slice);
      if (remaining === 0) break;
    }

    // LTCG: simplified — 0/15/20 brackets based on taxable income
    const ltcgRate = taxableOrdinary < 48750 ? 0 : taxableOrdinary < 533400 ? 0.15 : 0.20;
    const ltcgTax = longTermGains * ltcgRate;
    totalTax += ltcgTax;

    const effectiveRate = (wages + otherIncome + longTermGains + shortTermGains) > 0
      ? totalTax / (wages + otherIncome + longTermGains + shortTermGains) : 0;

    const refundOrOwed = withholding - totalTax;
    const refund = refundOrOwed > 0 ? Math.round(refundOrOwed) : null;
    const owed = refundOrOwed < 0 ? Math.round(-refundOrOwed) : null;
    // Factual comparison only — no W-4 advice (Envelope Desk honesty).
    const withholdingRecommendation = refund != null
      ? `Recorded withholding exceeds this estimated tax by $${refund.toLocaleString()}.`
      : owed != null
      ? `This estimated tax exceeds recorded withholding by $${owed.toLocaleString()}.`
      : "Recorded withholding equals this estimated tax.";

    return {
      ok: true,
      result: {
        taxableIncome: Math.round(taxableOrdinary),
        totalTax: Math.round(totalTax * 100) / 100,
        effectiveRate: Math.round(effectiveRate * 1000) / 1000,
        marginalRate,
        brackets: bracketBreakdown,
        refund, owed,
        withholdingRecommendation,
        deductionUsed,
        estimate: true,
        assumptions: [
          `Filing status: ${filing}`,
          `Deduction used: $${deductionUsed.toLocaleString()} (${itemized > 0 ? "itemized amount you entered" : "standard deduction in the compiled table"})`,
          "Compiled federal bracket table in this macro; state tax, credits and other adjustments are not included",
          "Long-term gains taxed at a simplified 0/15/20% step from taxable ordinary income",
        ],
        disclaimer: "Estimate from your inputs — not tax or financial advice.",
        ltcgRate,
        ltcgTax: Math.round(ltcgTax * 100) / 100,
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
  registerLensAction("finance", "subscriptions-detect", (ctx, _artifact, _params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const ledger = ensureBucket(state, "ledger", userId);
    // Manual user-marked cancellations persist across re-detection.
    const cancelled = state.subscriptions.get(userId) || [];
    const cancelledIds = new Set(cancelled.filter(s => s.status === "cancelled").map(s => s.id));

    const detected = detectRecurringCharges(ledger);
    for (const s of detected) {
      if (cancelledIds.has(s.id)) s.status = "cancelled";
    }
    state.subscriptions.set(userId, detected);
    saveStateIfAvailable();
    return { ok: true, result: { subscriptions: detected } };
  });

  registerLensAction("finance", "subscriptions-cancel", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    // Detect against the current ledger so the cancel target is fresh.
    const ledger = ensureBucket(state, "ledger", userId);
    const subs = detectRecurringCharges(ledger);
    const sub = subs.find(s => s.id === id);
    if (!sub) return { ok: false, error: "subscription not found" };
    sub.status = "cancelled";
    state.subscriptions.set(userId, subs);
    saveStateIfAvailable();
    return { ok: true, result: { id, status: "cancelled", recordOnly: true, note: "Marked for review here only — Concord did not cancel anything with the merchant." } };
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
    const ledger = ensureBucket(state, "ledger", userId);
    const endDate = finIsoDate(params.endDate) || new Date().toISOString().slice(0, 10);
    const startMs = new Date(`${endDate}T00:00:00Z`).getTime() - 6 * 86400000;
    const startDate = new Date(startMs).toISOString().slice(0, 10);
    const rows = ledger.filter(t => String(t.date) >= startDate && String(t.date) <= endDate);
    const totalSpent = Math.round(rows.filter(t => t.amount < 0).reduce((a, t) => a + Math.abs(t.amount), 0) * 100) / 100;
    const totalIncome = Math.round(rows.filter(t => t.amount > 0).reduce((a, t) => a + t.amount, 0) * 100) / 100;
    const byCat = new Map();
    for (const t of rows) if (t.amount < 0) byCat.set(t.category || "Other", (byCat.get(t.category || "Other") || 0) + Math.abs(t.amount));
    const topCategories = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([category, amount]) => ({ category, amount: Math.round(amount * 100) / 100 }));
    const fmt = (n) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const text = rows.length === 0
      ? `No transactions recorded ${startDate} to ${endDate}, so there is nothing to summarise yet.`
      : `From ${rows.length} recorded transaction(s), ${startDate} to ${endDate}: ${fmt(totalSpent)} spent and ${fmt(totalIncome)} recorded in.`
        + (topCategories.length ? ` Largest spending categories: ${topCategories.map(c => `${c.category} ${fmt(c.amount)}`).join(", ")}.` : "")
        + " Figures are from your records only — not financial advice.";
    return { ok: true, result: {
      text, week: params.week || null, startDate, endDate,
      totalSpent, totalIncome, net: Math.round((totalIncome - totalSpent) * 100) / 100,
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

  // ── Bills + cash flow ──────────────────────────────────────────

  registerLensAction("finance", "bills-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const bills = ensureBucket(state, "bills", userId);
    return { ok: true, result: { bills } };
  });

  registerLensAction("finance", "bills-add", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const name = String(params.name || "").trim();
    const amount = moneyOrNull(params.amount, 0);
    if (amount === null || amount <= 0) return badNumber("amount", "must be a finite amount > 0");
    const dueDay = Math.max(1, Math.min(31, Number(params.dueDay) || 1));
    const cadence = ["monthly", "annual", "weekly", "biweekly"].includes(params.cadence) ? params.cadence : "monthly";
    if (!name) return { ok: false, error: "name required" };
    const bill = {
      id: uid("bill"), name, amount, dueDay, cadence,
      autopay: params.autopay === true,
      category: String(params.category || "Bills"),
      paidThisCycle: false,
      lastPaidAt: null,
      createdAt: new Date().toISOString(),
    };
    ensureBucket(state, "bills", userId).push(bill);
    saveStateIfAvailable();
    return { ok: true, result: { bill } };
  });

  registerLensAction("finance", "bills-pay", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const bills = ensureBucket(state, "bills", userId);
    const b = bills.find(x => x.id === id);
    if (!b) return { ok: false, error: "bill not found" };
    const recordNote = "Recorded as paid here — no payment was sent. Pay the biller through your usual channel.";
    if (b.paidThisCycle) return { ok: true, unchanged: true, result: { bill: b, recordOnly: true, note: recordNote } };
    if (params.amount != null && params.amount !== "") {
      const payable = assertPayable(b.amount, params.amount);
      if (!payable.ok) return payable;
    }
    b.paidThisCycle = true;
    b.lastPaidAt = new Date().toISOString();
    saveStateIfAvailable();
    return { ok: true, result: { bill: b, recordOnly: true, note: recordNote } };
  });

  registerLensAction("finance", "bills-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const bills = ensureBucket(state, "bills", userId);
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
    const receipts = [...ensureBucket(state, "receipts", userId)]
      .sort((a, b) => (b.recordedAt || "").localeCompare(a.recordedAt || ""));
    return { ok: true, result: { receipts, count: receipts.length } };
  });

  registerLensAction("finance", "cashflow-forecast", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const horizonDays = Math.max(7, Math.min(180, Number(params.horizonDays) || 60));
    const startBalance = moneyOrNull(params.startBalance, 0);
    if (startBalance === null) return badNumber("startBalance", "must be a finite amount >= 0");
    const monthlyIncome = state.monthlyIncome.get(userId) || 0;
    const bills = ensureBucket(state, "bills", userId);
    const subs = state.subscriptions.get(userId) || [];

    const today = new Date();
    const series = [];
    let balance = startBalance;
    // No assumed pay day: income is credited only on a day the user states.
    const incomeDayRaw = Number(params.incomeDay);
    const incomeDay = Number.isInteger(incomeDayRaw) && incomeDayRaw >= 1 && incomeDayRaw <= 31 ? incomeDayRaw : null;
    for (let d = 0; d < horizonDays; d++) {
      const date = new Date(today.getTime() + d * 86400000);
      const day = date.getDate();
      let credit = 0, debit = 0;
      if (incomeDay != null && day === incomeDay && monthlyIncome > 0) credit += monthlyIncome;
      for (const b of bills) {
        if (b.cadence === "monthly" && day === b.dueDay) debit += b.amount;
        if (b.cadence === "weekly" && date.getDay() === ((b.dueDay - 1) % 7)) debit += b.amount;
        if (b.cadence === "annual" && day === b.dueDay && date.getMonth() === today.getMonth()) debit += b.amount;
      }
      for (const s of subs) {
        if (s.status !== "active") continue;
        const next = new Date(s.nextEstimated || 0).getTime();
        if (Math.abs(next - date.getTime()) < 86400000 / 2) debit += s.monthlyAmount;
      }
      balance += credit - debit;
      series.push({
        date: date.toISOString().slice(0, 10),
        credit: Math.round(credit * 100) / 100,
        debit: Math.round(debit * 100) / 100,
        balance: Math.round(balance * 100) / 100,
      });
    }
    const lowestBalance = Math.min(...series.map(s => s.balance));
    const lowestDate = series.find(s => s.balance === lowestBalance)?.date;
    return {
      ok: true,
      result: {
        series,
        startBalance,
        finalBalance: Math.round(balance * 100) / 100,
        lowestBalance: Math.round(lowestBalance * 100) / 100,
        lowestDate,
        alert: lowestBalance < 0 ? `Projected negative balance on ${lowestDate}` : null,
        estimate: true,
        range: { from: series[0]?.date || null, to: series[series.length - 1]?.date || null, horizonDays },
        basis: [
          `Starting balance $${startBalance.toLocaleString()} as entered`,
          monthlyIncome > 0
            ? (incomeDay != null
              ? `Recorded monthly income $${monthlyIncome.toLocaleString()} credited on day ${incomeDay} as you stated`
              : "Pay day not stated — recorded monthly income is excluded from this estimate until you state the day it arrives")
            : "No monthly income recorded — none is included",
          `${bills.length} recorded bill(s) on their recorded due days; subscriptions only where a next charge was estimated from recorded charges`,
          "Estimate only — actual dates and amounts will differ. No money moves here.",
        ],
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Savings goals ──────────────────────────────────────────────

  registerLensAction("finance", "goals-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const goals = ensureBucket(state, "goals", userId);
    const withEta = goals.map(g => {
      const remaining = Math.max(0, g.target - g.saved);
      const monthsAtRate = g.monthlyContribution > 0 ? Math.ceil(remaining / g.monthlyContribution) : null;
      const etaDate = monthsAtRate != null
        ? new Date(Date.now() + monthsAtRate * 30 * 86400000).toISOString().slice(0, 10)
        : null;
      const progressPct = g.target > 0 ? Math.min(100, Math.round((g.saved / g.target) * 1000) / 10) : 0;
      const contributions = Array.isArray(g.contributions) ? g.contributions : [];
      const last = contributions[contributions.length - 1] || null;
      // On-track is claimed only from recorded contributions, never from
      // the typed monthly plan alone. Without a target date it stays null.
      let onTrack = null;
      if (g.targetDate && contributions.length > 0) {
        const daysLeft = (new Date(g.targetDate).getTime() - Date.now()) / 86400000;
        const monthsLeft = Math.max(0, daysLeft / 30);
        const neededPerMonth = monthsLeft > 0 ? remaining / monthsLeft : Infinity;
        const recent = contributions.filter(c => Date.now() - new Date(c.at).getTime() <= 35 * 86400000);
        const recentTotal = recent.reduce((s, c) => s + c.amount, 0);
        onTrack = remaining <= 0 ? true : recentTotal >= neededPerMonth;
      }
      return { ...g, remaining, monthsAtRate, etaDate, progressPct, contributionCount: contributions.length, lastContributionAt: last?.at || null, onTrack };
    });
    return { ok: true, result: { goals: withEta } };
  });

  registerLensAction("finance", "goals-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const target = moneyOrNull(params.target, 0);
    if (target === null || target <= 0) return badNumber("target", "must be a finite amount > 0");
    const goal = {
      id: uid("goal"), name,
      target,
      saved: Math.max(0, Number(params.initialSaved) || 0),
      monthlyContribution: Math.max(0, Number(params.monthlyContribution) || 0),
      targetDate: params.targetDate || null,
      category: String(params.category || "general"),
      contributions: [],
      createdAt: new Date().toISOString(),
    };
    ensureBucket(state, "goals", userId).push(goal);
    saveStateIfAvailable();
    return { ok: true, result: { goal } };
  });

  registerLensAction("finance", "goals-contribute", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const amount = Number(params.amount) || 0;
    const goals = ensureBucket(state, "goals", userId);
    const g = goals.find(x => x.id === id);
    if (!g) return { ok: false, error: "goal not found" };
    if (!Number.isFinite(amount) || amount === 0) return badNumber("amount", "must be a finite non-zero amount");
    g.saved = Math.max(0, Math.round((g.saved + amount) * 100) / 100);
    if (!Array.isArray(g.contributions)) g.contributions = [];
    g.contributions.push({ amount, at: new Date().toISOString(), recordOnly: true });
    saveStateIfAvailable();
    return { ok: true, result: { goal: g, recordOnly: true, note: "Contribution recorded here — no money was moved." } };
  });

  registerLensAction("finance", "goals-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const goals = ensureBucket(state, "goals", userId);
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
    const plans = ensureBucket(state, "recurringPlans", userId);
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
    const plans = ensureBucket(state, "recurringPlans", userId);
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
    const plans = ensureBucket(state, "recurringPlans", userId);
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
    const holdings = state.holdings.get(userId) || [];
    const totalValue = holdings.reduce((s, h) => s + h.value, 0);
    return { ok: true, result: { holdings, totalValue: Math.round(totalValue * 100) / 100 } };
  });

  registerLensAction("finance", "holdings-add", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const symbol = String(params.symbol || "").trim().toUpperCase();
    const shares = Number(params.shares) || 0;
    const price = Number(params.price) || 0;
    if (!symbol || shares <= 0 || !(price > 0)) return { ok: false, error: "symbol, shares and a recorded price above 0 are required — no price is assumed" };
    if (!state.holdings.has(userId)) state.holdings.set(userId, []);
    const holdings = state.holdings.get(userId);
    const existing = holdings.find(h => h.symbol === symbol);
    if (existing) {
      const totalCost = existing.shares * existing.costBasis + shares * price;
      existing.shares += shares;
      existing.costBasis = totalCost / existing.shares;
      existing.value = existing.shares * (existing.price || price);
    } else {
      holdings.push({
        id: uid("hold"), symbol,
        name: String(params.name || symbol),
        shares, costBasis: price, price,
        value: shares * price,
        assetClass: String(params.assetClass || "equity_us"),
        sector: String(params.sector || "Other"),
        feeCategory: String(params.feeCategory || "large_blend"),
        expenseRatio: params.expenseRatio != null ? Number(params.expenseRatio) : null,
        dividendYield: Number(params.dividendYield) || 0,
        dividendPayDates: finPayDates(params.dividendPayDates),
        earningsDate: finIsoDate(params.earningsDate),
        earningsSession: params.earningsSession === "before_market" || params.earningsSession === "after_market" ? params.earningsSession : null,
        estimateEps: finEps(params.estimateEps),
        addedAt: new Date().toISOString(),
      });
    }
    if (existing) {
      if (Array.isArray(params.dividendPayDates)) existing.dividendPayDates = finPayDates(params.dividendPayDates);
      if (params.earningsDate != null) existing.earningsDate = finIsoDate(params.earningsDate);
      if (params.earningsSession != null) {
        existing.earningsSession = params.earningsSession === "before_market" || params.earningsSession === "after_market" ? params.earningsSession : null;
      }
      if (params.estimateEps != null) existing.estimateEps = finEps(params.estimateEps);
      if (params.dividendYield != null) existing.dividendYield = Number(params.dividendYield) || 0;
    }
    saveStateIfAvailable();
    return { ok: true, result: { holdings } };
  });

  registerLensAction("finance", "holdings-remove", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const holdings = state.holdings.get(userId) || [];
    const idx = holdings.findIndex(h => h.id === id);
    if (idx < 0) return { ok: false, error: "holding not found" };
    holdings.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("finance", "holdings-update-price", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const price = Number(params.price) || 0;
    if (price < 0) return { ok: false, error: "price must be non-negative" };
    const holdings = state.holdings.get(userId) || [];
    const h = holdings.find(x => x.id === id);
    if (!h) return { ok: false, error: "holding not found" };
    h.price = price;
    h.value = h.shares * price;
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
    const tx = Array.isArray(params.transactions) ? params.transactions : (ensureBucket(state, "ledger", userId));

    const byCategoryMonth = new Map();
    for (const t of tx) {
      const date = new Date(t.date || t.timestamp || Date.now());
      const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      const cat = String(t.category || ruleBasedCategorize(t.description || ""));
      const key = `${cat}|${month}`;
      const amount = Math.abs(Number(t.amount) || 0);
      byCategoryMonth.set(key, (byCategoryMonth.get(key) || 0) + amount);
    }

    const categories = new Set([...byCategoryMonth.keys()].map(k => k.split("|")[0]));
    const months = [...new Set([...byCategoryMonth.keys()].map(k => k.split("|")[1]))].sort();
    const latest = months[months.length - 1];
    const prior = months[months.length - 2];

    const trends = [];
    for (const cat of categories) {
      const cur = byCategoryMonth.get(`${cat}|${latest}`) || 0;
      const prv = byCategoryMonth.get(`${cat}|${prior}`) || 0;
      const delta = cur - prv;
      const deltaPct = prv > 0 ? (delta / prv) * 100 : (cur > 0 ? 100 : 0);
      trends.push({
        category: cat,
        current: Math.round(cur * 100) / 100,
        prior: Math.round(prv * 100) / 100,
        delta: Math.round(delta * 100) / 100,
        deltaPct: Math.round(deltaPct * 10) / 10,
        anomaly: Math.abs(deltaPct) > 50 && Math.abs(delta) > 20,
      });
    }
    trends.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const anomalies = trends.filter(t => t.anomaly);
    return {
      ok: true,
      result: {
        latestMonth: latest, priorMonth: prior,
        trends, anomalies,
        topGrowth: trends.filter(t => t.delta > 0).slice(0, 5),
        topShrink: trends.filter(t => t.delta < 0).slice(0, 5),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── User categorisation rules ─────────────────────────────────

  registerLensAction("finance", "rules-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const rules = ensureBucket(state, "rules", userId);
    return { ok: true, result: { rules } };
  });

  registerLensAction("finance", "rules-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const matchText = String(params.matchText || "").trim().toLowerCase();
    const category = String(params.category || "").trim();
    if (!matchText || !category) return { ok: false, error: "matchText and category required" };
    const rule = {
      id: uid("rule"), matchText, category,
      matchKind: ["contains", "starts_with", "regex"].includes(params.matchKind) ? params.matchKind : "contains",
      priority: Number(params.priority) || 100,
      createdAt: new Date().toISOString(),
    };
    ensureBucket(state, "rules", userId).push(rule);
    saveStateIfAvailable();
    return { ok: true, result: { rule } };
  });

  registerLensAction("finance", "rules-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const rules = ensureBucket(state, "rules", userId);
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
    const rules = ensureBucket(state, "rules", userId).slice().sort((a, b) => a.priority - b.priority);
    const lower = description.toLowerCase();
    for (const r of rules) {
      if (r.matchKind === "contains" && lower.includes(r.matchText)) {
        return { ok: true, result: { category: r.category, source: "user_rule", ruleId: r.id } };
      }
      if (r.matchKind === "starts_with" && lower.startsWith(r.matchText)) {
        return { ok: true, result: { category: r.category, source: "user_rule", ruleId: r.id } };
      }
      if (r.matchKind === "regex") {
        try {
          if (new RegExp(r.matchText, "i").test(description)) {
            return { ok: true, result: { category: r.category, source: "user_rule", ruleId: r.id } };
          }
        } catch (_e) { /* invalid regex; skip */ }
      }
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
    }).filter(c => c.unrealisedLoss < -minLoss && c.washSaleClear)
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
    const accounts = ensureBucket(state, "accounts", userId);
    const totalAssets = accounts.filter(a => a.balance >= 0).reduce((s, a) => s + a.balance, 0);
    const totalLiabilities = Math.abs(accounts.filter(a => a.balance < 0).reduce((s, a) => s + a.balance, 0));
    return {
      ok: true,
      result: {
        // Plaid identifiers and any token material never leave the server.
        accounts: accounts.map(({ plaidAccountId, plaidItemLocalId, accessTokenEnc, ...rest }) => rest),
        count: accounts.length,
        totalAssets: Math.round(totalAssets * 100) / 100,
        totalLiabilities: Math.round(totalLiabilities * 100) / 100,
        netWorth: Math.round((totalAssets - totalLiabilities) * 100) / 100,
      },
    };
  });

  registerLensAction("finance", "accounts-link", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const institution = String(params.institution || "").trim();
    const name = String(params.name || "").trim();
    const kind = ["checking", "savings", "credit", "investment", "loan", "mortgage", "crypto"].includes(params.kind) ? params.kind : "checking";
    if (!institution || !name) return { ok: false, error: "institution and name required" };
    // Balances may be negative (credit, loan) but must be finite and bounded.
    if (boundedNum(params.balance, { min: -MAX_MONEY, max: MAX_MONEY }, 0) === null) return badNumber("balance", "must be a finite amount");
    const acct = {
      id: uid("acct"), institution, name, kind,
      // Last digits only if the user typed them — never invented, and no
      // account number or credential is accepted or stored.
      mask: params.mask ? String(params.mask).replace(/\D/g, "").slice(-4) || null : null,
      balance: Number(params.balance) || 0,
      currency: String(params.currency || "USD").slice(0, 3).toUpperCase(),
      status: "manual",
      linkedAt: new Date().toISOString(),
    };
    ensureBucket(state, "accounts", userId).push(acct);
    saveStateIfAvailable();
    return { ok: true, result: { account: acct, note: "Manual record only — nothing is synced from a bank and no credentials are stored." } };
  });

  registerLensAction("finance", "accounts-unlink", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const accounts = ensureBucket(state, "accounts", userId);
    const idx = accounts.findIndex(a => a.id === id);
    if (idx < 0) return { ok: false, error: "account not found" };
    if (accounts[idx].provider === "plaid") return { ok: false, error: "This account is linked via Plaid — disconnect the institution to revoke access and choose whether to keep its records." };
    accounts.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("finance", "accounts-update-balance", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const balance = Number(params.balance);
    if (Number.isNaN(balance)) return { ok: false, error: "balance required" };
    const accounts = ensureBucket(state, "accounts", userId);
    const a = accounts.find(x => x.id === id);
    if (!a) return { ok: false, error: "account not found" };
    if (a.provider === "plaid") return { ok: false, error: "Linked balances come from Plaid sync with an as-of time; they are not hand-edited. Disconnect to keep it as a manual record." };
    a.balance = balance;
    a.updatedAt = new Date().toISOString();
    saveStateIfAvailable();
    return { ok: true, result: { account: a } };
  });

  // ── AI finance assistant (Monarch 2026-style) ──────────────────

  registerLensAction("finance", "assistant-ask", async (ctx, _a, params = {}) => {
    const question = String(params.question || "").trim();
    if (!question) return { ok: false, error: "question required" };
    const state = getFinState();
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = state?.holdings.get(userId) || [];
    const goals = state ? (ensureBucket(state, "goals", userId)) : [];
    const bills = state ? (ensureBucket(state, "bills", userId)) : [];
    const monthlyIncome = state?.monthlyIncome.get(userId) || 0;

    const totalPortfolio = holdings.reduce((s, h) => s + h.value, 0);
    const monthlyBills = bills.reduce((s, b) => s + (b.cadence === "monthly" ? b.amount : b.cadence === "annual" ? b.amount / 12 : 0), 0);

    const summary = `User finance context:
- Monthly income: $${monthlyIncome.toFixed(0)}
- Portfolio value: $${totalPortfolio.toFixed(0)} across ${holdings.length} positions
- Active goals: ${goals.length} ${goals.map(g => `(${g.name}: $${g.saved}/$${g.target})`).join(", ")}
- Monthly recurring bills: $${monthlyBills.toFixed(0)} across ${bills.length} items`;

    if (!ctx?.llm?.chat) {
      return {
        ok: true,
        result: {
          answer: `(LLM offline) Based on your context: ${summary}. Cannot generate a tailored answer without the conscious brain.`,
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
      return { ok: true, result: { answer: text, source: "conscious-brain" } };
    } catch (e) {
      return { ok: true, result: { answer: `(assistant error: ${e?.message || "unknown"})`, error: true } };
    }
  });

  // ── Combined dashboard summary (FinanceShell data source) ──────

  registerLensAction("finance", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const holdings = state.holdings.get(userId) || [];
    const accounts = ensureBucket(state, "accounts", userId);
    const goals = ensureBucket(state, "goals", userId);
    const bills = ensureBucket(state, "bills", userId);
    const snapshots = state.snapshots.get(userId) || [];

    const cashAccounts = accounts.filter(a => a.kind === "checking" || a.kind === "savings");
    const cash = cashAccounts.reduce((s, a) => s + Math.max(0, a.balance), 0);
    const investments = holdings.reduce((s, h) => s + h.value, 0);
    const credit = Math.abs(accounts.filter(a => a.kind === "credit").reduce((s, a) => s + Math.min(0, a.balance), 0));
    const loans = Math.abs(accounts.filter(a => a.kind === "loan" || a.kind === "mortgage").reduce((s, a) => s + Math.min(0, a.balance), 0));
    const netWorth = cash + investments - credit - loans;

    const prior = snapshots.length >= 2 ? snapshots[snapshots.length - 2] : null;
    const delta = prior ? netWorth - prior.total : 0;
    const deltaPct = prior && prior.total !== 0 ? (delta / prior.total) * 100 : 0;

    const upcomingBills = bills
      .filter(b => !b.paidThisCycle)
      .map(b => ({ ...b }))
      .slice(0, 5);

    const buyingPower = cash;
    const monthlyBudget = (state.monthlyIncome.get(userId) || 0);
    const monthlySpend = bills.reduce((s, b) => s + (b.cadence === "monthly" ? b.amount : 0), 0);
    const budgetUsedPct = monthlyBudget > 0 ? Math.round((monthlySpend / monthlyBudget) * 100) : 0;

    return {
      ok: true,
      result: {
        netWorth: Math.round(netWorth * 100) / 100,
        delta: Math.round(delta * 100) / 100,
        deltaPct: Math.round(deltaPct * 100) / 100,
        breakdown: {
          cash: Math.round(cash * 100) / 100,
          investments: Math.round(investments * 100) / 100,
          credit: Math.round(credit * 100) / 100,
          loans: Math.round(loans * 100) / 100,
        },
        buyingPower: Math.round(buyingPower * 100) / 100,
        budgetUsedPct,
        upcomingBills,
        activeGoalCount: goals.length,
        accountCount: accounts.length,
        positionCount: holdings.length,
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
    const institution = String(params.institution || "").trim();
    const name = String(params.name || "").trim();
    const kind = ["checking", "savings", "credit", "investment", "loan", "mortgage", "crypto"].includes(params.kind) ? params.kind : "checking";
    if (!institution || !name) return { ok: false, error: "institution and name required" };
    // Balances may be negative (credit, loan) but must be finite and bounded.
    if (boundedNum(params.balance, { min: -MAX_MONEY, max: MAX_MONEY }, 0) === null) return badNumber("balance", "must be a finite amount");
    const acct = {
      id: uid("acct"), institution, name, kind,
      mask: params.mask ? String(params.mask).replace(/\D/g, "").slice(-4) || null : null,
      balance: Number(params.balance) || 0,
      currency: String(params.currency || "USD").slice(0, 3).toUpperCase(),
      status: "manual-import",
      // Import-enabled: transactions arrive via accounts-sync-pull from a
      // user-exported file. No Plaid/MX connection exists.
      synced: true, // import-enabled gate for accounts-sync-pull; not a bank connection
      provider: "manual-import",
      lastSyncedAt: null,
      linkedAt: new Date().toISOString(),
    };
    ensureBucket(state, "accounts", userId).push(acct);
    saveStateIfAvailable();
    return { ok: true, result: { account: acct, syncEnabled: true } };
  });

  registerLensAction("finance", "accounts-sync-pull", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const accountId = String(params.accountId || "");
    const accounts = ensureBucket(state, "accounts", userId);
    const acct = accounts.find(a => a.id === accountId);
    if (!acct) return { ok: false, error: "account not found" };
    if (!acct.synced) return { ok: false, error: "account is not sync-enabled — use accounts-sync-link" };
    const incoming = Array.isArray(params.transactions) ? params.transactions : [];
    if (incoming.length === 0) return { ok: false, error: "no transactions supplied to import" };
    if (incoming.length > 2000) return { ok: false, error: "manual import batch too large (max 2000 rows)" };
    const ledger = ensureBucket(state, "ledger", userId);
    const seen = new Set(ledger.map(t => t.externalId).filter(Boolean));
    const rules = ensureBucket(state, "rules", userId).slice().sort((a, b) => a.priority - b.priority);
    let added = 0, deduped = 0, rejected = 0;
    const rejectedReasons = [];
    const ingested = [];
    for (const raw of incoming) {
      const description = String(raw?.description || "").trim();
      const amount = Number(raw?.amount);
      const date = raw?.date ? finIsoDate(raw.date) : null;
      const reason = !description ? "description required"
        : !Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_MONEY ? "amount must be a finite non-zero amount"
        : !date ? "date must be a real calendar date (YYYY-MM-DD)" : null;
      if (reason) { rejected++; if (rejectedReasons.length < 10) rejectedReasons.push(reason); continue; }
      const externalId = raw.externalId ? String(raw.externalId) : `manual-import:${accountId}:${date}:${description}:${amount}`;
      if (seen.has(externalId)) { deduped++; continue; }
      seen.add(externalId);
      const ruleHit = applyRules(rules, description);
      const category = raw.category ? String(raw.category) : (ruleHit || ruleBasedCategorize(description));
      const t = {
        id: uid("tx"), externalId, accountId,
        date, description, amount: Math.round(amount * 100) / 100,
        category, autoCategorised: !raw.category,
        categorySource: raw.category ? "manual" : (ruleHit ? "user_rule" : "rules"),
        source: "manual-import",
        sourceLabel: "Manual import — rows you supplied, not a bank sync",
        ingestedAt: new Date().toISOString(),
      };
      ledger.push(t);
      ingested.push(t);
      added++;
    }
    acct.lastImportedAt = new Date().toISOString();
    acct.lastSyncedAt = acct.lastImportedAt; // legacy field; UI labels it manual import
    saveStateIfAvailable();
    return { ok: true, result: {
      added, deduped, rejected, rejectedReasons, transactions: ingested, accountId,
      manualImport: true,
      note: "Manual import recorded from rows you supplied. Nothing was pulled from a bank and no credentials were used.",
    } };
  });

  // ── Item 2: Transaction feed + AI auto-categorisation at ingest ────

  registerLensAction("finance", "transactions-list", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const ledger = ensureBucket(state, "ledger", userId);
    const limit = Math.max(1, Math.min(500, Number(params.limit) || 200));
    const sorted = [...ledger].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, limit);
    const totalSpend = ledger.filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
    const totalIncome = ledger.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    return {
      ok: true,
      result: {
        transactions: sorted, count: ledger.length,
        totalSpend: Math.round(totalSpend * 100) / 100,
        totalIncome: Math.round(totalIncome * 100) / 100,
      },
    };
  });

  registerLensAction("finance", "transactions-ingest", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const description = String(params.description || "").trim();
    const amount = Number(params.amount);
    if (!description) return { ok: false, error: "description required" };
    if (Number.isNaN(amount)) return { ok: false, error: "amount required" };
    if (!Number.isFinite(amount) || Math.abs(amount) > MAX_MONEY) return badNumber("amount", "must be a finite amount");
    const ledger = ensureBucket(state, "ledger", userId);
    const rules = ensureBucket(state, "rules", userId).slice().sort((a, b) => a.priority - b.priority);
    const ruleHit = applyRules(rules, description);
    const category = params.category ? String(params.category) : (ruleHit || ruleBasedCategorize(description));
    const txDate = params.date ? finIsoDate(params.date) : new Date().toISOString().slice(0, 10);
    if (!txDate) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD)" };
    const t = {
      id: uid("tx"),
      date: txDate,
      description, amount,
      category,
      autoCategorised: !params.category,
      categorySource: params.category ? "manual" : (ruleHit ? "user_rule" : "rules"),
      accountId: params.accountId ? String(params.accountId) : null,
      ingestedAt: new Date().toISOString(),
    };
    ledger.push(t);
    saveStateIfAvailable();
    return { ok: true, result: { transaction: t } };
  });

  registerLensAction("finance", "transactions-recategorise", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const category = String(params.category || "").trim();
    if (!category) return { ok: false, error: "category required" };
    const ledger = ensureBucket(state, "ledger", userId);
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
    const ledger = ensureBucket(state, "ledger", userId);
    const idx = ledger.findIndex(t => t.id === id);
    if (idx < 0) return { ok: false, error: "transaction not found" };
    ledger.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Item 3: Joint / household shared budgets ───────────────────────
  //
  // A household is keyed by the creating user; members are added by
  // their real userId. Shared budgets carry a household-wide target and
  // accumulate member contributions/spend. Stored under state.households.

  function getHousehold(state, userId) {
    if (!state.households) state.households = new Map();
    if (!state.households.has(userId)) return null;
    return state.households.get(userId);
  }

  registerLensAction("finance", "household-get", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    return { ok: true, result: { household: hh || null } };
  });

  registerLensAction("finance", "household-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    if (!state.households) state.households = new Map();
    if (state.households.has(userId)) return { ok: false, error: "household already exists" };
    const hh = {
      id: uid("hh"), name, ownerId: userId,
      members: [{ userId, role: "owner", joinedAt: new Date().toISOString() }],
      sharedBudgets: [],
      createdAt: new Date().toISOString(),
    };
    state.households.set(userId, hh);
    saveStateIfAvailable();
    return { ok: true, result: { household: hh } };
  });

  registerLensAction("finance", "household-add-member", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household — create one first" };
    const memberId = String(params.memberId || "").trim();
    if (!memberId) return { ok: false, error: "memberId required" };
    if (hh.members.some(m => m.userId === memberId)) return { ok: false, error: "member already in household" };
    const member = { userId: memberId, role: "member", joinedAt: new Date().toISOString() };
    hh.members.push(member);
    saveStateIfAvailable();
    return { ok: true, result: { household: hh, member } };
  });

  registerLensAction("finance", "household-remove-member", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household" };
    const memberId = String(params.memberId || "");
    if (memberId === hh.ownerId) return { ok: false, error: "cannot remove the household owner" };
    const idx = hh.members.findIndex(m => m.userId === memberId);
    if (idx < 0) return { ok: false, error: "member not found" };
    hh.members.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { household: hh } };
  });

  registerLensAction("finance", "household-budget-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household — create one first" };
    const category = String(params.category || "").trim();
    const monthlyTarget = Math.max(0, Number(params.monthlyTarget) || 0);
    if (!category) return { ok: false, error: "category required" };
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

  registerLensAction("finance", "household-budget-spend", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const hh = getHousehold(state, userId);
    if (!hh) return { ok: false, error: "no household" };
    const budgetId = String(params.budgetId || "");
    const amount = Math.max(0, Number(params.amount) || 0);
    const budget = hh.sharedBudgets.find(b => b.id === budgetId);
    if (!budget) return { ok: false, error: "shared budget not found" };
    if (amount <= 0) return { ok: false, error: "amount must be positive" };
    budget.spent = Math.round((budget.spent + amount) * 100) / 100;
    budget.contributions.push({ memberId: userId, amount, note: String(params.note || ""), at: new Date().toISOString() });
    saveStateIfAvailable();
    return {
      ok: true,
      result: {
        budget,
        remaining: Math.round((budget.monthlyTarget - budget.spent) * 100) / 100,
        overBudget: budget.spent > budget.monthlyTarget,
      },
    };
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
    const history = ensureBucket(state, "creditScores", userId);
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
    const history = ensureBucket(state, "creditScores", userId);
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
    const ledger = ensureBucket(state, "ledger", userId);
    const month = params.month ? String(params.month) : null;
    const txns = ledger.filter(t => !month || String(t.date).slice(0, 7) === month);
    const income = txns.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const byCategory = new Map();
    for (const t of txns) {
      if (t.amount >= 0) continue;
      const cat = String(t.category || "Other");
      byCategory.set(cat, (byCategory.get(cat) || 0) + Math.abs(t.amount));
    }
    const totalSpend = [...byCategory.values()].reduce((s, v) => s + v, 0);
    const nodes = [{ id: "income", label: "Income" }];
    const links = [];
    if (totalSpend > 0) {
      nodes.push({ id: "spending", label: "Spending" });
      links.push({ source: "income", target: "spending", value: Math.round(totalSpend * 100) / 100 });
    }
    const savings = income - totalSpend;
    const shortfall = Math.max(0, totalSpend - income);
    if (savings > 0) {
      nodes.push({ id: "savings", label: "Left over" });
      links.push({ source: "income", target: "savings", value: Math.round(savings * 100) / 100 });
    }
    if (shortfall > 0) {
      // Spending beyond recorded income is shown as a shortfall source so
      // flows conserve — never as income that does not exist in records.
      nodes.push({ id: "shortfall", label: "Beyond recorded income" });
      links.push({ source: "shortfall", target: "spending", value: Math.round(shortfall * 100) / 100 });
      const incomeLink = links.find(l => l.source === "income" && l.target === "spending");
      if (incomeLink) incomeLink.value = Math.round(income * 100) / 100;
      if (income <= 0) links.splice(links.findIndex(l => l.source === "income"), 1);
    }
    for (const [cat, amt] of [...byCategory.entries()].sort((a, b) => b[1] - a[1])) {
      const nodeId = `cat:${cat}`;
      nodes.push({ id: nodeId, label: cat });
      links.push({ source: "spending", target: nodeId, value: Math.round(amt * 100) / 100 });
    }
    return {
      ok: true,
      result: {
        nodes, links,
        income: Math.round(income * 100) / 100,
        totalSpend: Math.round(totalSpend * 100) / 100,
        netCashFlow: Math.round(savings * 100) / 100,
        shortfall: Math.round(shortfall * 100) / 100,
        transactionCount: txns.length,
        basis: month ? `Recorded transactions in ${month}.` : "All recorded transactions.",
        month,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("finance", "monthly-trend", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const ledger = ensureBucket(state, "ledger", userId);
    const months = Math.max(2, Math.min(24, Number(params.months) || 12));
    const byMonth = new Map();
    for (const t of ledger) {
      const m = String(t.date).slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m)) continue;
      if (!byMonth.has(m)) byMonth.set(m, { month: m, income: 0, spend: 0 });
      const b = byMonth.get(m);
      if (t.amount >= 0) b.income += t.amount;
      else b.spend += Math.abs(t.amount);
    }
    const series = [...byMonth.values()]
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-months)
      .map(b => ({
        month: b.month,
        income: Math.round(b.income * 100) / 100,
        spend: Math.round(b.spend * 100) / 100,
        net: Math.round((b.income - b.spend) * 100) / 100,
        savingsRate: b.income > 0 ? Math.round(((b.income - b.spend) / b.income) * 1000) / 10 : null,
      }));
    const avgSpend = series.length ? series.reduce((s, m) => s + m.spend, 0) / series.length : 0;
    const avgIncome = series.length ? series.reduce((s, m) => s + m.income, 0) / series.length : 0;
    return {
      ok: true,
      result: {
        series,
        avgMonthlySpend: Math.round(avgSpend * 100) / 100,
        avgMonthlyIncome: Math.round(avgIncome * 100) / 100,
        avgNet: Math.round((avgIncome - avgSpend) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Item 6: Bill-pay reminders + payment notifications ────────────

  registerLensAction("finance", "bill-reminders", (ctx, _a, params = {}) => {
  try {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const bills = ensureBucket(state, "bills", userId);
    const leadDays = Math.max(0, Math.min(30, Number(params.leadDays) || 5));
    const now = new Date();
    // Normalise "today" to local midnight so day-count math is exact and not
    // skewed by the time of day (a bill due yesterday must read as overdue,
    // not roll a full month forward — the month-end edge bug).
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayMs = today.getTime();
    const lastDayOfMonth = (y, m) => new Date(y, m + 1, 0).getDate();
    const reminders = [];
    for (const b of bills) {
      if (b.cadence !== "monthly" && b.cadence !== "annual") continue;
      // Clamp the due day to the current month's real last day (handles
      // 29/30/31 + February) rather than a flat 28.
      const clampedDay = Math.min(b.dueDay, lastDayOfMonth(today.getFullYear(), today.getMonth()));
      const due = new Date(today.getFullYear(), today.getMonth(), clampedDay);
      // Only roll to next month when the due date is more than `leadDays` in the
      // past — a recently-passed bill stays surfaced as overdue.
      if (due.getTime() < todayMs - leadDays * 86400000) due.setMonth(due.getMonth() + 1);
      const daysUntil = Math.round((due.getTime() - todayMs) / 86400000);
      const status = b.paidThisCycle ? "paid"
        : daysUntil < 0 ? "overdue"
        : daysUntil <= leadDays ? "due_soon" : "scheduled";
      if (status === "scheduled") continue;
      reminders.push({
        billId: b.id, name: b.name, amount: b.amount,
        dueDate: due.toISOString().slice(0, 10), daysUntil, status,
        autopay: !!b.autopay,
        notify: !b.autopay && (status === "due_soon" || status === "overdue"),
        message: status === "overdue"
          ? `${b.name} is overdue by ${Math.abs(daysUntil)} day(s) — $${b.amount.toFixed(2)}`
          : status === "due_soon"
          ? `${b.name} due in ${daysUntil} day(s) — $${b.amount.toFixed(2)}`
          : `${b.name} marked paid this cycle`,
      });
    }
    reminders.sort((a, b) => a.daysUntil - b.daysUntil);
    return {
      ok: true,
      result: {
        reminders,
        actionable: reminders.filter(r => r.notify),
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
    const id = String(params.id || "");
    const days = Math.max(1, Math.min(14, Number(params.days) || 3));
    const bills = ensureBucket(state, "bills", userId);
    const b = bills.find(x => x.id === id);
    if (!b) return { ok: false, error: "bill not found" };
    b.snoozedUntil = new Date(Date.now() + days * 86400000).toISOString();
    saveStateIfAvailable();
    return { ok: true, result: { bill: b, snoozedUntil: b.snoozedUntil } };
  });

  // ── Item 7: Custom budget rollover rules + category goals ─────────
  //
  // Each rule attaches to an envelope: rollover mode (full / capped /
  // reset) + an optional savings goal. apply-rollover runs the period
  // close, moving leftover into the next cycle per the rule.

  registerLensAction("finance", "rollover-rules-list", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const rules = ensureBucket(state, "rolloverRules", userId);
    return { ok: true, result: { rules } };
  });

  registerLensAction("finance", "rollover-rule-set", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const envelopeId = String(params.envelopeId || "").trim();
    if (!envelopeId) return { ok: false, error: "envelopeId required" };
    const envelopes = state.envelopes.get(userId) || [];
    if (!envelopes.some(e => e.id === envelopeId)) return { ok: false, error: "envelope not found" };
    const mode = ["full", "capped", "reset"].includes(params.mode) ? params.mode : "full";
    const cap = Math.max(0, Number(params.cap) || 0);
    const goalTarget = Math.max(0, Number(params.goalTarget) || 0);
    const rules = ensureBucket(state, "rolloverRules", userId);
    let rule = rules.find(r => r.envelopeId === envelopeId);
    if (rule) {
      rule.mode = mode; rule.cap = cap; rule.goalTarget = goalTarget;
      rule.updatedAt = new Date().toISOString();
    } else {
      rule = {
        id: uid("rr"), envelopeId, mode, cap, goalTarget,
        accumulatedGoal: 0,
        createdAt: new Date().toISOString(),
      };
      rules.push(rule);
    }
    saveStateIfAvailable();
    return { ok: true, result: { rule } };
  });

  registerLensAction("finance", "rollover-rule-delete", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const rules = ensureBucket(state, "rolloverRules", userId);
    const idx = rules.findIndex(r => r.id === id);
    if (idx < 0) return { ok: false, error: "rule not found" };
    rules.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("finance", "rollover-apply", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const envelopes = state.envelopes.get(userId) || [];
    const rules = ensureBucket(state, "rolloverRules", userId);
    const applied = [];
    const month = new Date().toISOString().slice(0, 7);
    const ledger = ensureBucket(state, "ledger", userId);
    for (const env of envelopes) {
      const spent = ledger.filter(t => Number(t.amount) < 0 && String(t.date || "").slice(0, 7) === month
        && String(t.category || "").trim().toLowerCase() === String(env.category).trim().toLowerCase())
        .reduce((sum, t) => sum + Math.abs(Number(t.amount)), 0);
      env.spentThisMonth = Math.round(spent * 100) / 100;
      if (env.lastRolloverMonth === month) {
        applied.push({ envelopeId: env.id, category: env.category, leftover: Math.round((env.monthlyTarget - env.spentThisMonth) * 100) / 100, carried: 0, toGoal: 0, mode: "already_applied", skipped: "already_applied_this_month", newBalance: env.currentBalance, goalProgress: null });
        continue;
      }
      const leftover = Math.round((env.monthlyTarget - env.spentThisMonth) * 100) / 100;
      const rule = rules.find(r => r.envelopeId === env.id);
      let carried = 0, toGoal = 0;
      if (rule && leftover > 0) {
        if (rule.mode === "reset") {
          carried = 0;
        } else if (rule.mode === "capped") {
          carried = Math.min(leftover, rule.cap);
          toGoal = leftover - carried;
        } else {
          carried = leftover;
        }
        if (rule.goalTarget > 0) {
          // Surplus beyond the cap flows to the attached savings goal.
          rule.accumulatedGoal = Math.round((rule.accumulatedGoal + toGoal) * 100) / 100;
        }
      } else if (env.rolloverEnabled && leftover > 0) {
        carried = leftover;
      }
      env.currentBalance = Math.round((env.currentBalance + carried) * 100) / 100;
      env.lastRolloverMonth = month;
      // spentThisMonth is derived from the ledger on read; do not zero it
      // here or the record would disagree with recorded transactions.
      applied.push({
        envelopeId: env.id, category: env.category,
        leftover, carried, toGoal,
        mode: rule ? rule.mode : (env.rolloverEnabled ? "full" : "reset"),
        newBalance: env.currentBalance,
        goalProgress: rule && rule.goalTarget > 0
          ? { accumulated: rule.accumulatedGoal, target: rule.goalTarget, pct: Math.min(100, Math.round((rule.accumulatedGoal / rule.goalTarget) * 1000) / 10) }
          : null,
      });
    }
    saveStateIfAvailable();
    return { ok: true, result: { applied, envelopesProcessed: applied.length } };
  });

  // ── Plaid account linking (read-only, private, fail-closed) ─────────
  // Ramaj 2026-12-23: "actually link to peoples account privately and
  // securely". Architecture: Plaid Link in the browser (bank password goes
  // to Plaid, never Concord) → public_token → server exchange → access
  // token encrypted AES-256-GCM at rest, never returned to the client.
  // Products: transactions (+ balances via accounts/get). No payment
  // initiation exists. Not configured → honest state, manual still works.
  // Webhooks are NOT wired yet (needs a public signed endpoint); sync runs
  // on open / Sync now. Named gap, not faked.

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
  function plaidNotConfigured(cfg) {
    return {
      ok: false,
      error: `Plaid linking is not configured on this server yet. Operator must set ${cfg.missing.join(", ")} in the server environment (never in chat or the repo). Manual records and manual import still work.`,
      code: "PLAID_NOT_CONFIGURED",
      missing: cfg.missing,
    };
  }

  registerLensAction("finance", "plaid-status", (ctx, _a, _p = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = finUserId(ctx);
    const cfg = plaidConfig();
    return { ok: true, result: {
      configured: cfg.configured,
      missing: cfg.missing,
      environment: cfg.environment,
      sandbox: cfg.sandbox,
      products: ["transactions", "balances"],
      readOnly: true,
      consent: "Concord reads balances and transactions only. Your bank password goes to Plaid, never to Concord. Concord cannot move money, pay bills, or trade. Revoke anytime; disconnecting deletes the stored access token.",
      webhooks: "Webhooks are not wired yet — sync runs when you open Finance or tap Sync now.",
      items: userId ? plaidItems(state, userId).map(i => sanitizePlaidItem(state, userId, i)) : [],
      audit: userId ? ensureBucket(state, "financeAudit", userId).slice(-20) : [],
    } };
  });

  registerLensAction("finance", "plaid-link-token", async (ctx, _a, _p = {}) => {
    const userId = finUserId(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "Sign in to link an account." };
    const client = createPlaidClient();
    if (!client.config.configured) return plaidNotConfigured(client.config);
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
    if (!client.config.configured) return plaidNotConfigured(client.config);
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
    if (!client.config.configured) return plaidNotConfigured(client.config);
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
    const accounts = ensureBucket(state, "accounts", userId);
    const bills = ensureBucket(state, "bills", userId);
    const ledger = ensureBucket(state, "ledger", userId);
    const envelopes = state.envelopes.get(userId) || [];
    const goals = ensureBucket(state, "goals", userId);
    const lowThreshold = Number.isFinite(Number(params.lowBalanceThreshold)) && params.lowBalanceThreshold !== "" && params.lowBalanceThreshold != null
      ? Number(params.lowBalanceThreshold) : null;
    const largeThreshold = Number.isFinite(Number(params.largeTransactionThreshold)) && params.largeTransactionThreshold !== "" && params.largeTransactionThreshold != null
      ? Number(params.largeTransactionThreshold) : null;
    const warnPct = Number.isFinite(Number(params.envelopeWarnPct)) ? Math.min(100, Math.max(1, Number(params.envelopeWarnPct))) : 90;
    const fmt = (n) => `$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const insights = [];
    const today = new Date(); today.setHours(0, 0, 0, 0);

    // Upcoming bills (monthly/annual recorded due days) vs liquid balances.
    const liquid = accounts.filter(a => (a.kind === "checking" || a.kind === "savings") && a.balance > 0)
      .reduce((s, a) => s + a.balance, 0);
    const upcoming = [];
    for (const b of bills) {
      if (b.paidThisCycle || (b.cadence !== "monthly" && b.cadence !== "annual")) continue;
      const due = new Date(today.getFullYear(), today.getMonth(), Math.min(b.dueDay, 28));
      if (due < today) due.setMonth(due.getMonth() + 1);
      const days = Math.round((due - today) / 86400000);
      if (days <= 14) upcoming.push({ name: b.name, amount: b.amount, dueDate: due.toISOString().slice(0, 10), daysUntil: days });
    }
    const upcomingTotal = upcoming.reduce((s, b) => s + b.amount, 0);
    if (upcoming.length && upcomingTotal > liquid) {
      insights.push({
        kind: "bills_vs_balance", severity: "attention",
        title: `Recorded bills due in 14 days total ${fmt(upcomingTotal)}; checking/savings balances recorded total ${fmt(liquid)}`,
        detail: upcoming.map(b => `${b.name} ${fmt(b.amount)} due ${b.dueDate}`).join("; ")
          + `. Difference on these records: ${fmt(upcomingTotal - liquid)}. Other accounts and income are not counted here.`,
        basis: "Recorded monthly/annual bills not marked paid, due within 14 days, vs positive checking/savings balances on record (manual or Plaid as-of).",
        records: upcoming,
      });
    }
    if (lowThreshold != null) {
      for (const a of accounts.filter(a => (a.kind === "checking" || a.kind === "savings") && a.balance < lowThreshold)) {
        insights.push({
          kind: "low_balance", severity: "attention",
          title: `${a.name} balance ${fmt(a.balance)} is below your ${fmt(lowThreshold)} threshold`,
          detail: `${a.institution}${a.mask ? ` ····${a.mask}` : ""} · ${a.provider === "plaid" ? `linked via Plaid, balance as of ${String(a.balanceAsOf || "").slice(0, 10)}` : "manual record"}.`,
          basis: "Threshold you stated; balance from the account record shown.",
          records: [{ account: a.name, balance: a.balance, balanceAsOf: a.balanceAsOf || null }],
        });
      }
    }
    // Envelope variance this month.
    const month = new Date().toISOString().slice(0, 7);
    for (const env of envelopes) {
      const spent = ledger.filter(t => t.amount < 0 && String(t.date).slice(0, 7) === month
        && String(t.category || "").trim().toLowerCase() === String(env.category).trim().toLowerCase())
        .reduce((s, t) => s + Math.abs(t.amount), 0);
      const planned = Number(env.monthlyTarget) || 0;
      if (planned > 0 && spent > planned) {
        insights.push({
          kind: "envelope_overspend", severity: "attention",
          title: `${env.category} spent ${fmt(spent)} of ${fmt(planned)} planned in ${month}`,
          detail: `${fmt(spent - planned)} over the planned amount on recorded transactions categorised ${env.category}.`,
          basis: `Recorded debits in ${month} categorised ${env.category}; refunds/income in the category are not netted.`,
          records: [{ category: env.category, planned, spent: Math.round(spent * 100) / 100 }],
        });
      } else if (planned > 0 && spent >= planned * warnPct / 100) {
        insights.push({
          kind: "envelope_near_limit", severity: "info",
          title: `${env.category} at ${Math.round(spent / planned * 100)}% of plan in ${month}`,
          detail: `${fmt(spent)} spent of ${fmt(planned)} planned; ${fmt(planned - spent)} remains on recorded transactions.`,
          basis: `Your warning threshold is ${warnPct}%; recorded debits in ${month} categorised ${env.category}.`,
          records: [{ category: env.category, planned, spent: Math.round(spent * 100) / 100 }],
        });
      }
    }
    // Possible duplicates + large transactions (30 days).
    const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const recent = ledger.filter(t => String(t.date) >= since);
    const groups = new Map();
    for (const t of recent) {
      const key = `${t.date}|${t.amount}|${String(t.description || "").toLowerCase().replace(/\s+/g, " ").trim()}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    for (const rows of groups.values()) {
      if (rows.length < 2) continue;
      if (rows.some(t => t.pending) && rows.some(t => !t.pending) && rows.length === 2) continue; // pending→posted pair
      insights.push({
        kind: "possible_duplicate", severity: "info",
        title: `${rows.length} identical records: ${rows[0].description} ${fmt(rows[0].amount)} on ${rows[0].date}`,
        detail: "Same date, amount and description on record. This can be a real repeat purchase or a duplicate import — the records are shown so you can judge.",
        basis: "Exact match on recorded date + amount + description in the last 30 days.",
        records: rows.map(t => ({ date: t.date, description: t.description, amount: t.amount, source: t.source || "manual" })),
      });
    }
    if (largeThreshold != null && largeThreshold > 0) {
      for (const t of recent.filter(t => Math.abs(t.amount) >= largeThreshold).slice(0, 5)) {
        insights.push({
          kind: "large_transaction", severity: "info",
          title: `${t.description} ${fmt(t.amount)} on ${t.date}`,
          detail: `${t.amount < 0 ? "Spending" : "Money in"} at or above your ${fmt(largeThreshold)} threshold · category ${t.category || "Other"}${t.pending ? " · pending" : ""} · ${t.sourceLabel || t.source || "manual record"}.`,
          basis: "Threshold you stated; recorded transactions in the last 30 days.",
          records: [{ date: t.date, description: t.description, amount: t.amount, category: t.category || null, pending: !!t.pending }],
        });
      }
    }
    // Goal pacing from recorded contributions.
    for (const g of goals) {
      const contributions = Array.isArray(g.contributions) ? g.contributions : [];
      const remaining = Math.max(0, (Number(g.target) || 0) - (Number(g.saved) || 0));
      if (!contributions.length || remaining <= 0) continue;
      const recentTotal = contributions.filter(c => Date.now() - new Date(c.at).getTime() <= 35 * 86400000)
        .reduce((s, c) => s + (Number(c.amount) || 0), 0);
      insights.push({
        kind: "goal_pacing", severity: "info",
        title: `${g.name}: ${fmt(g.saved)} of ${fmt(g.target)} recorded; ${fmt(remaining)} to go`,
        detail: recentTotal > 0
          ? `${fmt(recentTotal)} recorded in the last 35 days. At that recorded pace the arithmetic reaches the target in about ${Math.ceil(remaining / recentTotal)} month(s) — an estimate from past records, not a promise.`
          : "No contributions recorded in the last 35 days, so no pace is claimed from the typed plan.",
        basis: "Recorded goal contributions only; the typed monthly plan is not counted as progress.",
        records: [{ goal: g.name, saved: g.saved, target: g.target, contributions: contributions.length }],
      });
    }
    // Debt on record (rates unknown unless stated elsewhere).
    const debts = accounts.filter(a => a.balance < 0);
    if (debts.length) {
      const totalDebt = Math.abs(debts.reduce((s, a) => s + a.balance, 0));
      insights.push({
        kind: "debt_on_record", severity: "info",
        title: `${fmt(totalDebt)} of card/loan balances on record across ${debts.length} account(s)`,
        detail: debts.map(a => `${a.name} ${fmt(a.balance)}${a.creditLimit ? ` of ${fmt(a.creditLimit)} limit` : ""}`).join("; ")
          + ". Interest rates are not on these records, so no payoff cost is estimated here — the Estimates debt calculator uses a rate and payment you state.",
        basis: "Negative account balances on record (manual or Plaid as-of); no rate is assumed.",
        records: debts.map(a => ({ account: a.name, balance: a.balance, creditLimit: a.creditLimit || null })),
      });
    }
    // Subscriptions detected, with evidence count.
    const subs = detectRecurringCharges(ledger).filter(s => s.status !== "cancelled");
    if (subs.length) {
      insights.push({
        kind: "subscriptions_detected", severity: "info",
        title: `${subs.length} recurring charge pattern(s) detected, about ${fmt(subs.reduce((s, x) => s + x.monthlyAmount, 0))}/month`,
        detail: subs.slice(0, 5).map(s => `${s.merchant} ${fmt(s.monthlyAmount)}/mo from ${s.occurrences} recorded charges`).join("; ")
          + ". Evidence for each is in Subscriptions.",
        basis: "Groups of ≥2 recorded debits with regular gaps and stable amounts; detection only, nothing is cancelled.",
        records: subs.map(s => ({ merchant: s.merchant, monthlyAmount: s.monthlyAmount, occurrences: s.occurrences })),
      });
    }
    return { ok: true, result: {
      insights,
      generatedAt: new Date().toISOString(),
      disclaimer: "Insights describe your recorded/linked data only and are not financial advice. Estimates show their basis; nothing here moves money.",
    } };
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
  const now = Date.now();
  const days = range === "1M" ? 30 : range === "6M" ? 180 : range === "1Y" ? 365 : range === "5Y" ? 365 * 5 : Infinity;
  return snapshots.filter(s => (now - new Date(s.date).getTime()) / 86400000 <= days);
}


// detectRecurringCharges — finds recurring subscriptions from a real
// transaction ledger. Groups debits by normalised merchant name; a group
// of ≥2 charges with a roughly-regular gap (monthly / annual / weekly /
// biweekly) and a stable amount is surfaced as a subscription candidate.
function detectRecurringCharges(ledger) {
  const debits = (Array.isArray(ledger) ? ledger : [])
    .filter(t => Number(t.amount) < 0 && t.description)
    .map(t => ({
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
    const stable = amounts.every(a => Math.abs(a - medianAmount) <= medianAmount * 0.15 + 0.01);
    if (!stable || medianAmount <= 0) continue;
    const last = charges[charges.length - 1];
    const periodDays = cadence === "weekly" ? 7 : cadence === "biweekly" ? 14 : cadence === "annual" ? 365 : 30;
    const next = new Date(new Date(last.date).getTime() + periodDays * 86400000);
    const monthlyAmount = cadence === "annual" ? medianAmount / 12 : cadence === "weekly" ? medianAmount * 52 / 12 : cadence === "biweekly" ? medianAmount * 26 / 12 : medianAmount;
    subs.push({
      id: `sub_${normaliseMerchant(merchant).replace(/[^a-z0-9]/g, "_")}`,
      merchant: last.raw,
      monthlyAmount: Math.round(monthlyAmount * 100) / 100,
      chargeAmount: Math.round(medianAmount * 100) / 100,
      cadence,
      occurrences: charges.length,
      lastChargedAt: new Date(last.date).toISOString(),
      nextEstimated: next.toISOString(),
      category: last.category,
      status: "active",
      // Evidence: the exact recorded charges this detection came from.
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

function ruleBasedCategorize(desc) {
  const d = desc.toLowerCase();
  if (/whole foods|trader joe|safeway|kroger|walmart|costco/.test(d)) return "Groceries";
  if (/uber|lyft|taxi|bart|caltrain/.test(d)) return "Transportation";
  if (/shell|chevron|exxon|gas /.test(d)) return "Gas";
  if (/netflix|spotify|disney|hulu|hbo|youtube premium/.test(d)) return "Entertainment";
  if (/aws|google cloud|github|notion|figma/.test(d)) return "Subscriptions";
  if (/electric|water|comcast|verizon|att/.test(d)) return "Bills";
  if (/united|delta|american|airbnb|hotel/.test(d)) return "Travel";
  if (/cvs|walgreens|kaiser|aetna|gym/.test(d)) return "Health";
  if (/restaurant|cafe|coffee|pizza|sushi/.test(d)) return "Dining";
  if (/amazon|target|walmart|ebay/.test(d)) return "Shopping";
  if (/payroll|deposit/.test(d)) return "Income";
  if (/transfer/.test(d)) return "Transfer";
  if (/vanguard|fidelity|schwab|investment/.test(d)) return "Investments";
  return "Other";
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

// applyRules — runs a user's pre-sorted categorisation rules against a
// transaction description; returns the matched category or null.
function applyRules(sortedRules, description) {
  const lower = String(description || "").toLowerCase();
  for (const r of sortedRules) {
    if (r.matchKind === "contains" && lower.includes(r.matchText)) return r.category;
    if (r.matchKind === "starts_with" && lower.startsWith(r.matchText)) return r.category;
    if (r.matchKind === "regex") {
      try { if (new RegExp(r.matchText, "i").test(description)) return r.category; }
      catch (_e) { /* invalid regex; skip */ }
    }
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

