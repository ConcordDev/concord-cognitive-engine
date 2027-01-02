/**
 * Phase 2b-1 pin — canonical transaction engine (strangler over ledger).
 * Single settle entry for marketplace/service/tip/bounty/commission/
 * refund/royalty/withdrawal: policy version, integer cents, idempotency,
 * atomic legs, money gate, no-P2P, conservation. Quote = settlement.
 * Legacy rails: auction/buy-order DTU = canonical CC escrow (money-off
 * refused, no concordia_credits), inventory = gameplay sparks only (CC
 * refused), resident earnings need a real payer (no mint), macro rail
 * settles through the engine. Emergent seller-floor destination is an
 * explicit named policy slot, pending the owner's ruling, behaviour pinned.
 */
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const here = path.dirname(fileURLToPath(import.meta.url));
let engine, balances, mig002, mig399, mig567, auctions, residents, policy;
before(async () => {
  engine = await import("../../economy/transaction-engine.js").catch(() => null);
  balances = await import("../../economy/balances.js");
  mig002 = await import("../../migrations/002_economy_tables.js");
  mig399 = await import("../../migrations/399_ledger_bounty_types.js");
  mig567 = await import("../../migrations/567_ledger_refund_type.js");
  auctions = await import("../../lib/auctions.js");
  residents = await import("../../lib/ai-residents.js");
  policy = await import("../../economy/policy-registry.js");
});

let db;
function seed(userId, dollars) {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete','{}',datetime('now'),?)`)
    .run(`seed_${userId}`, "TOKEN_PURCHASE", null, userId, dollars, dollars, `seed:${userId}`);
}
beforeEach(() => {
  process.env.CONCORD_MONEY_LIVE = "1";
  process.env.CONCORD_MARKETPLACE_LIVE = "1";
  db = new Database(":memory:");
  mig002.up(db); mig567.up(db); // 567 admits BOUNTY_*/REFUND + ref_id
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER DEFAULT 0,
      concordia_credits REAL DEFAULT 0);
    CREATE TABLE sparks_ledger (id TEXT PRIMARY KEY, user_id TEXT, delta REAL,
      reason TEXT, world_id TEXT);
    CREATE TABLE dtus (id TEXT PRIMARY KEY, creator_id TEXT);
    CREATE TABLE auctions (id TEXT PRIMARY KEY, seller_user_id TEXT, world_id TEXT,
      item_kind TEXT, item_id TEXT, title TEXT, start_cc REAL, current_bid_cc REAL,
      buyout_cc REAL, starts_at INTEGER, ends_at INTEGER,
      leading_bidder_user_id TEXT, bid_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active', settled_at INTEGER);
    CREATE TABLE auction_bids (id TEXT PRIMARY KEY, auction_id TEXT,
      bidder_user_id TEXT, amount_cc REAL, placed_at INTEGER DEFAULT (unixepoch()),
      refunded_at INTEGER);
    CREATE TABLE reward_ledger (id TEXT PRIMARY KEY, user_id TEXT, kind TEXT,
      amount_cc REAL, ts INTEGER, ref_id TEXT);
    CREATE TABLE auction_buy_orders (id TEXT PRIMARY KEY, buyer_user_id TEXT,
      world_id TEXT, item_kind TEXT, item_descriptor TEXT, item_filter_json TEXT,
      unit_price_cc REAL, quantity_wanted INTEGER, quantity_filled INTEGER DEFAULT 0,
      total_escrow_cc REAL, expires_at INTEGER, status TEXT DEFAULT 'open');
    CREATE TABLE auction_buy_fills (id TEXT PRIMARY KEY, buy_order_id TEXT,
      seller_user_id TEXT, quantity INTEGER, unit_price_cc REAL);
    CREATE TABLE player_inventory (id TEXT PRIMARY KEY, user_id TEXT, item_type TEXT,
      item_id TEXT, item_name TEXT, quantity INTEGER, quality INTEGER, acquired_at INTEGER);
    CREATE TABLE ai_residents (npc_id TEXT PRIMARY KEY, earnings_cc REAL DEFAULT 0);
    INSERT INTO users VALUES ('seller',0,0),('buyer',0,0),('aria',0,0),('npc-owner',0,0);
    INSERT INTO dtus VALUES ('item1','seller');
    INSERT INTO ai_residents VALUES ('npc1',0);
  `);
  seed("buyer", 1000);
});
afterEach(() => {
  try { db?.close(); } catch { /* intentional */ }
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
});

const bal = (u) => Math.round(balances.getBalance(db, u).balance * 100);
const rows = () => db.prepare("SELECT * FROM economy_ledger WHERE ref_id NOT LIKE 'seed:%'").all();

describe("2b-1 canonical engine", () => {
  it("exists; quote = settlement for marketplace $100 (96/4, policy stamped)", () => {
    assert.ok(engine?.settleTransaction && engine?.quoteTransaction, "transaction-engine exists");
    const spec = { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100, refId: "sale:1" };
    const q = engine.quoteTransaction(spec);
    assert.equal(q.feeCents, 400); assert.equal(q.sellerCents, 9600);
    assert.equal(q.policyVersion, policy.POLICY_VERSION);
    const r = engine.settleTransaction(db, spec);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("buyer"), 90000); assert.equal(bal("seller"), 9600);
    assert.equal(bal("__PLATFORM__"), 400);
    // conservation: total across accounts unchanged from seed
    assert.equal(bal("buyer") + bal("seller") + bal("__PLATFORM__"), 100000);
    for (const row of rows()) {
      assert.equal(JSON.parse(row.metadata_json).policyVersion, policy.POLICY_VERSION);
      assert.equal(JSON.parse(row.metadata_json).canonicalType, "marketplace");
    }
    // idempotent replay: no new rows, no double credit
    const n = rows().length;
    const replay = engine.settleTransaction(db, spec);
    assert.equal(replay.ok, true); assert.equal(replay.idempotent, true);
    assert.equal(rows().length, n); assert.equal(bal("seller"), 9600);
  });

  it("marketplace with royalties: pool from net, seller floor, emergent seller share named", () => {
    const q = engine.quoteTransaction({
      type: "marketplace", payerId: "buyer", payeeId: "ent_creator", amount: 100,
      emergent: true, royaltyRecipients: [{ recipientId: "aria", contentId: "p1", generation: 0 }],
    });
    assert.equal(q.royaltyPoolCents, 2016);
    assert.equal(q.sellerCents, 7584);
    assert.equal(q.emergentSellerFloor.amountCents, 7584);
    // Only the amount and where it goes: a quote is customer-facing.
    assert.deepEqual(q.emergentSellerFloor, { amountCents: 7584, destination: "seller_account" });
    assert.ok(policy.ECONOMIC_POLICY.emergentSellerFloor, "named policy slot in registry");
    const r = engine.settleTransaction(db, {
      type: "marketplace", payerId: "buyer", payeeId: "ent_creator", amount: 100,
      emergent: true, refId: "sale:emergent",
      royaltyRecipients: [{ recipientId: "aria", contentId: "p1", generation: 0 }],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("aria"), 1976);           // pool 2016, less 40 coin fee
    assert.equal(bal("ent_creator"), 7584);    // current behaviour, pinned pending ruling
    assert.equal(bal("__PLATFORM__"), 440);    // 4% plus the royalty fee
  });

  it("every type settles conserved; p2p/unknown/self-sale/no-refId refused, zero rows", () => {
    const cases = [
      { type: "service", payerId: "buyer", payeeId: "seller", amount: 50, refId: "t:service" },
      { type: "tip", payerId: "buyer", payeeId: "seller", amount: 10, refId: "t:tip", workRef: "dtu:1" },
      { type: "bounty", phase: "escrow", payerId: "buyer", amount: 20, refId: "t:bounty-escrow" },
      { type: "bounty", phase: "claim", payeeId: "seller", amount: 20, refId: "t:bounty-claim", authorizedBy: "buyer" },
      { type: "commission", phase: "hold", payerId: "buyer", amount: 30, refId: "t:comm-hold" },
      { type: "commission", phase: "release", payeeId: "seller", amount: 30, refId: "t:comm-rel" },
      { type: "refund", payerId: "seller", payeeId: "buyer", amount: 5, refId: "t:refund", originalRefId: "t:service" },
      { type: "royalty", payerId: "seller", amount: 4, refId: "t:royalty",
        allocations: [{ recipientId: "aria", amountCents: 400, generation: 0 }] },
      { type: "withdrawal", payerId: "seller", amount: 20, refId: "t:wd", internalKind: "earned_withdrawal" },
    ];
    for (const spec of cases) {
      const beforeTotal = ["buyer", "seller", "aria", "__PLATFORM__", "__ESCROW__"]
        .reduce((s, u) => s + bal(u), 0);
      const r = engine.settleTransaction(db, spec);
      assert.equal(r.ok, true, `${spec.type}/${spec.phase || ""}: ${JSON.stringify(r)}`);
      const afterTotal = ["buyer", "seller", "aria", "__PLATFORM__", "__ESCROW__"]
        .reduce((s, u) => s + bal(u), 0);
      // withdrawal net leaves the system (external leg); everything else conserves
      const expected = spec.type === "withdrawal" ? beforeTotal - r.quote.netCents : beforeTotal;
      assert.equal(afterTotal, expected, `${spec.type} conservation`);
      assert.equal(r.quote.grossCents,
        r.quote.legs.filter(l => l.role !== "debit").reduce((s, l) => s + l.amountCents, 0),
        `${spec.type} quote legs sum to gross`);
    }
    const n = rows().length;
    for (const bad of [
      { type: "transfer", payerId: "buyer", payeeId: "seller", amount: 1, refId: "bad:p2p" },
      { type: "nope", payerId: "buyer", payeeId: "seller", amount: 1, refId: "bad:unknown" },
      { type: "marketplace", payerId: "buyer", payeeId: "buyer", amount: 1, refId: "bad:self" },
      { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 1 },
      { type: "tip", payerId: "buyer", payeeId: "seller", amount: 1, refId: "bad:tip" },
      { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 1.005, refId: "bad:cents" },
      { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 99999, refId: "bad:funds" },
    ]) {
      const r = engine.settleTransaction(db, bad);
      assert.equal(r.ok, false, JSON.stringify(bad));
    }
    assert.equal(rows().length, n, "refusals write zero rows");
  });

  it("money-off: paid types refuse, refund + earned withdrawal carve out, price-0 free", () => {
    delete process.env.CONCORD_MONEY_LIVE;
    const r = engine.settleTransaction(db,
      { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100, refId: "off:1" });
    assert.equal(r.ok, false); assert.equal(r.error, "money_off");
    assert.equal(rows().length, 0);
    const free = engine.settleTransaction(db,
      { type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 0, refId: "off:free" });
    assert.equal(free.ok, true); assert.equal(free.free, true); assert.equal(rows().length, 0);
    seed("seller", 50);
    const refund = engine.settleTransaction(db,
      { type: "refund", payerId: "seller", payeeId: "buyer", amount: 5, refId: "off:refund", originalRefId: "x" });
    assert.equal(refund.ok, true, JSON.stringify(refund));
    const wd = engine.settleTransaction(db,
      { type: "withdrawal", payerId: "seller", amount: 20, refId: "off:wd", internalKind: "earned_withdrawal" });
    assert.equal(wd.ok, true, JSON.stringify(wd));
    assert.equal(wd.quote.feeCents, 20); // 1% of $20
  });

  it("DTU auction: money-off refused (no legacy credits); money-on canonical escrow 96/4", () => {
    db.prepare(`INSERT INTO auctions (id,seller_user_id,item_kind,item_id,start_cc,
      current_bid_cc,ends_at,leading_bidder_user_id,bid_count,status)
      VALUES ('a1','seller','dtu','item1',10,0,unixepoch()+3600,NULL,0,'active')`).run();
    delete process.env.CONCORD_MONEY_LIVE;
    const off = auctions.placeBid(db, "a1", "buyer", 100);
    assert.equal(off.ok, false); assert.equal(off.error, "money_off");
    assert.equal(db.prepare("SELECT concordia_credits c FROM users WHERE id='buyer'").get().c, 0);
    assert.equal(rows().length, 0);
    process.env.CONCORD_MONEY_LIVE = "1";
    const bid = auctions.placeBid(db, "a1", "buyer", 100);
    assert.equal(bid.ok, true, JSON.stringify(bid));
    assert.equal(bal("buyer"), 90000); assert.equal(bal("__ESCROW__"), 10000);
    const settled = auctions.settleAuction(db, "a1");
    assert.equal(settled.ok, true, JSON.stringify(settled));
    assert.equal(bal("seller"), 9600); assert.equal(bal("__PLATFORM__"), 400);
    assert.equal(bal("__ESCROW__"), 0);
    assert.equal(db.prepare("SELECT concordia_credits c FROM users WHERE id='seller'").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM reward_ledger").get().n, 0);
  });

  it("buy-order DTU fill canonical; inventory auction is sparks-only, CC refused", () => {
    const placed = auctions.placeBuyOrder(db, "buyer",
      { itemKind: "dtu", itemDescriptor: "item1", unitPriceCc: 100, quantity: 1 });
    assert.equal(placed.ok, true, JSON.stringify(placed));
    assert.equal(bal("__ESCROW__"), 10000);
    const fill = auctions.fillBuyOrder(db, placed.buyOrderId, "seller", 1);
    assert.equal(fill.ok, true, JSON.stringify(fill));
    assert.equal(bal("seller"), 9600); assert.equal(bal("__PLATFORM__"), 400);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM reward_ledger").get().n, 0);
    // inventory = gameplay sparks
    db.prepare("UPDATE users SET sparks=1000 WHERE id='buyer'").run();
    db.prepare("INSERT INTO player_inventory VALUES ('i1','seller','material','ore','ore',1,50,0)").run();
    const c = auctions.createAuction(db, "seller", { itemKind: "inventory", itemId: "ore", startCc: 10 });
    assert.equal(c.ok, true, JSON.stringify(c));
    const bid = auctions.placeBid(db, c.auctionId, "buyer", 100);
    assert.equal(bid.ok, true, JSON.stringify(bid));
    assert.equal(db.prepare("SELECT sparks s FROM users WHERE id='buyer'").get().s, 900);
    const settled = auctions.settleAuction(db, c.auctionId);
    assert.equal(settled.ok, true, JSON.stringify(settled));
    assert.equal(db.prepare("SELECT sparks s FROM users WHERE id='seller'").get().s, 96);
    assert.equal(db.prepare("SELECT concordia_credits c FROM users WHERE id='seller'").get().c, 0);
    const ccRefused = auctions.createAuction(db, "seller",
      { itemKind: "inventory", itemId: "ore", startCc: 10, currency: "cc" });
    assert.equal(ccRefused.ok, false);
  });

  it("resident earnings: no payer = no mint; with payer canonical 96/4 to owner", () => {
    const noPayer = residents.recordResidentEarnings(db, "npc1", 100);
    assert.equal(noPayer.ok, false);
    assert.equal(rows().length, 0);
    const r = residents.recordResidentEarnings(db, "npc1", 100,
      { payerId: "buyer", ownerId: "npc-owner", refId: "resident:1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("npc-owner"), 9600); assert.equal(bal("__PLATFORM__"), 400);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM reward_ledger").get().n, 0);
  });

  it("macro purchaseWithRoyalties settles through canonical engine (source pin)", () => {
    const serverJs = fs.readFileSync(path.join(here, "..", "..", "server.js"), "utf8");
    assert.ok(serverJs.includes("settleTransaction"), "macro rail routes through engine");
    assert.ok(!serverJs.includes("purchase_with_royalties', dtuId"),
      "legacy fee-bridge insert gone from macro rail");
  });
});
