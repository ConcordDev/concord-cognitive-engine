import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAccountingActions from "../domains/accounting.js";

const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
const call = (name, ctx, params = {}) => {
  const fn = ACTIONS.get(`accounting.${name}`);
  if (!fn) throw new Error(`accounting.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
};
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
before(() => registerAccountingActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
function seedCashSale(amount = 100, date = "2026-01-10") {
  call("coa-list", ctxA);
  return call("je-post", ctxA, { date, memo: "TEST sale", lines: [
    { accountId: "acct_1000", debit: amount, credit: 0 },
    { accountId: "acct_4000", debit: 0, credit: amount },
  ] }).result.entry;
}

describe("daybook honesty", () => {
  it("unbalanced posting refused with difference named", () => {
    call("coa-list", ctxA);
    const r = call("je-post", ctxA, { date: "2026-01-10", lines: [
      { accountId: "acct_1000", debit: 100, credit: 0 },
      { accountId: "acct_4000", debit: 0, credit: 90 },
    ] });
    assert.equal(r.ok, false);
    assert.match(r.error, /unbalanced/);
    assert.match(r.error, /10\.00/);
  });

  it("currency is unset until the user states it — no USD/GBP default", () => {
    const r = call("book-settings-get", ctxA);
    assert.equal(r.ok, true);
    assert.equal(r.result.settings.currency, null);
    assert.equal(call("currency-list", ctxA).result.base, null);
    assert.equal(call("book-settings-set", ctxA, { currency: "eur", taxLabel: "Sales tax" }).result.settings.currency, "EUR");
    assert.equal(call("currency-list", ctxA).result.base, "EUR");
    assert.equal(call("book-settings-set", ctxA, { currency: "EURO" }).ok, false);
  });

  it("posted entry cannot be edited or deleted; reversal keeps original", () => {
    const e = seedCashSale();
    assert.equal(call("je-edit", ctxA, { entryId: e.id, memo: "changed" }).ok, false);
    assert.equal(call("je-delete", ctxA, { entryId: e.id }).ok, false);
    const rev = call("je-reverse", ctxA, { entryId: e.id, date: "2026-01-11", reason: "TEST correction" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    assert.equal(rev.result.entry.reversalOf, e.id);
    assert.equal(rev.result.entry.lines[0].credit, 100);
    const rows = call("ledger-list", ctxA, { limit: 50 }).result.rows;
    assert.ok(rows.some((r) => r.entryId === e.id), "original kept");
    assert.ok(rows.some((r) => r.entryId === rev.result.entry.id));
    assert.equal(call("je-reverse", ctxA, { entryId: e.id, reason: "again" }).ok, false, "no double reversal");
    assert.equal(call("je-reverse", ctxB, { entryId: e.id, reason: "not mine" }).ok, false);
  });

  it("bank uncategorize reverses instead of deleting the posted entry", () => {
    call("coa-list", ctxA);
    const imp = call("bank-feeds-import", ctxA, { description: "TEST supplies", amount: -25, date: "2026-01-12", bankRef: "ref-1", source: "manual-import" });
    const txn = imp.result.imported[0];
    const cat = call("bank-feeds-categorize", ctxA, { txnId: txn.id, accountId: "acct_6000" });
    assert.equal(cat.ok, true, JSON.stringify(cat));
    const un = call("bank-feeds-uncategorize", ctxA, { txnId: txn.id, date: "2026-01-13" });
    assert.equal(un.ok, true, JSON.stringify(un));
    const rows = call("ledger-list", ctxA, { limit: 50 }).result.rows;
    assert.ok(rows.some((r) => r.entryId === cat.result.entry.id), "original JE kept");
    assert.ok(rows.some((r) => r.entryId === un.result.reversal.id), "reversing JE posted");
    const rep = call("reports-summary", ctxA, { start: "2026-01-01", end: "2026-01-31" }).result;
    assert.equal(rep.moneyOut, 25);
    assert.equal(rep.moneyIn, 25, "reversal cash debit visible, net zero");
    assert.equal(rep.whatsLeft, 0);
  });

  it("bank import dedupes, validates dates, reports rejections", () => {
    const rows = [
      { description: "TEST deposit", amount: 50, date: "2026-01-05", bankRef: "r1" },
      { description: "TEST deposit", amount: 50, date: "2026-01-05", bankRef: "r1" },
      { description: "TEST bad date", amount: 10, date: "2026-02-30", bankRef: "r2" },
      { description: "", amount: 10, date: "2026-01-06", bankRef: "r3" },
      { description: "TEST zero", amount: 0, date: "2026-01-06", bankRef: "r4" },
    ];
    const r = call("bank-feeds-import", ctxA, { txns: rows, source: "manual-import" });
    assert.equal(r.result.count, 1);
    assert.equal(r.result.deduped, 1);
    assert.equal(r.result.rejected.length, 3);
    const again = call("bank-feeds-import", ctxA, { txns: [rows[0]], source: "manual-import" });
    assert.equal(again.result.count, 0);
    assert.equal(again.result.deduped, 1);
    // Same bank ref via a different import route is still one line.
    const crossRoute = call("bank-feeds-import", ctxA, { txns: [rows[0]], source: "statement-import" });
    assert.equal(crossRoute.result.count, 0);
    assert.equal(crossRoute.result.deduped, 1);
  });

  it("reconcile suggestions never auto-match; person confirms; amount must agree", () => {
    const e = seedCashSale(75, "2026-01-10");
    const imp = call("bank-feeds-import", ctxA, { txns: [
      { description: "TEST sale deposit", amount: 75, date: "2026-01-11", bankRef: "s1" },
      { description: "TEST other", amount: 74, date: "2026-01-11", bankRef: "s2" },
    ], source: "statement-import" });
    const [good, bad] = imp.result.imported;
    const sug = call("reconcile-suggest", ctxA);
    assert.equal(sug.ok, true, JSON.stringify(sug));
    assert.ok(sug.result.suggestions.some((s) => s.txnId === good.id && s.entryId === e.id));
    assert.ok(!sug.result.suggestions.some((s) => s.txnId === bad.id && s.entryId === e.id));
    let list = call("bank-feeds-list", ctxA, { status: "all" }).result.txns;
    assert.equal(list.find((t) => t.id === good.id).matchedEntryId || null, null, "suggestion alone does not match");
    assert.equal(call("reconcile-confirm", ctxA, { txnId: bad.id, entryId: e.id }).ok, false, "amount mismatch refused");
    const conf = call("reconcile-confirm", ctxA, { txnId: good.id, entryId: e.id });
    assert.equal(conf.ok, true, JSON.stringify(conf));
    assert.equal(conf.result.txn.matchedEntryId, e.id);
    assert.equal(call("reconcile-confirm", ctxA, { txnId: good.id, entryId: e.id }).ok, false, "one state only");
    const prog = call("reconcile-suggest", ctxA).result.progress;
    assert.equal(prog.matched, 1);
    assert.equal(prog.total, 2);
  });

  it("period close locks posting into closed dates; reopen needs reason", () => {
    seedCashSale(10, "2026-01-10");
    const close = call("period-close", ctxA, { throughDate: "2026-01-31", note: "TEST close" });
    assert.equal(close.ok, true, JSON.stringify(close));
    const late = call("je-post", ctxA, { date: "2026-01-15", lines: [
      { accountId: "acct_1000", debit: 5, credit: 0 }, { accountId: "acct_4000", debit: 0, credit: 5 }] });
    assert.equal(late.ok, false);
    assert.match(late.error, /closed|locked/i);
    const feb = call("je-post", ctxA, { date: "2026-02-01", lines: [
      { accountId: "acct_1000", debit: 5, credit: 0 }, { accountId: "acct_4000", debit: 0, credit: 5 }] });
    assert.equal(feb.ok, true);
    assert.equal(call("period-reopen", ctxA, { throughDate: "2026-01-31" }).ok, false);
    assert.equal(call("period-reopen", ctxA, { throughDate: "2026-01-31", reason: "TEST missed entry" }).ok, true);
  });

  it("reports reconcile from entries; percentages null without denominator", () => {
    let rep = call("reports-summary", ctxA, { start: "2026-01-01", end: "2026-01-31" }).result;
    assert.equal(rep.moneyIn, 0);
    assert.equal(rep.expensePctOfRevenue, null);
    seedCashSale(200, "2026-01-10");
    call("je-post", ctxA, { date: "2026-01-12", lines: [
      { accountId: "acct_6000", debit: 50, credit: 0 }, { accountId: "acct_1000", debit: 0, credit: 50 }] });
    rep = call("reports-summary", ctxA, { start: "2026-01-01", end: "2026-01-31" }).result;
    assert.equal(rep.moneyIn, 200);
    assert.equal(rep.moneyOut, 50);
    assert.equal(rep.whatsLeft, 150);
    assert.equal(rep.closingCash, rep.openingCash + 150);
    assert.equal(rep.revenue, 200);
    assert.equal(rep.expenses, 50);
    assert.equal(rep.expensePctOfRevenue, 25);
    assert.match(rep.basis, /journal/i);
  });

  it("tax pack is a gathered/missing checklist, not filing or advice", () => {
    seedCashSale(100, "2026-03-01");
    const pack = call("tax-pack", ctxA, { year: 2026 });
    assert.equal(pack.ok, true, JSON.stringify(pack));
    assert.match(pack.result.disclaimer, /not.*(filing|advice)/i);
    assert.ok(pack.result.items.some((i) => i.key === "journal" && i.status === "gathered"));
    assert.ok(pack.result.items.some((i) => i.status === "missing"));
    assert.equal(pack.result.taxOwedEstimate, undefined);
    const mark = call("tax-pack-mark", ctxA, { year: 2026, key: "receipts", status: "gathered", note: "TEST folder" });
    assert.equal(mark.ok, true, JSON.stringify(mark));
    const again = call("tax-pack", ctxA, { year: 2026 }).result;
    assert.equal(again.items.find((i) => i.key === "receipts").status, "gathered");
  });

  it("finance import is idempotent with source link and mapping confirmed", () => {
    call("coa-list", ctxA);
    globalThis._concordSTATE.financeLens = { ledger: new Map([["user_a", [
      { id: "tx1", externalId: "ext1", date: "2026-01-08", description: "TEST client pay", amount: 300, category: "Income", source: "manual" },
      { id: "tx2", externalId: "ext2", date: "2026-01-09", description: "TEST rent", amount: -120, category: "Housing", source: "manual" },
      { id: "tx3", externalId: "ext3", date: "2026-01-09", description: "TEST mystery", amount: -5, category: "Other", source: "manual" },
    ]]]) };
    const prev = call("finance-import-preview", ctxA);
    assert.equal(prev.result.pending.length, 3);
    const noMap = call("finance-import", ctxA, { cashAccountId: "acct_1000", mapping: { Income: "acct_4000" } });
    assert.equal(noMap.result.imported, 1);
    assert.equal(noMap.result.skipped.length, 2, "unmapped categories skipped, never guessed");
    const again = call("finance-import", ctxA, { cashAccountId: "acct_1000", mapping: { Income: "acct_4000", Housing: "acct_6100" } });
    assert.equal(again.result.imported, 1);
    assert.equal(again.result.deduped, 1);
    const rows = call("ledger-list", ctxA, { limit: 50 }).result.rows;
    assert.ok(rows.some((r) => r.source === "finance-transaction" && r.sourceId === "tx1"));
    assert.equal(call("finance-import-preview", ctxA).result.pending.length, 1);
    assert.equal(call("finance-import-preview", ctxB).result.pending.length, 0, "per-user isolation");
  });

  it("trades invoice import posts AR/revenue/tax once, payment separately", () => {
    call("coa-list", ctxA);
    globalThis._concordSTATE.tradesLens = { invoices: new Map([["user_a", [
      { id: "inv1", number: "INV-00001", customerName: "TEST Customer", subtotal: 1000, tax: 80, total: 1080, amountPaid: 1080, status: "paid", createdAt: "2026-01-05T12:00:00.000Z" },
    ]]]) };
    const prev = call("trades-invoice-import-preview", ctxA);
    assert.equal(prev.result.pending.length, 1);
    const imp = call("trades-invoice-import", ctxA, { invoiceIds: ["inv1"] });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.equal(imp.result.imported, 1);
    const again = call("trades-invoice-import", ctxA, { invoiceIds: ["inv1"] });
    assert.equal(again.result.imported, 0);
    assert.equal(again.result.deduped, 1);
    const rep = call("reports-summary", ctxA, { start: "2026-01-01", end: "2026-01-31" }).result;
    assert.equal(rep.revenue, 1000);
    assert.equal(rep.moneyIn, 1080, "recorded payment collected to cash");
    const tax = call("tax-liability", ctxA).result;
    assert.equal(tax.salesTaxPayable, 80);
  });
});
