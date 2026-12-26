import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { assignRoomProps } from "../../server/lib/concordia-room-props.js";
import { generateInterior } from "../../server/lib/concordia-interior-grammar.js";
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
const hubkit = manifest.rows.filter((r) => r.family === "hubkit");
describe("CP-INT-02 room props dressing", () => {
  it("real HubKit rows: assignments licence-preserved, counts reconcile, deterministic", () => {
    const layout = generateInterior({ seed: 7,
      roomKinds: ["bedroom", "tavern", "library", "forge"] }).layout;
    const out = assignRoomProps(layout, hubkit);
    assert.equal(out.counts.manifestRows, 796);
    assert.equal(out.counts.reconciles, true);
    assert.ok(out.counts.assigned > 0);
    for (const a of out.assignments) {
      assert.notEqual(a.license_class, "blocked_pending");
      assert.ok(["furniture", "props"].includes(a.family));
    }
    assert.deepEqual(assignRoomProps(layout, hubkit), out);
    for (const g of out.gaps) assert.match(g.reason, /no non-blocked/);
  });
  it("blocked_pending TEST row excluded even when it is the only match", () => {
    const layout = { rooms: [{ roomId: "room-0", kind: "bedroom",
      furniture: ["bed"] }] };
    const out = assignRoomProps(layout, [
      { path: "HubKit/wooden_bed.glb", license_class: "blocked_pending",
        source: "TEST" }]);
    assert.equal(out.counts.blockedExcluded, 1);
    assert.equal(out.counts.assigned, 0); assert.equal(out.counts.gaps, 1);
    const ok = assignRoomProps(layout, [
      { path: "HubKit/wooden_bed.glb", license_class: "in_game_only",
        source: "TEST" }]);
    assert.equal(ok.assignments[0].license_class, "in_game_only");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentRoomProps, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.roomProps': false/);
  });
});
