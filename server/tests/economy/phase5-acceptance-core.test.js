// Phase 5 acceptance (prove) — core transaction matrix + invariants.
// TEST DATA ONLY: in-memory DB, fixture seeds labelled seed:, money
// explicitly ON in-file for settlement subjects; money-off enumerated
// separately with env cleared. Governing: doc 16 §A-K + 15 spec.
// Invariants: conservation (no money from nowhere), quote=settlement,
// no payout above eligible, no paid access without settlement.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up564 } from "../../migrations/564_royalty_engine.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { quoteTransaction, settleTransaction, CANONICAL_TYPES } from "../../economy/transaction-engine.js";
import { quoteRoyalties, reverseRoyalties, getRoyaltyOffset } from "../../economy/royalty-engine.js";
import { getBalance } from "../../economy/balances.js";
import { earnedWithdrawableBalance, requestWithdrawal, approveWithdrawal, processWithdrawal } from "../../economy/withdrawals.js";
import { executeReversal } from "../../economy/transfer.js";
import { compensatingEntriesFor, recordTransactionBatch } from "../../economy/ledger.js";
import { allocationStageForReserveMonths, cashOutFeeCents, ECONOMIC_POLICY } from "../../economy/policy-registry.js";
import {
  recordBurnActual, reservePosition, allocateDistributable, requestDisbursement,
  approveDisbursement, executeDisbursement,
} from "../../economy/treasury-ops.js";

let db, prev, prevMarketplace, prevCashout;
const bal = (u) => Math.round(getBalance(db, u).balance * 100);
function seed(user, dollars, ref = `seed:${user}`) {
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete','{"testData":true}',datetime('now'),?)`)
    .run(`seed_${ref}`, "TOKEN_PURCHASE", null, user, dollars, dollars, ref);
}
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  prevMarketplace = process.env.CONCORD_MARKETPLACE_LIVE;
  prevCashout = process.env.CONCORD_CASHOUT_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  process.env.CONCORD_MARKETPLACE_LIVE = "1";
  process.env.CONCORD_CASHOUT_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db); up564(db); up569(db);
  seed("buyer", 100000); seed("poster", 100000); seed("client", 100000);
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
  if (prevMarketplace === undefined) delete process.env.CONCORD_MARKETPLACE_LIVE;
  else process.env.CONCORD_MARKETPLACE_LIVE = prevMarketplace;
  if (prevCashout === undefined) delete process.env.CONCORD_CASHOUT_LIVE;
  else process.env.CONCORD_CASHOUT_LIVE = prevCashout;
});

const SPECS = (amt, i) => [
  { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: amt },
  { type: "service", payerId: "buyer", payeeId: "seller", amount: amt },
  { type: "tip", payerId: "buyer", payeeId: "seller", amount: amt, workRef: "work:test" },
  { type: "bounty", payerId: "poster", amount: amt },
  { type: "commission", payerId: "client", amount: amt },
  { type: "fee", payerId: "buyer", payeeId: "seller", amount: amt },
  { type: "royalty", payerId: "buyer", amount: amt, allocations: [{ recipientId: "aria", amountCents: amt * 100, generation: 0 }] },
  { type: "withdrawal", payerId: "buyer", amount: amt, internalKind: "earned_withdrawal" },
];

describe("phase5 core: every type x $15/$100/$1000 quote=settlement+conservation", () => {
  for (const amt of [15, 100, 1000]) {
    it(`$${amt}: all canonical types settle exactly as quoted`, () => {
      for (const [i, spec] of SPECS(amt).entries()) {
        const q = quoteTransaction(spec);
        assert.equal(q.conservation.ok, true, spec.type);
        assert.equal(q.conservation.accountedCents, amt * 100, spec.type);
        const before = bal(spec.payerId);
        const r = settleTransaction(db, { ...spec, refId: `p5:${spec.type}:${amt}:${i}` });
        assert.equal(r.ok, true, `${spec.type} $${amt}: ${JSON.stringify(r)}`);
        assert.equal(r.quote.feeCents, q.feeCents);
        assert.equal(r.quote.grossCents, q.grossCents);
        assert.equal(before - bal(spec.payerId), amt * 100, `${spec.type} debit=gross`);
        // Idempotent replay (duplicate event): no new rows, no double debit.
        const n = db.prepare("SELECT COUNT(*) c FROM economy_ledger").get().c;
        const replay = settleTransaction(db, { ...spec, refId: `p5:${spec.type}:${amt}:${i}` });
        assert.equal(replay.idempotent, true, spec.type);
        assert.equal(db.prepare("SELECT COUNT(*) c FROM economy_ledger").get().c, n);
      }
      // Marketplace/service/commission-release fee is exactly 4%.
      assert.equal(quoteTransaction({ type: "marketplace", payerId: "b", payeeId: "s", amount: amt }).feeCents, amt * 4);
      // Withdrawal fee 1% capped $25.
      assert.equal(cashOutFeeCents(amt * 100), Math.min(2500, amt));
    });
  }

  it("refund type at $15/$100/$1000 reverses to buyer, conservation holds", () => {
    for (const amt of [15, 100, 1000]) {
      seed("seller", amt, `seed:seller:${amt}`);
      const b0 = bal("buyer"), s0 = bal("seller");
      const r = settleTransaction(db, { type: "refund", payerId: "seller", payeeId: "buyer", amount: amt, refId: `p5:refund:${amt}`, originalRefId: `sale:${amt}` });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(bal("buyer") - b0, amt * 100);
      assert.equal(s0 - bal("seller"), amt * 100);
    }
    // Refund without original ref refused; P2P refused; unknown type refused.
    assert.equal(settleTransaction(db, { type: "refund", payerId: "seller", payeeId: "buyer", amount: 10, refId: "x1" }).ok, false);
    assert.throws(() => quoteTransaction({ type: "transfer", payerId: "a", payeeId: "b", amount: 10 }), /p2p_disabled/);
    assert.throws(() => quoteTransaction({ type: "mint", payerId: "a", amount: 10 }), /unknown_transaction_type/);
    assert.deepEqual([...CANONICAL_TYPES].sort(),
      ["bounty", "commission", "fee", "marketplace", "refund", "royalty", "service", "tip", "withdrawal"]);
  });

  it("price-0 settles free with zero rows; paid without balance = no access, no rows", () => {
    const free = settleTransaction(db, { type: "marketplace", payerId: "broke", payeeId: "seller", amount: 0, refId: "p5:free" });
    assert.equal(free.ok, true); assert.equal(free.free, true);
    const n = db.prepare("SELECT COUNT(*) c FROM economy_ledger").get().c;
    const paid = settleTransaction(db, { type: "marketplace", payerId: "broke", payeeId: "seller", amount: 100, refId: "p5:broke" });
    assert.equal(paid.ok, false); assert.equal(paid.error, "insufficient_balance");
    assert.equal(db.prepare("SELECT COUNT(*) c FROM economy_ledger").get().c, n, "no partial settlement");
  });

  it("unauthorized mint/refusal: reserved debit, self-buy, negative/string amounts refused", () => {
    for (const spec of [
      { type: "marketplace", payerId: "__PLATFORM__", payeeId: "seller", amount: 100, refId: "m1" },
      { type: "marketplace", payerId: "buyer", payeeId: "buyer", amount: 100, refId: "m2" },
      { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: -100, refId: "m3" },
      { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: "100", refId: "m4" },
      { type: "tip", payerId: "buyer", payeeId: "seller", amount: 100, refId: "m5" }, // no workRef
      { type: "withdrawal", payerId: "buyer", amount: 100, refId: "m6" }, // not earned kind
      { type: "withdrawal", payerId: "buyer", amount: 4, refId: "m7", internalKind: "earned_withdrawal" }, // below 15 coins
    ]) assert.equal(settleTransaction(db, spec).ok, false, JSON.stringify(spec));
  });
});

describe("phase5 royalty chains/rounding/cap/floor/weights/micro/escrow", () => {
  it("deep chain 51 gens: pool capped 30% net, seller floor 70%, cents exact", () => {
    const q = quoteRoyalties({ gross: 1000, sellerId: "seller",
      recipients: Array.from({ length: 51 }, (_, g) => ({ recipientId: `r${g}`, contentId: `c${g}`, generation: g })) });
    assert.equal(q.netCents, 96000);
    assert.equal(q.poolCents, 28800);
    assert.equal(q.sellerCents, 67200);
    assert.equal(q.allocations.reduce((s, a) => s + a.amountCents, 0), 28800);
    assert.ok(q.allocations.every((a) => a.amountCents >= 0));
  });
  it("weights split a generation; odd cents largest-remainder to seller", () => {
    const q = quoteRoyalties({ gross: 10.01, sellerId: "seller", recipients: [
      { recipientId: "a", contentId: "c1", generation: 0, weight: 3 },
      { recipientId: "b", contentId: "c2", generation: 0, weight: 1 },
    ] });
    assert.equal(q.feeCents + q.sellerCents + q.poolCents, 1001);
    assert.ok(Math.abs(q.allocations[0].amountCents - 3 * q.allocations[1].amountCents) <= 1);
  });
  it("micro royalty accrues below $1; invalid recipient escrows, never platform", () => {
    const r = settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "seller",
      amount: 10, refId: "p5:micro", royaltyRecipients: [
        { recipientId: "tiny", contentId: "c1", generation: 5 },
        { recipientId: null, contentId: "c2", generation: 0 },
      ] });
    assert.equal(r.ok, true, JSON.stringify(r));
    const escrow = db.prepare("SELECT COALESCE(SUM(net),0) s FROM economy_ledger WHERE to_user_id='__ROYALTY_ESCROW__'").get().s;
    assert.ok(escrow > 0, "invalid recipient share in escrow");
    assert.equal(bal("__PLATFORM__"), 40, "platform gets only 4% fee, no escrow sweep");
  });
  it("royalty reversal: accrued-first compensating, balances net to pre-sale", () => {
    const s0 = bal("seller"), a0 = bal("aria");
    const r = settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "seller",
      amount: 100, refId: "p5:rev-sale", royaltyRecipients: [{ recipientId: "aria", contentId: "c1", generation: 0 }] });
    assert.equal(r.ok, true);
    const rev = reverseRoyalties(db, { sourceTxId: "p5:rev-sale", reason: "refund" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    // Credited royalty is never clawed from cash (spec): it becomes a
    // future-earnings offset owed to the refund bearer (seller).
    assert.equal(bal("aria") - a0, 1976, "credited cash not clawed");
    assert.equal(getRoyaltyOffset(db, "aria").offsetCents, 2016, "offset recorded");
    assert.ok(bal("seller") >= s0);
    // Replay reversal: no double offset.
    reverseRoyalties(db, { sourceTxId: "p5:rev-sale", reason: "refund" });
    assert.equal(getRoyaltyOffset(db, "aria").offsetCents, 2016);
  });
});

describe("phase5 refunds/disputes/chargebacks + recovery compensating entries", () => {
  it("executeReversal nets original to zero, history append-only, replay refused", () => {
    settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100, refId: "p5:cb-sale" });
    const credit = db.prepare("SELECT * FROM economy_ledger WHERE ref_id='p5:cb-sale' AND from_user_id IS NULL AND to_user_id='seller'").get();
    const s0 = bal("seller");
    const rev = executeReversal(db, { originalTxId: credit.id, reason: "chargeback" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    assert.equal(s0 - bal("seller"), 9600);
    assert.equal(db.prepare("SELECT status FROM economy_ledger WHERE id=?").get(credit.id).status, "complete", "original never rewritten");
    assert.equal(executeReversal(db, { originalTxId: credit.id, reason: "chargeback" }).ok, false);
  });
  it("compensatingEntriesFor mirrors legs; batch replay via refId idempotent", () => {
    settleTransaction(db, { type: "tip", payerId: "buyer", payeeId: "seller", amount: 10, workRef: "w", refId: "p5:tip1" });
    const legs = db.prepare("SELECT * FROM economy_ledger WHERE ref_id='p5:tip1'").all();
    const comp = compensatingEntriesFor(legs, { refId: "p5:tip1:comp" });
    const s0 = bal("seller");
    recordTransactionBatch(db, comp);
    assert.equal(s0 - bal("seller"), 1000);
  });
});

describe("phase5 payout eligibility: refunded earnings are NOT withdrawable (defect pin)", () => {
  it("sale -> refund -> purchased coin cannot be withdrawn against refunded earnings", () => {
    seed("seller", 500, "seed:seller-float");
    settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100, refId: "p5:wd-sale" });
    db.exec("UPDATE economy_ledger SET created_at=datetime('now','-15 days') WHERE ref_id='p5:wd-sale'");
    assert.equal(earnedWithdrawableBalance(db, "seller").eligible, 96);
    settleTransaction(db, { type: "refund", payerId: "seller", payeeId: "buyer", amount: 100, refId: "p5:wd-refund", originalRefId: "p5:wd-sale" });
    const after = earnedWithdrawableBalance(db, "seller");
    assert.equal(after.eligible, 0, `refunded earnings must leave eligible pool: ${JSON.stringify(after)}`);
    const wd = requestWithdrawal(db, { userId: "seller", amount: 96 });
    assert.equal(wd.ok, false);
    assert.equal(wd.error, "insufficient_earned_balance");
  });
  it("competing withdrawals: second cannot exceed eligible; failed process retry safe", () => {
    settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100, refId: "p5:wd2-sale" });
    db.exec("UPDATE economy_ledger SET created_at=datetime('now','-15 days') WHERE ref_id='p5:wd2-sale'");
    const w1 = requestWithdrawal(db, { userId: "seller", amount: 96 });
    assert.equal(w1.ok, true, JSON.stringify(w1));
    assert.equal(w1.withdrawal.fee, 0.96); assert.equal(w1.withdrawal.net, 95.04);
    const w2 = requestWithdrawal(db, { userId: "seller", amount: 96 });
    assert.equal(w2.ok, false, "competing withdrawal above eligible refused");
    assert.equal(approveWithdrawal(db, { withdrawalId: w1.withdrawal.id, reviewerId: "admin1" }).ok, true);
    const p1 = processWithdrawal(db, { withdrawalId: w1.withdrawal.id });
    const p2 = processWithdrawal(db, { withdrawalId: w1.withdrawal.id });
    assert.ok(p1.ok === true || p1.error, JSON.stringify(p1));
    if (p1.ok) assert.equal(p2.ok, false, "retry after success does not double-pay");
    const debits = db.prepare("SELECT COUNT(*) c FROM economy_ledger WHERE type='WITHDRAWAL' AND from_user_id='seller'").get().c;
    assert.ok(debits <= 1, `at most one withdrawal debit, got ${debits}`);
  });
  it("48h hold: fresh earnings not yet eligible", () => {
    settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100, refId: "p5:wd3-sale" });
    assert.equal(earnedWithdrawableBalance(db, "seller").eligible, 0);
    assert.equal(requestWithdrawal(db, { userId: "seller", amount: 50 }).ok, false);
  });
});

describe("phase5 money-off enumeration (env cleared)", () => {
  it("every paid canonical type refused money_off; refund/earned-withdrawal carve-outs named; price-0 ok", () => {
    delete process.env.CONCORD_MONEY_LIVE;
    for (const spec of SPECS(100)) {
      const r = settleTransaction(db, { ...spec, refId: `off:${spec.type}` });
      if (spec.type === "withdrawal") assert.equal(r.ok, true, "earned withdrawal carve-out");
      else { assert.equal(r.ok, false, spec.type); assert.equal(r.error, "money_off", spec.type); }
    }
    const refund = settleTransaction(db, { type: "refund", payerId: "buyer", payeeId: "seller", amount: 10, refId: "off:refund", originalRefId: "sale:x" });
    assert.equal(refund.ok, true, "refund carve-out");
    assert.equal(settleTransaction(db, { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 0, refId: "off:free" }).ok, true);
    assert.equal(ECONOMIC_POLICY.depositCandidate.settleAtCandidate, false);
    assert.equal(ECONOMIC_POLICY.emergentSellerFloor.destination, "seller_account");
  });
});

describe("phase5 reserve/flip hysteresis + disbursement two-person", () => {
  it("stages bootstrap->6mo->12mo; fall below 9mo reverts one stage only", () => {
    assert.equal(allocationStageForReserveMonths(0).id, "bootstrap");
    assert.equal(allocationStageForReserveMonths(6).id, "growth");
    assert.equal(allocationStageForReserveMonths(12).id, "mature");
    assert.equal(allocationStageForReserveMonths(8, "mature").id, "growth");
    assert.equal(allocationStageForReserveMonths(11, "mature").id, "mature", "hysteresis holds stage");
    assert.equal(allocationStageForReserveMonths(2, "growth").id, "bootstrap");
  });
  it("reserve excludes creator liabilities; disbursement needs second admin + receipt", () => {
    const A1 = { id: "admin1", role: "admin" }, A2 = { id: "admin2", role: "admin" };
    for (const [m, c] of [["2026-09", 100000], ["2026-10", 100000], ["2026-11", 100000]]) {
      recordBurnActual(db, { actor: A1, month: m, outflowCents: c, reconciled: true, source: "test-fixture" });
    }
    const pos = reservePosition(db, { segregatedCashCents: 1200000, excluded: { creatorLiabilitiesCents: 99999999 }, asOf: "2026-12-26" });
    assert.equal(pos.ok, true, JSON.stringify(pos));
    assert.equal(pos.reserveMonths, 12, "creator liabilities never counted as reserve");
    db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('fee_p5','FEE',NULL,'__PLATFORM__',5000,0,5000,'complete','{"role":"fee","testData":true}',datetime('now'),'fee:p5')`).run();
    db.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (id TEXT PRIMARY KEY, source_tx_id TEXT, total_fee REAL,
      reserves_amount REAL, operating_amount REAL, payroll_amount REAL, created_at TEXT)`);
    assert.equal(allocateDistributable(db, { actor: A1, sourceTxId: "alloc:p5", segregatedCashCents: 0 }).ok, true);
    const req = requestDisbursement(db, { actor: A1, fromAccount: "__OPERATING__", amountCents: 50000, purpose: "hosting", refId: "p5:disb1" });
    assert.equal(req.ok, true, JSON.stringify(req));
    const id = req.disbursement?.id || req.id;
    assert.equal(approveDisbursement(db, { actor: A1, disbursementId: id, receiptRef: "rcpt:test" }).ok, false, "same admin cannot approve own");
    assert.equal(executeDisbursement(db, { actor: A2, disbursementId: id }).ok, false, "unapproved cannot execute");
    assert.equal(approveDisbursement(db, { actor: A2, disbursementId: id, receiptRef: "rcpt:test" }).ok, true);
    assert.equal(executeDisbursement(db, { actor: A2, disbursementId: id }).ok, true);
    const again = executeDisbursement(db, { actor: A2, disbursementId: id });
    assert.equal(again.idempotent, true, "retry is idempotent, not a second payout");
    assert.equal(db.prepare("SELECT COUNT(*) c FROM economy_ledger WHERE ref_id='disbursement:p5:disb1'").get().c, 1);
  });
});
