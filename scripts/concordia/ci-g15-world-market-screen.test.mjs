import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildMarketScreen, marketScreenSummary }
  from "../../server/lib/concordia-world-market-screen.js";
import { listWorldMarket }
  from "../../server/lib/concordia-world-market-sparks.js";
import Database from "../../server/node_modules/better-sqlite3/lib/index.js";
describe("CI-G15 market screen", () => {
  it("rows derive from CI-02 listings; affordability real or unknown", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE world_market (world_id TEXT, resource_id TEXT,
      base_price INTEGER, supply_count INTEGER, demand_count INTEGER);
      INSERT INTO world_market VALUES ('TEST-w','iron',10,200,10),
        ('TEST-w','oak',5,200,10);`);
    const screen = buildMarketScreen(listWorldMarket(db, "TEST-w"),
      { sparksBalance: 3, quantity: 2 });
    assert.equal(screen.rows.length, 2);
    assert.equal(screen.currencyLabel, "Sparks");
    for (const r of screen.rows) {
      assert.equal(r.totalSparks, r.unitPriceSparks * 2);
      assert.equal(r.affordable, 3 >= r.totalSparks);
      assert.equal("priceCc" in r, false);
      assert.equal("concordiaCredits" in r, false);
    }
    const unknown = buildMarketScreen(listWorldMarket(db, "TEST-w"));
    assert.equal(unknown.rows[0].affordable, null);
    assert.equal(unknown.sparksBalance, null);
    assert.match(screen.lookProof, /SY-G02/);
  });
  it("honest empty + summary", () => {
    const empty = buildMarketScreen({ worldId: "TEST-x", listings: [],
      emptyReason: "no-world-market-rows-honest-empty" });
    assert.equal(empty.empty, true);
    assert.equal(marketScreenSummary(empty).rows, 0);
    const s = buildMarketScreen({ listings: [
      { resourceId: "a", priceSparks: 9 }, { resourceId: "b", priceSparks: 4 }] },
      { sparksBalance: 5 });
    const sum = marketScreenSummary(s);
    assert.equal(sum.cheapest.resourceId, "b");
    assert.equal(sum.affordableCount, 1);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyWorldMarketScreen, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.worldMarketScreen': false/);
  });
});
