// CI-03 pin: Hub NPC vendors behind cf.econ.vendors (default off).
// New catalog endpoint is flag-gated with honest empty when off; existing
// shop/buy routes unchanged; buy is Sparks-only, 402 insufficient_sparks.
// TEST in-memory db, labelled TEST user.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";
import createNPCShopRouter from "../routes/npc-shop.js";
import { getConcordiaHelloFlags } from "../lib/unity-bridge.js";

async function withServer(fn) {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER DEFAULT 0, concordia_credits INTEGER DEFAULT 0);
    CREATE TABLE sparks_ledger (id TEXT, user_id TEXT, delta INTEGER, reason TEXT, world_id TEXT);
    CREATE TABLE player_inventory (id TEXT, user_id TEXT, item_type TEXT, item_id TEXT, item_name TEXT, quantity INTEGER, quality INTEGER);
    INSERT INTO users (id, sparks) VALUES ('TEST-user', 3);`);
  const app = express(); app.use(express.json());
  app.use("/api/npc-shop", createNPCShopRouter({
    db, requireAuth: () => (req, _res, next) => { req.user = { id: "TEST-user" }; next(); },
  }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/npc-shop`;
  try { await fn(base, db); } finally { server.close(); db.close(); }
}
const j = async (res) => ({ status: res.status, body: await res.json() });

test("CI-03 flag default off in hello; catalog honest-empty when off", async () => {
  assert.equal(getConcordiaHelloFlags({})["cf.econ.vendors"], false);
  assert.equal(getConcordiaHelloFlags({ CONCORDIA_FF_ECON_VENDORS: "1" })["cf.econ.vendors"], true);
  delete process.env.CONCORDIA_FF_ECON_VENDORS;
  await withServer(async (base) => {
    const r = await j(await fetch(`${base}/catalog`));
    assert.equal(r.status, 200);
    assert.deepEqual({ enabled: r.body.enabled, vendors: r.body.vendors }, { enabled: false, vendors: [] });
    // Existing list route unchanged while flag off.
    const list = await j(await fetch(`${base}/`));
    assert.equal(list.body.shops.length, 3);
  });
});

test("CI-03 catalog on = real NPC_SHOPS records; buy Sparks-only, 402 pinned", async () => {
  process.env.CONCORDIA_FF_ECON_VENDORS = "1";
  try {
    await withServer(async (base, db) => {
      const r = await j(await fetch(`${base}/catalog`));
      assert.equal(r.body.enabled, true);
      assert.equal(r.body.currency, "sparks");
      const mara = r.body.vendors.find((v) => v.id === "merchant_01");
      assert.ok(mara && mara.inventory.some((i) => i.id === "stone" && i.price === 2));
      // TEST-user has 3 sparks; mythril_ore is 250 -> 402, no debit.
      const poor = await j(await fetch(`${base}/mystic_01/buy`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemId: "mythril_ore", quantity: 1 }) }));
      assert.equal(poor.status, 402); assert.equal(poor.body.error, "insufficient_sparks");
      assert.equal(db.prepare("SELECT sparks FROM users WHERE id='TEST-user'").get().sparks, 3);
      // Affordable buy debits Sparks and reports the new balance.
      const ok = await j(await fetch(`${base}/merchant_01/buy`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemId: "sand", quantity: 1 }) }));
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal(ok.body.newSparksBalance, 2);
    });
  } finally { delete process.env.CONCORDIA_FF_ECON_VENDORS; }
});
