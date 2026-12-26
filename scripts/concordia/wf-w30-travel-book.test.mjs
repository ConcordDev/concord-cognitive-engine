import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createTravelBookStore } from "../../server/lib/concordia-travel-book.js";
describe("WF-W30 discovered gates + TravelBook", () => {
  it("book lists discovered only; undiscovered names never appear", () => {
    const s = createTravelBookStore();
    assert.match(s.kind, /TEST/);
    assert.deepEqual(s.book("u1").entries, []); // nothing assumed discovered
    assert.equal(s.discover({ userId: "u1", worldId: "concordia-hub", nowMs: 10 }).ok, true);
    assert.equal(s.discover({ userId: "u1", worldId: "tunya", nowMs: 20 }).ok, true);
    const book = s.book("u1");
    assert.deepEqual(book.entries.map((e) => e.worldId),
      ["concordia-hub", "tunya"]);
    const text = JSON.stringify(book.entries);
    for (const hidden of ["sere", "crime", "cyber", "fantasy"])
      assert.ok(!text.includes(hidden), `${hidden} leaked into book`);
    assert.equal(s.isDiscovered("u1", "sere"), false);
    assert.equal(s.book("someone-else").discoveredCount, 0);
  });
  it("re-discovery is idempotent; unknown world refused", () => {
    const s = createTravelBookStore();
    s.discover({ userId: "u", worldId: "crime", nowMs: 5 });
    const again = s.discover({ userId: "u", worldId: "crime", nowMs: 99 });
    assert.equal(again.alreadyDiscovered, true);
    assert.equal(again.record.discoveredAtMs, 5);
    assert.equal(s.discover({ userId: "u", worldId: "atlantis" }).reason,
      "unknown-world");
    // legacy alias records as the hub
    assert.equal(s.discover({ userId: "u", worldId: "concordia" })
      .record.worldId, "concordia-hub");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubTravelBook, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.travelBook': false/);
  });
});
