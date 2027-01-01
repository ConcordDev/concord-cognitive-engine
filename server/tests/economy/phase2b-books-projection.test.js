// tests/economy/phase2b-books-projection.test.js
// Phase 2b-3 pin: canonical ledger events -> Day Book journal
// projection (deduped sourceId, one source of truth), audit-log
// retention (2000 cap must archive, never delete), billing
// TAX_RATES labelled estimate-only (math unchanged).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up564 } from "../../migrations/564_royalty_engine.js";
import { settleTransaction } from "../../economy/transaction-engine.js";
import { projectLedgerEvents } from "../../economy/books-projection.js";
import registerAccountingActions from "../../domains/accounting.js";
import registerBillingActions from "../../domains/billing.js";

const ACTIONS = new Map();
registerAccountingActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
registerBillingActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));

let db, prev;
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db); up564(db);
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES ('seed1','TOKEN_PURCHASE',NULL,'buyer',1000,0,1000,'complete','{}',datetime('now'),'seed:buyer')`).run();
  const sale = settleTransaction(db, {
    type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100,
    refId: "sale:1",
    royaltyRecipients: [{ recipientId: "aria", contentId: "dtu0", generation: 0 }],
    royaltyRefId: "sale:1:royalties", sourceTxId: "sale:1", contentId: "dtu1",
  });
  assert.equal(sale.ok, true, JSON.stringify(sale));
  const refund = settleTransaction(db, {
    type: "refund", payerId: "seller", payeeId: "buyer", amount: 10,
    refId: "refund:1", originalRefId: "sale:1",
  });
  assert.equal(refund.ok, true, JSON.stringify(refund));
  const wd = settleTransaction(db, {
    type: "withdrawal", payerId: "seller", amount: 50, refId: "wd:1",
    internalKind: "earned_withdrawal",
  });
  assert.equal(wd.ok, true, JSON.stringify(wd));
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
});

const balanced = (e) =>
  e.lines.reduce((s, l) => s + l.debitCents, 0) ===
  e.lines.reduce((s, l) => s + l.creditCents, 0);

describe("phase2b-3 books projection", () => {
  it("seller projection: sale/fee/royalty/refund/withdrawal balanced + deduped sourceIds", () => {
    const { entries, skipped } = projectLedgerEvents(db, "seller", {});
    const kinds = entries.map((e) => e.kind).sort();
    assert.deepEqual(kinds, ["refund_given", "sale", "withdrawal"]);
    for (const e of entries) {
      assert.ok(balanced(e), `${e.kind} unbalanced`);
      assert.match(e.sourceId, /^economy:/);
      assert.equal(e.source, "economy-ledger");
    }
    const sale = entries.find((e) => e.kind === "sale");
    const byCode = Object.fromEntries(sale.lines.map((l) => [l.accountCode, l]));
    assert.equal(byCode["1020"].debitCents, 7584); // Concord balance proceeds
    assert.equal(byCode["6400"].debitCents, 400);  // marketplace fee expense
    assert.equal(byCode["6410"].debitCents, 2016); // royalty expense
    assert.equal(byCode["4000"].creditCents, 10000); // sales revenue gross
    const wd = entries.find((e) => e.kind === "withdrawal");
    const wdBy = Object.fromEntries(wd.lines.map((l) => [l.accountCode, l]));
    assert.equal(wdBy["1000"].debitCents, 4900);
    assert.equal(wdBy["6420"].debitCents, 100);
    assert.equal(wdBy["1020"].creditCents, 5000);
    // Deterministic: same sourceIds on re-projection (dedupe key).
    const again = projectLedgerEvents(db, "seller", {});
    assert.deepEqual(again.entries.map((e) => e.sourceId),
      entries.map((e) => e.sourceId));
    assert.ok(Array.isArray(skipped));
  });

  it("aria royalty income + buyer purchase/refund views from same source", () => {
    const aria = projectLedgerEvents(db, "aria", {}).entries;
    assert.equal(aria.length, 1);
    assert.equal(aria[0].kind, "royalty_received");
    assert.ok(balanced(aria[0]));
    const buyer = projectLedgerEvents(db, "buyer", {}).entries;
    const kinds = buyer.map((e) => e.kind).sort();
    assert.deepEqual(kinds, ["purchase", "refund_received"]);
    for (const e of buyer) assert.ok(balanced(e));
  });

  it("unknown groups skipped with reason, never guessed", () => {
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('weird1','ADJUSTMENT','seller','someone',5,0,5,'complete','{"role":"debit"}',datetime('now'),'weird:1')`).run();
    const { entries, skipped } = projectLedgerEvents(db, "seller", {});
    assert.ok(!entries.some((e) => e.sourceId.includes("weird")));
    assert.ok(skipped.some((s) => /weird|unclassif|unknown/i.test(s.reason + s.group)));
  });

  it("Day Book economy-import posts once, dedupes second run, creates accounts", () => {
    const ctx = { actor: { userId: "seller" }, userId: "seller", db };
    const run = (name, params = {}) =>
      ACTIONS.get(`accounting.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
    const preview = run("economy-import-preview");
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.result.pending.length, 3);
    const first = run("economy-import");
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.result.imported, 3);
    const second = run("economy-import");
    assert.equal(second.result.imported, 0);
    assert.equal(second.result.deduped, 3);
    const coa = run("coa-list").result.accounts;
    assert.ok(coa.some((a) => a.code === "1020"));
    assert.ok(coa.some((a) => a.code === "6400"));
  });

  it("audit log retention: >2000 events archived, never deleted", () => {
    const ctx = { actor: { userId: "aud" }, userId: "aud", db };
    const run = (name, params = {}) =>
      ACTIONS.get(`accounting.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
    run("coa-list");
    // Post 2005 journal entries (each records an audit event).
    for (let i = 0; i < 2005; i++) {
      const r = run("je-post", {
        date: "2026-01-05",
        lines: [
          { accountId: "acct_1000", debit: 1, credit: 0 },
          { accountId: "acct_4000", debit: 0, credit: 1 },
        ],
      });
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    const list = run("audit-log-list", { limit: 5 });
    assert.equal(list.ok, true);
    // Audit 1 D10: total is on the entries basis — default view
    // counts only the active (capped) log it can return;
    // archivedCount states the retained overflow separately.
    assert.equal(list.result.total, 2000, `total ${list.result.total}`);
    assert.ok(list.result.archivedCount >= 5, `archived ${list.result.archivedCount}`);
    const withArchive = run("audit-log-list", { limit: 500, includeArchive: true });
    assert.ok(withArchive.result.entries.length > 0);
    assert.ok(withArchive.result.total >= 2005,
      `with-archive total ${withArchive.result.total}`);
    assert.equal(withArchive.result.total,
      list.result.total + withArchive.result.archivedCount);
  });

  it("billing TAX_RATES labelled estimate-only, math unchanged", () => {
    const ctx = { actor: { userId: "b1" }, userId: "b1" };
    const jurisdictions = ACTIONS.get("billing.tax-jurisdictions")(ctx, {}, {});
    assert.equal(jurisdictions.ok, true);
    assert.equal(jurisdictions.result.estimateOnly, true);
    assert.match(jurisdictions.result.authority, /estimate/);
    assert.ok(jurisdictions.result.jurisdictions.every((j) => j.estimateOnly === true));
    const calc = ACTIONS.get("billing.tax-calculate")(ctx, {}, { jurisdiction: "US-CA", amount: 100 });
    assert.equal(calc.ok, true, JSON.stringify(calc));
    assert.equal(calc.result.taxAmount, 7.25);
    assert.equal(calc.result.estimateOnly, true);
    assert.match(calc.result.note, /estimate/i);
  });
});
