import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import Database from "../../server/node_modules/better-sqlite3/lib/index.js";
import { listWorldMarket, quoteWorldMarket, buyWithSparks, sellForSparks }
  from "../../server/lib/concordia-world-market-sparks.js";
// TEST db only — labelled test data, no live balances touched.
function testDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER,
      concordia_credits INTEGER);
    CREATE TABLE sparks_ledger (id TEXT, user_id TEXT, delta INTEGER,
      reason TEXT, world_id TEXT);
    CREATE TABLE world_market (world_id TEXT, resource_id TEXT,
      base_price INTEGER, supply_count INTEGER, demand_count INTEGER);
    CREATE TABLE player_inventory (id TEXT, user_id TEXT, item_type TEXT,
      item_id TEXT, item_name TEXT, quantity INTEGER, quality INTEGER);
    INSERT INTO users VALUES ('TEST-user', 1000, 777);
    INSERT INTO world_market VALUES ('TEST-world','iron',10,200,10);`);
  return db;
}
const cc = (db) => db.prepare(
  "SELECT concordia_credits c FROM users WHERE id='TEST-user'").get().c;
describe("CI-02 world market Sparks", () => {
  it("price from real listing only; unlisted refused, no fallback", () => {
    const db = testDb();
    const m = listWorldMarket(db, "TEST-world");
    assert.equal(m.listings.length, 1);
    assert.equal(m.currency, "sparks");
    const q = quoteWorldMarket(db, { worldId: "TEST-world",
      resourceId: "iron", quantity: 3 });
    assert.equal(q.ok, true);
    assert.equal(q.totalSparks, q.unitPriceSparks * 3);
    assert.equal(quoteWorldMarket(db, { worldId: "TEST-world",
      resourceId: "unobtainium" }).ok, false);
    assert.equal(listWorldMarket(db, "TEST-empty").empty, true);
  });
  it("CC refused pinned; flag off moves nothing", () => {
    const db = testDb();
    for (const currency of ["cc", "concord_coin", "concordia_credits"]) {
      const r = buyWithSparks(db, { userId: "TEST-user",
        worldId: "TEST-world", resourceId: "iron", currency, flagOn: true });
      assert.equal(r.ok, false, currency); assert.equal(r.ccMoved, 0);
    }
    const off = buyWithSparks(db, { userId: "TEST-user",
      worldId: "TEST-world", resourceId: "iron", flagOn: false });
    assert.equal(off.ok, false); assert.equal(off.sparksMoved, 0);
    assert.equal(cc(db), 777);
  });
  it("atomic TEST buy/sell in Sparks; CC balance untouched", () => {
    const db = testDb();
    const buy = buyWithSparks(db, { userId: "TEST-user",
      worldId: "TEST-world", resourceId: "iron", quantity: 2, flagOn: true });
    assert.equal(buy.ok, true); assert.equal(buy.ccMoved, 0);
    assert.equal(db.prepare(`SELECT quantity q FROM player_inventory
      WHERE user_id='TEST-user' AND item_id='iron'`).get().q, 2);
    const sell = sellForSparks(db, { userId: "TEST-user",
      worldId: "TEST-world", resourceId: "iron", quantity: 2, flagOn: true });
    assert.equal(sell.ok, true);
    assert.equal(sell.newSparksBalance, 1000);
    assert.equal(cc(db), 777);
    const broke = buyWithSparks(db, { userId: "TEST-user",
      worldId: "TEST-world", resourceId: "iron", quantity: 99999, flagOn: true });
    assert.equal(broke.ok, false);
    assert.equal(db.prepare("SELECT sparks s FROM users").get().s, 1000);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyWorldMarketSparks, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.worldMarketSparks': false/);
  });
});
