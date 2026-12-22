// server/tests/economy/coin-p0-feed-buy-listings-search.test.js
//
// The feed's product picker searches real, active marketplace listings by
// title (GET /api/economy/marketplace/listings?q=). LIKE wildcards in the
// query are literal, and only active listings come back.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

const { runMigrations } = await import("../../migrate.js");
const { searchListings } = await import("../../economy/marketplace-service.js");

let db;
function list(id, title, status = "active") {
  db.prepare(`INSERT INTO marketplace_economy_listings
    (id, seller_id, content_id, content_type, title, price, content_hash, status, license_type, created_at, updated_at)
    VALUES (?, 'seller1', ?, 'dtu', ?, 12, ?, ?, 'standard', datetime('now'), datetime('now'))`)
    .run(id, `c_${id}`, title, `h_${id}`, status);
}

describe("searchListings q (feed product picker)", () => {
  before(async () => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = OFF");
    await runMigrations(db);
    list("l1", "Brass Lamp");
    list("l2", "Lamp shade 100%");
    list("l3", "Garden hose");
    list("l4", "Old Lamp", "delisted");
  });

  it("matches titles, active only", () => {
    const r = searchListings(db, { q: "lamp" });
    assert.deepEqual(r.items.map((i) => i.id).sort(), ["l1", "l2"]);
    assert.equal(r.total, 2);
    assert.equal(r.items.find((i) => i.id === "l1").price, 12);
  });

  it("% and _ are literal, not wildcards", () => {
    assert.deepEqual(searchListings(db, { q: "100%" }).items.map((i) => i.id), ["l2"]);
    assert.deepEqual(searchListings(db, { q: "%" }).items.map((i) => i.id), ["l2"]);
    assert.equal(searchListings(db, { q: "_" }).total, 0);
  });

  it("no q lists every active listing", () => {
    assert.equal(searchListings(db, {}).total, 3);
  });
});
