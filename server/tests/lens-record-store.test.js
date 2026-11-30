// CB-1507 item 6 (core) — record-by-record lens store persistence.
// The core ships with RECORD_BACKED_LENS_KEYS empty; this pin proves
// the machinery the batches will flip stores into: split/join
// round-trips, sync + restart survival, and the two-writer behaviour
// the whole programme targets — different records merge, the same
// record conflicts loudly and is never silently overwritten.
// The db stand-in is node:sqlite (same prepare/run/get/all surface
// the production better-sqlite3 handle exposes to this lib).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  RECORD_BACKED_LENS_KEYS,
  splitSerializedStore,
  joinSerializedStore,
  createLensRecordStore,
} from "../lib/lens-record-store.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (p) => fs.readFileSync(path.join(root, p), "utf8");

let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensrec-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const openStore = () => createLensRecordStore(new DatabaseSync(dbPath));

describe("split / join", () => {
  it("round-trips object stores, root Maps, root Sets and scalars", () => {
    const obj = { notesByUser: { __type: "Map", entries: [["u1", ["a"]]] }, count: 3 };
    assert.deepEqual(joinSerializedStore(splitSerializedStore(obj), "object"), obj);
    const rootMap = { __type: "Map", entries: [["k1", { v: 1 }], ["k2", { v: 2 }]] };
    assert.deepEqual(joinSerializedStore(splitSerializedStore(rootMap), "map"), rootMap);
    const rootSet = { __type: "Set", values: ["x", "y"] };
    assert.deepEqual(joinSerializedStore(splitSerializedStore(rootSet), "root"), rootSet);
    assert.equal(joinSerializedStore(splitSerializedStore(42), "root"), 42);
  });
  it("an empty root Map rejoins as a Map envelope, not a plain object", () => {
    const joined = joinSerializedStore(new Map(), "map");
    assert.equal(joined.__type, "Map");
    assert.deepEqual(joined.entries, []);
  });
});

describe("sync + restart survival", () => {
  it("a synced store hydrates identical after a restart, versions carried", () => {
    const store = { fieldA: { __type: "Map", entries: [["u1", { n: 1 }]] }, fieldB: [1, 2, 3] };
    const s1 = openStore();
    const res = s1.syncStore("demoLens", store);
    assert.deepEqual(res.conflicts, []);
    assert.ok(res.written >= 2);
    // Restart: a brand-new store instance over the same db file.
    const s2 = openStore();
    const loaded = s2.loadStore("demoLens");
    assert.ok(loaded, "the store is record-backed after its first sync");
    assert.deepEqual(joinSerializedStore(loaded.records, loaded.shape), store);
    // An unchanged re-sync writes nothing and bumps no versions.
    const res2 = s2.syncStore("demoLens", store, loaded);
    assert.equal(res2.written, 0);
    assert.deepEqual(res2.conflicts, []);
  });
  it("a store that was never synced loads as null (the snapshot still rules it)", () => {
    assert.equal(openStore().loadStore("neverLens"), null);
    assert.equal(createLensRecordStore(null), null, "no db, no record store");
  });
  it("deleting every record leaves an authoritative empty store, not a resurrection", () => {
    const s1 = openStore();
    const r1 = s1.syncStore("demoLens", { only: 1 });
    const r2 = s1.syncStore("demoLens", {}, r1.base);
    assert.equal(r2.deleted, 1);
    const loaded = s1.loadStore("demoLens");
    assert.ok(loaded, "$meta keeps the emptied store authoritative");
    assert.deepEqual(joinSerializedStore(loaded.records, loaded.shape), {});
  });
});

describe("two writers, one db — the programme target at record level", () => {
  it("edits to DIFFERENT records merge; edits to the SAME record conflict loudly", () => {
    const a = openStore();
    const b = openStore();
    const start = { recA: "a0", recB: "b0" };
    const ra = a.syncStore("demoLens", start);
    const loadedB = b.loadStore("demoLens");
    // B edits recB; A (concurrently) edits recA from its own base.
    const rb = b.syncStore("demoLens", { recA: "a0", recB: "b1" }, loadedB);
    assert.deepEqual(rb.conflicts, []);
    const ra2 = a.syncStore("demoLens", { recA: "a1", recB: "b0" }, ra.base);
    assert.deepEqual(ra2.conflicts, [], "A's untouched-by-B record still writes from A's base");
    const final = openStore().loadStore("demoLens");
    assert.deepEqual(joinSerializedStore(final.records, final.shape), { recA: "a1", recB: "b1" },
      "both writers' records survive — scenario 1 cured at record level");
    // Same record, same base: first writer wins, second is told.
    const base = openStore().loadStore("demoLens");
    const w1 = openStore().syncStore("demoLens", { recA: "first", recB: "b1" }, base);
    assert.deepEqual(w1.conflicts, []);
    const w2 = openStore().syncStore("demoLens", { recA: "second", recB: "b1" }, base);
    assert.equal(w2.conflicts.length, 1);
    assert.equal(w2.conflicts[0].recordId, "f:recA");
    const after = openStore().loadStore("demoLens");
    assert.equal(joinSerializedStore(after.records, after.shape).recA, "first",
      "the losing write never landed — no silent overwrite");
  });
});

describe("wiring (source pins)", () => {
  it("the core ships with no store flipped, and server.js carries the hooks", () => {
    assert.equal(RECORD_BACKED_LENS_KEYS.size, 0, "the core migrates no store — batches flip them");
    const src = readSrc("server.js");
    assert.ok(src.includes("createLensRecordStore(db)"), "the store is built over the server db");
    assert.ok(src.includes("_syncLensRecords();"), "the savers sync records after landing");
    assert.ok(src.includes("lens_record_conflict"), "conflicts log at error level");
    assert.ok(src.includes("joinSerializedStore(loaded.records, loaded.shape)"), "hydrate prefers records");
  });
});
