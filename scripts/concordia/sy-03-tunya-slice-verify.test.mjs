import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { verifySlice, SLICE_IDS }
  from "../../server/lib/concordia-tunya-slice-verify.js";
const SRC = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/GameplayCore/GoldenSlice/GoldenSliceRuntime.cs";
describe("SY-03 Tunya Golden Slice re-verify", () => {
  it("all canonical ids declared in real GoldenSliceRuntime.cs", () => {
    const v = verifySlice({ sourceText: read(SRC),
      exists: (rel) => fs.existsSync(path.join(ROOT, rel)) });
    assert.deepEqual(v.failed, []);
    assert.equal(v.ok, true);
    assert.equal(v.runtimeProof, "proof-blocked-editor");
  });
  it("drift is caught by name, missing data honest", () => {
    const drifted = read(SRC).replace(SLICE_IDS.RecipeId,
      "recipe/tunya/sandrun_sanguire/copper_ingot");
    const v = verifySlice({ sourceText: drifted, exists: () => false });
    assert.equal(v.ok, false);
    assert.ok(v.failed.some((f) => f.check === "id-declared:RecipeId"));
    assert.ok(v.failed.some((f) => /missing-honest/.test(f.detail)));
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CoreTunyaSliceVerify, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.core\.tunyaSliceVerify': false/);
  });
});
