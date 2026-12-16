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
    const envelopes = state.envelopes.get(userId) || [];
    return { ok: true, result: { envelopes, monthlyIncome: state.monthlyIncome.get(userId) || 0 } };
  });

  registerLensAction("finance", "envelopes-create", (ctx, _artifact, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const category = String(params.category || "").trim();
    const monthlyTarget = Math.max(0, Number(params.monthlyTarget) || 0);
    if (!category) return { ok: false, error: "category required" };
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
    const TARGET = { equity_us: 50, equity_intl: 20, bonds: 20, reits: 5, cash: 5 };
    const allocation = Object.keys(TARGET).map(k => {
      const current = totalValue > 0 ? (byClass[k] || 0) / totalValue * 100 : 0;
      const target = TARGET[k];
      const drift = current - target;
      const rebalanceAction = drift > 2 ? "sell" : drift < -2 ? "buy" : "hold";
      const rebalanceAmount = Math.round((drift / 100) * totalValue);
      return { assetClass: k, current: Math.round(current * 10) / 10, target, drift: Math.round(drift * 10) / 10, rebalanceAction, rebalanceAmount };
    });

    const worstDrift = Math.max(...allocation.map(a => Math.abs(a.drift)));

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

    const recommendations = [];
    if (worstDrift > 5) recommendations.push(`Rebalance: largest drift is ${worstDrift.toFixed(1)}% — consider trimming overweight or topping up underweight asset classes.`);
    if (topHoldingPct > 30) recommendations.push(`Concentration risk: top holding is ${topHoldingPct.toFixed(0)}% of portfolio. Aim for <20%.`);
    if (sectorMax > 35) recommendations.push(`Sector concentration: largest sector is ${sectorMax.toFixed(0)}% — consider diversifying.`);
    fees.filter(f => f.delta > 0.005).forEach(f => recommendations.push(`Fee alert: ${f.symbol} expense ratio (${(f.expenseRatio * 100).toFixed(2)}%) is ${((f.delta) * 100).toFixed(2)}% above the ${f.category} benchmark.`));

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
    const withholdingRecommendation = refund != null && refund > 2000
      ? "Withholding is too high — you're giving the gov't an interest-free loan. Consider lowering on your W-4."
      : owed != null && owed > 1000
      ? "Withholding is low — consider increasing on your W-4 or making estimated payments to avoid penalties."
      : "Withholding looks aligned.";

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
    return { ok: true, result: { id, status: "cancelled" } };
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
      return { ok: true, result: { category: fallback, confidence: 0.7, source: "rules" } };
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
        return { ok: true, result: { category: parsed.category, confidence: Math.min(1, Math.max(0, Number(parsed.confidence) || 0.7)), source: "utility-brain" } };
      }
    } catch (_e) { /* fall through */ }
    return { ok: true, result: { category: ruleBasedCategorize(description), confidence: 0.6, source: "rules" } };
  });

  /**
   * weekly-commentary — Conscious-brain narrative summary of the week.
   */
  registerLensAction("finance", "weekly-commentary", async (ctx, _artifact, params = {}) => {
    if (!ctx?.llm?.chat) return { ok: true, result: { text: "Commentary unavailable (LLM offline)." } };
    const week = params.week || "current";
    const totalSpent = Number(params.totalSpent) || 0;
    const hasIncome = params.totalIncome !== undefined && params.totalIncome !== null && params.totalIncome !== "";
    const totalIncome = Number(params.totalIncome) || 0;
    const topCategories = Array.isArray(params.topCategories) ? params.topCategories.slice(0, 5) : [];
    const sys = `You are a personal finance commentator. Write a friendly 2-paragraph summary of the week. Keep it concise, specific, and actionable.`;
    const user = `Week: ${week}
Total spent: $${totalSpent.toFixed(0)}
${hasIncome ? `Total income: $${totalIncome.toFixed(0)}\n` : ""}Top categories: ${topCategories.map(c => `${c.category} $${c.amount}`).join(", ")}
Generate the summary.`;
    try {
      const out = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: user },
        ],
        temperature: 0.5, maxTokens: 400, slot: "conscious",
      });
      const text = String(out?.text || out?.content || "").trim();
      return { ok: true, result: { text, week } };
    } catch (e) {
      return { ok: true, result: { text: `(commentary error: ${e?.message || "unknown"})`, error: true } };
    }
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
    const amount = Math.max(0, Number(params.amount) || 0);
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
    if (b.paidThisCycle) return { ok: true, unchanged: true, result: { bill: b } };
    if (params.amount != null && params.amount !== "") {
      const payable = assertPayable(b.amount, params.amount);
      if (!payable.ok) return payable;
    }
    b.paidThisCycle = true;
    b.lastPaidAt = new Date().toISOString();
    saveStateIfAvailable();
    return { ok: true, result: { bill: b } };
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
    const incomeDay = 1;
    for (let d = 0; d < horizonDays; d++) {
      const date = new Date(today.getTime() + d * 86400000);
      const day = date.getDate();
      let credit = 0, debit = 0;
      if (day === incomeDay && monthlyIncome > 0) credit += monthlyIncome;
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
      return { ...g, remaining, monthsAtRate, etaDate, progressPct };
    });
    return { ok: true, result: { goals: withEta } };
  });

  registerLensAction("finance", "goals-create", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const goal = {
      id: uid("goal"), name,
      target: Math.max(0, Number(params.target) || 0),
      saved: Math.max(0, Number(params.initialSaved) || 0),
      monthlyContribution: Math.max(0, Number(params.monthlyContribution) || 0),
      targetDate: params.targetDate || null,
      category: String(params.category || "general"),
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
    g.saved = Math.max(0, g.saved + amount);
    saveStateIfAvailable();
    return { ok: true, result: { goal: g } };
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
    if (!symbol || shares <= 0 || price < 0) return { ok: false, error: "symbol, shares, price required" };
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
    return {
      ok: true,
      result: {
        candidates,
        totalHarvestableLoss: Math.round(totalHarvestable * 100) / 100,
        estimatedTaxBenefit: Math.round(totalHarvestable * 0.24 * 100) / 100,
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
        accounts,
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
      mask: String(params.mask || "0000").slice(-4),
      balance: Number(params.balance) || 0,
      currency: "USD",
      status: "active",
      linkedAt: new Date().toISOString(),
    };
    ensureBucket(state, "accounts", userId).push(acct);
    saveStateIfAvailable();
    return { ok: true, result: { account: acct } };
  });

  registerLensAction("finance", "accounts-unlink", (ctx, _a, params = {}) => {
    const state = getFinState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const accounts = ensureBucket(state, "accounts", userId);
    const idx = accounts.findIndex(a => a.id === id);
    if (idx < 0) return { ok: false, error: "account not found" };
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
    const sys = `You are a personal finance assistant inside the Concord finance lens. Be concise, specific, and grounded in the user's actual numbers. Never invent figures. If you don't have enough data, say so.`;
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
      mask: String(params.mask || "0000").slice(-4),
      balance: Number(params.balance) || 0,
      currency: "USD",
      status: "active",
      // Import-enabled: transactions arrive via accounts-sync-pull from a
      // user-exported file. No Plaid/MX connection exists.
      synced: true,
      provider: "manual",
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
    if (incoming.length === 0) return { ok: false, error: "no transactions supplied to sync" };
    const ledger = ensureBucket(state, "ledger", userId);
    const seen = new Set(ledger.map(t => t.externalId).filter(Boolean));
    const rules = ensureBucket(state, "rules", userId).slice().sort((a, b) => a.priority - b.priority);
    let added = 0, deduped = 0;
    const ingested = [];
    for (const raw of incoming) {
      const externalId = raw.externalId ? String(raw.externalId) : `${accountId}:${raw.date}:${raw.description}:${raw.amount}`;
      if (seen.has(externalId)) { deduped++; continue; }
      seen.add(externalId);
      const description = String(raw.description || "").trim();
      const amount = Number(raw.amount) || 0;
      const category = applyRules(rules, description) || ruleBasedCategorize(description);
      const t = {
        id: uid("tx"), externalId, accountId,
        date: raw.date || new Date().toISOString().slice(0, 10),
        description, amount,
        category, autoCategorised: true,
        source: acct.provider,
        ingestedAt: new Date().toISOString(),
      };
      ledger.push(t);
      ingested.push(t);
      added++;
    }
    acct.lastSyncedAt = new Date().toISOString();
    saveStateIfAvailable();
    return { ok: true, result: { added, deduped, transactions: ingested, accountId } };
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
    const t = {
      id: uid("tx"),
      date: params.date || new Date().toISOString().slice(0, 10),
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
    if (f.utilisationPct != null && f.utilisationPct > 30) advice.push(`Credit utilisation is ${f.utilisationPct}% — pay down balances below 30% to lift your score.`);
    if (f.inquiries12mo != null && f.inquiries12mo >= 3) advice.push(`${f.inquiries12mo} hard inquiries in 12 months — pause new credit applications.`);
    if (f.paymentHistoryPct != null && f.paymentHistoryPct < 100) advice.push(`On-time payment rate is ${f.paymentHistoryPct}% — payment history is the largest scoring factor.`);
    return {
      ok: true,
      result: {
        history,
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
    if (savings > 0) {
      nodes.push({ id: "savings", label: "Savings" });
      links.push({ source: "income", target: "savings", value: Math.round(savings * 100) / 100 });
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
        savingsRate: b.income > 0 ? Math.round(((b.income - b.spend) / b.income) * 1000) / 10 : 0,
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
    for (const env of envelopes) {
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
      env.spentThisMonth = 0;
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

