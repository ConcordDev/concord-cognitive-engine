// The sums behind Finance, against figures worked out by hand, and the actions
// that use them. Dates near "today" are built from today, so this never ages.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFinanceActions from "../domains/finance.js";
import * as desk from "../lib/finance-desk.js";

const A = new Map(), extra = new Map();
const act = (user, more = {}) => ({ actor: { userId: user, displayName: user }, userId: user, ...more });
const me = act("ann"), you = act("ben");
const call = (name, params = {}, ctx = me) => A.get(name)(ctx, { id: null, data: {}, meta: {} }, params);
const ok = (name, params, ctx) => { const r = call(name, params, ctx); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const today = new Date().toISOString().slice(0, 10), month = today.slice(0, 7);
const day = (n) => desk.addDays(today, n);
let saves = 0;

before(() => registerFinanceActions((_d, name, fn) => A.set(name, fn)));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() }; saves = 0;
  globalThis._concordSaveStateDebounced = () => { saves++; };
  extra.clear(); globalThis.__concordLensActions = extra;
});

describe("2026 federal tax", () => {
  const tax = (p) => ok("tax-estimate", p);
  it("gains sit on top of income: part at 0%, the rest at 15%", () => {
    const r = tax({ wages: 56100, longTermGains: 20000, filing: "single" });
    // 40,000 taxable: 1,240 + 27,600 x 12% = 4,552. Gains: 9,450 at 0%, 10,550 at 15% = 1,582.50
    assert.equal(r.ordinaryTax, 4552); assert.equal(r.ltcgTax, 1582.5); assert.equal(r.totalTax, 6134.5);
    assert.deepEqual(r.gainsAt, { 0: 9450, 15: 10550, 20: 0 });
  });
  it("a deduction bigger than other income comes off the gains", () => {
    const r = tax({ wages: 10000, longTermGains: 60000, filing: "single" });
    assert.equal(r.taxableGains, 53900); assert.equal(r.totalTax, 667.5); // (53,900 - 49,450) x 15%
  });
  it("each filing status uses its own lines", () => {
    // Head of household, 100,000 - 24,150 = 75,850: 1,770 + 49,750 x 12% + 8,400 x 22%
    assert.equal(tax({ wages: 100000, filing: "head_of_household" }).totalTax, 1770 + 5970 + 1848);
    assert.equal(tax({ wages: 100000, longTermGains: 10000, filing: "married_jointly" }).ltcgTax, 0);
    assert.equal(tax({ wages: 700000, filing: "married_separately" }).marginalRate, 0.37);
  });
  it("own deductions count only when they beat the standard one, and the year and source are named", () => {
    const r = tax({ wages: 60000, deductions: 5000, filing: "single" });
    assert.equal(r.deductionUsed, 16100); assert.equal(r.itemizedUsed, false);
    assert.match(r.assumptions.join(" "), /2026.*Rev\. Proc\. 2025-32/); assert.match(r.assumptions.join(" "), /Not included: state tax/);
  });
});

describe("bills", () => {
  const bill = (o) => ({ name: "Rent", amount: 100, cadence: "monthly", ...o });
  it("a day the month does not have falls on its last day", () => {
    assert.deepEqual(desk.dueDays(bill({ firstDue: "2027-01-31", dueDay: 31 }), "2027-01-01", "2027-04-30"), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });
  it("weekly, every two weeks and yearly bills fall on their own days", () => {
    assert.deepEqual(desk.dueDays(bill({ cadence: "weekly", firstDue: "2027-01-04" }), "2027-01-06", "2027-01-20"), ["2027-01-11", "2027-01-18"]);
    assert.deepEqual(desk.dueDays(bill({ cadence: "biweekly", firstDue: "2027-01-04" }), "2027-01-05", "2027-02-02"), ["2027-01-18", "2027-02-01"]);
    assert.deepEqual(desk.dueDays(bill({ cadence: "annual", firstDue: "2024-02-29", dueDay: 29 }), "2025-01-01", "2028-12-31"), ["2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
  });
  it("a paid bill comes due again next month, and a missed one stays overdue", () => {
    const b = bill({ firstDue: "2027-01-10", dueDay: 10, payments: [{ due: "2027-01-10", paidAt: "2027-01-09T00:00:00Z" }] });
    assert.equal(desk.billState(b, "2027-01-20").status, "paid");
    assert.equal(desk.billState(b, "2027-02-05").status, "due_soon");
    const late = desk.billState(b, "2027-02-12"); assert.equal(late.status, "overdue"); assert.equal(late.daysUntil, -2);
    assert.notEqual(desk.billState({ ...b, autopay: true }, "2027-02-12").status, "overdue");
  });
  it("a bill marked paid before due days were kept does not stay paid for ever", () => {
    const old = { name: "Power", amount: 80, dueDay: 15, cadence: "monthly", paidThisCycle: true, lastPaidAt: "2026-03-14T10:00:00Z", createdAt: "2026-03-01T00:00:00Z" };
    assert.equal(desk.billState(old, "2026-03-20").status, "paid");
    assert.equal(desk.billState(old, "2026-04-20").status, "overdue");
  });
  it("marking paid can fill the envelope, and taking it back undoes both", () => {
    ok("envelopes-create", { category: "Bills", monthlyTarget: 500 });
    const b = ok("bills-add", { name: "City Water", amount: 60, firstDue: today }).bill;
    assert.equal(b.status, "due_today");
    const p = ok("bills-pay", { id: b.id, actualAmount: 72.5, recordTransaction: true });
    assert.equal(p.transaction.amount, -72.5); assert.match(p.note, /no payment was sent/);
    assert.equal(ok("envelopes-list").envelopes[0].spentThisMonth, 72.5);
    assert.equal(ok("bills-list").bills[0].status === "paid", true);
    ok("bills-unpay", { id: b.id });
    assert.equal(ok("envelopes-list").envelopes[0].spentThisMonth, 0);
    assert.equal(ok("bills-list").bills[0].status, "due_today");
    assert.equal(call("bills-pay", { id: b.id, due: day(3) }).ok, false);
  });
  it("offers the charge that already paid it, and links that instead of adding another", () => {
    const b = ok("bills-add", { name: "Verizon phone", amount: 80, firstDue: today }).bill;
    const tx = ok("transactions-ingest", { description: "VERIZON WIRELESS", amount: -80, date: today }).transaction;
    assert.equal(ok("bills-list").bills[0].likelyPayment.txId, tx.id);
    ok("bills-pay", { id: b.id, txId: tx.id });
    assert.equal(ok("transactions-list").count, 1);
    assert.equal(ok("bills-list").bills[0].status === "overdue", false);
  });
  it("a changed bill keeps its history; snoozing quiets it until the day", () => {
    const b = ok("bills-add", { name: "Rent", amount: 900, firstDue: day(-2) }).bill;
    assert.equal(b.status, "overdue");
    assert.equal(ok("bill-reminders").actionable.length, 1);
    ok("bill-reminder-snooze", { id: b.id, days: 2 });
    const r = ok("bill-reminders"); assert.equal(r.actionable.length, 0); assert.equal(r.reminders[0].snoozed, true);
    ok("bills-pay", { id: b.id });
    const n = ok("bills-update", { id: b.id, amount: 950, name: "Rent and parking" }).bill;
    assert.equal(n.payments.length, 1); assert.equal(n.amount, 950); assert.equal(n.nextDue, b.payments?.[0]?.due ?? n.nextDue);
    assert.equal(call("bills-update", { id: b.id, amount: 0 }).ok, false);
    assert.equal(call("bills-update", { id: b.id, amount: 5 }, you).ok, false);
  });
});

describe("envelopes", () => {
  const led = (rows) => rows.map(([date, amount, category = "Food"]) => ({ date, amount, category }));
  const env = { category: "Food", monthlyTarget: 100, rolloverEnabled: true, startMonth: "2027-01" };
  it("carries what was left, never what was overspent, and a late receipt puts it right", () => {
    const rows = led([["2027-01-10", -60], ["2027-02-10", -170]]);
    assert.equal(desk.envelopeMonth(env, null, rows, "2027-02").carriedIn, 40);
    assert.equal(desk.envelopeMonth(env, null, rows, "2027-02").remaining, -30);
    assert.equal(desk.envelopeMonth(env, null, rows, "2027-03").carriedIn, 0);
    assert.equal(desk.envelopeMonth(env, null, [...rows, ...led([["2027-01-30", -25]])], "2027-02").carriedIn, 15);
  });
  it("a cap sends the rest to the savings goal, month after month", () => {
    const m = desk.envelopeMonth(env, { mode: "capped", cap: 30 }, led([["2027-01-10", -20]]), "2027-03");
    // January: 80 left, 30 carried, 50 saved. February: 130 left, 30 carried, 100 saved.
    assert.equal(m.carriedIn, 30); assert.equal(m.savedToGoal, 150);
  });
  it("a new plan does not rewrite finished months", () => {
    const e = { ...env, monthlyTarget: 50, plans: [{ from: "2027-01", amount: 100 }, { from: "2027-02", amount: 50 }] };
    const m = desk.envelopeMonth(e, null, [], "2027-02"); assert.equal(m.planned, 50); assert.equal(m.carriedIn, 100);
  });
  it("refuses a second envelope on one category, and renaming takes the receipts along", () => {
    const e = ok("envelopes-create", { category: "Dining", monthlyTarget: 80 }).envelope;
    assert.match(call("envelopes-create", { category: "dining", monthlyTarget: 5 }).error, /already have/);
    ok("transactions-ingest", { description: "Noodles", amount: -12, category: "Dining", date: today });
    assert.equal(ok("envelopes-update", { id: e.id, category: "Eating out", monthlyTarget: 90 }).transactionsMoved, 1);
    const v = ok("envelopes-list"); assert.equal(v.envelopes[0].spentThisMonth, 12); assert.equal(v.envelopes[0].planned, 90); assert.equal(v.totals.remaining, 78);
  });
  it("spending with no envelope is shown, not hidden", () => {
    ok("transactions-ingest", { description: "Vet", amount: -45, category: "Pets", date: today });
    assert.deepEqual(ok("envelopes-list").outside, [{ category: "Pets", amount: 45 }]);
  });
});

describe("money in and out", () => {
  it("own transfers and card payments are neither, and refunds come off", () => {
    const f = desk.flows([{ amount: 3000, category: "Income" }, { amount: -500, category: "Transfer" }, { amount: 500, category: "Transfer" }, { amount: -80, category: "Shopping" }, { amount: 30, category: "Shopping" }]);
    assert.equal(f.income, 3000); assert.equal(f.spend, 50); assert.deepEqual(f.byCategory, [{ category: "Shopping", amount: 50 }]);
  });
  it("a month still running is compared with the same days last month", () => {
    const rows = [["2027-01-05", -100], ["2027-01-25", -300], ["2027-02-05", -110], ["2027-02-01", 5000]].map(([date, amount]) => ({ date, amount, category: amount > 0 ? "Income" : "Food" }));
    const c = desk.compareMonths(rows, "2027-02-10");
    assert.deepEqual(c.trends.map((t) => [t.category, t.current, t.prior]), [["Food", 110, 100]]); assert.equal(c.through, "2027-01-10");
    assert.equal(desk.compareMonths(rows, "2027-03-01").trends[0].prior, 400);
  });
  it("whole words decide a category", () => {
    const cat = (description) => ok("rules-apply", { description }).category;
    assert.equal(cat("Attic insulation co"), "Other"); assert.equal(cat("AT&T *BILL"), "Bills"); assert.equal(cat("Barton books"), "Other");
    assert.equal(cat("CREDIT CARD PAYMENT"), "Transfer"); assert.equal(cat("AMERICAN AIRLINES 001"), "Travel"); assert.equal(cat("American Eagle"), "Other");
  });
  it("a pattern that could run for ever is refused; a rule can sort the past, not hand-picked ones", () => {
    assert.equal(call("rules-create", { matchText: "(a+)+$", category: "X", matchKind: "regex" }).ok, false);
    ok("transactions-ingest", { description: "Blue Door", amount: -9, date: today });
    ok("transactions-ingest", { description: "Blue Door", amount: -7, category: "Gifts", date: today });
    assert.equal(ok("rules-create", { matchText: "blue door", category: "Dining", applyToPast: true }).changed, 1);
    assert.deepEqual(ok("transactions-list").transactions.map((t) => t.category).sort(), ["Dining", "Gifts"]);
  });
});

describe("what you own and owe", () => {
  it("a card typed as a plain number is still money owed", () => {
    ok("accounts-link", { institution: "Bank", name: "Everyday", kind: "checking", balance: 1000 });
    const card = ok("accounts-link", { institution: "Card", name: "Card", kind: "credit", balance: 300 }).account;
    assert.equal(card.balance, -300);
    assert.equal(ok("accounts-list").netWorth, 700);
    ok("accounts-update", { id: card.id, balance: 20, inCredit: true });
    assert.equal(ok("accounts-list").netWorth, 1020);
  });
  it("every room shows one net worth; another currency is listed apart", () => {
    ok("accounts-link", { institution: "B", name: "Cash", kind: "savings", balance: 500 });
    ok("accounts-link", { institution: "", name: "House", kind: "property", balance: 200000 });
    ok("accounts-link", { institution: "E", name: "Euro", kind: "savings", balance: 900, currency: "eur" });
    ok("holdings-add", { symbol: "VTI", shares: 10, price: 100 });
    const a = ok("accounts-list"), d = ok("dashboard-summary"), s = ok("net-worth-history").snapshots;
    assert.equal(a.netWorth, 201500); assert.equal(d.netWorth, 201500); assert.equal(s.length, 1); assert.equal(s[0].total, 201500);
    assert.deepEqual(a.worth.otherCurrencies, [{ currency: "EUR", total: 900 }]);
    assert.equal(call("accounts-link", { institution: "E", name: "x", currency: "E1" }).ok, false);
  });
  it("holdings already inside an investment account are not counted twice unless told", () => {
    ok("accounts-link", { institution: "Broker", name: "Broker", kind: "investment", balance: 5000 });
    ok("holdings-add", { symbol: "VTI", shares: 10, price: 100 });
    assert.equal(ok("accounts-list").netWorth, 5000);
    ok("preferences-set", { holdingsInAccounts: false });
    assert.equal(ok("accounts-list").netWorth, 6000);
  });
  it("a purchase can move the balance, and deleting it moves it back", () => {
    const a = ok("accounts-link", { institution: "B", name: "Everyday", kind: "checking", balance: 100 }).account;
    const t = ok("transactions-ingest", { description: "Lunch", amount: -12.5, accountId: a.id, adjustBalance: true }).transaction;
    const bal = () => ok("accounts-list").accounts[0].balance;
    assert.equal(bal(), 87.5);
    ok("transactions-update", { id: t.id, amount: -20 }); assert.equal(bal(), 80);
    ok("transactions-delete", { id: t.id }); assert.equal(bal(), 100);
  });
  it("holdings: a new price moves the whole position, and shares can go down", () => {
    ok("holdings-add", { symbol: "abc", shares: 10, price: 10 });
    const h = ok("holdings-add", { symbol: "ABC", shares: 10, price: 20 }).holding;
    assert.equal(h.costBasis, 15); assert.equal(h.value, 400);
    assert.equal(ok("holdings-update", { id: h.id, shares: 5 }).holding.value, 100);
    assert.equal(call("holdings-update-price", { id: h.id, price: 0 }).ok, false);
    ok("holdings-add", { symbol: "BND", shares: 1, price: 50, assetClass: "bonds" });
    const l = ok("holdings-list"); assert.equal(Math.round(l.allocation.reduce((s, a) => s + a.pct, 0) * 10) / 10, 100); assert.equal(l.totalGain, 25);
  });
});

describe("statements", () => {
  const acct = (kind = "checking") => ok("accounts-link", { institution: "Bank", name: "Everyday", kind, balance: 0 }).account.id;
  it("reads amounts however a bank writes them", () => {
    assert.deepEqual(["$1,234.56", "(12.00)", "1.234,56", "5.00-", "-$3", "", "abc", "1,000"].map(desk.amountOf), [1234.56, -12, 1234.56, -5, -3, null, null, 1000]);
  });
  it("finds the heading below account details, keeps quoted commas, joins in and out columns", () => {
    const s = desk.readStatement('Account,1234\n\nDate,Description,Debit,Credit\n01/15/2027,"Shop, The ""Best""",12.50,\n01/16/2027,Pay,,100\nbad,row,1,\n');
    assert.deepEqual(s.rows.map((r) => [r.date, r.description, r.amount]), [["2027-01-15", 'Shop, The "Best"', -12.5], ["2027-01-16", "Pay", 100]]);
    assert.equal(s.skipped.length, 1);
  });
  it("asks which way round the dates are instead of guessing", () => {
    const text = "Date,Description,Amount\n03/04/2027,Shop,-5\n";
    assert.equal(desk.readStatement(text).askDateOrder, true);
    assert.equal(desk.readStatement(text, { dateOrder: "dmy" }).rows[0].date, "2027-04-03");
    assert.equal(desk.readStatement("Date;Payee;Amount\n25/04/2027;Shop;-5,20\n").rows[0].amount, -5.2);
  });
  it("adds each purchase once: two equal coffees count, the same file again adds none", () => {
    const accountId = acct(), text = `Date,Description,Amount\n${today},Coffee Hut,-4\n${today},Coffee Hut,-4\n${day(-1)},Payroll ACME,900\n`;
    const look = ok("statement-import", { accountId, text, preview: true }); assert.equal(look.added, 3); assert.equal(ok("transactions-list").count, 0);
    const r = ok("statement-import", { accountId, text, name: "jan.csv" }); assert.equal(r.added, 3);
    assert.equal(ok("statement-import", { accountId, text }).added, 0); assert.equal(ok("transactions-list").count, 3);
    assert.equal(ok("statement-undo", { id: r.batchId }).removed, 3); assert.equal(ok("transactions-list").count, 0);
  });
  it("a purchase typed by hand is matched, not doubled", () => {
    const accountId = acct(); ok("transactions-ingest", { description: "Corner bakery", amount: -8, date: day(-1) });
    const r = ok("statement-import", { accountId, text: `Date,Description,Amount\n${today},SQ *BAKERY CORNER,-8.00\n` });
    assert.equal(r.matched, 1); assert.equal(r.added, 0); assert.equal(ok("transactions-list").count, 1);
  });
  it("reads OFX, and its closing balance is used only when asked and undone with it", () => {
    const accountId = acct(), d = today.replace(/-/g, "");
    const text = `<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${d}120000<TRNAMT>-15.00<FITID>9<NAME>BOOKS &amp; CO</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>420.10<DTASOF>${d}</LEDGERBAL></OFX>`;
    const r = ok("statement-import", { accountId, text }); assert.equal(r.closingBalance, 420.1); assert.equal(ok("accounts-list").accounts[0].balance, 0);
    ok("statement-undo", { id: r.batchId });
    const u = ok("statement-import", { accountId, text, useClosingBalance: true }); assert.equal(ok("accounts-list").accounts[0].balance, 420.1);
    ok("statement-undo", { id: u.batchId }); assert.equal(ok("accounts-list").accounts[0].balance, 0);
  });
  it("refuses a PDF, an empty file, another person's account and a file that isn't theirs", () => {
    const accountId = acct();
    assert.match(call("statement-import", { accountId, text: "%PDF-1.7" }).error, /CSV, OFX/);
    assert.equal(call("statement-import", { accountId, text: " " }).ok, false);
    assert.equal(call("statement-import", { accountId, text: "x" }, you).ok, false);
    assert.match(call("statement-import", { accountId, fileId: "nope" }).error, /isn't in your Files/);
  });
});

describe("repeating charges", () => {
  const charge = (n, amount, description = "Streamly") => ok("transactions-ingest", { description, amount: -amount, date: day(n) });
  it("looking saves nothing; a decision is kept; a charge after cancelling is called out", () => {
    charge(-62, 10); charge(-32, 10);
    const before = saves, s = ok("subscriptions-detect").subscriptions[0]; assert.equal(saves, before); assert.equal(s.status, "active");
    ok("subscriptions-mark", { id: s.id, status: "keep" }); assert.equal(ok("subscriptions-detect").subscriptions[0].status, "keep");
    ok("subscriptions-cancel", { id: s.id }); assert.equal(ok("subscriptions-detect").monthlyTotal, 0);
    globalThis._concordSTATE.financeLens.subscriptionDecisions.get("ann")[0].on = day(-20);
    charge(-2, 10);
    assert.equal(ok("subscriptions-detect").subscriptions[0].chargedAfterCancel, true);
    assert.ok(ok("finance-insights").insights.some((i) => i.kind === "charged_after_cancel"));
  });
  it("shows a price rise and drops one that stopped long ago", () => {
    charge(-61, 10); charge(-31, 10); charge(-1, 11);
    const s = ok("subscriptions-detect"); assert.deepEqual(s.subscriptions[0].priceChange, { from: 10, to: 11, on: day(-1) }); assert.equal(s.monthlyTotal, 11);
    charge(-400, 5, "Oldzine"); charge(-370, 5, "Oldzine");
    assert.equal(ok("subscriptions-detect").subscriptions.find((x) => x.merchant === "Oldzine").lapsed, true);
    assert.equal(ok("subscriptions-detect").liveCount, 1);
  });
});

describe("the weeks ahead", () => {
  it("starts from checking, counts each due day once and leaves out paid ones", () => {
    ok("accounts-link", { institution: "B", name: "C", kind: "checking", balance: 1000 });
    const b = ok("bills-add", { name: "Gymworld", amount: 40, firstDue: day(3), cadence: "weekly" }).bill;
    ok("bills-pay", { id: b.id });
    const f = ok("cashflow-forecast", { horizonDays: 20 });
    assert.equal(f.startBalance, 1000); assert.deepEqual(f.series.filter((s) => s.debit).map((s) => s.date), [day(10), day(17)]); assert.equal(f.finalBalance, 920);
  });
  it("a repeating charge that is also a bill is counted once", () => {
    const f = desk.forecast({ start: 0, today: "2027-01-01", days: 90, income: 100, payDay: 31, bills: [{ name: "Netflix", amount: 15, firstDue: "2027-01-10", dueDay: 10, cadence: "monthly" }], subs: [{ merchant: "NETFLIX.COM", status: "active", cadence: "monthly", chargeAmount: 15, nextEstimated: "2027-01-10T00:00:00Z" }, { merchant: "Paper", status: "active", cadence: "monthly", chargeAmount: 4, nextEstimated: "2027-01-31T00:00:00Z" }] });
    assert.deepEqual(f.filter((s) => s.debit).map((s) => [s.date, s.debit]), [["2027-01-10", 15], ["2027-01-31", 4], ["2027-02-10", 15], ["2027-02-28", 4], ["2027-03-10", 15], ["2027-03-31", 4]]);
    assert.deepEqual(f.filter((s) => s.credit).map((s) => s.date), ["2027-01-31", "2027-02-28", "2027-03-31"]);
  });
});

describe("goals", () => {
  it("can be changed, and money taken out never goes below nothing", () => {
    const g = ok("goals-create", { name: "Trip", target: 100, targetDate: day(60) }).goal;
    ok("goals-contribute", { id: g.id, amount: 30 });
    assert.match(call("goals-contribute", { id: g.id, amount: -31 }).error, /Only \$30/);
    const c = ok("goals-contribute", { id: g.id, amount: 20 }).contribution;
    ok("goals-contribution-delete", { id: g.id, contributionId: c.id });
    ok("goals-update", { id: g.id, target: 60 });
    const v = ok("goals-list").goals[0]; assert.equal(v.saved, 30); assert.equal(v.remaining, 30); assert.equal(v.onTrack, true);
    assert.equal(call("goals-create", { name: "x", target: 5, targetDate: "2027-02-31" }).ok, false);
  });
});

describe("a debt that never clears says so", () => {
  const pay = (debts) => A.get("debtPayoff")(me, { data: { debts } }, {}).result;
  it("payment under the interest, and a loan at 0%", () => {
    assert.equal(pay([{ name: "Card", balance: 10000, rate: 0.24, minimumPayment: 150 }]).debts[0].status, "NEVER_CLEARS");
    assert.equal(pay([{ name: "Card", balance: 10000, rate: 0.24, minimumPayment: 150 }]).monthsToDebtFree, null);
    const z = pay([{ name: "Sofa", balance: 1000, rate: 0, minimumPayment: 300 }]); assert.equal(z.monthsToDebtFree, 4); assert.equal(z.totalInterest, 0);
  });
});

describe("sharing with a household", () => {
  const users = [{ id: "ben", username: "ben_b" }];
  const db = { prepare: (sql) => ({ all: (v) => (/pragma/i.test(sql) ? [{ name: "id" }, { name: "username" }] : users.filter((u) => u.id === v || u.username === v)), get: (v) => users.find((u) => u.id === v || u.username === v) }) };
  it("nothing is shared until the other person says yes; then both see one budget", () => {
    ok("household-create", { name: "Home" });
    const b = ok("household-budget-create", { category: "Groceries", monthlyTarget: 300 }).budget;
    ok("household-add-member", { username: "ben_b" }, act("ann", { db }));
    assert.equal(ok("household-get", {}, you).household, null);
    const invite = ok("household-get", {}, you).invites[0]; assert.equal(invite.name, "Home");
    assert.equal(call("household-budget-spend", { budgetId: b.id, amount: 5 }, you).ok, false);
    ok("household-respond", { householdId: invite.householdId, accept: true }, you);
    ok("household-budget-spend", { budgetId: b.id, amount: 40, note: "Market" }, you);
    ok("household-budget-spend", { budgetId: b.id, amount: 9, date: day(-62) });
    const seen = ok("household-get").household.sharedBudgets[0]; assert.equal(seen.spent, 40); assert.equal(seen.contributions[0].name, "ben");
    assert.equal(call("household-add-member", { memberId: "cat" }, you).ok, false);
    assert.equal(call("household-delete", {}, you).ok, false);
    ok("household-remove-member", { memberId: "ben" }, you);
    assert.equal(ok("household-get", {}, you).household, null);
  });
  it("an unknown username is refused and no is an answer", () => {
    ok("household-create", { name: "Home" });
    assert.match(call("household-add-member", { username: "nobody" }, act("ann", { db })).error, /Nobody on Concord/);
    ok("household-add-member", { memberId: "ben" });
    ok("household-respond", { householdId: ok("household-get", {}, you).invites[0].householdId, accept: false }, you);
    assert.equal(ok("household-get").household.members.length, 1);
  });
});

describe("into the other products", () => {
  it("a bill goes on the calendar once, and repeats as it does", async () => {
    const made = []; extra.set("calendar.events-create", (_c, _a, p) => { made.push(p); return { ok: true, result: { event: { id: `e${made.length}` } } }; });
    const b = ok("bills-add", { name: "Rent", amount: 900, firstDue: day(4), cadence: "biweekly" }).bill;
    assert.equal((await call("add-to-calendar", { id: b.id })).result.date, day(4));
    assert.equal((await call("add-to-calendar", { id: b.id })).result.already, true);
    assert.equal(made.length, 1); assert.deepEqual(made[0].recurrence, { freq: "weekly", interval: 2 });
    const g = ok("goals-create", { name: "Trip", target: 10 }).goal; assert.match((await call("add-to-calendar", { id: g.id })).error, /date first/);
    assert.equal((await call("add-to-calendar", { id: b.id }, you)).ok, false);
  });
  it("a transaction goes into the books once, on the right side", async () => {
    const posted = [];
    extra.set("accounting.coa-list", () => ({ ok: true, result: { accounts: [{ id: "c", code: "1000", category: "asset", name: "Cash" }, { id: "x", code: "6000", category: "expense", name: "Office" }, { id: "t", code: "6200", category: "expense", name: "Travel costs" }, { id: "r", code: "4000", category: "revenue", name: "Sales" }] } }));
    extra.set("accounting.je-post", (_c, _a, p) => { posted.push(p); return { ok: true, result: { entry: { id: "j1" } } }; });
    const t = ok("transactions-ingest", { description: "Train", amount: -30, category: "Travel" }).transaction;
    assert.equal((await call("transactions-to-books", { id: t.id })).result.bookAccount, "Travel costs");
    assert.equal((await call("transactions-to-books", { id: t.id })).result.already, true);
    assert.equal(posted.length, 1); assert.deepEqual(posted[0].lines.map((l) => [l.accountId, l.debit, l.credit]), [["t", 30, 0], ["c", 0, 30]]);
    const m = ok("transactions-ingest", { description: "Move", amount: -30, category: "Transfer" }).transaction;
    assert.equal((await call("transactions-to-books", { id: m.id })).ok, false);
  });
});

describe("month review", () => {
  it("counts what still needs a person and keeps the review", () => {
    assert.equal(call("month-review-save").ok, false);
    ok("transactions-ingest", { description: "Zzz", amount: -5, date: today });
    ok("bills-add", { name: "Rent", amount: 9, firstDue: day(-1) });
    const r = ok("month-review"); assert.equal(r.month, month); assert.equal(r.spend, 5);
    assert.deepEqual(r.steps.filter((s) => s.count).map((s) => s.id), ["sort", "late"]);
    assert.equal(ok("month-review-save", { note: "ok" }).review.open, 2); assert.equal(ok("month-review").saved.note, "ok");
  });
});

describe("reading never saves and never creates", () => {
  it("every list on an empty desk", () => {
    for (const n of ["envelopes-list", "bills-list", "goals-list", "holdings-list", "accounts-list", "transactions-list", "subscriptions-detect", "bill-reminders", "month-review", "finance-insights", "monthly-trend", "cashflow-sankey", "household-get", "rules-list", "statement-list", "rollover-apply", "dashboard-summary", "cashflow-forecast", "receipt-list", "credit-score-report", "recurring-list"]) ok(n);
    assert.equal(saves, 0);
    const f = globalThis._concordSTATE.financeLens;
    for (const [k, v] of Object.entries(f)) assert.equal(v.size, 0, k);
  });
});

describe("what the desk shows", () => {
  const spend = (description, amount, date, more = {}) => ok("transactions-ingest", { description, amount: -amount, date, ...more }).transaction;
  it("a charge that is already a bill is counted once, in the bills", () => {
    for (const m of [2, 1, 0]) { spend("OAKWOOD RENT", 700, `${desk.addMonths(month, -m)}-01`); spend("STREAMLY", 15, `${desk.addMonths(month, -m)}-01`); }
    assert.equal(ok("subscriptions-detect").monthlyTotal, 715);
    ok("bills-add", { name: "Rent", amount: 700, cadence: "monthly", firstDue: day(3) });
    const r = ok("subscriptions-detect");
    assert.equal(r.monthlyTotal, 15); assert.equal(r.subscriptions.find((x) => /RENT/.test(x.merchant)).billName, "Rent");
    assert.equal(r.subscriptions.find((x) => /STREAMLY/.test(x.merchant)).billId, null);
    // Same word, a very different amount: not the same charge.
    assert.equal(desk.sameCharge({ name: "Rent", amount: 100, cadence: "monthly" }, { merchant: "CAR RENT", chargeAmount: 700, cadence: "monthly" }), false);
  });
  it("money that already left is not taken from the forecast again", () => {
    ok("accounts-link", { name: "C", institution: "B", kind: "checking", balance: 1000 });
    ok("bills-add", { name: "Rent", amount: 700, cadence: "monthly", firstDue: today });
    assert.equal(ok("cashflow-forecast", { horizonDays: 7 }).series[0].balance, 300);
    spend("OAKWOOD RENT", 700, today);
    assert.equal(ok("cashflow-forecast", { horizonDays: 7 }).series[0].balance, 1000);
  });
  it("one price rise after a steady run is a price change; a bill that moves every month is not", () => {
    const run = (name, amounts) => amounts.forEach((a, i) => spend(name, a, `${desk.addMonths(month, i - amounts.length + 1)}-01`));
    run("STREAMLY", [15, 15, 15, 20]); run("CITY POWER", [80, 86, 91]);
    const by = Object.fromEntries(ok("subscriptions-detect").subscriptions.map((x) => [x.merchant, x]));
    assert.deepEqual([by.STREAMLY.priceChange.from, by.STREAMLY.priceChange.to], [15, 20]); assert.equal(by["CITY POWER"].priceChange, null);
  });
  it("pay and rent that come every month are not flagged as large, a one-off is, and days read as days", () => {
    ok("preferences-set", { largeTransaction: 500 });
    for (const m of [2, 1, 0]) { spend("OAKWOOD RENT", 700, `${desk.addMonths(month, -m)}-01`); ok("transactions-ingest", { description: "PAYROLL", amount: 2000, date: `${desk.addMonths(month, -m)}-01` }); }
    spend("NEW SOFA", 900, today);
    const large = ok("finance-insights").insights.filter((i) => i.kind === "large_transaction");
    assert.equal(large.length, 1); assert.match(large[0].title, /^NEW SOFA \$900.00 on [A-Z][a-z]{2} \d/);
  });
  it("a snoozed bill stops nudging", () => {
    const b = ok("bills-add", { name: "Water", amount: 30, cadence: "monthly", firstDue: day(-2) }).bill;
    const late = () => ok("finance-insights").insights.filter((i) => i.kind === "bill_overdue").length;
    assert.equal(late(), 1); ok("bill-reminder-snooze", { id: b.id, days: 3 }); assert.equal(late(), 0);
  });
  it("a month before an envelope existed has no plan to be over", () => {
    ok("envelopes-create", { category: "Food", monthlyTarget: 100 }); spend("Market", 40, `${desk.addMonths(month, -1)}-10`, { category: "Food" });
    const e = ok("envelopes-list", { month: desk.addMonths(month, -1) }).envelopes[0];
    assert.equal(e.noPlan, true); assert.equal(e.planned, 0); assert.equal(e.remaining, 0); assert.equal(e.spentThisMonth, 40);
  });
  it("spending adds up day by day, with refunds off and moves left out", () => {
    const rows = [["2027-02-01", -10, "Food"], ["2027-02-03", -5, "Food"], ["2027-02-03", 2, "Food"], ["2027-01-31", -99, "Food"]].map(([date, amount, category]) => ({ date, amount, category, description: "x" }));
    const d = desk.spentByDay(rows, "2027-02", "2027-02-04");
    assert.deepEqual(d.map((x) => x.total), [10, 10, 13, 13]); assert.equal(desk.spentByDay(rows, "2027-02", "2027-12-01").length, 28);
  });
  it("saying only the pay day keeps the income; saying nothing is refused", () => {
    ok("monthly-income-set", { monthlyIncome: 3000 }); assert.equal(ok("monthly-income-set", { payDay: 5 }).monthlyIncome, 3000);
    assert.equal(call("monthly-income-set", { value: 9 }).ok, false); assert.equal(ok("envelopes-list").payDay, 5);
  });
  it("a holding keeps what was paid, and buying more averages it", () => {
    ok("holdings-add", { symbol: "VTI", shares: 10, price: 100, costBasis: 80 }); assert.equal(ok("holdings-list").totalGain, 200);
    ok("holdings-add", { symbol: "VTI", shares: 10, price: 120, costBasis: 100 }); assert.equal(ok("holdings-list").holdings[0].costBasis, 90);
    assert.equal(call("holdings-add", { symbol: "X", shares: 1, price: 1, costBasis: -5 }).ok, false);
    assert.doesNotMatch(ok("investment-checkup").recommendations.join(" "), /sector/);
  });
  it("the month calendar lists every due day, and a statement with unclear dates asks", () => {
    ok("bills-add", { name: "Bins", amount: 5, cadence: "weekly", firstDue: "2027-02-01" });
    assert.deepEqual(ok("bills-list", { month: "2027-02" }).calendar.map((c) => c.day), ["2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"]);
    const a = ok("accounts-link", { name: "C", institution: "B", kind: "checking", balance: 1 }).account;
    const r = ok("statement-import", { accountId: a.id, preview: true, text: "Date,Description,Amount\n03/04/2026,Pay,20.00" });
    assert.equal(r.askDateOrder, true); assert.equal(ok("transactions-list").count, 0);
  });
});
