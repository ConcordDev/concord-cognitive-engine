// tests/economy/phase2b-audit1-d6-books-escrow.test.js
// Phase 2b Audit 1 D6 pin: books projection must close the escrow
// loop per user. Payer hold (Dr 1030) is relieved on release/claim
// (Dr expense/purchase, Cr 1030) for commission, bounty, auction
// and buy-order rails; a hold refund credits 1030, never invents
// 4010 sales returns; payee release sale credits 4000 revenue.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up564 } from "../../migrations/564_royalty_engine.js";
import { settleTransaction } from "../../economy/transaction-engine.js";
import { projectLedgerEvents } from "../../economy/books-projection.js";
import { placeBuyOrder, fillBuyOrder } from "../../lib/auctions.js";

let db, prev;
function seed(user, dollars) {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete','{}',datetime('now'),?)`)
    .run(`seed_${user}`, "TOKEN_PURCHASE", null, user, dollars, dollars, `seed:${user}`);
}
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db); up564(db);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER DEFAULT 0,
      concordia_credits REAL DEFAULT 0);
    CREATE TABLE sparks_ledger (id TEXT PRIMARY KEY, user_id TEXT, delta REAL,
      reason TEXT, world_id TEXT);
    CREATE TABLE dtus (id TEXT PRIMARY KEY, creator_id TEXT);
    CREATE TABLE reward_ledger (id TEXT PRIMARY KEY, user_id TEXT, kind TEXT,
      amount_cc REAL, ts INTEGER, ref_id TEXT);
    CREATE TABLE auction_buy_orders (id TEXT PRIMARY KEY, buyer_user_id TEXT,
      world_id TEXT, item_kind TEXT, item_descriptor TEXT, item_filter_json TEXT,
      unit_price_cc REAL, quantity_wanted INTEGER, quantity_filled INTEGER DEFAULT 0,
      total_escrow_cc REAL, expires_at INTEGER, status TEXT DEFAULT 'open');
    CREATE TABLE auction_buy_fills (id TEXT PRIMARY KEY, buy_order_id TEXT,
      seller_user_id TEXT, quantity INTEGER, unit_price_cc REAL);
    INSERT INTO users VALUES ('client',0,0),('creator',0,0),('poster',0,0),
      ('claimer',0,0),('buyer',0,0),('seller',0,0);
    INSERT INTO dtus VALUES ('item1','seller');
  `);
  seed("client", 1000); seed("poster", 1000); seed("buyer", 1000);
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
});

const escrowNet = (entries) => entries.reduce((s, e) => s + e.lines
  .filter((l) => l.accountCode === "1030")
  .reduce((a, l) => a + l.debitCents - l.creditCents, 0), 0);
const settle = (spec) => {
  const r = settleTransaction(db, spec);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
};

describe("phase2b audit1 D6: books escrow relief", () => {
  it("commission hold+release: payer 1030 nets zero with purchase entry; payee sale Cr 4000", () => {
    settle({ type: "commission", phase: "hold", payerId: "client", amount: 100,
      refId: "escrow_hold:req1", metadata: { commissionRequestId: "req1", role: "escrow_hold" } });
    settle({ type: "commission", phase: "release", payeeId: "creator", amount: 100,
      refId: "escrow_release:req1", metadata: { commissionRequestId: "req1", escrowRelease: true } });

    const client = projectLedgerEvents(db, "client", {}).entries;
    assert.equal(escrowNet(client), 0, JSON.stringify(client));
    const relief = client.find((e) => e.lines.some(
      (l) => l.accountCode === "1030" && l.creditCents === 10000));
    assert.ok(relief, "payer relief entry missing");
    assert.ok(relief.lines.some((l) => l.accountCode === "6470" && l.debitCents === 10000));

    const creator = projectLedgerEvents(db, "creator", {}).entries;
    const sale = creator.find((e) => e.kind === "sale");
    assert.ok(sale, JSON.stringify(creator));
    const byCode = Object.fromEntries(sale.lines.map((l) => [l.accountCode, l]));
    assert.equal(byCode["4000"]?.creditCents, 10000);
    assert.equal(byCode["1030"], undefined);
    assert.equal(byCode["1020"].debitCents, 9400);
  });

  it("bounty escrow+claim: poster 1030 nets zero with bounty expense", () => {
    settle({ type: "bounty", phase: "escrow", payerId: "poster", amount: 50,
      refId: "bounty_escrow:bnt1", metadata: { subtype: "BOUNTY_ESCROW", bountyId: "bnt1" } });
    settle({ type: "bounty", phase: "claim", payeeId: "claimer", amount: 50,
      refId: "bounty_claim:bnt1:claimer", authorizedBy: "poster",
      metadata: { subtype: "BOUNTY_CLAIM", bountyId: "bnt1" } });

    const poster = projectLedgerEvents(db, "poster", {}).entries;
    assert.equal(escrowNet(poster), 0, JSON.stringify(poster));
    const relief = poster.find((e) => e.lines.some(
      (l) => l.accountCode === "1030" && l.creditCents === 5000));
    assert.ok(relief, "poster relief missing");
    assert.ok(relief.lines.some((l) => l.debitCents === 5000
      && ["6460", "6470"].includes(l.accountCode)));
  });

  it("auction hold+settle release: buyer 1030 nets zero", () => {
    settle({ type: "marketplace", phase: "hold", payerId: "buyer", amount: 100,
      refId: "auction_hold:auc1:bid1", metadata: { rail: "auction" } });
    settle({ type: "marketplace", phase: "release", payeeId: "seller", amount: 100,
      refId: "auction_settle:auc1", metadata: { rail: "auction" } });
    const buyer = projectLedgerEvents(db, "buyer", {}).entries;
    assert.equal(escrowNet(buyer), 0, JSON.stringify(buyer));
    assert.ok(buyer.some((e) => e.lines.some(
      (l) => l.accountCode === "6470" && l.debitCents === 10000)));
  });

  it("buy-order hold+fill (real rail): buyer 1030 nets zero", () => {
    const placed = placeBuyOrder(db, "buyer", {
      itemKind: "dtu", itemDescriptor: "item1", unitPriceCc: 80, quantity: 1,
    });
    assert.equal(placed.ok, true, JSON.stringify(placed));
    const filled = fillBuyOrder(db, placed.buyOrderId, "seller", 1);
    assert.equal(filled.ok, true, JSON.stringify(filled));
    const buyer = projectLedgerEvents(db, "buyer", {}).entries;
    assert.equal(escrowNet(buyer), 0, JSON.stringify(buyer));
  });

  it("hold+hold_refund: Cr 1030, no invented 4010, nets zero", () => {
    settle({ type: "marketplace", phase: "hold", payerId: "buyer", amount: 50,
      refId: "auction_hold:auc9:bid1", metadata: { rail: "auction" } });
    settle({ type: "marketplace", phase: "hold_refund", payeeId: "buyer", amount: 50,
      refId: "auction_hold_refund:auc9:bid2", metadata: { rail: "auction" } });
    const buyer = projectLedgerEvents(db, "buyer", {}).entries;
    assert.equal(escrowNet(buyer), 0, JSON.stringify(buyer));
    assert.ok(!buyer.some((e) => e.lines.some((l) => l.accountCode === "4010")),
      "hold refund must not book sales returns");
    const back = buyer.find((e) => e.lines.some(
      (l) => l.accountCode === "1020" && l.debitCents === 5000));
    assert.ok(back, "hold refund entry missing");
  });

  it("commission hold+refund: Cr 1030, no 4010", () => {
    settle({ type: "commission", phase: "hold", payerId: "client", amount: 40,
      refId: "escrow_hold:req9", metadata: { commissionRequestId: "req9" } });
    settle({ type: "commission", phase: "refund", payeeId: "client", amount: 40,
      refId: "escrow_return:req9", metadata: { commissionRequestId: "req9" } });
    const client = projectLedgerEvents(db, "client", {}).entries;
    assert.equal(escrowNet(client), 0, JSON.stringify(client));
    assert.ok(!client.some((e) => e.lines.some((l) => l.accountCode === "4010")));
  });
});

// Phase 2b Audit 2 D6-residual pins: payer relief matching must be
// token-preferred (stamp fallback only), a refunded hold's remainder
// must decrement, and a period-scoped release whose hold predates
// the period must be named in skipped, never silent.
describe("phase2b audit2 D6-residual: token-preferred relief", () => {
  const addUser = (user) => {
    db.prepare("INSERT INTO users VALUES (?,0,0)").run(user);
    seed(user, 1000);
  };
  const dateRef = (ref, date) => db.prepare(
    "UPDATE economy_ledger SET created_at = ? WHERE ref_id = ?").run(date, ref);
  // One user, commission $100 + bounty $60 open at once; bounty
  // claim (stamped) lands before commission release (stamped).
  const multiEscrow = (user, suffix, commissionFirst) => {
    addUser(user);
    settle({ type: "commission", phase: "hold", payerId: user, amount: 100,
      refId: `escrow_hold:req${suffix}`,
      metadata: { commissionRequestId: `req${suffix}` } });
    settle({ type: "bounty", phase: "escrow", payerId: user, amount: 60,
      refId: `bounty_escrow:bnt${suffix}`,
      metadata: { subtype: "BOUNTY_ESCROW", bountyId: `bnt${suffix}` } });
    settle({ type: "bounty", phase: "claim", payeeId: "claimer", amount: 60,
      refId: `bounty_claim:bnt${suffix}:claimer`, authorizedBy: user,
      metadata: { subtype: "BOUNTY_CLAIM", bountyId: `bnt${suffix}`,
        escrowPayerId: user } });
    settle({ type: "commission", phase: "release", payeeId: "creator",
      amount: 100, refId: `escrow_release:req${suffix}`,
      metadata: { commissionRequestId: `req${suffix}`,
        escrowRelease: true, escrowPayerId: user } });
    dateRef(`escrow_hold:req${suffix}`,
      commissionFirst ? "2026-01-01 00:00:00" : "2026-01-02 00:00:00");
    dateRef(`bounty_escrow:bnt${suffix}`,
      commissionFirst ? "2026-01-02 00:00:00" : "2026-01-01 00:00:00");
    dateRef(`bounty_claim:bnt${suffix}:claimer`, "2026-01-03 00:00:00");
    dateRef(`escrow_release:req${suffix}`, "2026-01-04 00:00:00");
    return projectLedgerEvents(db, user, {});
  };
  const assertMultiZero = ({ entries, skipped }) => {
    assert.equal(escrowNet(entries), 0, JSON.stringify(entries));
    assert.ok(entries.some((e) => e.lines.some(
      (l) => l.accountCode === "6460" && l.debitCents === 6000)),
      "bounty expense relief missing");
    assert.ok(entries.some((e) => e.lines.some(
      (l) => l.accountCode === "6470" && l.debitCents === 10000)),
      "commission purchase relief missing");
    assert.ok(!skipped.some((s) => /exceeds|predates/.test(s.reason)),
      JSON.stringify(skipped));
  };

  it("commission hold first, then bounty: claim+release net 1030 zero", () => {
    assertMultiZero(multiEscrow("multiA", "A", true));
  });

  it("bounty hold first, then commission: claim+release net 1030 zero", () => {
    assertMultiZero(multiEscrow("multiB", "B", false));
  });

  it("refunded hold remainder decrements: stamp-fallback claims cannot re-spend it", () => {
    addUser("multiR");
    // Fund pooled escrow so both claims settle on the rail; the
    // projection question is which of multiR's holds they relieve.
    settle({ type: "marketplace", phase: "hold", payerId: "buyer",
      amount: 200, refId: "auction_hold:aucR:bid1", metadata: { rail: "auction" } });
    settle({ type: "commission", phase: "hold", payerId: "multiR", amount: 100,
      refId: "escrow_hold:reqR", metadata: { commissionRequestId: "reqR" } });
    settle({ type: "commission", phase: "refund", payeeId: "multiR", amount: 100,
      refId: "escrow_return:reqR", metadata: { commissionRequestId: "reqR" } });
    settle({ type: "bounty", phase: "escrow", payerId: "multiR", amount: 60,
      refId: "bounty_escrow:bntR",
      metadata: { subtype: "BOUNTY_ESCROW", bountyId: "bntR" } });
    // Stamped claims carrying no token that matches multiR's holds:
    // stamp fallback may relieve the live $60 bounty hold once; the
    // refunded $100 commission hold must not fund a second relief.
    for (const n of [9, 10]) {
      settle({ type: "bounty", phase: "claim", payeeId: "claimer", amount: 60,
        refId: `bounty_claim:ext${n}:claimer`, authorizedBy: "multiR",
        metadata: { subtype: "BOUNTY_CLAIM", escrowPayerId: "multiR" } });
    }
    dateRef("escrow_hold:reqR", "2026-01-01 00:00:00");
    dateRef("escrow_return:reqR", "2026-01-02 00:00:00");
    dateRef("bounty_escrow:bntR", "2026-01-03 00:00:00");
    dateRef("bounty_claim:ext9:claimer", "2026-01-04 00:00:00");
    dateRef("bounty_claim:ext10:claimer", "2026-01-05 00:00:00");
    const { entries, skipped } = projectLedgerEvents(db, "multiR", {});
    assert.equal(escrowNet(entries), 0, JSON.stringify(entries));
    const reliefs = entries.filter((e) => e.sourceId.endsWith(":payer_relief"));
    assert.equal(reliefs.length, 1, JSON.stringify(entries));
    assert.ok(skipped.some((s) => /exceeds/.test(s.reason)),
      `second claim must be named skipped: ${JSON.stringify(skipped)}`);
  });

  it("release against an already-refunded hold is named skipped, not relieved", () => {
    addUser("multiT");
    settle({ type: "marketplace", phase: "hold", payerId: "buyer",
      amount: 200, refId: "auction_hold:aucT:bid1", metadata: { rail: "auction" } });
    settle({ type: "commission", phase: "hold", payerId: "multiT", amount: 100,
      refId: "escrow_hold:reqT", metadata: { commissionRequestId: "reqT" } });
    settle({ type: "commission", phase: "refund", payeeId: "multiT", amount: 100,
      refId: "escrow_return:reqT", metadata: { commissionRequestId: "reqT" } });
    settle({ type: "commission", phase: "release", payeeId: "creator",
      amount: 100, refId: "escrow_release:reqT",
      metadata: { commissionRequestId: "reqT", escrowRelease: true,
        escrowPayerId: "multiT" } });
    dateRef("escrow_hold:reqT", "2026-01-01 00:00:00");
    dateRef("escrow_return:reqT", "2026-01-02 00:00:00");
    dateRef("escrow_release:reqT", "2026-01-03 00:00:00");
    const { entries, skipped } = projectLedgerEvents(db, "multiT", {});
    assert.equal(escrowNet(entries), 0, JSON.stringify(entries));
    assert.ok(!entries.some((e) => e.sourceId.endsWith(":payer_relief")),
      JSON.stringify(entries));
    assert.ok(skipped.some((s) => /exceeds|refunded/.test(s.reason)),
      JSON.stringify(skipped));
  });

  it("period-scoped release with pre-period hold is named skipped, not silent", () => {
    addUser("multiP");
    settle({ type: "commission", phase: "hold", payerId: "multiP", amount: 100,
      refId: "escrow_hold:reqP", metadata: { commissionRequestId: "reqP" } });
    settle({ type: "commission", phase: "release", payeeId: "creator",
      amount: 100, refId: "escrow_release:reqP",
      metadata: { commissionRequestId: "reqP", escrowRelease: true,
        escrowPayerId: "multiP" } });
    dateRef("escrow_hold:reqP", "2026-01-10 00:00:00");
    dateRef("escrow_release:reqP", "2026-02-10 00:00:00");
    const feb = projectLedgerEvents(db, "multiP",
      { from: "2026-02-01", to: "2026-02-28" });
    assert.ok(!feb.entries.some((e) => e.sourceId.endsWith(":payer_relief")),
      JSON.stringify(feb.entries));
    assert.ok(feb.skipped.some((s) => /predates/.test(s.reason)),
      `pre-period hold must be named: ${JSON.stringify(feb.skipped)}`);
    const all = projectLedgerEvents(db, "multiP", {});
    assert.equal(escrowNet(all.entries), 0, JSON.stringify(all.entries));
  });
});

// Phase 2b Audit 3 D6-residual-2 pins: a shared non-entity *Id
// metadata token (creatorId on both commission holds/releases)
// must not reintroduce order-dependent relief. Person-id keys are
// not entity tokens, and relief prefers the hold matching the
// most tokens, so releasing the $60 request first cannot consume
// the $100 hold in either hold order; payer 1030 nets zero.
describe("phase2b audit3 D6-residual-2: shared person-id token relief", () => {
  const addUser3 = (user) => {
    db.prepare("INSERT INTO users VALUES (?,0,0)").run(user);
    seed(user, 1000);
  };
  const dateRef3 = (ref, date) => db.prepare(
    "UPDATE economy_ledger SET created_at = ? WHERE ref_id = ?").run(date, ref);
  // Commission $100 (reqA) + $60 (reqB), every leg also carrying a
  // shared token; release reqB first, then reqA.
  const sharedToken = (user, suffix, sharedMeta, bigHoldFirst) => {
    addUser3(user);
    const hold = (req, amount) => settle({ type: "commission",
      phase: "hold", payerId: user, amount,
      refId: `escrow_hold:${req}${suffix}`,
      metadata: { commissionRequestId: `${req}${suffix}`, ...sharedMeta } });
    const release = (req, amount) => settle({ type: "commission",
      phase: "release", payeeId: "creator", amount,
      refId: `escrow_release:${req}${suffix}`,
      metadata: { commissionRequestId: `${req}${suffix}`,
        escrowRelease: true, escrowPayerId: user, ...sharedMeta } });
    hold("reqA", 100); hold("reqB", 60);
    release("reqB", 60); release("reqA", 100);
    dateRef3(`escrow_hold:reqA${suffix}`,
      bigHoldFirst ? "2026-01-01 00:00:00" : "2026-01-02 00:00:00");
    dateRef3(`escrow_hold:reqB${suffix}`,
      bigHoldFirst ? "2026-01-02 00:00:00" : "2026-01-01 00:00:00");
    dateRef3(`escrow_release:reqB${suffix}`, "2026-01-03 00:00:00");
    dateRef3(`escrow_release:reqA${suffix}`, "2026-01-04 00:00:00");
    return projectLedgerEvents(db, user, {});
  };
  const assertSharedZero = ({ entries, skipped }) => {
    assert.equal(escrowNet(entries), 0, JSON.stringify(entries));
    const reliefs = entries.filter((e) => e.sourceId.endsWith(":payer_relief"));
    assert.equal(reliefs.length, 2, JSON.stringify(entries));
    assert.ok(reliefs.some((e) => e.lines.some(
      (l) => l.accountCode === "1030" && l.creditCents === 6000)));
    assert.ok(reliefs.some((e) => e.lines.some(
      (l) => l.accountCode === "1030" && l.creditCents === 10000)));
    assert.ok(!skipped.some((s) => /exceeds|predates/.test(s.reason)),
      JSON.stringify(skipped));
  };

  it("shared creatorId, $100 hold first: release $60 first, 1030 zero", () => {
    assertSharedZero(sharedToken("sharedA", "SA",
      { creatorId: "creatorX" }, true));
  });

  it("shared creatorId, $60 hold first: release $60 first, 1030 zero", () => {
    assertSharedZero(sharedToken("sharedB", "SB",
      { creatorId: "creatorX" }, false));
  });

  it("shared non-person campaignId: most-specific hold wins, 1030 zero", () => {
    assertSharedZero(sharedToken("sharedC", "SC",
      { campaignId: "campX", sellerId: "sellerX", userId: "sharedC" }, true));
  });
});
