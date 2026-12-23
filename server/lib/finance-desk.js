// server/lib/finance-desk.js
// The sums behind Finance, kept in one place so every room, export and agent
// reads the same figure. Pure functions over what a person recorded: nothing
// here writes, and nothing here moves money. Days are plain YYYY-MM-DD.

const DAY = 86400000;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const at = (day) => Date.parse(`${day}T00:00:00Z`);
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(at(v)) && new Date(at(v)).toISOString().slice(0, 10) === v;
export const addDays = (day, n) => new Date(at(day) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((at(b) - at(a)) / DAY);
const monthEnd = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const dayIn = (y, m, d) => new Date(Date.UTC(y, m, Math.min(d, monthEnd(y, m)))).toISOString().slice(0, 10);
export const addMonths = (month, n) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

/** The same day one period on: a month end stays a month end. */
export function nextOn(day, cadence) {
  if (cadence === "weekly" || cadence === "biweekly") return addDays(day, cadence === "weekly" ? 7 : 14);
  const [y, m, d] = day.split("-").map(Number);
  return cadence === "annual" ? dayIn(y + 1, m - 1, d) : dayIn(y, m, d);
}

/** The person's own calendar day. Trusted only when it is a day it can be somewhere on Earth. */
export function todayOf(params) {
  const utc = new Date().toISOString().slice(0, 10);
  return isDay(params?.today) && Math.abs(daysBetween(utc, params.today)) <= 1 ? params.today : utc;
}

// ── Spending ────────────────────────────────────────────────────────────

const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
/** Money moved between a person's own accounts is neither earned nor spent. */
export const isMove = (t) => /^(transfers?|(credit )?card payments?)$/i.test(String(t?.category || "").trim());
const isIncome = (t) => t.amount > 0 && (!t.category || /^(income|salary|wages|interest|dividends?|other)$/i.test(String(t.category).trim()));

/** Spent on a category in a month, with refunds taken back off. */
export function spentIn(ledger, category, month, throughDay = "9999-12-31") {
  let total = 0;
  for (const t of ledger) if (String(t.date).slice(0, 7) === month && t.date <= throughDay && same(t.category, category)) total -= Number(t.amount) || 0;
  return r2(total);
}

/** Money in, money out and out by category, for the transactions given. */
export function flows(rows) {
  let income = 0; const out = new Map();
  for (const t of rows) {
    const amount = Number(t.amount) || 0;
    if (!amount || isMove(t)) continue;
    if (isIncome({ ...t, amount })) { income += amount; continue; }
    const key = String(t.category || "Other");
    out.set(key, (out.get(key) || 0) - amount);
  }
  // A category that took in more than it cost (a big refund) counts as money in.
  for (const [k, v] of out) if (v <= 0) { income -= v; out.delete(k); }
  const byCategory = [...out].map(([category, amount]) => ({ category, amount: r2(amount) })).filter((c) => c.amount > 0).sort((a, b) => b.amount - a.amount);
  return { income: r2(income), spend: r2(byCategory.reduce((s, c) => s + c.amount, 0)), byCategory };
}

/** What had gone out by the end of each day of a month, up to a day. */
export function spentByDay(ledger, month, until) {
  const rows = ledger.filter((t) => String(t.date).startsWith(month) && Number(t.amount) && !isMove(t) && !isIncome({ ...t, amount: Number(t.amount) }));
  const out = [], last = addDays(`${addMonths(month, 1)}-01`, -1), end = until < last ? until : last;
  let total = 0;
  for (let d = `${month}-01`; d <= end; d = addDays(d, 1)) {
    const on = rows.filter((t) => t.date === d);
    total = r2(total - on.reduce((s, t) => s + Number(t.amount), 0));
    out.push({ date: d, total, names: on.map((t) => String(t.description)).slice(0, 3) });
  }
  return out;
}

/**
 * This month against last month. While a month is still running it is compared
 * with last month up to the same day, or every month would look like a saving.
 */
export function compareMonths(ledger, today) {
  const rows = ledger.filter((t) => isDay(t.date) && !isMove(t));
  const months = [...new Set(rows.map((t) => t.date.slice(0, 7)))].sort();
  const latest = months.at(-1); if (!latest) return { latest: undefined, prior: undefined, partial: false, trends: [] };
  const prior = addMonths(latest, -1), partial = latest === today.slice(0, 7);
  const [py, pm] = prior.split("-").map(Number);
  const through = partial ? dayIn(py, pm - 1, Number(today.slice(8))) : "9999-12-31";
  const cur = new Map(flows(rows.filter((t) => t.date.startsWith(latest))).byCategory.map((c) => [c.category, c.amount]));
  const was = new Map(flows(rows.filter((t) => t.date.startsWith(prior) && t.date <= through)).byCategory.map((c) => [c.category, c.amount]));
  const trends = [...new Set([...cur.keys(), ...was.keys()])].map((category) => {
    const current = cur.get(category) || 0, before = was.get(category) || 0, delta = r2(current - before);
    const deltaPct = before > 0 ? Math.round((delta / before) * 1000) / 10 : null;
    return { category, current, prior: before, delta, deltaPct, anomaly: before > 0 && Math.abs(deltaPct) > 50 && Math.abs(delta) > 20 };
  }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { latest, prior: months.includes(prior) ? prior : undefined, partial, through: partial ? through : null, trends };
}

// ── Envelopes ───────────────────────────────────────────────────────────

/** What was planned for a month: a changed plan counts from the month it was changed. */
export function targetIn(env, month) {
  let target = Number(env.monthlyTarget) || 0;
  const plans = (env.plans || []).filter((p) => p.from <= month).sort((a, b) => a.from.localeCompare(b.from));
  if (plans.length) target = Number(plans.at(-1).amount) || 0;
  return target;
}
/** How one month's leftover divides: what stays in the envelope, what goes to its savings goal. */
export function splitLeftover(env, rule, leftover) {
  if (leftover <= 0) return { carried: 0, toGoal: 0 };
  if (!rule) return { carried: env.rolloverEnabled ? leftover : 0, toGoal: 0 };
  if (rule.mode === "reset") return { carried: 0, toGoal: 0 };
  if (rule.mode === "capped") { const carried = r2(Math.min(leftover, rule.cap)); return { carried, toGoal: r2(leftover - carried) }; }
  return { carried: leftover, toGoal: 0 };
}
/**
 * An envelope for one month. What came over from earlier months is worked out
 * from the records each time, so a late or corrected transaction puts it right.
 */
export function envelopeMonth(env, rule, ledger, month) {
  let carry = 0, saved = 0;
  let m = String(env.startMonth || env.createdAt || month).slice(0, 7);
  for (let i = 0; m < month && i < 240; i++, m = addMonths(m, 1)) {
    const s = splitLeftover(env, rule, r2(targetIn(env, m) + carry - spentIn(ledger, env.category, m)));
    carry = s.carried; saved = r2(saved + s.toGoal);
  }
  const planned = targetIn(env, month), spent = spentIn(ledger, env.category, month);
  // Before the envelope existed there was no plan to be over.
  if (month < String(env.startMonth || env.createdAt || month).slice(0, 7)) return { planned: 0, carriedIn: 0, spent, remaining: 0, savedToGoal: 0, noPlan: true };
  return { planned, carriedIn: carry, spent, remaining: r2(planned + carry - spent), savedToGoal: saved };
}

// ── Bills ───────────────────────────────────────────────────────────────

const CADENCES = { weekly: 7, biweekly: 14 };
/** The first day a bill is due. Older records hold only a day number. */
export function firstDue(b) {
  if (isDay(b.firstDue)) return b.firstDue;
  const made = isDay(String(b.createdAt || "").slice(0, 10)) ? String(b.createdAt).slice(0, 10) : "2026-01-01";
  const [y, m] = made.split("-").map(Number), d = Math.max(1, Math.min(31, Number(b.dueDay) || 1));
  if (CADENCES[b.cadence]) { let day = made; while (new Date(at(day)).getUTCDay() !== (d - 1) % 7) day = addDays(day, 1); return day; }
  const here = dayIn(y, m - 1, d);
  return here >= made ? here : dayIn(y, m, d);
}
/** Every day a bill falls due between two days, both included. */
export function dueDays(b, from, to) {
  const start = firstDue(b), out = [];
  if (start > to) return out;
  if (CADENCES[b.cadence]) {
    const step = CADENCES[b.cadence];
    let day = from > start ? addDays(start, Math.ceil(daysBetween(start, from) / step) * step) : start;
    for (; day <= to; day = addDays(day, step)) out.push(day);
    return out;
  }
  const step = b.cadence === "annual" ? 12 : 1;
  const [y, m] = start.split("-").map(Number), d = isDay(b.firstDue) && !b.dueDay ? Number(start.slice(8)) : Math.max(1, Math.min(31, Number(b.dueDay) || Number(start.slice(8))));
  for (let i = 0; i < 1200; i += step) {
    const day = dayIn(y, m - 1 + i, d);
    if (day > to) break;
    if (day >= from && day >= start) out.push(day);
  }
  return out;
}
const after = (b, day) => dueDays(b, addDays(day, 1), addDays(day, 800))[0] || null;
/** Recorded payments, one per due day. Older records hold only "paid this cycle". */
export function paymentsOf(b) {
  const list = Array.isArray(b.payments) ? [...b.payments] : [];
  const paid = String(b.lastPaidAt || "").slice(0, 10);
  if (!list.length && b.paidThisCycle && isDay(paid)) {
    const near = dueDays(b, addDays(paid, -400), addDays(paid, 400)).sort((x, z) => Math.abs(daysBetween(paid, x)) - Math.abs(daysBetween(paid, z)))[0];
    if (near) list.push({ due: near, paidAt: b.lastPaidAt, amount: b.amount });
  }
  return list;
}
/** Where a bill stands today. A bill that pays itself is never called overdue, because Concord cannot see that it failed. */
export function billState(b, today) {
  const payments = paymentsOf(b), paid = new Set(payments.map((p) => p.due));
  const past = dueDays(b, firstDue(b), addDays(today, -1)).filter((d) => !paid.has(d));
  const missed = b.autopay ? [] : past;
  let next = missed[0] || dueDays(b, today, addDays(today, 800)).find((d) => !paid.has(d)) || null;
  const last = payments.slice().sort((x, z) => x.due.localeCompare(z.due)).at(-1) || null;
  const paidThisCycle = !missed.length && !!last && (last.due >= today || (after(b, last.due) || "") > today);
  const daysUntil = next ? daysBetween(today, next) : null;
  const status = missed.length ? "overdue" : daysUntil === 0 ? "due_today" : daysUntil != null && daysUntil <= 7 ? "due_soon" : paidThisCycle ? "paid" : "scheduled";
  return { nextDue: next, daysUntil, status, missed: missed.length, paidThisCycle, lastPayment: last };
}
/** A recorded charge that looks like this bill being paid. */
export function likelyPayment(b, due, ledger) {
  if (!due) return null;
  const words = String(b.name).toLowerCase().match(/[a-z]{4,}/g) || [];
  const used = new Set(paymentsOf(b).map((p) => p.txId).filter(Boolean));
  const hit = ledger.find((t) => t.amount < 0 && !used.has(t.id) && isDay(t.date)
    && daysBetween(due, t.date) >= -7 && daysBetween(due, t.date) <= 10
    && Math.abs(Math.abs(t.amount) - b.amount) <= Math.max(1, b.amount * 0.05)
    && words.some((w) => String(t.description).toLowerCase().includes(w)));
  return hit ? { txId: hit.id, date: hit.date, amount: r2(Math.abs(hit.amount)), description: hit.description } : null;
}
/** Is this repeating charge the same money as a bill the person wrote down? */
export function sameCharge(b, sub) {
  if (b.cadence !== sub.cadence) return false;
  if (paymentsOf(b).some((p) => p.txId && sub.ids?.includes(p.txId))) return true;
  const words = String(b.name).toLowerCase().match(/[a-z]{4,}/g) || [], text = String(sub.merchant).toLowerCase();
  return words.some((w) => text.includes(w)) && Math.abs(sub.chargeAmount - b.amount) <= Math.max(1, b.amount * 0.25);
}
export const monthlyCost = (b) => r2(b.cadence === "annual" ? b.amount / 12 : b.cadence === "weekly" ? b.amount * 52 / 12 : b.cadence === "biweekly" ? b.amount * 26 / 12 : b.amount);

// ── What a person owns and owes ─────────────────────────────────────────

const DEBT = new Set(["credit", "loan", "mortgage"]);
export const isDebtKind = (kind) => DEBT.has(kind);
/**
 * Assets less debts. Amounts in another currency are listed apart, never added
 * as if they were the same money. Holdings count unless they already sit
 * inside an investment account on the list.
 */
export function worth(accounts, holdings, { currency = "USD", holdingsInAccounts } = {}) {
  const mine = accounts.filter((a) => (a.currency || "USD") === currency);
  const other = new Map();
  for (const a of accounts) if ((a.currency || "USD") !== currency) other.set(a.currency, r2((other.get(a.currency) || 0) + a.balance));
  const held = r2(holdings.reduce((s, h) => s + (Number(h.value) || 0), 0));
  const inside = holdingsInAccounts ?? mine.some((a) => a.kind === "investment" || a.kind === "crypto");
  const counted = held > 0 && !inside;
  const sum = (f) => r2(mine.filter(f).reduce((s, a) => s + Math.abs(a.balance), 0));
  const plus = (kinds) => sum((a) => a.balance > 0 && kinds.includes(a.kind));
  const cash = plus(["checking", "savings"]), invested = r2(plus(["investment", "crypto"]) + (counted ? held : 0));
  const credit = sum((a) => a.balance < 0 && a.kind === "credit"), loans = sum((a) => a.balance < 0 && a.kind !== "credit");
  const assets = r2(sum((a) => a.balance > 0) + (counted ? held : 0)), debts = r2(credit + loans);
  return { assets, debts, netWorth: r2(assets - debts), cash, invested, credit, loans, holdingsValue: held, holdingsCounted: counted, otherCurrencies: [...other].map(([code, total]) => ({ currency: code, total })) };
}

// ── The weeks ahead ─────────────────────────────────────────────────────

/** Day-by-day balance from known bills, repeating charges and a stated pay day. */
export function forecast({ start, today, days, income, payDay, bills, subs, ledger = [] }) {
  const to = addDays(today, days - 1), out = new Map(), into = new Map(), add = (m, d, v, label) => { if (!m.has(d)) m.set(d, []); m.get(d).push({ label, amount: r2(v) }); };
  for (const b of bills) {
    const paid = new Set(paymentsOf(b).map((p) => p.due));
    if (!b.autopay) for (const d of dueDays(b, firstDue(b), addDays(today, -1))) if (!paid.has(d) && !likelyPayment(b, d, ledger)) add(out, today, b.amount, `${b.name}, overdue`); // money that already left is not still to leave
    for (const d of dueDays(b, today, to)) if (!paid.has(d) && !likelyPayment(b, d, ledger)) add(out, d, b.amount, b.name);
  }
  const names = bills.map((b) => String(b.name).toLowerCase().match(/[a-z]{4,}/g) || []).flat();
  for (const s of subs) {
    if (s.status !== "active" || names.some((n) => String(s.merchant).toLowerCase().includes(n))) continue;
    let d = String(s.nextEstimated || "").slice(0, 10); if (!isDay(d)) continue;
    const step = { weekly: 7, biweekly: 14 }[s.cadence], day = Number(d.slice(8));
    for (let i = 0; d <= to && i < 60; i++) {
      if (d >= today) add(out, d, s.chargeAmount ?? s.monthlyAmount, s.merchant);
      const [y, m] = d.split("-").map(Number);
      d = step ? addDays(d, step) : dayIn(y + (s.cadence === "annual" ? 1 : 0), m - 1 + (s.cadence === "annual" ? 0 : 1), day);
    }
  }
  if (payDay && income > 0) for (let m = today.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m, 1)) { const [y, mm] = m.split("-").map(Number); const d = dayIn(y, mm - 1, payDay); if (d >= today && d <= to) add(into, d, income, "Pay"); }
  const series = []; let balance = start;
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i), credit = r2((into.get(date) || []).reduce((s, x) => s + x.amount, 0)), debit = r2((out.get(date) || []).reduce((s, x) => s + x.amount, 0));
    balance = r2(balance + credit - debit);
    series.push({ date, credit, debit, balance, items: [...(into.get(date) || []).map((x) => ({ ...x, in: true })), ...(out.get(date) || [])] });
  }
  return series;
}

// ── US federal income tax, 2026 ─────────────────────────────────────────

/** IRS Rev. Proc. 2025-32. Upper edge of each band; the last band has none. */
const RATES = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];
export const TAX_2026 = {
  year: 2026, source: "IRS Rev. Proc. 2025-32",
  standard: { single: 16100, married_jointly: 32200, married_separately: 16100, head_of_household: 24150 },
  bands: {
    single: [12400, 50400, 105700, 201775, 256225, 640600],
    married_jointly: [24800, 100800, 211400, 403550, 512450, 768700],
    married_separately: [12400, 50400, 105700, 201775, 256225, 384350],
    head_of_household: [17700, 67450, 105700, 201750, 256200, 640600],
  },
  gains: { single: [49450, 545500], married_jointly: [98900, 613700], married_separately: [49450, 306850], head_of_household: [66200, 579600] },
};
/** Tax on ordinary income, then long-term gains stacked on top of it, as the IRS worksheet does. */
export function tax2026({ filing, ordinary, gains, deduction }) {
  const taxable = Math.max(0, ordinary - deduction);
  // Deductions left over after ordinary income come off the gains.
  const taxedGains = Math.max(0, gains - Math.max(0, deduction - ordinary));
  let floor = 0; const brackets = [];
  for (let i = 0; i < RATES.length; i++) {
    const to = TAX_2026.bands[filing][i] ?? null, amount = Math.max(0, Math.min(taxable, to ?? Infinity) - floor);
    brackets.push({ rate: RATES[i], from: floor, to, amount: r2(amount), taxOnSlice: r2(amount * RATES[i]) });
    floor = to ?? floor;
    if (taxable <= floor || to == null) break;
  }
  const [zero, fifteen] = TAX_2026.gains[filing], top = taxable + taxedGains;
  const at0 = Math.max(0, Math.min(top, zero) - taxable);
  const at15 = Math.max(0, Math.min(top, fifteen) - Math.max(taxable, zero));
  const at20 = Math.max(0, taxedGains - at0 - at15);
  const ordinaryTax = r2(brackets.reduce((s, b) => s + b.taxOnSlice, 0)), gainsTax = r2(at15 * 0.15 + at20 * 0.2);
  return {
    taxable, taxedGains, brackets, ordinaryTax, gainsTax, total: r2(ordinaryTax + gainsTax),
    marginal: brackets.filter((b) => b.amount > 0).at(-1)?.rate ?? 0,
    gainsRate: at20 > 0 ? 0.2 : at15 > 0 ? 0.15 : 0, gainsAt: { "0": r2(at0), "15": r2(at15), "20": r2(at20) },
  };
}

// ── Bank statements ─────────────────────────────────────────────────────

function csvRows(text) {
  const head = text.slice(0, text.indexOf("\n") + 1 || undefined);
  const sep = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}
/** "1,234.56", "1.234,56", "(12.00)", "$ -5" and "5.00-" as numbers; anything else is null. */
export function amountOf(raw) {
  let s = String(raw ?? "").trim(); if (!s) return null;
  const minus = /^\(.*\)$/.test(s) || /-/.test(s) || /\bDR$/i.test(s);
  s = s.replace(/[^\d.,]/g, "");
  if (!/\d/.test(s)) return null;
  if (/,\d{1,2}$/.test(s) && s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if ((s.match(/\./g) || []).length > 1) return null;
  const n = Number(s); return Number.isFinite(n) ? r2(minus ? -n : n) : null;
}
function dayOf(raw, order) {
  const s = String(raw || "").trim(); let m, y, mo, d;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/))) { [, mo, d, y] = m; if (order === "dmy") [mo, d] = [d, mo]; if (y.length === 2) y = `20${y}`; }
  else if ((m = s.match(/^(\d{4})(\d{2})(\d{2})/))) [, y, mo, d] = m;
  else if (/[a-z]{3}/i.test(s) && !Number.isNaN(Date.parse(`${s} UTC`))) return new Date(`${s} UTC`).toISOString().slice(0, 10);
  else return null;
  const day = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isDay(day) ? day : null;
}
const COLS = { date: /^(transaction |posted |posting |trans\.? |booking |value )?date$/i, description: /^(description|payee|name|merchant|details|narrative|memo|transaction description|reference|counter ?party)$/i, amount: /^(amount|value|transaction amount|amount \(?[a-z]{3}\)?)$/i, out: /^(debit|debit amount|withdrawals?|money out|paid out|out)$/i, into: /^(credit|credit amount|deposits?|money in|paid in|in)$/i, category: /^category$/i, id: /^(transaction id|fitid|id)$/i };

/** Rows from a bank's CSV or OFX/QFX download. Says what it could not read instead of guessing. */
export function readStatement(text, { dateOrder, flip } = {}) {
  text = String(text || "").replace(/^\uFEFF/, "");
  if (/<STMTTRN>/i.test(text)) {
    const tag = (b, n) => b.match(new RegExp(`<${n}>([^<\\r\\n]*)`, "i"))?.[1]?.trim().replace(/&amp;/g, "&") || "";
    const rows = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0]).map((b) => ({ date: dayOf(tag(b, "DTPOSTED")), description: tag(b, "NAME") || tag(b, "MEMO"), amount: amountOf(tag(b, "TRNAMT")), id: tag(b, "FITID") || null }));
    const closing = text.match(/<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|$)/i)?.[1];
    return finish(rows, { kind: "ofx", balance: closing ? amountOf(tag(closing, "BALAMT")) : null, balanceDay: closing ? dayOf(tag(closing, "DTASOF")) : null });
  }
  const all = csvRows(text);
  // Banks often put account details above the real heading row.
  const at0 = all.slice(0, 15).findIndex((r) => r.some((c) => COLS.date.test(c)) && r.some((c) => COLS.amount.test(c) || COLS.out.test(c)));
  if (at0 < 0) return { ok: false, error: "This file needs a heading row with a date, a description and an amount." };
  const head = all[at0], col = Object.fromEntries(Object.entries(COLS).map(([k, re]) => [k, head.findIndex((c) => re.test(c))]));
  const body = all.slice(at0 + 1);
  let order = dateOrder;
  if (!order) {
    const pairs = body.map((r) => String(r[col.date]).match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d/)).filter(Boolean);
    const first = pairs.some((m) => m[1] > 12), second = pairs.some((m) => m[2] > 12);
    if (pairs.length && first === second) return { ok: false, askDateOrder: true, example: body.find((r) => /^\d{1,2}[-/.]/.test(r[col.date]))?.[col.date], error: "Say whether these dates put the month or the day first." };
    order = first ? "dmy" : "mdy";
  }
  const rows = body.map((r) => {
    const paid = col.out >= 0 ? amountOf(r[col.out]) : null, got = col.into >= 0 ? amountOf(r[col.into]) : null;
    let amount = col.amount >= 0 && r[col.amount] ? amountOf(r[col.amount]) : paid ? -Math.abs(paid) : got ? Math.abs(got) : null;
    if (amount != null && flip) amount = -amount;
    return { date: dayOf(r[col.date], order), description: col.description >= 0 ? r[col.description] : "", amount, category: col.category >= 0 ? r[col.category] || null : null, id: col.id >= 0 ? r[col.id] || null : null };
  });
  return finish(rows, { kind: "csv", balance: null, balanceDay: null, allPositive: col.amount >= 0 && rows.length > 3 && rows.every((r) => !(r.amount < 0)) });
}
function finish(rows, extra) {
  const good = [], skipped = [];
  rows.forEach((r, i) => { const why = !r.date ? "no readable date" : r.amount == null || r.amount === 0 ? "no amount" : !r.description ? "no description" : null; if (why) skipped.push({ row: i + 1, why }); else good.push(r); });
  if (!good.length) return { ok: false, error: "No transactions could be read from this file." };
  return { ok: true, rows: good, skipped, ...extra };
}
