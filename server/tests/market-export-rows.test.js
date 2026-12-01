// NT-market-export_nothing-022 — the market lens export returned total 0
// for a seller with a live consigned lot: house lots live in
// marketplace_economy_listings, which none of the export's sources read,
// and market had no registered export provider. marketExportRows +
// the provider registration in registerMarketHouse close that gap.
//
// Run: node --test server/tests/market-export-rows.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { registerMarketHouse, marketExportRows } from "../domains/market-house.js";
import { collectLensExport } from "../lib/lens-export.js";

function freshDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE marketplace_economy_listings (
      id TEXT PRIMARY KEY, seller_id TEXT, content_id TEXT, content_type TEXT,
      title TEXT, description TEXT, price REAL, content_hash TEXT, status TEXT,
      preview_type TEXT, preview_data TEXT, license_type TEXT,
      royalty_chain_json TEXT, created_at TEXT, updated_at TEXT
    );
  `);
  const ins = db.prepare(`INSERT INTO marketplace_economy_listings
    (id, seller_id, content_id, content_type, title, description, price, status, license_type, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  ins.run("lst_mine_1", "seller-1", "dtu_a", "dtu", "CB1451 walker lot", "a lot", 5, "active", "nonexclusive", "2026-11-29T15:00:00Z", "2026-11-29T15:00:00Z");
  ins.run("lst_mine_2", "seller-1", "dtu_b", "dtu", "Withdrawn lot", null, 0, "withdrawn", "personal", "2026-11-28T15:00:00Z", "2026-11-29T09:00:00Z");
  ins.run("lst_theirs", "seller-2", "dtu_c", "dtu", "Someone else's lot", null, 100, "active", "nonexclusive", "2026-11-29T14:00:00Z", "2026-11-29T14:00:00Z");
  return db;
}

test("marketExportRows returns the caller's lots in export shape", () => {
  const db = freshDb();
  const rows = marketExportRows(db, "seller-1");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "lst_mine_1");
  assert.equal(rows[0].type, "lot");
  assert.equal(rows[0].title, "CB1451 walker lot");
  assert.equal(rows[0].data.price, 5);
  assert.equal(rows[0].data.status, "active");
});

test("marketExportRows never returns another seller's lots", () => {
  const db = freshDb();
  const rows = marketExportRows(db, "seller-1");
  assert.ok(rows.every((r) => r.id !== "lst_theirs"));
  assert.deepEqual(marketExportRows(db, "seller-9"), []);
  assert.deepEqual(marketExportRows(db, null), []);
  assert.deepEqual(marketExportRows(null, "seller-1"), []);
});

test("the registered market provider makes collectLensExport carry the lots", async () => {
  const db = freshDb();
  registerMarketHouse(() => {});
  const runMacro = async (domain, action) => {
    if (domain === "lens" && action === "list") return { ok: true, artifacts: [], total: 0 };
    if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
    return { ok: false, error: "unexpected macro" };
  };
  const out = await collectLensExport({
    runMacro, domain: "market",
    ctx: { actor: { userId: "seller-1" }, db },
    limit: 1000,
  });
  assert.equal(out.ok, true);
  assert.equal(out.total, 2);
  assert.equal(out.sources.stateRecords, 2);
  assert.ok(out.artifacts.some((r) => r.title === "CB1451 walker lot"));
});
