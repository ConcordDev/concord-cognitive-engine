// tests/economy/phase2b-statements-export.test.js
// Phase 2b-2 pin: creator statements (amendment B chain), CSV,
// complete records export, shop export (exit principle), account
// closure export shape. One source of truth: canonical ledger +
// royalty allocations + withdrawals. Taxes separate, never blended.
// Tax identifiers never exported. Financial history never deleted.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up564 } from "../../migrations/564_royalty_engine.js";
import { settleTransaction } from "../../economy/transaction-engine.js";
import {
  creatorStatement, statementToCsv, completeRecordsExport,
  shopExport, accountClosureExport,
} from "../../economy/creator-statements.js";

let db, prev;
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db); up564(db);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, email TEXT);
    INSERT INTO users VALUES ('seller','seller','seller@example.com'),
      ('buyer','buyer','buyer@example.com'), ('aria','aria','aria@example.com');
    CREATE TABLE marketplace_economy_listings (
      id TEXT PRIMARY KEY, seller_id TEXT, content_id TEXT, content_type TEXT,
      title TEXT, description TEXT, price REAL, status TEXT,
      license_type TEXT, purchase_count INTEGER, total_revenue REAL,
      created_at TEXT, updated_at TEXT);
    INSERT INTO marketplace_economy_listings VALUES
      ('lst1','seller','dtu1','dtu','Widget, "Pro"','desc',100,'active','standard',1,100,datetime('now'),datetime('now'));
    CREATE TABLE purchases (
      id TEXT PRIMARY KEY, purchase_id TEXT, buyer_id TEXT, seller_id TEXT,
      listing_id TEXT, amount REAL, status TEXT, marketplace_fee REAL,
      seller_net REAL, total_royalties REAL, created_at TEXT, tax_id TEXT);
    INSERT INTO purchases VALUES
      ('p1','pur1','buyer','seller','lst1',100,'SETTLED',6,74.26,19.74,datetime('now'),'SECRET-TAX-ID');
    INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('seed1','TOKEN_PURCHASE',NULL,'buyer',1000,0,1000,'complete','{"taxId":"SECRET-TAX-ID"}',datetime('now'),'seed:buyer');
  `);
  // Canonical $100 sale with one-generation royalty to aria.
  const sale = settleTransaction(db, {
    type: "marketplace", payerId: "buyer", payeeId: "seller",
    amount: 100, refId: "sale:1",
    royaltyRecipients: [{ recipientId: "aria", contentId: "dtu0", generation: 0 }],
    royaltyRefId: "sale:1:royalties", sourceTxId: "sale:1", contentId: "dtu1",
  });
  assert.equal(sale.ok, true, JSON.stringify(sale));
  // Completed cash-out record $50 gross, $0.50 fee, $49.50 net.
  db.prepare(`INSERT INTO economy_withdrawals
    (id,user_id,amount,fee,net,status,processed_at,created_at)
    VALUES ('wd1','seller',50,0.5,49.5,'complete',datetime('now'),datetime('now'))`).run();
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
});

describe("phase2b-2 creator statements + export", () => {
  it("statement chain: gross/fee/royalties/balance/cash-out/taxes separate/net payable", () => {
    const st = creatorStatement(db, "seller", {});
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(st.totals.grossSalesCents, 10000);
    assert.equal(st.totals.marketplaceFeeCents, 600);
    assert.equal(st.totals.royaltiesPaidCents, 1974);
    assert.equal(st.totals.sellerProceedsCents, 7426);
    assert.equal(st.totals.cashOutGrossCents, 5000);
    assert.equal(st.totals.cashOutFeeCents, 50);
    assert.equal(st.totals.cashOutNetCents, 4950);
    // Taxes separate, never blended into net payable.
    assert.equal(st.taxes.amountCents, 0);
    assert.match(st.taxes.basis, /separate/);
    assert.equal(st.netPayableCents, 7426);
    assert.equal(st.sellerBalanceCents, 7426);
    assert.ok(st.policyVersion);
    assert.equal(st.lines.length, 1);
    assert.equal(st.lines[0].grossCents, 10000);
    assert.equal(st.lines[0].feeCents, 600);
    assert.equal(st.lines[0].netProceedsCents, 7426);
    assert.equal(st.lines[0].payerId, "buyer");
    // Aria sees royalties received.
    const aria = creatorStatement(db, "aria", {});
    assert.equal(aria.totals.royaltiesReceivedCents, 1974);
  });

  it("period filter excludes out-of-period sales honestly", () => {
    const st = creatorStatement(db, "seller", { from: "2999-01-01", to: "2999-12-31" });
    assert.equal(st.totals.grossSalesCents, 0);
    assert.equal(st.lines.length, 0);
    // Balance is current, not period-scoped, and labelled so.
    assert.equal(st.sellerBalanceCents, 7426);
    assert.match(st.basis, /balance.*current/i);
  });

  it("CSV export carries lines + totals + taxes separate, escaped", () => {
    const csv = statementToCsv(creatorStatement(db, "seller", {}));
    assert.match(csv, /gross_cents/);
    assert.match(csv, /10000/);
    assert.match(csv, /taxes_separate_cents,0/);
    assert.match(csv, /net_payable_cents,7426/);
    assert.match(csv, /cash_out_fee_cents,50/);
  });

  it("complete records export: ledger/withdrawals/royalties, tax IDs scrubbed", () => {
    const ex = completeRecordsExport(db, "seller");
    assert.equal(ex.ok, true);
    assert.ok(ex.ledger.length >= 2);
    assert.equal(ex.withdrawals.length, 1);
    assert.ok(ex.royaltiesPaid.length >= 1);
    assert.ok(ex.purchasesAsSeller.length >= 1);
    const blob = JSON.stringify(ex);
    assert.ok(!blob.includes("SECRET-TAX-ID"), "tax identifier must never export");
    assert.ok(ex.statement);
  });

  it("shop export: products/customers/orders/records, no customer email", () => {
    const shop = shopExport(db, "seller");
    assert.equal(shop.ok, true);
    assert.equal(shop.products.length, 1);
    assert.equal(shop.products[0].title, 'Widget, "Pro"');
    assert.ok(shop.customers.some((c) => c.customerId === "buyer"));
    assert.ok(!JSON.stringify(shop).includes("buyer@example.com"));
    assert.ok(shop.orders.length >= 1);
    assert.ok(shop.records.statement);
    assert.match(shop.exitPrinciple, /exit|leave|take/i);
  });

  it("closure export: outstanding balance handling, history retained, nothing deleted", () => {
    const before = db.prepare("SELECT COUNT(*) n FROM economy_ledger").get().n;
    const cl = accountClosureExport(db, "seller");
    assert.equal(cl.ok, true);
    assert.equal(cl.outstanding.balanceCents, 7426);
    assert.match(cl.handling.financialHistory, /retained|never deleted/i);
    assert.match(cl.handling.positiveBalance, /payable|escheat/i);
    assert.ok(!/concord revenue/i.test(cl.handling.positiveBalance.replace(/never[^.]*concord revenue/i, "")));
    const after = db.prepare("SELECT COUNT(*) n FROM economy_ledger").get().n;
    assert.equal(after, before, "export deletes nothing");
  });

  it("empty user: honest zeros and empty arrays, no invented data", () => {
    const st = creatorStatement(db, "nobody", {});
    assert.equal(st.totals.grossSalesCents, 0);
    assert.equal(st.lines.length, 0);
    assert.equal(st.sellerBalanceCents, 0);
    const shop = shopExport(db, "nobody");
    assert.deepEqual(shop.products, []);
    assert.deepEqual(shop.customers, []);
    assert.deepEqual(shop.orders, []);
  });
});
