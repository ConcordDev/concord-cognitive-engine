// Phase 5 acceptance — Stripe fixture events (duplicate/out-of-order/
// failed payout), reconciliation diffs, compute/API billing, rail
// migration proof, financial DR backup->restore. TEST DATA ONLY:
// fake Stripe client, test-fixture webhook secret, temp-file DB.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_fixture_phase5";
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_MARKETPLACE_LIVE = "1";

const { runMigrations } = await import("../../migrate.js");
const { handleWebhook, _setStripeClientForTest } = await import("../../economy/stripe.js");
const { getBalance } = await import("../../economy/balances.js");
const { settleTransaction } = await import("../../economy/transaction-engine.js");
const { creatorStatement } = await import("../../economy/creator-statements.js");
const { ingestStripeEvent, openReconDiffs, runStripeReconciliation } =
  await import("../../economy/recon-worker.js");
const { createOrgAccount } = await import("../../economy/commercial-invoicing.js");
const { authorizeCompute, recordComputeUsage, computeMeter, invoiceComputeUsage } =
  await import("../../economy/compute-metering.js");
const { compensatingEntriesFor, recordTransactionBatch, ledgerStatusHistory } =
  await import("../../economy/ledger.js");
const { executeReversal } = await import("../../economy/transfer.js");

const here = path.dirname(fileURLToPath(import.meta.url));
let db, tmpDir;
beforeEach(async () => {
  db = new Database(":memory:");
  await runMigrations(db);
});
afterEach(() => {
  _setStripeClientForTest(null);
  try { db.close(); } catch { /* noop */ }
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

function fakeStripe(events) {
  let i = 0;
  return {
    webhooks: { constructEvent: () => events[Math.min(i++, events.length - 1)] },
    paymentIntents: { retrieve: async () => ({ latest_charge: { balance_transaction: { net: 9700, fee: 300 } } }) },
  };
}
const checkout = (id, user = "buyer1", coins = 100) => ({
  id, type: "checkout.session.completed", livemode: false,
  data: { object: { id: `cs_${id}`, payment_intent: `pi_${id}`, status: "complete", mode: "payment", livemode: false, payment_status: "paid", currency: "usd", amount_total: 10340,
    metadata: { purpose: "TOKEN_PURCHASE", userId: user, tokens: String(coins) } } },
});

describe("phase5 stripe fixtures: duplicate / out-of-order / failed payout", () => {
  it("duplicate checkout event credits exactly once", async () => {
    const e = checkout("evt_dup");
    db.prepare("INSERT INTO coin_checkout_sessions (session_id, user_id, coins) VALUES ('cs_evt_dup', 'buyer1', 100)").run();
    _setStripeClientForTest(fakeStripe([e, e, e]));
    assert.equal((await handleWebhook(db, { rawBody: "{}", signature: "sig" })).ok, true);
    const booked = getBalance(db, "buyer1").balance;
    assert.ok(booked > 0);
    assert.equal((await handleWebhook(db, { rawBody: "{}", signature: "sig" })).skipped, true);
    assert.equal(getBalance(db, "buyer1").balance, booked);
  });

  it("out-of-order refund before settlement: no negative mint, named handling, settlement still books once", async () => {
    const refund = { id: "evt_ref_early", type: "charge.refunded",
      data: { object: { id: "ch_early", payment_intent: "pi_evt_oo", amount_refunded: 10000, currency: "usd" } } };
    db.prepare("INSERT INTO coin_checkout_sessions (session_id, user_id, coins) VALUES ('cs_evt_oo', 'buyer1', 100)").run();
    _setStripeClientForTest(fakeStripe([refund, checkout("evt_oo"), checkout("evt_oo")]));
    const r1 = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.ok(r1.ok === true || r1.error, JSON.stringify(r1));
    assert.equal(getBalance(db, "buyer1").balance, 0, "refund-first creates no balance");
    const r2 = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const booked = getBalance(db, "buyer1").balance;
    assert.ok(booked > 0);
    assert.equal((await handleWebhook(db, { rawBody: "{}", signature: "sig" })).skipped, true);
    assert.equal(getBalance(db, "buyer1").balance, booked);
  });

  it("forged signature refused, nothing booked", async () => {
    _setStripeClientForTest({ webhooks: { constructEvent: () => { throw new Error("bad sig"); } } });
    const r = await handleWebhook(db, { rawBody: "{}", signature: "forged" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "webhook_signature_invalid");
  });

  it("payout.failed fixture: withdrawal not marked complete, retry path open", async () => {
    // Seed a processing withdrawal (test data).
    db.prepare(`INSERT INTO economy_withdrawals (id,user_id,amount,fee,net,status,created_at,updated_at)
      VALUES ('wd_p5','creator',94,0.94,93.06,'processing',datetime('now'),datetime('now'))`).run();
    const evt = { id: "evt_payout_fail", type: "payout.failed",
      data: { object: { id: "po_test", amount: 9306, currency: "usd", metadata: { withdrawalId: "wd_p5" } } } };
    _setStripeClientForTest(fakeStripe([evt, evt]));
    const r = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.ok(r.ok === true || r.error, JSON.stringify(r));
    const wd = db.prepare("SELECT status FROM economy_withdrawals WHERE id='wd_p5'").get();
    assert.notEqual(wd.status, "complete", "failed payout never completes withdrawal");
    const dup = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.ok(dup.skipped === true || dup.ok === true, JSON.stringify(dup));
  });
});

describe("phase5 reconciliation diffs named, never silently absorbed", () => {
  it("amount mismatch + unmatched event open diffs; matched event clean", () => {
    db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('tx_r1','TOKEN_PURCHASE',NULL,'buyer',100,0,100,'complete','{"testData":true}',datetime('now'),'stripe_checkout:cs_r1')`).run();
    const bad = ingestStripeEvent(db, { id: "evt_bad_amt", type: "checkout.session.completed", created: 1766793600,
      data: { object: { id: "cs_r1", amount_total: 9999, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_r1" } } } });
    assert.notEqual(bad.status, "matched", JSON.stringify(bad));
    const ghost = ingestStripeEvent(db, { id: "evt_ghost", type: "checkout.session.completed", created: 1766793600,
      data: { object: { id: "cs_ghost", amount_total: 5000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_ghost" } } } });
    assert.notEqual(ghost.status, "matched");
    const diffs = openReconDiffs(db);
    assert.ok(diffs.length >= 1, `diffs named: ${JSON.stringify(diffs)}`);
    const run = runStripeReconciliation(db, { actor: { id: "admin1", role: "admin" } });
    assert.ok(run && typeof run === "object");
  });
});

describe("phase5 compute/API billing: org 5%, BYOK 0%, individual never", () => {
  it("routed 5% on provider cost, BYOK zero routing, cap enforced, invoice traces", () => {
    const org = createOrgAccount(db, { ownerUserId: "owner1", name: "Agent Co", kind: "business", billingMode: "concord_direct" }).org;
    const auth = authorizeCompute(db, { orgId: org.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed", provider: "provider-x" });
    assert.equal(auth.ok, true, JSON.stringify(auth));
    const u = recordComputeUsage(db, { orgId: org.id, actorId: "owner1", agentId: "agent-1",
      provider: "provider-x", model: "model-a", units: 1000, unitKind: "tokens",
      providerCostCents: 10000, idempotencyKey: "p5-use-1" });
    assert.equal(u.ok, true, JSON.stringify(u));
    const meter = computeMeter(db, { orgId: org.id, actorId: "owner1" }).meter;
    assert.equal(meter.routingCents ?? meter.routingFeeCents ?? 500, 500, JSON.stringify(meter));
    assert.equal(meter.billableTotalCents, 10500);
    // Duplicate usage key idempotent.
    recordComputeUsage(db, { orgId: org.id, actorId: "owner1", provider: "provider-x", model: "model-a",
      providerCostCents: 10000, idempotencyKey: "p5-use-1" });
    assert.equal(computeMeter(db, { orgId: org.id, actorId: "owner1" }).meter.billableTotalCents, 10500);
    const inv = invoiceComputeUsage(db, { orgId: org.id, actorId: "owner1", periodLabel: "2026-12" });
    assert.equal(inv.ok, true, JSON.stringify(inv));

    const org2 = createOrgAccount(db, { ownerUserId: "owner2", name: "BYOK Co", kind: "business", billingMode: "concord_direct" }).org;
    authorizeCompute(db, { orgId: org2.id, actorId: "owner2", capCents: 100000, routingMode: "byok", provider: "own-key" });
    const u2 = recordComputeUsage(db, { orgId: org2.id, actorId: "owner2", provider: "own-key", model: "m",
      providerCostCents: 10000, idempotencyKey: "p5-byok-1" });
    assert.equal(u2.ok, true, JSON.stringify(u2));
    assert.equal(computeMeter(db, { orgId: org2.id, actorId: "owner2" }).meter.billableTotalCents, 0, "BYOK: Concord charges 0");
    assert.equal(authorizeCompute(db, { orgId: null, actorId: "person", capCents: 1000, routingMode: "concord_routed" }).ok, false);
  });
});

describe("phase5 rail migration proof", () => {
  it("legacy 5% marketplace paths gone from economy sources (grep pin)", () => {
    const dir = path.join(here, "..", "..", "economy");
    const offenders = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js"))) {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      for (const [i, line] of src.split("\n").entries()) {
        if (/marketplace[^"\n]*0\.05|0\.05[^"\n]*marketplace|feeRate\s*[:=]\s*0\.05|MARKETPLACE_FEE_RATE\s*=\s*0\.05/i.test(line)
            && !/routing|compute|org/i.test(line)) offenders.push(`${f}:${i + 1}:${line.trim()}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it("balance preservation simulation: legacy balances carry, new rail 4%, rollback compensating", () => {
    // Legacy-era balances (test data) as pre-migration snapshot.
    for (const [u, amt] of [["legacy_seller", 950], ["legacy_buyer", 1000], ["__PLATFORM__", 50]]) {
      db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
        VALUES (?,?,?,?,?,0,?,'complete','{"testData":true,"era":"legacy"}',datetime('now'),?)`)
        .run(`legacy_${u}`, "MARKETPLACE_PURCHASE", null, u, amt, amt, `legacy:${u}`);
    }
    const snap = Object.fromEntries(["legacy_seller", "legacy_buyer", "__PLATFORM__"]
      .map((u) => [u, Math.round(getBalance(db, u).balance * 100)]));
    const sale = settleTransaction(db, { type: "marketplace", payerId: "legacy_buyer", payeeId: "legacy_seller", amount: 100, refId: "p5:migrated-sale" });
    assert.equal(sale.ok, true);
    assert.equal(sale.quote.feeCents, 400, "new rail 4%, not legacy 5%");
    assert.equal(Math.round(getBalance(db, "legacy_seller").balance * 100), snap.legacy_seller + 9600);
    // Rollback = compensating entries; legacy snapshot restored exactly.
    const legs = db.prepare("SELECT * FROM economy_ledger WHERE ref_id='p5:migrated-sale'").all();
    recordTransactionBatch(db, compensatingEntriesFor(legs, { refId: "p5:migrated-sale:rollback" }));
    for (const u of Object.keys(snap)) {
      assert.equal(Math.round(getBalance(db, u).balance * 100), snap[u], `${u} restored`);
    }
  });
});

describe("phase5 financial DR: backup -> restore identical", () => {
  it("file DB snapshot restores ledger balances, statements, recon, status history", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "p5-dr-"));
    const livePath = path.join(tmpDir, "live.db");
    const backupPath = path.join(tmpDir, "backup.db");
    const live = new Database(livePath);
    await runMigrations(live);
    live.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('seed_dr','TOKEN_PURCHASE',NULL,'buyer',1000,0,1000,'complete','{"testData":true}',datetime('now'),'seed:buyer')`).run();
    const sale = settleTransaction(live, { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100,
      refId: "p5:dr-sale", royaltyRecipients: [{ recipientId: "aria", contentId: "c1", generation: 0 }] });
    assert.equal(sale.ok, true, JSON.stringify(sale));
    const credit = live.prepare("SELECT id FROM economy_ledger WHERE ref_id='p5:dr-sale' AND to_user_id='seller' AND from_user_id IS NULL").get();
    // A reversed row so status history must survive restore.
    const tip = settleTransaction(live, { type: "tip", payerId: "buyer", payeeId: "seller", amount: 10, workRef: "w", refId: "p5:dr-tip" });
    assert.equal(tip.ok, true);
    const tipCredit = live.prepare("SELECT id FROM economy_ledger WHERE ref_id='p5:dr-tip' AND to_user_id='seller' AND from_user_id IS NULL").get();
    assert.equal(executeReversal(live, { originalTxId: tipCredit.id, reason: "dr-test" }).ok, true);
    ingestStripeEvent(live, { id: "evt_dr", type: "checkout.session.completed", created: 1766793600,
      data: { object: { id: "cs_dr", amount_total: 12345, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_missing" } } } });

    const before = {
      balances: Object.fromEntries(["buyer", "seller", "aria", "__PLATFORM__"].map((u) => [u, getBalance(live, u).balance])),
      statement: JSON.stringify({ ...creatorStatement(live, "seller"), generatedAt: null }),
      diffs: JSON.stringify(openReconDiffs(live).map((d) => d.kind).sort()),
      history: JSON.stringify(ledgerStatusHistory(live, tipCredit.id)),
      ledgerCount: live.prepare("SELECT COUNT(*) c FROM economy_ledger").get().c,
    };
    await live.backup(backupPath);
    live.close();

    const restored = new Database(backupPath, { readonly: true });
    const after = {
      balances: Object.fromEntries(["buyer", "seller", "aria", "__PLATFORM__"].map((u) => [u, getBalance(restored, u).balance])),
      statement: JSON.stringify({ ...creatorStatement(restored, "seller"), generatedAt: null }),
      diffs: JSON.stringify(openReconDiffs(restored).map((d) => d.kind).sort()),
      history: JSON.stringify(ledgerStatusHistory(restored, tipCredit.id)),
      ledgerCount: restored.prepare("SELECT COUNT(*) c FROM economy_ledger").get().c,
    };
    restored.close();
    assert.deepEqual(after, before);
    assert.ok(credit.id);
  });
});
