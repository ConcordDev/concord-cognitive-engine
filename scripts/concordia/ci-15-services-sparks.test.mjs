import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import Database from "../../server/node_modules/better-sqlite3/lib/index.js";
import { repairQuote, repairWithSparks, classifyReward, awardRewardSparks }
  from "../../server/lib/concordia-services-sparks.js";
import { repairCostFor } from "../../server/lib/gear-durability.js";
function testDb(sparks = 100) {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER,
      concordia_credits INTEGER);
    CREATE TABLE sparks_ledger (id TEXT, user_id TEXT, delta INTEGER,
      reason TEXT, world_id TEXT);
    INSERT INTO users VALUES ('TEST-user', ${sparks}, 555);`);
  return db;
}
const gear = { id: "TEST-sword", current_durability: 20,
  max_durability: 100, item_level: 5 };
describe("CI-15 services Sparks", () => {
  it("repair quote is gear-durability's real derivation", () => {
    assert.equal(repairQuote(gear).costSparks, repairCostFor(gear));
    assert.ok(repairQuote(gear).costSparks > 0);
    assert.equal(repairQuote({ current_durability: 100,
      max_durability: 100 }).needsRepair, false);
    assert.equal(repairQuote(null).costSparks, 0);
  });
  it("repair debits Sparks only; CC untouched; flag off no-op", () => {
    const db = testDb();
    assert.equal(repairWithSparks(db, { userId: "TEST-user",
      item: gear }).ok, false);
    assert.equal(repairWithSparks(db, { userId: "TEST-user", item: gear,
      flagOn: true, currency: "concord_coin" }).ccMoved, 0);
    const r = repairWithSparks(db, { userId: "TEST-user", item: gear,
      flagOn: true });
    assert.equal(r.ok, true);
    assert.equal(r.repairedItem.current_durability, 100);
    const row = db.prepare("SELECT sparks, concordia_credits FROM users").get();
    assert.equal(row.sparks, 100 - r.costSparks);
    assert.equal(row.concordia_credits, 555);
    const broke = repairWithSparks(testDb(1), { userId: "TEST-user",
      item: gear, flagOn: true });
    assert.equal(broke.ok, false); assert.equal(broke.itemUnchanged, true);
  });
  it("rewards classified CI-01; CC origins + unknown refused", () => {
    assert.equal(classifyReward("quest_reward").ok, true);
    assert.equal(classifyReward("gameplay").currency, "sparks");
    const sale = classifyReward("user_dtu_sale");
    assert.equal(sale.ok, false); assert.equal(sale.recordOnly, true);
    assert.equal(classifyReward("creator_storefront").ok, false);
    assert.equal(classifyReward("mystery").ok, false);
    const db = testDb(0);
    const a = awardRewardSparks(db, { userId: "TEST-user",
      origin: "quest_reward", amount: 40, flagOn: true });
    assert.equal(a.newSparksBalance, 40); assert.equal(a.ccMoved, 0);
    assert.equal(awardRewardSparks(db, { userId: "TEST-user",
      origin: "user_dtu_sale", amount: 40, flagOn: true }).ok, false);
    assert.equal(db.prepare(
      "SELECT concordia_credits c FROM users").get().c, 555);
  });
  it("module source writes no concordia_credits", () => {
    const src = read("server/lib/concordia-services-sparks.js");
    assert.doesNotMatch(src, /UPDATE users SET concordia_credits/);
    assert.doesNotMatch(src, /concordia_credits\s*=/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyServicesSparks, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.servicesSparks': false/);
  });
});
