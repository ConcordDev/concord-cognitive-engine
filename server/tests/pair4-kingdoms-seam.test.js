// Pair 4 — kingdoms seam pin (kingdoms-001 F1 + F4).
//
// Hermetic: node:sqlite stands in for better-sqlite3; a fake register
// collects the kingdoms domain's verbs. Covers:
//   1. my_realm answers a player-founded kingdom (kingdoms table) to its
//      own ruler instead of null.
//   2. list unions founded kingdoms into the realms map list.
//   3. economy_build refuses a duplicate building kind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import registerKingdomsMacros from "../domains/kingdoms.js";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE realms (id TEXT PRIMARY KEY, name TEXT, world_id TEXT, capital_settlement_id TEXT, faction_id TEXT, ruler_kind TEXT, ruler_id TEXT, legitimacy INTEGER, treasury INTEGER, tax_rate REAL, founded_at INTEGER, next_decree_at INTEGER, updated_at INTEGER)`);
  db.exec(`CREATE TABLE kingdoms (id TEXT PRIMARY KEY, world_id TEXT NOT NULL, name TEXT NOT NULL, region_polygon_json TEXT NOT NULL, ruler_user_id TEXT, ruler_faction_id TEXT, claim_strength REAL NOT NULL DEFAULT 50.0, founded_at INTEGER NOT NULL DEFAULT 0)`);
  db.prepare(`INSERT INTO realms (id, name, world_id, ruler_kind, ruler_id, legitimacy) VALUES ('kd_aaa', 'Seeded Realm', 'concordia-hub', 'npc', 'npc-1', 60)`).run();
  db.prepare(`INSERT INTO kingdoms (id, world_id, name, region_polygon_json, ruler_user_id, claim_strength, founded_at) VALUES ('kdm_probe', 'concordia-hub', 'Probe Kingdom', '[[0,0],[1,0],[1,1]]', 'u-founder', 55, 1700000000)`).run();
  return db;
}

function collect() {
  const verbs = new Map();
  registerKingdomsMacros((domain, name, fn) => verbs.set(`${domain}.${name}`, fn));
  return verbs;
}

test("my_realm answers the founded kingdom to its own ruler", async () => {
  const db = makeDb();
  const verbs = collect();
  const r = await verbs.get("kingdoms.my_realm")({ db, actor: { userId: "u-founder" } }, {});
  assert.equal(r.ok, true);
  assert.equal(r.realm?.id, "kdm_probe");
  assert.equal(r.realm?.name, "Probe Kingdom");
  assert.equal(r.realm?.founded, true);
  const nobody = await verbs.get("kingdoms.my_realm")({ db, actor: { userId: "u-nobody" } }, {});
  assert.equal(nobody.realm, null);
});

test("list unions founded kingdoms into the map list", async () => {
  const db = makeDb();
  const verbs = collect();
  const r = await verbs.get("kingdoms.list")({ db, actor: { userId: "u-founder" } }, { worldId: "concordia-hub" });
  assert.equal(r.ok, true);
  const ids = r.kingdoms.map((k) => k.id);
  assert.ok(ids.includes("kd_aaa"), "seeded realm present");
  assert.ok(ids.includes("kdm_probe"), "founded kingdom present");
  const founded = r.kingdoms.find((k) => k.id === "kdm_probe");
  assert.equal(founded.ruler_kind, "player");
  assert.equal(founded.ruler_id, "u-founder");
});

test("economy_build refuses a duplicate building kind", async () => {
  globalThis._concordSTATE = {};
  const verbs = collect();
  const ctx = { db: makeDb(), actor: { userId: "u-econ" } };
  const b1 = await verbs.get("kingdoms.economy_build")(ctx, { kind: "market" });
  assert.equal(b1.ok, true);
  const b2 = await verbs.get("kingdoms.economy_build")(ctx, { kind: "market" });
  assert.equal(b2.ok, false);
  assert.equal(b2.error, "already_built");
  const eco = await verbs.get("kingdoms.economy_get")(ctx, {});
  assert.equal(eco.result.economy.buildings.filter((b) => b.kind === "market").length, 1);
});
