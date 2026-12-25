import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRequire } from "node:module";
const Database = createRequire(new URL("../../server/package.json", import.meta.url))("better-sqlite3");
import { createContainer, transfer, containerView, saveContainer, loadContainer }
  from "../../server/lib/concordia-containers.js";
describe("SY-G08 containers", () => {
  it("capacity must be supplied; no invented default", () => {
    assert.equal(createContainer({ id: "TEST-c1" }).reason, "capacity-required");
    assert.equal(createContainer({ capacity: 4 }).reason, "missing-container-id");
    const over = createContainer({ id: "TEST-c1", capacity: 1,
      rows: [{ item_id: "wood", quantity: 1 }, { item_id: "stone", quantity: 1 }] });
    assert.equal(over.reason, "rows-exceed-capacity");
  });
  it("transfer atomic: full destination changes nothing on either side", () => {
    const a = createContainer({ id: "TEST-a", capacity: 4,
      rows: [{ item_id: "wood", quantity: 5, quality: 50 }] }).container;
    const b = createContainer({ id: "TEST-b", capacity: 1,
      rows: [{ item_id: "stone", quantity: 1, quality: 50 }] }).container;
    const fail = transfer(a, b, { itemId: "wood", quantity: 2 });
    assert.equal(fail.reason, "container-full");
    assert.equal(a.rows[0].quantity, 5); assert.equal(b.rows.length, 1);
    assert.equal(transfer(a, b, { itemId: "wood", quantity: 99 }).reason, "invalid-quantity");
    assert.equal(a.rows[0].quantity, 5);
    const c = createContainer({ id: "TEST-c", capacity: 2,
      rows: [{ item_id: "wood", quantity: 1, quality: 50 }] }).container;
    const ok = transfer(a, c, { itemId: "wood", quantity: 3 });
    assert.deepEqual([ok.ok, ok.stacked], [true, true]);
    assert.equal(a.rows[0].quantity, 2); assert.equal(c.rows[0].quantity, 4);
    assert.equal(containerView(c).slotsFree, 1);
  });
  it("TEST db round-trip + honest not-found; SY-G02 labelled", () => {
    const db = new Database(":memory:"); // TEST db
    assert.equal(loadContainer(db, "TEST-none").reason, "container-not-found");
    const c = createContainer({ id: "TEST-db", capacity: 3,
      rows: [{ item_id: "herb", quantity: 2 }] }).container;
    saveContainer(db, c);
    const loaded = loadContainer(db, "TEST-db");
    assert.equal(loaded.ok, true);
    assert.equal(loaded.container.rows[0].quantity, 2);
    db.close();
    assert.match(read("server/lib/concordia-containers.js"), /SY-G02/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearContainers, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.containers': false/);
  });
});
