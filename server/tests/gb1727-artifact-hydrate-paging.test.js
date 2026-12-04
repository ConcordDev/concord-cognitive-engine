// GB-1727 item 5 — boot hydration of lens_artifact_store must PAGE the load.
//
// Before: rehydrateFromSQLite ran one unbounded .all() — 130k rows /
// 171 MB of row text materialized in a single array at boot (writer
// heap-OOM audit, 2026-12-03). After: keyset pages on the primary key.
//
// Run: node --test server/tests/gb1727-artifact-hydrate-paging.test.js
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { LensArtifactStore, LENS_ARTIFACT_HYDRATE_PAGE } from "../lib/lens-artifact-store.js";
import { up as createTable } from "../migrations/398_lens_artifact_store.js";

let Database;
before(async () => { Database = (await import("better-sqlite3")).default; });

function seededDb(n, corruptAt = -1) {
  const db = new Database(":memory:");
  createTable(db);
  const ins = db.prepare("INSERT INTO lens_artifact_store (id, domain, type, owner_id, title, data) VALUES (?, 'code', 'snippet', 'u1', ?, ?)");
  const tx = db.transaction(() => {
    for (let i = 0; i < n; i++) {
      const id = `art_${String(i).padStart(6, "0")}`;
      ins.run(id, `art ${i}`, i === corruptAt ? "{not json" : JSON.stringify({ id, domain: "code", type: "snippet", ownerId: "u1", title: `art ${i}` }));
    }
  });
  tx();
  return db;
}

// Wrap db.prepare so the test can see which statements hydration executes.
function spyingDb(n, corruptAt = -1) {
  const db = seededDb(n, corruptAt);
  const executed = [];
  const origPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    const origAll = stmt.all.bind(stmt);
    stmt.all = (...args) => { executed.push(sql); return origAll(...args); };
    return stmt;
  };
  return { db, executed };
}

describe("paged hydration", () => {
  it("loads every row across multiple pages, completely and in id order", () => {
    const n = LENS_ARTIFACT_HYDRATE_PAGE * 2 + 123; // 3 pages: 2000 + 2000 + 123
    const store = new LensArtifactStore(seededDb(n));
    const r = store.rehydrateFromSQLite();
    assert.equal(r.loaded, n);
    assert.equal(r.errors, 0);
    assert.equal(store.size, n);
    const keys = [...store.keys()];
    assert.equal(keys[0], "art_000000");
    assert.equal(keys[n - 1], `art_${String(n - 1).padStart(6, "0")}`);
    assert.deepEqual(keys, [...keys].sort(), "hydration populates in keyset (id) order");
    assert.equal(store.get("art_002500").title, "art 2500");
  });

  it("a corrupt row counts as an error and does not stop later pages", () => {
    const n = LENS_ARTIFACT_HYDRATE_PAGE + 50;
    const store = new LensArtifactStore(seededDb(n, LENS_ARTIFACT_HYDRATE_PAGE + 10));
    const r = store.rehydrateFromSQLite();
    assert.equal(r.errors, 1);
    assert.equal(r.loaded, n - 1);
    assert.equal(store.size, n - 1);
  });

  it("hydration executes the paged statement, never the unbounded one", () => {
    const { db, executed } = spyingDb(LENS_ARTIFACT_HYDRATE_PAGE + 1);
    const store = new LensArtifactStore(db);
    store.rehydrateFromSQLite();
    assert.ok(executed.length >= 2, `expected at least 2 page queries, saw ${executed.length}`);
    assert.ok(executed.every((sql) => /WHERE id > \? ORDER BY id LIMIT \?/.test(sql)), "every hydration query is the keyset page query");
    assert.ok(!executed.some((sql) => sql.trim() === "SELECT data FROM lens_artifact_store"), "the unbounded .all() statement must not run during hydration");
  });

  it("an empty table hydrates to an empty store", () => {
    const store = new LensArtifactStore(seededDb(0));
    const r = store.rehydrateFromSQLite();
    assert.deepEqual(r, { loaded: 0, errors: 0 });
    assert.equal(store.size, 0);
  });
});
