// Studio autosaves write one project to lib/studio-project-store.js instead of
// scheduling the ~28 MB whole-state save. These tests pin that: the save path,
// the fallback when the store is off or a write fails, and that a restart
// loads both old snapshots (no store) and newer stored copies correctly.

import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import registerStudioActions from "../domains/studio.js";
import { serializeLensState, hydrateLensState } from "../lib/lens-state-persistence.js";
import { createStudioProjectStore, compareProjectCopies, studioStoreEnabled } from "../lib/studio-project-store.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`studio.${name}`);
  if (!fn) throw new Error(`studio.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
}
const ctxA = { actor: { userId: "user_store_a" }, userId: "user_store_a" };
const daw = (title, notes = 0) => ({ id: "c", title, bpm: 120, tracks: [{ id: "t1", clips: [{ id: "k", midiNotes: Array.from({ length: notes }, (_, i) => ({ pitch: 60 + i })) }] }], audioBuffers: {} });

let dir;
let wholeSaves;
const snapshot = () => JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
function restart(persisted, store) {
  const next = {};
  hydrateLensState(next, persisted);
  if (store) {
    if (next.studioLens == null) next.studioLens = { projects: new Map() };
    store.overlay(next.studioLens);
  }
  globalThis._concordSTATE = next;
}

before(() => { registerStudioActions(register); });
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-store-"));
  globalThis._concordSTATE = {};
  wholeSaves = 0;
  globalThis._concordSaveStateDebounced = () => { wholeSaves++; };
});
afterEach(() => {
  delete globalThis._concordStudioProjectStore;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("studio project store", () => {
  it("orders copies by rev, then updatedAt", () => {
    assert.ok(compareProjectCopies({ rev: 3, updatedAt: "a" }, { rev: 2, updatedAt: "z" }) > 0);
    assert.ok(compareProjectCopies({ rev: 2, updatedAt: "2026-12-11T06:00:01Z" }, { rev: 2, updatedAt: "2026-12-11T06:00:00Z" }) > 0);
    assert.equal(compareProjectCopies({ rev: 2, updatedAt: "x" }, { rev: 2, updatedAt: "x" }), 0);
  });

  it("can be turned off with CONCORD_STUDIO_PROJECT_STORE=0", () => {
    assert.equal(studioStoreEnabled({}), true);
    assert.equal(studioStoreEnabled({ CONCORD_STUDIO_PROJECT_STORE: "0" }), false);
    const store = createStudioProjectStore({ dir, env: { CONCORD_STUDIO_PROJECT_STORE: "off" } });
    assert.equal(store.persist("u", { id: "p", rev: 1 }), false);
  });

  it("does not write from a read replica or a non-owner process", () => {
    const store = createStudioProjectStore({ dir, canWrite: () => false });
    assert.equal(store.persist("u", { id: "p", rev: 1 }), false);
  });

  it("writes the latest copy once a burst of saves settles", async () => {
    const store = createStudioProjectStore({ dir });
    const project = { id: "p1", rev: 1, updatedAt: "t1", name: "Song" };
    for (let i = 2; i <= 6; i++) { project.rev = i; store.persist("u1", project); }
    await store.flush();
    const entries = store.loadAllSync();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].project.rev, 6);
    assert.ok(store.stats.writes <= 2, `wrote ${store.stats.writes} times`);
    // Only the entry file is left behind: no temp files.
    const files = fs.readdirSync(path.join(dir, fs.readdirSync(dir)[0]));
    assert.deepEqual(files.filter((f) => f.endsWith(".tmp")), []);
  });

  it("skips damaged files instead of failing the boot", () => {
    const store = createStudioProjectStore({ dir });
    fs.mkdirSync(path.join(dir, "x"), { recursive: true });
    fs.writeFileSync(path.join(dir, "x", "bad.json"), "{not json");
    fs.writeFileSync(path.join(dir, "x", "other.json"), JSON.stringify({ v: 99 }));
    fs.writeFileSync(path.join(dir, "x", "half.json.123.tmp"), "{");
    assert.deepEqual(store.loadAllSync(), []);
    assert.deepEqual(createStudioProjectStore({ dir: path.join(dir, "missing") }).loadAllSync(), []);
  });

  it("falls back to the whole-state save when a write fails", async () => {
    const failing = { ...fs, promises: { ...fs.promises, writeFile: async () => { throw new Error("disk full"); } } };
    const store = createStudioProjectStore({ dir, fsImpl: failing });
    let fellBack = 0;
    store.persist("u", { id: "p", rev: 1 }, { onFail: () => { fellBack++; } });
    await store.flush();
    assert.equal(fellBack, 1);
    assert.equal(store.stats.failures, 1);
  });
});

describe("studio saves no longer schedule the whole-state save", () => {
  it("create, autosave and restore write one project, not the whole state", async () => {
    const store = createStudioProjectStore({ dir });
    globalThis._concordStudioProjectStore = store;
    const created = call("project-create", ctxA, { name: "Night drive", bpm: 90, daw: daw("Night drive") });
    assert.equal(created.ok, true);
    const id = created.result.project.id;
    for (let i = 1; i <= 5; i++) {
      const saved = call("project-save", ctxA, { id, daw: daw("Night drive", i), baseRev: i });
      assert.equal(saved.ok, true);
    }
    call("project-snapshot", ctxA, { id, label: "Mine" });
    const versions = call("project-versions", ctxA, { id }).result.versions;
    call("project-version-restore", ctxA, { id, versionId: versions[0].id });
    // Only the manual snapshot used the whole-state save.
    assert.equal(wholeSaves, 1);
    await store.flush();
    const [entry] = store.loadAllSync();
    assert.equal(entry.projectId, id);
    assert.equal(entry.project.rev, 7);
  });

  it("uses the whole-state save when the store is off", () => {
    globalThis._concordStudioProjectStore = createStudioProjectStore({ dir, env: { CONCORD_STUDIO_PROJECT_STORE: "0" } });
    const created = call("project-create", ctxA, { name: "Off", daw: daw("Off") });
    call("project-save", ctxA, { id: created.result.project.id, daw: daw("Off", 2) });
    assert.equal(wholeSaves, 2);
  });

  it("uses the whole-state save when no store is wired (old servers)", () => {
    const created = call("project-create", ctxA, { name: "Plain", daw: daw("Plain") });
    call("project-save", ctxA, { id: created.result.project.id, daw: daw("Plain", 1) });
    assert.equal(wholeSaves, 2);
  });
});

describe("restart keeps every save", () => {
  it("loads an old snapshot with no store exactly as before", () => {
    const created = call("project-create", ctxA, { name: "Old song", daw: daw("Old song", 3) });
    const before = snapshot();
    const store = createStudioProjectStore({ dir });
    restart(before, store);
    const after = snapshot();
    assert.deepEqual(after, before);
    const got = call("project-get", ctxA, { id: created.result.project.id });
    assert.equal(got.result.project.name, "Old song");
    assert.equal(got.result.project.daw.tracks[0].clips[0].midiNotes.length, 3);
  });

  it("brings back autosaves made after the last whole-state snapshot", async () => {
    const store = createStudioProjectStore({ dir });
    globalThis._concordStudioProjectStore = store;
    const id = call("project-create", ctxA, { name: "Late", daw: daw("Late") }).result.project.id;
    const stale = snapshot(); // the whole-state snapshot, taken before the autosaves
    for (let i = 1; i <= 4; i++) call("project-save", ctxA, { id, daw: daw("Late", i * 2) });
    call("project-save", ctxA, { id, name: "Late night" });
    await store.flush();
    restart(stale, store);
    const got = call("project-get", ctxA, { id }).result.project;
    assert.equal(got.rev, 5);
    assert.equal(got.name, "Late night");
    assert.equal(got.daw.tracks[0].clips[0].midiNotes.length, 8);
  });

  it("keeps the snapshot copy when it is newer than the stored one", async () => {
    const store = createStudioProjectStore({ dir });
    globalThis._concordStudioProjectStore = store;
    const id = call("project-create", ctxA, { name: "Moved on", daw: daw("Moved on") }).result.project.id;
    call("project-save", ctxA, { id, daw: daw("Moved on", 1) });
    await store.flush();
    // Store switched off (e.g. rolled back), then more work saved through the snapshot.
    delete globalThis._concordStudioProjectStore;
    call("project-save", ctxA, { id, daw: daw("Moved on", 9) });
    const fresh = snapshot();
    restart(fresh, store);
    assert.equal(call("project-get", ctxA, { id }).result.project.daw.tracks[0].clips[0].midiNotes.length, 9);
  });

  it("adds a project the snapshot never saw", async () => {
    const store = createStudioProjectStore({ dir });
    const empty = snapshot();
    globalThis._concordStudioProjectStore = store;
    const id = call("project-create", ctxA, { name: "Brand new", daw: daw("Brand new") }).result.project.id;
    await store.flush();
    restart(empty, store);
    assert.equal(call("project-get", ctxA, { id }).result.project.name, "Brand new");
    assert.equal(call("project-list", ctxA, {}).result.projects.length, 1);
  });

  it("does not bring a deleted project back, but keeps one saved after the delete record", async () => {
    const store = createStudioProjectStore({ dir });
    globalThis._concordStudioProjectStore = store;
    const gone = call("project-create", ctxA, { name: "Gone", daw: daw("Gone") }).result.project.id;
    const kept = call("project-create", ctxA, { name: "Kept", daw: daw("Kept") }).result.project.id;
    const stale = snapshot(); // both projects still in it
    call("project-delete", ctxA, { id: gone });
    await store.flush();
    // A tombstone only wins over a copy that is not newer than the deleted one.
    const tomb = store.loadAllSync().find((e) => e.projectId === gone);
    assert.equal(tomb.deleted, true);
    const newer = JSON.parse(JSON.stringify(stale));
    restart(stale, store);
    assert.equal(call("project-get", ctxA, { id: gone }).ok, false);
    assert.equal(call("project-get", ctxA, { id: kept }).ok, true);
    // If the snapshot holds a newer copy than the deleted one, it stays.
    globalThis._concordSTATE = {};
    hydrateLensState(globalThis._concordSTATE, newer);
    const p = globalThis._concordSTATE.studioLens.projects.get("user_store_a").get(gone);
    p.rev = 99;
    store.overlay(globalThis._concordSTATE.studioLens);
    assert.equal(call("project-get", ctxA, { id: gone }).ok, true);
  });
});
