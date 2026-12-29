/**
 * Seed-pack trim — curated packs, reversible hiding, surface exclusion.
 *
 * Pins:
 *   1. shipped packs: unique ids, no empty pack, lineage references
 *      resolve inside the shipped set (no dangling parents/children);
 *   2. applySeedTrim hides seed-origin rows absent from the packs,
 *      leaves user-created and kept rows untouched, and restores a
 *      row when its id returns to the keep set;
 *   3. hidden rows are excluded by the shared read gate
 *      (privateDtuHiddenFrom), search-hit filter and global feed;
 *   4. migration up/down round-trips on a fixture DB.
 *
 * Run: node --test server/tests/seed-trim.test.js
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

import { applySeedTrim, isSeedOriginDtu, readSeedPackIds } from "../lib/seed-trim.js";
import { privateDtuHiddenFrom } from "../lib/dtu-read-access.js";
import { filterVisibleSearchHits, isSearchHiddenDtu } from "../lib/dtu-search-hits.js";
import { selectGlobalFeed } from "../lib/global-feed.js";
import { dtuExcludedFromUserList } from "../lib/dtu-list-source.js";
import os from "node:os";
import { up, down } from "../migrations/581_hide_trimmed_seed_dtus.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_DIR = path.join(__dirname, "..", "data", "seed");

function loadPacks() {
  const manifest = JSON.parse(fs.readFileSync(path.join(SEED_DIR, "manifest.json"), "utf-8"));
  const entries = [];
  for (const pack of manifest.packs) {
    const packEntries = JSON.parse(fs.readFileSync(path.join(SEED_DIR, pack.file), "utf-8"));
    assert.ok(packEntries.length > 0, `${pack.file} must not be an empty pack`);
    entries.push(...packEntries);
  }
  return { manifest, entries };
}

describe("seed packs — curated set", () => {
  it("ids are unique and manifest totals reconcile", () => {
    const { manifest, entries } = loadPacks();
    const ids = entries.map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length, "duplicate seed ids");
    assert.equal(entries.length, manifest.totalDtus);
    assert.deepEqual(new Set(ids), readSeedPackIds(SEED_DIR));
  });

  it("partial pack failure yields an empty keep set (fail-closed)", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "seed-trim-"));
    try {
      fs.cpSync(SEED_DIR, tmp, { recursive: true });
      const manifest = JSON.parse(fs.readFileSync(path.join(tmp, "manifest.json"), "utf-8"));
      fs.writeFileSync(path.join(tmp, manifest.packs[0].file), "[]");
      assert.equal(readSeedPackIds(tmp).size, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("manifest stripped of integrity fields yields an empty keep set", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "seed-trim-"));
    try {
      fs.cpSync(SEED_DIR, tmp, { recursive: true });
      const manifestPath = path.join(tmp, "manifest.json");
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
      delete manifest.totalDtus;
      for (const pack of manifest.packs) { delete pack.sha256; delete pack.count; }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      fs.writeFileSync(path.join(tmp, manifest.packs[0].file), "[]");
      assert.equal(readSeedPackIds(tmp).size, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("no dangling lineage inside the shipped set", () => {
    const { entries } = loadPacks();
    const ids = new Set(entries.map((d) => d.id));
    for (const d of entries) {
      for (const key of ["parents", "children", "supports", "contradicts"]) {
        for (const ref of d.lineage?.[key] || []) {
          assert.ok(ids.has(ref), `${d.id} lineage.${key} -> ${ref} is not shipped`);
        }
      }
      for (const ref of d.machine?.math?.framework_chain || []) {
        assert.ok(ids.has(ref), `${d.id} framework_chain -> ${ref} is not shipped`);
      }
    }
  });
});

describe("applySeedTrim", () => {
  const keep = new Set(["dtu_008_irreversible_constraint_cones"]);

  function fixture() {
    return new Map([
      ["dtu_008_irreversible_constraint_cones", {
        id: "dtu_008_irreversible_constraint_cones", source: "user", tier: "regular",
        scope: "global", visibility: "public", meta: { seedSource: "user" },
      }],
      ["dtu_001_primal_recursion", {
        id: "dtu_001_primal_recursion", source: "user", tier: "regular",
        scope: "global", visibility: "public", ownerId: "owner1",
        meta: { seedSource: "user" },
      }],
      ["dtu_user_created_1", {
        id: "dtu_user_created_1", source: "user", tier: "regular",
        scope: "global", visibility: "public", ownerId: "owner1", meta: {},
      }],
    ]);
  }

  it("hides seed-origin rows outside the keep set only", () => {
    const dtus = fixture();
    const result = applySeedTrim(dtus, keep);
    assert.deepEqual(result, { hidden: 1, restored: 0, changedIds: ["dtu_001_primal_recursion"] });
    const hidden = dtus.get("dtu_001_primal_recursion");
    assert.equal(hidden.meta.hidden, true);
    assert.equal(hidden.scope, "private");
    assert.equal(hidden.visibility, "private");
    assert.equal(dtus.get("dtu_008_irreversible_constraint_cones").meta.hidden, undefined);
    assert.equal(dtus.get("dtu_user_created_1").meta.hidden, undefined);
    // Idempotent: a second pass changes nothing.
    assert.deepEqual(applySeedTrim(dtus, keep), { hidden: 0, restored: 0, changedIds: [] });
  });

  it("empty keep set hides nothing", () => {
    const dtus = fixture();
    assert.deepEqual(applySeedTrim(dtus, new Set()), { hidden: 0, restored: 0, changedIds: [] });
    assert.equal(dtus.get("dtu_001_primal_recursion").meta.hidden, undefined);
  });

  it("restores a row when its id returns to the keep set", () => {
    const dtus = fixture();
    applySeedTrim(dtus, keep);
    const widened = new Set([...keep, "dtu_001_primal_recursion"]);
    assert.deepEqual(applySeedTrim(dtus, widened), { hidden: 0, restored: 1, changedIds: ["dtu_001_primal_recursion"] });
    const restored = dtus.get("dtu_001_primal_recursion");
    assert.equal(restored.meta.hidden, undefined);
    assert.equal(restored.scope, "global");
    assert.equal(restored.visibility, "public");
  });

  it("seed-origin criteria never match plain user rows", () => {
    assert.equal(isSeedOriginDtu({ id: "dtu_abc123", source: "user", meta: {} }), false);
    assert.equal(isSeedOriginDtu({ id: "dtu_001_x", source: "user", tier: "regular", meta: {} }), false);
    assert.equal(isSeedOriginDtu({ id: "dtu_001_x", source: "user", tier: "core", meta: {} }), true);
    assert.equal(isSeedOriginDtu({ id: "dtu_001_x", source: "user", tier: "regular", seedOrigin: true, meta: {} }), true);
    assert.equal(isSeedOriginDtu({ id: "anything", source: "user", meta: { seedSource: "user" } }), false);
  });
});

describe("hidden rows excluded from surfaces", () => {
  const hidden = {
    id: "dtu_001_primal_recursion", source: "user", tier: "regular",
    scope: "private", visibility: "private", ownerId: "owner1",
    meta: { hidden: true, seedTrimHidden: true },
  };
  const visible = {
    id: "dtu_008_irreversible_constraint_cones", source: "user", tier: "regular",
    scope: "global", visibility: "public", meta: {},
  };

  it("shared read gate hides it from anon, other users and the owner", () => {
    assert.equal(privateDtuHiddenFrom(hidden, null), true);
    assert.equal(privateDtuHiddenFrom(hidden, "someone-else"), true);
    assert.equal(privateDtuHiddenFrom(hidden, "owner1"), true);
    assert.equal(privateDtuHiddenFrom(visible, null), false);
  });

  it("search hits drop it even when the viewer set contains it", () => {
    assert.equal(isSearchHiddenDtu(hidden), true);
    const hits = filterVisibleSearchHits([hidden, visible], {
      visibleIds: new Set([hidden.id, visible.id]),
    });
    assert.deepEqual(hits.map((h) => h.id), [visible.id]);
  });

  it("user list exclusion drops it", () => {
    assert.equal(dtuExcludedFromUserList(hidden), true);
    assert.equal(dtuExcludedFromUserList(visible), false);
  });

  it("global feed drops it", () => {
    const feed = selectGlobalFeed([hidden, visible], {
      viewerId: null,
      isHidden: () => false,
      isPrivateFrom: privateDtuHiddenFrom,
    });
    assert.deepEqual(feed.map((d) => d.id), [visible.id]);
  });
});

describe("migration 581 up/down round-trip", () => {
  function fixtureDb() {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE dtus (
      id TEXT PRIMARY KEY, title TEXT, body_json TEXT, data TEXT,
      visibility TEXT, tier TEXT
    )`);
    const insert = db.prepare(
      "INSERT INTO dtus (id, title, body_json, data, visibility, tier) VALUES (?, ?, ?, ?, ?, ?)",
    );
    insert.run(
      "dtu_008_irreversible_constraint_cones", "kept",
      JSON.stringify({ id: "dtu_008_irreversible_constraint_cones", source: "user", tier: "core", scope: "global", meta: {} }),
      null, "public", "regular",
    );
    insert.run(
      "dtu_001_primal_recursion", "trimmed",
      JSON.stringify({ id: "dtu_001_primal_recursion", source: "user", tier: "core", scope: "global", visibility: "public", meta: {} }),
      null, "public", "regular",
    );
    db.exec(`CREATE TABLE dtu_store (
      id TEXT PRIMARY KEY, title TEXT, tier TEXT, scope TEXT,
      source TEXT, visibility TEXT, data TEXT
    )`);
    const insertStore = db.prepare(
      "INSERT INTO dtu_store (id, title, tier, scope, source, visibility, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    insertStore.run(
      "dtu_002_recursive_reality_hypothesis", "trimmed store row", "regular", "global", "user", "public",
      JSON.stringify({ id: "dtu_002_recursive_reality_hypothesis", source: "user", tier: "regular", scope: "global", visibility: "public", seedOrigin: true, meta: { seedSource: "user" } }),
    );
    insert.run(
      "dtu_user_created_1", "mine",
      JSON.stringify({ id: "dtu_user_created_1", source: "user", tier: "regular", scope: "global", meta: {} }),
      null, "public", "regular",
    );
    return db;
  }

  it("hides trimmed seed rows, leaves kept/user rows, down restores", () => {
    const db = fixtureDb();
    up(db);
    const rows = Object.fromEntries(
      db.prepare("SELECT id, body_json, visibility FROM dtus").all()
        .map((r) => [r.id, { body: JSON.parse(r.body_json), visibility: r.visibility }]),
    );
    assert.equal(rows["dtu_001_primal_recursion"].body.meta.hidden, true);
    assert.equal(rows["dtu_001_primal_recursion"].body.scope, "private");
    assert.equal(rows["dtu_001_primal_recursion"].visibility, "private");
    assert.equal(rows["dtu_008_irreversible_constraint_cones"].body.meta.hidden, undefined);
    assert.equal(rows["dtu_008_irreversible_constraint_cones"].visibility, "public");
    assert.equal(rows["dtu_user_created_1"].body.meta.hidden, undefined);
    assert.equal(rows["dtu_user_created_1"].visibility, "public");

    down(db);
    const after = Object.fromEntries(
      db.prepare("SELECT id, body_json, visibility FROM dtus").all()
        .map((r) => [r.id, { body: JSON.parse(r.body_json), visibility: r.visibility }]),
    );
    assert.equal(after["dtu_001_primal_recursion"].body.meta.hidden, undefined);
    assert.equal(after["dtu_001_primal_recursion"].body.scope, "global");
    assert.equal(after["dtu_001_primal_recursion"].body.visibility, "public");
    assert.equal(after["dtu_001_primal_recursion"].visibility, "public");
    db.close();
  });

  it("hides trimmed rows in the live store table and restores them", () => {
    const db = fixtureDb();
    up(db);
    let row = db.prepare("SELECT scope, visibility, data FROM dtu_store WHERE id = ?")
      .get("dtu_002_recursive_reality_hypothesis");
    assert.equal(row.scope, "private");
    assert.equal(row.visibility, "private");
    assert.equal(JSON.parse(row.data).meta.hidden, true);
    down(db);
    row = db.prepare("SELECT scope, visibility, data FROM dtu_store WHERE id = ?")
      .get("dtu_002_recursive_reality_hypothesis");
    assert.equal(row.scope, "global");
    assert.equal(row.visibility, "public");
    assert.equal(JSON.parse(row.data).meta.hidden, undefined);
    db.close();
  });
});
