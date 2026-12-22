// DTU slop cleanup tests. ES modules, in-memory SQLite only.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  grantStarterInventoryToUser, executeStarterCraft, listStarterRecipesForPlayer,
} from "../lib/starter-content.js";
import { migrateStarterMaterials, materialCounts, materialNames, addInventoryItem } from "../lib/starter-inventory.js";
import { up as mig540 } from "../migrations/540_starter_materials_to_player_inventory.js";
import { tryComposeForUser } from "../lib/embodied/dream-engine.js";
import { postAutoProposal } from "../lib/governance/auto-proposal.js";
import { checkSystemDuplicate, contentFingerprint, hasEvidence, shouldBlockByQuality, evaluateAutogenCandidate } from "../lib/dtu-write-guard.js";
import { metaTickDecision, metaDtuIdFor, META_MIN_INTERVAL_MS } from "../lib/meta-lattice-policy.js";

function baseDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE dtus (id TEXT PRIMARY KEY, type TEXT, title TEXT, creator_id TEXT, owner_user_id TEXT,
      world_id TEXT, data TEXT, content TEXT, body_json TEXT, created_at INTEGER, updated_at TEXT);
    CREATE TABLE player_inventory (
      user_id TEXT NOT NULL, item_id TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 0,
      slot TEXT, metadata TEXT DEFAULT '{}', acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
      id TEXT, item_name TEXT, item_type TEXT, quality REAL,
      world_id TEXT NOT NULL DEFAULT 'concordia-hub',
      PRIMARY KEY (user_id, item_id));
    CREATE TABLE dreams (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, world_id TEXT, dream_dtu_id TEXT,
      fragment_count INTEGER NOT NULL DEFAULT 0, signature TEXT NOT NULL,
      composer TEXT NOT NULL DEFAULT 'deterministic', composed_at INTEGER NOT NULL DEFAULT (unixepoch()));
    CREATE TABLE world_visits (user_id TEXT, world_id TEXT, arrived_at INTEGER);
  `);
  return db;
}

function seedLegacyMaterials(db, userId, type, title, n) {
  const ins = db.prepare(`INSERT INTO dtus (id, type, title, creator_id, data, created_at) VALUES (?, 'material', ?, ?, ?, 1)`);
  for (let i = 0; i < n; i++) ins.run("mat_" + userId + "_" + type + "_" + i, title, userId, JSON.stringify({ type, quantity: 1 }));
}
const dtuCount = (db, where = "1=1") => db.prepare("SELECT COUNT(*) c FROM dtus WHERE " + where).get().c;
const inv = (db, u, item) => db.prepare("SELECT quantity FROM player_inventory WHERE user_id = ? AND item_id = ?").get(u, item)?.quantity ?? 0;

describe("starter supplies in player_inventory", () => {
  it("new starter grants write player_inventory and create no material DTUs", () => {
    const db = baseDb();
    const r = grantStarterInventoryToUser(db, "alice");
    assert.equal(r.ok, true);
    assert.equal(inv(db, "alice", "wood"), 50);
    assert.equal(inv(db, "alice", "iron_ore"), 5);
    assert.equal(dtuCount(db, "type = 'material'"), 0);
    grantStarterInventoryToUser(db, "alice");
    assert.equal(inv(db, "alice", "wood"), 50, "grant stays idempotent");
  });

  it("migration copies legacy material DTU counts once, is safe twice, deletes nothing", () => {
    const db = baseDb();
    seedLegacyMaterials(db, "bob", "wood", "Wood", 7);
    seedLegacyMaterials(db, "bob", "stone", "Stone", 3);
    seedLegacyMaterials(db, "carol", "fiber", "Fiber", 4);
    addInventoryItem(db, "bob", "wood", "Wood", 2);
    const before = dtuCount(db);
    mig540(db);
    assert.equal(inv(db, "bob", "wood"), 9);
    assert.equal(inv(db, "bob", "stone"), 3);
    assert.equal(inv(db, "carol", "fiber"), 4);
    mig540(db);
    migrateStarterMaterials(db);
    assert.equal(inv(db, "bob", "wood"), 9, "later runs do not double count");
    assert.equal(inv(db, "carol", "fiber"), 4);
    assert.equal(dtuCount(db), before, "no DTU deleted");
  });

  it("counts are right before and after migration", () => {
    const db = baseDb();
    seedLegacyMaterials(db, "bob", "wood", "Wood", 7);
    assert.equal(materialCounts(db, "bob").wood, 7);
    mig540(db);
    assert.equal(materialCounts(db, "bob").wood, 7);
  });

  it("starter crafting and recipe list use player_inventory and consume it", () => {
    const db = baseDb();
    grantStarterInventoryToUser(db, "alice");
    const sword = listStarterRecipesForPlayer(db, "alice").find((r) => r.id === "recipe_wooden_sword");
    assert.equal(sword.craftable, true);
    const r = executeStarterCraft(db, "alice", "recipe_wooden_sword");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(inv(db, "alice", "wood"), 45);
    assert.equal(inv(db, "alice", "fiber"), 18);
    assert.equal(dtuCount(db, "type = 'weapon'"), 1, "crafted weapon still saved");
  });

  it("legacy rows spent before migration are not re-added by a later migration", () => {
    const db = baseDb();
    seedLegacyMaterials(db, "bob", "wood", "Wood", 5);
    seedLegacyMaterials(db, "bob", "fiber", "Fiber", 2);
    const r = executeStarterCraft(db, "bob", "recipe_wooden_sword");
    assert.equal(r.ok, true, JSON.stringify(r));
    mig540(db);
    assert.equal(materialCounts(db, "bob").wood ?? 0, 0);
    assert.equal(materialCounts(db, "bob").fiber ?? 0, 0);
    assert.equal(dtuCount(db, "type = 'material'"), 7, "legacy rows kept");
  });

  it("crafted material output stacks in player_inventory", () => {
    const db = baseDb();
    addInventoryItem(db, "dee", "iron_ore", "Iron Ore", 2);
    addInventoryItem(db, "dee", "wood", "Wood", 1);
    const r = executeStarterCraft(db, "dee", "recipe_iron_ingot");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(inv(db, "dee", "iron_ingot"), 1);
    assert.equal(dtuCount(db, "type = 'material'"), 0);
  });
});


  it("migration copies starter mat_ rows only, and fish in player_inventory are not counted as materials", () => {
    const db = baseDb();
    seedLegacyMaterials(db, "u1", "wood", "Wood", 2);
    db.prepare(`INSERT INTO dtus (id, type, title, creator_id, data, created_at) VALUES (?, 'material', 'Fire bolt', 'runtime-capability-coverage', ?, 1)`)
      .run("spell:runtime-capability-coverage:8b645015", JSON.stringify({ type: "fire_bolt", quantity: 3 }));
    db.prepare(`INSERT INTO player_inventory (user_id, item_id, quantity, item_name, item_type) VALUES ('u1', 'raw_fish:ocean-tuna', 1, 'Ocean Tuna', 'raw_fish')`).run();
    db.prepare(`INSERT INTO player_inventory (user_id, item_id, quantity, item_name, item_type) VALUES ('u1', 'stone', 1, 'Stone', 'material')`).run();
    const r = migrateStarterMaterials(db);
    assert.equal(r.copied, 2);
    assert.equal(inv(db, "u1", "wood"), 2);
    assert.equal(inv(db, "runtime-capability-coverage", "fire_bolt"), 0);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM dtus WHERE id LIKE 'spell:%'").get().c, 1);
    const have = materialCounts(db, "u1");
    assert.equal(have.wood, 2);
    assert.equal(have.stone, 1);
    assert.equal(have["raw_fish:ocean-tuna"], undefined);
    assert.equal(materialNames(db, "u1").wood, "Wood");
  });

describe("dreams: repeated generic text is not saved again", () => {
  function visits(db, user, n, base) {
    const ins = db.prepare("INSERT INTO world_visits (user_id, world_id, arrived_at) VALUES (?, ?, ?)");
    for (let i = 0; i < n; i++) ins.run(user, "same-world", base - i);
  }
  it("a second dream with the same text reuses the first DTU but keeps its dreams row readable", async () => {
    const db = baseDb();
    const t0 = 1_800_000_000;
    visits(db, "u1", 6, t0);
    const a = await tryComposeForUser(db, "u1", { now: t0, composer: "deterministic" });
    assert.equal(a.ok, true, JSON.stringify(a));
    db.prepare("DELETE FROM world_visits").run();
    visits(db, "u1", 6, t0 + 7 * 3600);
    const b = await tryComposeForUser(db, "u1", { now: t0 + 7 * 3600, composer: "deterministic" });
    assert.equal(b.ok, true, JSON.stringify(b));
    assert.equal(dtuCount(db, "type = 'dream'"), 1, "same text saved once");
    assert.equal(b.dreamDtuId, a.dreamDtuId);
    const rows = db.prepare("SELECT d.id, dt.data FROM dreams d LEFT JOIN dtus dt ON dt.id = d.dream_dtu_id WHERE d.user_id = 'u1'").all();
    assert.equal(rows.length, 2);
    for (const row of rows) assert.ok(JSON.parse(row.data).human.length > 0, "dream text readable through the DTU join");
  });
});

describe("auto-proposals dedupe", () => {
  it("re-posting the same finding adds no second DTU and stores a title", () => {
    const db = baseDb();
    postAutoProposal({ db, kind: "reflex_warning", title: "Same finding", body: "b" });
    postAutoProposal({ db, kind: "reflex_warning", title: "Same finding", body: "b" });
    assert.equal(dtuCount(db, "type = 'auto_proposal'"), 1);
    assert.equal(db.prepare("SELECT title FROM dtus WHERE type = 'auto_proposal'").get().title, "Same finding");
  });
});

describe("duplicate guard and META policy", () => {
  it("finds a duplicate title in the persisted store even when memory no longer holds it", () => {
    const db = baseDb();
    db.exec("CREATE TABLE dtu_store (id TEXT PRIMARY KEY, title TEXT)");
    db.prepare("INSERT INTO dtu_store (id, title) VALUES ('old', 'META X')").run();
    const r = checkSystemDuplicate({ id: "new", title: "meta x", source: "autonomous" }, { memory: new Map(), db });
    assert.equal(r.block, true);
    const u = checkSystemDuplicate({ id: "new2", title: "META X", source: "user" }, { memory: new Map(), db });
    assert.equal(u.block, false, "user writes are never blocked");
  });
  it("evidence check", () => {
    assert.equal(hasEvidence({ lineage: { parents: [] } }), false);
    assert.equal(hasEvidence({ lineage: { parents: ["dtu_abc"] } }), true);
  });
  it("META loop: idle, daily throttle, unchanged", () => {
    const now = 10 * META_MIN_INTERVAL_MS;
    assert.equal(metaTickDecision({ now, idle: true }).run, false);
    assert.equal(metaTickDecision({ now, lastRunAt: now - 3600_000, signature: "a", lastSignature: "b" }).reason, "daily_throttle");
    assert.equal(metaTickDecision({ now, lastRunAt: now - 2 * META_MIN_INTERVAL_MS, signature: "a", lastSignature: "a" }).reason, "unchanged");
    assert.equal(metaTickDecision({ now, lastRunAt: now - 2 * META_MIN_INTERVAL_MS, signature: "a", lastSignature: "b" }).run, true);
    assert.equal(metaDtuIdFor("org 1"), metaDtuIdFor("org 1"));
  });
});

describe("cold archive dedupe, quality blocking, and autogen evidence gate", () => {
  it("rejects duplicate title and duplicate content_hash in dtu_store_archive when memory is empty", () => {
    const db = baseDb();
    db.exec("CREATE TABLE dtu_store (id TEXT PRIMARY KEY, title TEXT, content_hash TEXT)");
    db.exec("CREATE TABLE dtu_store_archive (id TEXT PRIMARY KEY, title TEXT, content_hash TEXT)");
    const dtu = { id: "new_arch", title: "Fresh Title", human: { summary: "Archived body text" }, source: "autonomous" };
    const fp = contentFingerprint(dtu);
    db.prepare("INSERT INTO dtu_store_archive (id, title, content_hash) VALUES ('cold_1', 'Old Archived Title', ?)").run(fp);

    const byContent = checkSystemDuplicate(dtu, { memory: new Map(), db });
    assert.equal(byContent.block, true);
    assert.equal(byContent.reason, "duplicate_content_archived");
    assert.equal(byContent.duplicateOf, "cold_1");

    const byTitle = checkSystemDuplicate({ id: "new_arch2", title: "  old archived title ", source: "system.autogen" }, { memory: new Map(), db });
    assert.equal(byTitle.block, true);
    assert.equal(byTitle.reason, "duplicate_title_archived");
    assert.equal(byTitle.duplicateOf, "cold_1");

    const userWrite = checkSystemDuplicate({ ...dtu, source: "user" }, { memory: new Map(), db });
    assert.equal(userWrite.block, false, "user writes are never blocked");
  });

  it("quality gate blocks generic low_quality and duplicate system saves, never user saves", () => {
    const sysDtu = { id: "sys_1", source: "system.autogen", title: "Tiny" };
    const usrDtu = { id: "usr_1", source: "user", title: "Tiny" };

    const low = shouldBlockByQuality(sysDtu, { quality: { gate: "low_quality", score: 0.25, duplicateOf: null } });
    assert.equal(low.block, true);
    assert.equal(low.reason, "quality_low_quality");

    const dup = shouldBlockByQuality(sysDtu, { quality: { gate: "review", score: 0.6, duplicateOf: "dtu_prev" } });
    assert.equal(dup.block, true);
    assert.equal(dup.reason, "quality_duplicate");

    const pass = shouldBlockByQuality(sysDtu, { quality: { gate: "pass", score: 0.9, duplicateOf: null } });
    assert.equal(pass.block, false);

    const userLow = shouldBlockByQuality(usrDtu, { quality: { gate: "low_quality", score: 0.1, duplicateOf: "dtu_prev" } });
    assert.equal(userLow.block, false);
  });

  it("autogen admission requires a real gap signal, novelty, and evidence (including lens/engine output)", () => {
    const noGap = evaluateAutogenCandidate({ trace: { stages: { targetSelection: { score: 0 }, novelty: { novel: true } } } }, { lineage: { parents: ["p1"] } });
    assert.equal(noGap.ok, false);
    assert.equal(noGap.error, "no_gap_signal");

    const notNovel = evaluateAutogenCandidate({ trace: { stages: { targetSelection: { score: 0.7 }, novelty: { novel: false } } } }, { lineage: { parents: ["p1"] } });
    assert.equal(notNovel.ok, false);
    assert.equal(notNovel.error, "not_novel");

    const noEvidence = evaluateAutogenCandidate({ trace: { stages: { targetSelection: { score: 0.7 }, novelty: { novel: true } } } }, { title: "Unsourced" });
    assert.equal(noEvidence.ok, false);
    assert.equal(noEvidence.error, "no_evidence");

    const lensBacked = evaluateAutogenCandidate(
      { trace: { stages: { targetSelection: { score: 0.8 }, novelty: { novel: true } } } },
      { title: "Backed by lens", meta: { lensResult: { domain: "physics", ok: true } } },
    );
    assert.equal(lensBacked.ok, true);

    const fromLineage = evaluateAutogenCandidate(
      { trace: { stages: { targetSelection: { score: 0.8 }, novelty: { novel: true } } } },
      { title: "From sources", lineage: ["dtu_a", "dtu_b"] },
    );
    assert.equal(fromLineage.ok, true);
  });
});
