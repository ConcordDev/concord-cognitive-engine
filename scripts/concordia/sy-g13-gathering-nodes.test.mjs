import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createNodeRegistry, gatherStep, nodeState, LANDS, GATHER_RANGE }
  from "../../server/lib/concordia-gathering-nodes.js";
import fs2 from "node:fs";
const node = (over = {}) => ({ id: "TEST-node-1", world_id: "fantasy",
  node_type: "tree", resource_id: "wood", resource_name: "Wood",
  biome: "forest", x: 100, y: 10, z: 100, quantity_remaining: 5,
  max_quantity: 100, quality: "common", difficulty: 1, respawn_hours: 24,
  is_depleted: 0, respawn_at: null, ...over });
describe("SY-G13 gathering nodes (all lands)", () => {
  it("land ids are the real content/world dirs; coverage honest", () => {
    const dirs = fs2.readdirSync(path.join(ROOT, "content/world"),
      { withFileTypes: true }).filter((d) => d.isDirectory())
      .map((d) => d.name).filter((n) => n !== "_shared").sort();
    assert.deepEqual([...LANDS].sort(), dirs);
    const reg = createNodeRegistry([node(), node({ id: "TEST-2", world_id: "tunya" }),
      node({ id: "TEST-3", world_id: "TEST-nowhere" }),
      node({ id: "TEST-4", node_type: "TEST-type" }),
      node({ id: "TEST-5", x: null })]);
    assert.deepEqual(reg.landsCovered, ["fantasy", "tunya"]);
    assert.equal(reg.landsMissing.length, LANDS.length - 2);
    assert.deepEqual(reg.rejected.map((r) => r.reason),
      ["unknown-land", "unknown-node-type", "missing-position"]);
    assert.match(read("server/migrations/063_world_environment.js"),
      /world_resource_nodes/);
    assert.match(read("server/lib/world-gathering.js"), /GATHER_RANGE = 12/);
    assert.equal(GATHER_RANGE, 12);
  });
  it("tool/range/depletion enforced; respawn from row respawn_hours", () => {
    assert.equal(gatherStep(node(), { tool: "pickaxe", amount: 1, nowSec: 0 }).reason,
      "tool-incompatible");
    assert.equal(gatherStep(node(), { tool: "axe", amount: 1, nowSec: 0,
      playerPos: { x: 200, z: 100 } }).reason, "out-of-range");
    const r = gatherStep(node(), { tool: "axe", amount: 9, nowSec: 1000,
      playerPos: { x: 105, z: 100 } });
    assert.deepEqual([r.ok, r.taken, r.partial], [true, 5, true]);
    assert.equal(r.node.is_depleted, 1);
    assert.equal(r.node.respawn_at, 1000 + 24 * 3600);
    assert.equal(nodeState(r.node, 1000).state, "depleted");
    assert.equal(nodeState(r.node, r.node.respawn_at).state, "respawned");
    assert.equal(gatherStep(r.node, { tool: "axe", amount: 1, nowSec: 1000 }).reason,
      "depleted");
    assert.equal(gatherStep(node(), { tool: "axe", nowSec: 0 }).reason, "invalid-amount");
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearGatheringNodes, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.gatheringNodes': false/);
  });
});
