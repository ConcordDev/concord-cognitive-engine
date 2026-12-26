import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { assignBodies, assignBody }
  from "../../server/lib/concordia-npc-bodies.js";
const chars = JSON.parse(read("docs/concordia/mixamo-characters-manifest.json"));
describe("AN-02 Mixamo characters -> NPC bodies", () => {
  it("all 108 real characters accounted; licence + import state honest", () => {
    assert.equal(chars.count, 108);
    assert.equal(chars.rows.length, 108);
    const out = assignBodies(chars.rows);
    assert.equal(out.counts.total, 108);
    assert.equal(out.counts.assigned + out.counts.unassigned, 108);
    assert.equal(Object.values(out.byArchetype).reduce((a, b) => a + b, 0),
      out.counts.assigned);
    for (const a of out.assignments) {
      assert.equal(a.license_class, "in_game_only");
      if (a.archetype) assert.ok(a.rule, a.name);
    }
    // manifest guid null = not imported; count must match the file
    assert.equal(out.counts.imported,
      chars.rows.filter((r) => r.guid != null).length);
    assert.match(out.rawBytes, /never committed/);
    // named rule hits from the real set
    const guard = out.assignments.find((a) => a.name === "castle_guard_01.fbx");
    assert.equal(guard.archetype, "guard");
  });
  it("unmatched character is unassigned with reason, never forced", () => {
    const a = assignBody({ name: "Qqq_Zzz.fbx", license_class: "in_game_only", guid: null });
    assert.equal(a.archetype, null);
    assert.match(a.reason, /not force-matched/);
    assert.equal(a.imported, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimNpcBodies, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.anim\.npcBodies': false/);
  });
});
