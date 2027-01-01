/**
 * Coins nobody paid for are taken back (migration 604), and the two ways to
 * make more of them on a live server are closed. The ledger below is the
 * shape of the real one: an admin mint of 250 that was partly spent on a
 * sale, a test credit of 100, and one honest card purchase.
 *
 * Run: node --test server/tests/economy/unbacked-coins-voided.test.js
 */
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";

process.env.CONCORD_MONEY_LIVE = "1";
import { runMigrations } from "../../migrate.js";
import * as mig604 from "../../migrations/604_void_unbacked_coin_purchases.js";
import { executePurchase, executeMarketplacePurchase, executeReversal } from "../../economy/transfer.js";
import { mintCoins, getTreasuryState, verifyTreasuryInvariant } from "../../economy/coin-service.js";
import { createPurchase, getPurchase, getPurchaseHistory, transitionPurchase } from "../../economy/purchases.js";
import { getBalance } from "../../economy/balances.js";
import { effectiveLedgerStatus } from "../../economy/ledger.js";
import { runTreasuryReconciliation } from "../../economy/treasury-reconciliation.js";
import { testCreditDecision } from "../../economy/wallet-clarity.js";

let blank, db;
const bal = (u) => getBalance(db, u).balance;
const totals = () => { const t = getTreasuryState(db); return [t.total_usd, t.total_coins]; };
const rows = () => db.prepare("SELECT * FROM economy_ledger ORDER BY rowid").all();

/** A coin purchase the way the ledger holds it: buyer, platform fee, treasury. */
function purchase(userId, amount, source, extra = {}) {
  const p = executePurchase(db, { userId, amount, metadata: { source, ...extra }, refId: `${source}:${userId}` });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(mintCoins(db, { amount, userId, refId: `mint:${p.batchId}` }).ok, true);
  return p;
}

before(async () => {
  const d = new Database(":memory:"); d.pragma("foreign_keys = OFF");
  await runMigrations(d);
  blank = d.serialize(); d.close();
});
beforeEach(() => { db = new Database(blank); db.pragma("foreign_keys = OFF"); });
afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

describe("migration 604", () => {
  it("voids exactly the unpaid coins and leaves the card purchase alone", () => {
    purchase("test_buyer", 250, "f0_scopeA_admin_mint_direct");
    purchase("test_user", 100, "test_credit");
    purchase("customer", 40, "web", { stripePaymentIntentId: "pi_real", stripeSessionId: "cs_real" });
    const customer = bal("customer"); const original = rows();
    assert.deepEqual(totals(), [390, 390]);

    db.transaction(() => mig604.up(db))();

    assert.equal(bal("test_buyer"), 0);
    assert.equal(bal("test_user"), 0);
    assert.equal(bal("customer"), customer);
    assert.deepEqual(totals(), [40, 40]);
    // The old rows are all still there, word for word.
    assert.deepEqual(rows().slice(0, original.length), original);
    for (const r of original) {
      const source = JSON.parse(r.metadata_json).source;
      assert.equal(effectiveLedgerStatus(db, r.id), source === "web" ? "complete" : "reversed", `${source} ${r.type}`);
    }
    assert.equal(verifyTreasuryInvariant(db).invariantHolds, true);
    const rec = runTreasuryReconciliation(db);
    assert.equal(rec.reconciliation.drifts.coins, 0);
    assert.equal(rec.reconciliation.drifts.treasury, 0);
  });

  it("running it twice takes nothing more", () => {
    purchase("test_user", 100, "test_credit");
    mig604.up(db); const once = rows().length;
    mig604.up(db);
    assert.equal(rows().length, once);
    assert.deepEqual(totals(), [0, 0]);
  });

  it("coins already spent leave the test account below zero, so it can't spend or cash out", () => {
    purchase("test_buyer", 250, "f0_scopeA_admin_mint_direct");
    const had = bal("test_buyer");
    const sale = executeMarketplacePurchase(db, { buyerId: "test_buyer", sellerId: "test_seller", amount: had, listingId: "l1", refId: "sale:1" });
    assert.equal(sale.ok, true, JSON.stringify(sale));
    mig604.up(db);
    assert.equal(bal("test_buyer"), -had);
    assert.equal(executeMarketplacePurchase(db, { buyerId: "test_buyer", sellerId: "test_seller", amount: 1, listingId: "l1", refId: "sale:2" }).ok, false);
  });

  /** The test sale as the real one was made: a scope-A listing, a purchase record, and its three ledger rows. */
  function testSale(buyerId, sellerId, { contentId = "f0scopeA_content_1", n = 1, amount = 100 } = {}) {
    const listingId = `lst_${n}`, purchaseId = `pur_${n}`;
    db.prepare("INSERT INTO marketplace_economy_listings (id, seller_id, content_id, content_type, title, price, content_hash) VALUES (?, ?, ?, 'dtu', 'A listing', ?, ?)").run(listingId, sellerId, contentId, amount, `h${n}`);
    createPurchase(db, { purchaseId, buyerId, sellerId, listingId, listingType: "dtu", licenseType: "standard", amount, source: "marketplace" });
    const sale = executeMarketplacePurchase(db, { buyerId, sellerId, amount, listingId, refId: `marketplace:${purchaseId}`, metadata: { purchaseId } });
    assert.equal(sale.ok, true, JSON.stringify(sale));
    transitionPurchase(db, purchaseId, "FULFILLED", { reason: "sold" });
    return { purchaseId };
  }
  const platform = () => getBalance(db, "__PLATFORM__").balance;

  it("undoes the test sale the minted coins paid for, so nobody is left with coins nobody paid for", () => {
    purchase("test_buyer", 250, "f0_scopeA_admin_mint_direct");
    const { purchaseId } = testSale("test_buyer", "test_seller"); const original = rows();
    assert.ok(bal("test_seller") > 90); assert.ok(bal("test_buyer") > 0);

    db.transaction(() => mig604.up(db))();

    assert.deepEqual([bal("test_buyer"), bal("test_seller"), platform()], [0, 0, 0]);
    assert.deepEqual(totals(), [0, 0]);
    assert.deepEqual(rows().slice(0, original.length), original);
    for (const r of original) assert.equal(effectiveLedgerStatus(db, r.id), "reversed", r.type);
    assert.equal(getPurchase(db, purchaseId).status, "REFUNDED");
    assert.equal(getPurchaseHistory(db, purchaseId).at(-1).to_status, "REFUNDED");
    const rec = runTreasuryReconciliation(db).reconciliation; assert.equal(rec.drifts.coins, 0); assert.equal(rec.drifts.treasury, 0);

    const once = rows().length; mig604.up(db); assert.equal(rows().length, once, "twice takes nothing more");
  });

  it("the undone sale can be put back", () => {
    purchase("test_buyer", 250, "f0_scopeA_admin_mint_direct");
    const { purchaseId } = testSale("test_buyer", "test_seller"), before = [bal("test_buyer"), bal("test_seller"), platform()];
    mig604.up(db); mig604.down(db);
    assert.deepEqual([bal("test_buyer"), bal("test_seller"), platform()], before);
    assert.deepEqual(totals(), [250, 250]); assert.equal(getPurchase(db, purchaseId).status, "FULFILLED");
  });

  it("leaves every other sale alone", () => {
    purchase("customer", 300, "web", { stripePaymentIntentId: "pi_real", stripeSessionId: "cs_real" });
    purchase("test_buyer", 250, "f0_scopeA_admin_mint_direct");
    testSale("customer", "maker", { contentId: "a_real_song", n: 1 });
    testSale("customer", "test_seller", { n: 2 }); // paid for, though the listing is a test
    testSale("test_buyer", "maker", { contentId: "another_song", n: 3 }); // a real listing, though the buyer is a test
    const had = [bal("customer"), bal("maker"), bal("test_seller")];
    mig604.up(db);
    assert.deepEqual([bal("customer"), bal("maker"), bal("test_seller")], had);
  });

  it("a test sale already refunded is not refunded twice", () => {
    purchase("test_buyer", 250, "f0_scopeA_admin_mint_direct"); testSale("test_buyer", "test_seller");
    for (const r of rows().filter((x) => JSON.parse(x.metadata_json).purchaseId)) assert.equal(executeReversal(db, { originalTxId: r.id, reason: "refund" }).ok, true);
    mig604.up(db);
    assert.deepEqual([bal("test_buyer"), bal("test_seller"), platform()], [0, 0, 0]);
  });

  it("can be undone, and the undo is written down too", () => {
    purchase("test_user", 100, "test_credit");
    const had = bal("test_user");
    mig604.up(db); mig604.down(db);
    assert.equal(bal("test_user"), had);
    assert.deepEqual(totals(), [100, 100]);
    const steps = db.prepare("SELECT event_type, amount FROM treasury_events ORDER BY rowid").all();
    assert.deepEqual(steps.slice(-2), [{ event_type: "BURN", amount: 100 }, { event_type: "MINT", amount: 100 }]);
  });

  it("does nothing on a database with no such coins, or with no ledger at all", () => {
    mig604.up(db); mig604.down(db);
    assert.equal(rows().length, 0);
    const empty = new Database(":memory:");
    mig604.up(empty); mig604.down(empty); empty.close();
  });
});

describe("no new unpaid coins on a live server", () => {
  it("test credit on a live server is for test accounts only, and kept apart from the main ledger", () => {
    assert.deepEqual(testCreditDecision({ nodeEnv: "test" }), { ok: true, separate: false });
    assert.deepEqual(testCreditDecision({ nodeEnv: "development" }), { ok: true, separate: false });
    for (const nodeEnv of ["production", undefined, "", "prod"]) {
      assert.equal(testCreditDecision({ nodeEnv, role: "member", isTestAccount: false }).ok, false, String(nodeEnv));
      assert.deepEqual(testCreditDecision({ nodeEnv, role: "test", isTestAccount: false }), { ok: true, separate: true });
      assert.deepEqual(testCreditDecision({ nodeEnv, role: "member", isTestAccount: true }), { ok: true, separate: true });
    }
  });

  it("the only POST /api/economy/buy is the Stripe checkout", () => {
    const routes = fs.readFileSync(new URL("../../economy/routes.js", import.meta.url), "utf8");
    assert.ok(!/app\.post\(\s*["']\/api\/economy\/buy["']/.test(routes), "the admin mint route is gone");
    const server = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");
    const at = server.indexOf('app.post("/api/economy/buy", requireAuth()');
    assert.ok(at > 0, "the checkout route is still there");
    assert.match(server.slice(at, at + 2500), /createCheckoutSession/);
  });
});
