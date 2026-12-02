import test from "node:test";
import assert from "node:assert/strict";
import registerWorldmodelActions from "../domains/worldmodel.js";

function harness() {
  const handlers = new Map();
  registerWorldmodelActions((domain, action, fn) => handlers.set(action, fn));
  globalThis._concordSTATE = {
    worldModel: { snapshots: [{ id: "snap_shared", label: "Overview snapshot" }] },
    worldmodelLens: {
      entities: new Map(), relations: new Map(), types: new Map(),
      snapshots: new Map([
        ["u1", new Map([["snap_own", { id: "snap_own" }]])],
        ["u2", new Map([["snap_foreign", { id: "snap_foreign" }]])],
      ]),
      scenarios: new Map(), sims: new Map(), ingest: new Map(),
    },
  };
  return handlers.get("delete_snapshot");
}

test("the Entity Overview's call shape ({ snapshotId }) removes the shared-store snapshot", () => {
  const del = harness();
  const r = del({ userId: "u1" }, null, { snapshotId: "snap_shared" });
  assert.equal(r.ok, true);
  assert.equal(globalThis._concordSTATE.worldModel.snapshots.length, 0);
});

test("the WorldModel panel's call shape ({ id }) removes the caller's own bucket snapshot", () => {
  const del = harness();
  const r = del({ userId: "u1" }, null, { id: "snap_own" });
  assert.equal(r.ok, true);
  assert.equal(globalThis._concordSTATE.worldmodelLens.snapshots.get("u1").size, 0);
});

test("another user's bucket snapshot is not deletable", () => {
  const del = harness();
  const r = del({ userId: "u1" }, null, { id: "snap_foreign" });
  assert.equal(r.ok, false);
  assert.equal(globalThis._concordSTATE.worldmodelLens.snapshots.get("u2").size, 1);
});

test("unknown id and missing id refuse honestly", () => {
  const del = harness();
  assert.equal(del({ userId: "u1" }, null, { snapshotId: "snap_nope" }).error, "snapshot not found");
  assert.equal(del({ userId: "u1" }, null, {}).ok, false);
});
