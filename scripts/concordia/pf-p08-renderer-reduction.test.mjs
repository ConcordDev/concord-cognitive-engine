import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { analyzeSceneText, reductionPlan }
  from "../../server/lib/concordia-renderer-reduction.js";
import fs2 from "node:fs";
describe("PF-P08 renderer reduction", () => {
  it("math over synthetic TEST scene text: repeats become candidates", () => {
    const guid = "a".repeat(32), other = "b".repeat(32);
    const text = ["MeshRenderer:", `  m_Mesh: {fileID: 1, guid: ${guid}, type: 3}`,
      "MeshRenderer:", `  m_Mesh: {fileID: 1, guid: ${guid}, type: 3}`,
      "MeshRenderer:", `  m_Mesh: {fileID: 1, guid: ${guid}, type: 3}`,
      "SkinnedMeshRenderer:", `  m_Mesh: {fileID: 1, guid: ${other}, type: 3}`,
      "Light:"].join("\n"); // TEST text, labelled
    const a = analyzeSceneText(text);
    assert.equal(a.renderers, 4); assert.equal(a.lights, 1);
    assert.equal(a.instancingCandidates.length, 1);
    assert.equal(a.instancingCandidates[0].refs, 3);
    assert.equal(a.estimatedDrawCallsAfter, 2);
    assert.match(a.estimateNote, /estimate from scene text/);
    const plan = reductionPlan(a, 400); // PF-02 Q-Web2 renderer cap
    assert.equal(plan.overCap, false);
    assert.match(plan.proof, /proof-blocked-editor/);
  });
  it("runs over the real .unity scene files in tree; counts are theirs", () => {
    const dir = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets");
    const scenes = fs2.readdirSync(dir).filter((f) => f.endsWith(".unity"));
    assert.ok(scenes.length > 0, "expected .unity files in tree");
    let totalRenderers = 0;
    for (const s of scenes) {
      const a = analyzeSceneText(fs2.readFileSync(path.join(dir, s), "utf8"));
      totalRenderers += a.renderers;
      assert.ok(a.estimatedDrawCallsAfter <= a.estimatedDrawCallsBefore);
    }
    // whatever the real count is, it is reported from the files, and
    // the empty-scene case stays honest zero rather than invented
    assert.ok(Number.isInteger(totalRenderers) && totalRenderers >= 0);
    assert.equal(analyzeSceneText("").renderers, 0);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PerfRendererReduction, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.perf\.rendererReduction': false/);
  });
});
