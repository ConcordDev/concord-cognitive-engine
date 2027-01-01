// The book holds whichever tool writes to it: a closed month stays closed,
// nothing posted ever leaves, and every total is right to the cent.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAccountingActions from "../domains/accounting.js";

const ACTIONS = new Map();
registerAccountingActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const ctx = { actor: { userId: "ann" }, userId: "ann" };
const run = (name, params = {}) => ACTIONS.get(`accounting.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
const ok = (name, params) => { const r = run(name, params); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const refuse = (name, params, why) => { const r = run(name, params); assert.equal(r.ok, false, `${name} should refuse`); assert.match(r.error, why); };
const today = new Date().toISOString().slice(0, 10);
const book = () => run("daybook-overview", { all: true }).result;
const line = (accountId, debit, credit = 0) => ({ accountId, debit, credit });
const post = (date, lines) => ok("je-post", { date, lines }).entry;
const summary = () => ok("reports-summary", { start: "2026-01-01", end: today });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; ok("coa-list"); });

describe("a closed month", () => {
  it("takes no posting from any tool, and leaves no half-made record behind", () => {
    const vendor = ok("vendors-create", { name: "Timber Co" }).vendor;
    const employee = ok("employee-create", { name: "Bo", payType: "hourly", rate: 20 }).employee;
    const bill = ok("bills-create", { vendorId: vendor.id, total: 90, expenseAccountId: "acct_6000", issuedAt: "2026-01-05" }).bill;
    const invoice = ok("invoice-create", { customerName: "Cass", total: 200, issuedAt: "2026-01-05" }).invoice;
    const paid = ok("invoice-create", { customerName: "Dee", total: 80, issuedAt: "2026-01-05" }).invoice; ok("invoice-mark-paid", { id: paid.id, paidAt: "2026-01-06" });
    const expense = ok("expenses-create", { accountId: "acct_6000", amount: 12, date: "2026-01-05" }).expense;
    const entry = post("2026-01-05", [line("acct_1000", 500), line("acct_3000", 0, 500)]);
    const [a, b] = ok("bank-feeds-import", { txns: [{ description: "Rent", amount: -40, date: "2026-01-07" }, { description: "Fuel", amount: -30, date: "2026-01-08" }] }).imported;
    ok("period-close", { throughDate: today });
    const count = book().entryTotal, state = () => JSON.stringify([ok("invoice-list"), ok("bills-list"), ok("expenses-list"), book().entries, book().bankTxns]);
    const before = state();
    for (const [name, params] of Object.entries({
      "je-post": { date: today, lines: [line("acct_1000", 1), line("acct_4000", 0, 1)] },
      "je-reverse": { entryId: entry.id, reason: "wrong" },
      "invoice-create": { customerName: "Eve", total: 5 }, "invoice-mark-paid": { id: invoice.id }, "invoice-void": { id: invoice.id }, "invoice-credit-note": { id: paid.id },
      "bills-create": { vendorId: vendor.id, total: 5, expenseAccountId: "acct_6000" }, "bills-pay": { id: bill.id }, "bills-delete": { id: bill.id },
      "expenses-create": { accountId: "acct_6000", amount: 5 }, "expenses-update": { id: expense.id, amount: 6 }, "expenses-void": { id: expense.id },
      "receipt-ocr-to-expense": { ocrText: "Shop\nTotal 9.00", amount: 9, accountId: "acct_6000", date: "2026-01-09" },
      "bank-feeds-categorize": { txnId: a.id, accountId: "acct_6000" },
      "payrun-create": { lines: [{ employeeId: employee.id, hours: 5 }] }, "tax-payment-record": { amount: 1 },
    })) refuse(name, params, /closed through/);
    const bulk = ok("bank-feeds-bulk-accept", { picks: [{ txnId: b.id, accountId: "acct_6000" }] });
    assert.equal(bulk.accepted, 0); assert.match(bulk.errors[0].error, /closed through/);
    assert.equal(book().entryTotal, count); assert.equal(state(), before);
  });
});

describe("nothing leaves the book", () => {
  it("removing a paid bill undoes both of its entries and keeps them", () => {
    const vendor = ok("vendors-create", { name: "Timber Co" }).vendor;
    const bill = ok("bills-create", { vendorId: vendor.id, total: 90, expenseAccountId: "acct_6000", issuedAt: "2026-01-05" }).bill; ok("bills-pay", { id: bill.id, paidAt: "2026-01-06" });
    ok("bills-delete", { id: bill.id });
    const { entries, accounts } = book();
    assert.equal(entries.length, 4); assert.equal(entries.filter((e) => e.status === "reversed").length, 2);
    for (const a of accounts) assert.equal(a.balance, 0, a.name);
  });
  it("sends you to the record that owns an entry instead of letting the two drift apart", () => {
    const inv = ok("invoice-create", { customerName: "Cass", total: 200, issuedAt: "2026-01-05" }).invoice;
    refuse("je-reverse", { entryId: inv.journalEntryId, reason: "x" }, /came from an invoice/);
    ok("invoice-void", { id: inv.id }); assert.equal(book().entries.find((e) => e.id === inv.journalEntryId).status, "reversed");
  });
  it("will not undo an entry that is matched, or match one that was undone", () => {
    const e = post("2026-01-05", [line("acct_1000", 50), line("acct_4000", 0, 50)]);
    const txn = ok("bank-feeds-import", { txns: [{ description: "Sale", amount: 50, date: "2026-01-05" }] }).imported[0];
    ok("reconcile-confirm", { txnId: txn.id, entryId: e.id }); refuse("je-reverse", { entryId: e.id, reason: "x" }, /Unmatch it first/);
    ok("reconcile-unmatch", { txnId: txn.id }); ok("je-reverse", { entryId: e.id, reason: "x" });
    assert.equal(ok("reconcile-suggest").suggestions.length, 0); refuse("reconcile-confirm", { txnId: txn.id, entryId: e.id }, /undone/);
  });
});

describe("right to the cent", () => {
  it("refuses an entry one cent out", () => refuse("je-post", { date: "2026-01-05", lines: [line("acct_1000", 10.01), line("acct_4000", 0, 10)] }, /difference 0\.01/));
  it("does not count a move between your own accounts as money in or out", () => {
    const savings = ok("coa-create", { code: "1050", name: "Savings", category: "asset" }).account;
    post("2026-01-05", [line("acct_1000", 300), line("acct_4000", 0, 300)]); post("2026-01-06", [line(savings.id, 100), line("acct_1000", 0, 100)]);
    const r = summary(); assert.equal(r.moneyIn, 300); assert.equal(r.moneyOut, 0); assert.equal(r.closingCash, 300);
  });
  it("takes a credit note out of revenue", () => {
    const inv = ok("invoice-create", { customerName: "Dee", total: 80, issuedAt: "2026-01-05" }).invoice; ok("invoice-mark-paid", { id: inv.id, paidAt: "2026-01-06" });
    ok("invoice-credit-note", { id: inv.id, amount: 30 }); assert.equal(summary().revenue, 50);
  });
  it("counts a sorted statement line as reconciled, one at a time or in bulk", () => {
    const [a] = ok("bank-feeds-import", { txns: [{ description: "Fuel", amount: -30, date: "2026-01-08" }] }).imported;
    ok("bank-feeds-bulk-accept", { picks: [{ txnId: a.id, accountId: "acct_6000" }] }); assert.equal(book().reconcile.unmatched, 0);
    ok("bank-feeds-uncategorize", { txnId: a.id }); assert.equal(book().reconcile.unmatched, 1);
  });
});

describe("invoices", () => {
  it("adds up its lines, books the tax you collect apart from revenue, and takes money in parts", () => {
    const code = ok("tax-code-create", { name: "Sales tax", rate: 8.875 }).taxCode; assert.equal(code.rate, 8.875);
    const inv = ok("invoice-create", { customerName: "Cass", issuedAt: "2026-01-05", dueAt: "2026-02-05", taxCodeId: code.id, lines: [{ description: "Shelf", qty: 3, unitPrice: 33.33 }, { description: "Fitting", unitPrice: 100.01 }] }).invoice;
    assert.deepEqual([inv.subtotal, inv.tax, inv.total], [200, 17.75, 217.75]);
    refuse("invoice-mark-paid", { id: inv.id, amount: 300 }, /217\.75 still due/);
    ok("invoice-mark-paid", { id: inv.id, amount: 17.75, paidAt: "2026-01-10" });
    assert.equal(book().front.owedToYou, 200); assert.equal(ok("aging-ar").totalOpen, 200); refuse("invoice-void", { id: inv.id }, /money has been received/);
    ok("invoice-mark-paid", { id: inv.id, paidAt: "2026-01-20" }); assert.equal(ok("invoice-list").invoices[0].status, "paid");
    ok("invoice-credit-note", { id: inv.id, amount: 108.88 });
    const bal = Object.fromEntries(book().accounts.map((a) => [a.code, a.normalBalance]));
    assert.equal(bal["1000"], 217.75); assert.equal(bal["4000"], 100); assert.equal(bal["2100"], 8.87); assert.equal(bal["1100"], -108.88);
  });
  it("puts recurring and estimate invoices in the book the day they are made", () => {
    ok("recurring-invoices-create", { customerName: "Gym", total: 40, cadence: "monthly", nextRunAt: today, startAt: today });
    const made = ok("recurring-invoices-run-due").created; assert.equal(made.length, 1);
    const est = ok("estimates-create", { customerName: "Hal", total: 60 }).estimate; ok("estimates-convert", { id: est.id });
    assert.equal(summary().revenue, 100); assert.equal(book().front.owedToYou, 100);
  });
  it("refuses dates that cannot be right", () => {
    refuse("invoice-create", { customerName: "A", total: 1, issuedAt: "2026-02-31" }, /real date/);
    refuse("invoice-create", { customerName: "A", total: 1, issuedAt: "2026-02-10", dueAt: "2026-02-01" }, /before the invoice/);
  });
});

describe("reports", () => {
  it("still balance after an account that holds money is archived", () => {
    const savings = ok("coa-create", { code: "1050", name: "Savings", category: "asset" }).account;
    post("2026-01-05", [line(savings.id, 100), line("acct_3000", 0, 100)]); ok("coa-archive", { id: savings.id });
    const b = ok("balance-sheet-compute"); assert.equal(b.balanced, true); assert.equal(b.totals.assets, 100);
  });
  it("count this year's invoices and bills in the tax pack, and leave out what was undone", () => {
    ok("invoice-create", { customerName: "A", total: 5, issuedAt: "2026-01-05" }); ok("invoice-void", { id: ok("invoice-create", { customerName: "B", total: 5, issuedAt: "2026-01-05" }).invoice.id });
    ok("bills-create", { vendorName: "Paper Co", total: 5, expenseAccountId: "acct_6000", issuedAt: "2026-01-05" }); ok("bills-create", { vendorName: "paper co", total: 5, expenseAccountId: "acct_6000", issuedAt: "2025-01-05" });
    const items = Object.fromEntries(ok("tax-pack", { year: 2026 }).items.map((i) => [i.key, i.count])); assert.equal(items.invoices ?? items["sales-invoices"], 1); assert.equal(items.bills, 1);
    assert.equal(ok("vendors-list").vendors.length, 1);
  });
});

describe("finding things", () => {
  it("searches the whole book, not just the page you can see", () => {
    for (let i = 0; i < 210; i++) post(i ? "2026-02-01" : "2026-01-01", [line("acct_1000", i + 1), line("acct_4000", 0, i + 1)]);
    const r = run("daybook-overview", { q: "je-00001" }).result; assert.equal(r.entryMatches, 1); assert.equal(r.entries[0].totalDebit, 1);
  });
});

describe("work brought in from Trades", () => {
  it("brings in each part-payment once, on the day it was paid", () => {
    const inv = { id: "i1", number: "INV-1", customerName: "Fay", subtotal: 100, tax: 0, total: 100, amountPaid: 40, createdAt: "2026-01-05T09:00:00Z", payments: [{ amount: 40, at: "2026-02-01T09:00:00Z" }] };
    globalThis._concordSTATE.tradesLens = { invoices: new Map([["ann", [inv]]]) };
    ok("trades-invoice-import"); assert.equal(summary().moneyIn, 40); ok("trades-invoice-import"); assert.equal(summary().moneyIn, 40);
    inv.amountPaid = 100; inv.payments.push({ amount: 60, at: "2026-03-01T09:00:00Z" });
    assert.equal(ok("trades-invoice-import-preview").pending.length, 1); ok("trades-invoice-import");
    assert.equal(summary().moneyIn, 100); assert.ok(book().entries.some((e) => e.date === "2026-03-01" && e.totalDebit === 60));
  });
  it("lets a Finance row be brought in again after it was undone", () => {
    globalThis._concordSTATE.financeLens = { ledger: new Map([["ann", [{ id: "t1", date: "2026-01-05", description: "Paper", amount: -9, category: "Office" }]]]) };
    const e = ok("finance-import", { mapping: { Office: "acct_4000" } }).entries[0]; assert.equal(ok("finance-import-preview").pending.length, 0);
    ok("je-reverse", { entryId: e.id, reason: "wrong account" }); assert.equal(ok("finance-import", { mapping: { Office: "acct_6000" } }).imported, 1);
  });
});

describe("undoing last year's entry", () => {
  it("books the undo on the entry's own date, so the new year is untouched", () => {
    const e = post("2026-12-25", [line("acct_6000", 254.5), line("acct_1000", 0, 254.5)]);
    const undo = ok("je-reverse", { entryId: e.id, reason: "entered twice" }).entry;
    assert.equal(undo.date, "2026-12-25");
    const thisYear = ok("reports-summary", { start: "2027-01-01", end: "2027-12-31" });
    assert.equal(JSON.stringify(thisYear).includes("254.5"), false, "nothing lands in 2027");
  });
  it("uses today when the entry's period is closed, and never dates an undo before its entry", () => {
    const e = post("2026-01-05", [line("acct_6000", 10), line("acct_1000", 0, 10)]);
    ok("period-close", { throughDate: "2026-06-30" });
    assert.equal(ok("je-reverse", { entryId: e.id, reason: "wrong" }).entry.date, today);
    const f = post(today, [line("acct_6000", 3), line("acct_1000", 0, 3)]);
    refuse("je-reverse", { entryId: f.id, reason: "wrong", date: "2026-07-01" }, /before the entry it undoes/);
  });
});

