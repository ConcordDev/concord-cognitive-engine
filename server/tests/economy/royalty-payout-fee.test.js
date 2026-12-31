// The coin fee on royalties: charged once, when a royalty reaches a balance,
// and booked to the platform account so every settlement still conserves.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

process.env.CONCORD_MONEY_LIVE = "1";

let engine, balances, tax, registry, micro, migrations, db;
before(async () => {
  engine = await import("../../economy/royalty-engine.js");
  balances = await import("../../economy/balances.js");
  tax = await import("../../economy/tax-summary.js");
  registry = await import("../../economy/policy-registry.js");
  micro = await import("../../economy/micro-cc.js");
  migrations = await Promise.all(["002_economy_tables", "008_economic_system", "032_consent_layer"]
    .map((name) => import(`../../migrations/${name}.js`)));
});
beforeEach(() => { db = new Database(":memory:"); for (const m of migrations) m.up(db); });
afterEach(() => { db?.close(); });

const bal = (id) => Math.round(balances.getBalance(db, id).balance * 100);
const PLATFORM = "__PLATFORM__";
const settle = (cents, sourceTxId, extra = {}) => engine.settleRoyaltyAllocations(db, {
  allocations: [{ recipientId: "aria", contentId: "p1", generation: 0, rate: 0.21, amountCents: cents, amount: cents / 100, escrow: false, ...extra.allocation }],
  sellerId: "vex", sourceTxId, contentId: "child", ...extra.settle,
});

describe("royalty payout fee", () => {
  it("the seller's debit equals the creator's credit plus the fee, at every amount", () => {
    let paid = 0, i = 0;
    for (const cents of [100, 101, 124, 125, 149, 150, 999, 1974, 123457]) {
      const beforeAria = bal("aria"), beforePlatform = bal(PLATFORM);
      const r = settle(cents, `tx-${i++}`);
      const fee = registry.royaltyPayoutFeeCents(cents);
      assert.equal(bal("aria") - beforeAria, cents - fee, `${cents}`);
      assert.equal(bal(PLATFORM) - beforePlatform, fee, `${cents}`);
      assert.equal(r.payoutFeeCents, fee);
      paid += cents;
    }
    assert.equal(bal("vex"), -paid);
    assert.equal(bal("aria") + bal(PLATFORM) + bal("vex"), 0);
  });

  it("small shares are charged once on the total, not lost to rounding each time", () => {
    for (let i = 0; i < 10; i++) settle(20, `tx-small-${i}`);
    // Five 20c shares reach $1 and credit together: 2c, not five fees of 0.
    assert.equal(bal("aria"), 196);
    assert.equal(bal(PLATFORM), 4);
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 0);
    assert.equal(bal(engine.ROYALTY_ACCRUAL_ACCOUNT_ID), 0);
  });

  it("nothing is charged while a share is accrued, escrowed or repaying a refund", () => {
    settle(50, "tx-accrued");
    settle(500, "tx-escrow", { allocation: { recipientId: "ghost", escrow: true } });
    assert.equal(bal(PLATFORM), 0);
    db.prepare("INSERT INTO royalty_offsets (recipient_id, beneficiary_id, offset_cents) VALUES ('aria', 'vex', 300)").run();
    settle(300, "tx-offset");
    assert.equal(bal(PLATFORM), 0);
    assert.equal(engine.getRoyaltyOffset(db, "aria").offsetCents, 0);
  });

  it("claiming escrow charges the fee on the claim and any accrual released with it", () => {
    settle(500, "tx-escrow", { allocation: { recipientId: "ghost", escrow: true } });
    settle(75, "tx-ghost-small", { allocation: { recipientId: "ghost" } });
    const claim = engine.claimRoyaltyEscrow(db, { recipientId: "ghost", actorId: "ghost" });
    assert.ok(claim.ok && claim.credited, JSON.stringify(claim));
    assert.equal(claim.payoutFeeCents, 12); // 2% of 575 = 11.5, rounded
    assert.equal(bal("ghost"), 563);
    assert.equal(bal(PLATFORM), 12);
    assert.equal(bal(engine.ROYALTY_ESCROW_ACCOUNT_ID), 0);
    assert.equal(bal(engine.ROYALTY_ACCRUAL_ACCOUNT_ID), 0);
  });

  it("external legs still add up to the pool, with the fee as its own leg", () => {
    const r = settle(1974, "tx-external", { settle: { debitSeller: false, ledgerMode: "external" } });
    const legs = r.payouts[0].legs;
    assert.equal(legs.reduce((sum, leg) => sum + leg.amountCents, 0), 1974);
    assert.deepEqual(legs.map((leg) => [leg.target, leg.amountCents, leg.kind]),
      [["aria", 1935, "credited"], [PLATFORM, 39, "payout_fee"]]);
  });

  it("the seller's tax summary does not list the creator's fee", () => {
    settle(1974, "tx-tax");
    const range = ["2000-01-01", "2100-01-01"];
    assert.equal(tax.queryTaxSummary(db, "vex", ...range).totalFees, 0);
    assert.equal(tax.queryTaxSummary(db, "aria", ...range).totalIncome, 19.35);
  });

  it("the micro-coin table charges the same rate as the registry", () => {
    assert.equal(micro.FEE_RATES_BPS.ROYALTY_PAYOUT, Math.round(registry.ECONOMIC_POLICY.royalty.payoutFeeRate * 10000));
  });
});
