/**
 * Phase 2a-3 pin — ONE royalty engine, ruled spec (the owner 2026-12-26):
 * gen n = max(21%/2^n, 0.05%) of NET after 4%, pool cap 30% net,
 * seller floor 70% net, cap pro-rata, citation weights, emergent pool
 * 100% cited humans, micro-accrual >= $1, integer cents, refund
 * accrued-first, invalid recipient escrow (never Concord revenue).
 */
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_MARKETPLACE_LIVE = "1";

const here = path.dirname(fileURLToPath(import.meta.url));
let engine, cascade, balances, mig002, mig008, mig032;
before(async () => {
  engine = await import("../../economy/royalty-engine.js").catch(() => null);
  cascade = await import("../../economy/royalty-cascade.js");
  balances = await import("../../economy/balances.js");
  mig002 = await import("../../migrations/002_economy_tables.js");
  mig008 = await import("../../migrations/008_economic_system.js");
  mig032 = await import("../../migrations/032_consent_layer.js");
});

let db;
beforeEach(() => {
  db = new Database(":memory:");
  mig002.up(db); mig008.up(db); mig032.up(db);
});
afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

const bal = (u) => Math.round(balances.getBalance(db, u).balance * 100);
function lineage(child, parent, creator, parentCreator, weight = null) {
  const cols = db.prepare("PRAGMA table_info(royalty_lineage)").all().map(c => c.name);
  if (cols.includes("citation_weight")) {
    db.prepare(`INSERT INTO royalty_lineage
      (id, child_id, parent_id, generation, creator_id, parent_creator, citation_weight, created_at)
      VALUES (?,?,?,1,?,?,?,datetime('now'))`)
      .run(`lin_${child}_${parent}`, child, parent, creator, parentCreator, weight ?? 1);
  } else {
    db.prepare(`INSERT INTO royalty_lineage
      (id, child_id, parent_id, generation, creator_id, parent_creator, created_at)
      VALUES (?,?,?,1,?,?,datetime('now'))`)
      .run(`lin_${child}_${parent}`, child, parent, creator, parentCreator);
  }
}

describe("royalty engine — ruled quote", () => {
  it("worked example: $100, one generation -> gen0 $20.16, seller $75.84", () => {
    assert.ok(engine, "royalty-engine.js exists");
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "seller",
      recipients: [{ recipientId: "aria", contentId: "p1", generation: 0 }],
    });
    assert.equal(q.feeCents, 400);
    assert.equal(q.netCents, 9600);
    assert.equal(q.poolCents, 2016);
    assert.equal(q.sellerCents, 7584);
    assert.equal(q.allocations[0].amountCents, 2016);
  });

  it(">=2 generations: pool capped $28.80, seller floor $67.20, pro-rata", () => {
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "seller",
      recipients: [
        { recipientId: "aria", contentId: "p1", generation: 0 },
        { recipientId: "bea", contentId: "p2", generation: 1 },
      ],
    });
    assert.equal(q.poolCents, 2880);
    assert.equal(q.sellerCents, 6720);
    // Halving proportions preserved: gen0 = 2 x gen1.
    assert.equal(q.allocations[0].amountCents, 1920);
    assert.equal(q.allocations[1].amountCents, 960);
    const deep = engine.quoteRoyalties({
      gross: 100, sellerId: "seller",
      recipients: Array.from({ length: 51 }, (_, g) => ({
        recipientId: `r${g}`, contentId: `p${g}`, generation: g,
      })),
    });
    assert.equal(deep.poolCents, 2880);
    assert.equal(deep.sellerCents, 6720);
    assert.ok(deep.allocations.every(a => a.generation <= 50));
    assert.equal(engine.royaltyRateForGeneration(50), 0.0005);
    assert.equal(engine.royaltyRateForGeneration(51), 0);
  });

  it("same-generation citation weights share the generation rate; cents conserve", () => {
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "seller",
      recipients: [
        { recipientId: "aria", contentId: "p1", generation: 0, weight: 3 },
        { recipientId: "bea", contentId: "p2", generation: 0, weight: 1 },
      ],
    });
    assert.equal(q.poolCents, 2016);
    assert.equal(q.allocations.reduce((s, a) => s + a.amountCents, 0), 2016);
    assert.ok(Math.abs(q.allocations[0].amountCents - 1512) <= 1);
    assert.ok(Math.abs(q.allocations[1].amountCents - 504) <= 1);
    assert.equal(q.sellerCents + q.poolCents, q.netCents);
    const odd = engine.quoteRoyalties({
      gross: 10.01, sellerId: "seller",
      recipients: [{ recipientId: "aria", contentId: "p1", generation: 0 }],
    });
    assert.equal(odd.sellerCents + odd.poolCents + odd.feeCents, 1001);
    assert.ok(odd.sellerCents >= Math.floor(odd.netCents * 0.7));
  });

  it("emergent pool 100% to cited humans; Concord keeps only the 4%", () => {
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "ent_1", emergent: true,
      recipients: [{ recipientId: "aria", contentId: "p1", generation: 0 }],
    });
    assert.equal(q.concordRoyaltyCents, 0);
    assert.equal(q.feeCents, 400);
    assert.equal(q.allocations[0].amountCents, 2016);
  });

  it("invalid recipient share is escrow, never Concord revenue", () => {
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "seller",
      recipients: [{ recipientId: "ghost", contentId: "p1", generation: 0, valid: false }],
    });
    assert.equal(q.allocations[0].escrow, true);
    assert.equal(q.allocations[0].amountCents, 2016);
    assert.equal(q.concordRoyaltyCents, 0);
  });
});

describe("royalty engine — settlement", () => {
  it("distributeRoyalties pays gen0 on net: $100 sale -> aria $20.16 less the coin fee", () => {
    lineage("child", "parent", "vex", "aria");
    const r = cascade.distributeRoyalties(db, {
      contentId: "child", transactionAmount: 100,
      sourceTxId: "tx1", buyerId: "buyer", sellerId: "vex",
    });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(bal("aria"), 1976);
    assert.equal(bal("vex"), -2016);
    assert.equal(bal("__PLATFORM__"), 40);
    const row = db.prepare(
      "SELECT metadata_json FROM economy_ledger WHERE to_user_id='aria'").get();
    assert.equal(JSON.parse(row.metadata_json).role, "royalty");
    assert.ok(JSON.parse(row.metadata_json).policyVersion);
  });

  it("micro-royalties accrue below $1 free, one fee when credited at >= $1", () => {
    lineage("child", "parent", "vex", "aria");
    const r1 = cascade.distributeRoyalties(db, {
      contentId: "child", transactionAmount: 4,
      sourceTxId: "tx-micro-1", buyerId: "buyer", sellerId: "vex",
    });
    assert.ok(r1.ok, JSON.stringify(r1));
    assert.equal(bal("aria"), 0, "below $1 stays accrued, not balance");
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 80);
    const r2 = cascade.distributeRoyalties(db, {
      contentId: "child", transactionAmount: 4,
      sourceTxId: "tx-micro-2", buyerId: "buyer", sellerId: "vex",
    });
    assert.ok(r2.ok, JSON.stringify(r2));
    assert.equal(bal("aria"), 157, "accrued total credits once >= $1");
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 0);
    assert.equal(bal("__PLATFORM__"), 3, "one fee on the 160 credited together");
  });

  it("refund reverses accrued first, then future-earnings offset", () => {
    lineage("child", "parent", "vex", "aria");
    cascade.distributeRoyalties(db, {
      contentId: "child", transactionAmount: 4,
      sourceTxId: "tx-refund-1", buyerId: "buyer", sellerId: "vex",
    });
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 80);
    const rev = engine.reverseRoyalties(db, { sourceTxId: "tx-refund-1", reason: "refund" });
    assert.ok(rev.ok, JSON.stringify(rev));
    assert.equal(rev.accruedReversedCents, 80);
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 0);
    assert.equal(bal("vex"), 0, "accrued pool returns to seller for the refund");
    // Credited (paid to balance) royalties are not clawed back in cash;
    // a refund creates a future-earnings offset instead.
    cascade.distributeRoyalties(db, {
      contentId: "child", transactionAmount: 100,
      sourceTxId: "tx-refund-2", buyerId: "buyer", sellerId: "vex",
    });
    assert.equal(bal("aria"), 1976);
    const rev2 = engine.reverseRoyalties(db, { sourceTxId: "tx-refund-2", reason: "chargeback" });
    assert.ok(rev2.ok, JSON.stringify(rev2));
    assert.equal(rev2.offsetCents, 2016);
    assert.equal(bal("aria"), 1976, "no cash clawback except fraud");
    // Next royalty is applied to the offset, not credited to aria.
    cascade.distributeRoyalties(db, {
      contentId: "child", transactionAmount: 100,
      sourceTxId: "tx-refund-3", buyerId: "buyer", sellerId: "vex",
    });
    assert.equal(bal("aria"), 1976);
    assert.equal(engine.getRoyaltyOffset(db, "aria").offsetCents, 0);
  });

  it("citation weight recorded at registration and immutable", () => {
    const r = cascade.registerCitation(db, {
      childId: "child", parentId: "parent", creatorId: "vex",
      parentCreatorId: "aria", parentDtu: { visibility: "public" },
      citationWeight: 3,
    });
    assert.ok(r.ok, JSON.stringify(r));
    const again = cascade.registerCitation(db, {
      childId: "child", parentId: "parent", creatorId: "vex",
      parentCreatorId: "aria", parentDtu: { visibility: "public" },
      citationWeight: 1,
    });
    assert.ok(again.ok, JSON.stringify(again));
    const chain = cascade.getAncestorChain(db, "child");
    assert.equal(chain[0].generation, 0, "direct citation is generation 0");
    assert.equal(chain[0].weight, 3, "weight immutable after registration");
    assert.equal(chain[0].rate, 0.21);
  });

  it("escrow settlement credits escrow account, not platform", () => {
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "vex",
      recipients: [{ recipientId: "ghost", contentId: "p1", generation: 0, valid: false }],
    });
    const r = engine.settleRoyaltyAllocations(db, {
      allocations: q.allocations, sellerId: "vex",
      sourceTxId: "tx-escrow", contentId: "child",
    });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(bal(engine.ROYALTY_ESCROW_ACCOUNT_ID), 2016);
    assert.equal(bal("__PLATFORM__"), 0);
    assert.equal(bal("vex"), -2016);
  });
});

describe("royalty engine — one engine, old cascades retired", () => {
  it("creative + macro rails route through the engine; no Concord keep", () => {
    const creative = fs.readFileSync(
      path.join(here, "..", "..", "economy", "creative-marketplace.js"), "utf8");
    assert.ok(!creative.includes("concord_keeps"), "no Concord royalty keep");
    assert.ok(!creative.includes("calculateConcordSplit"), "emergent split retired");
    assert.ok(creative.includes("quoteRoyalties"), "creative quotes via engine");
    const server = fs.readFileSync(
      path.join(here, "..", "..", "server.js"), "utf8");
    assert.ok(!server.includes("derivative: 0.15"), "citation-type rates retired");
    assert.ok(server.includes("quoteRoyalties"), "macro rail quotes via engine");
  });
});
