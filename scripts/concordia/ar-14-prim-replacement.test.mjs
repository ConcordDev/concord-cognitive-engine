import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { primInventory, replacementPlan }
  from "../../server/lib/concordia-prim-replacement.js";
const S = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/";
describe("AR-14 replace continent prim Presents (S6)", () => {
  it("inventory from real continent C# text reconciles by type", () => {
    const files = ["ContinentStream.cs", "GeographyRuntime.cs"];
    const inv = primInventory(files.map((f) => ({ file: f,
      text: read(S + f) })));
    assert.ok(inv.counts.literalSites > 0);
    assert.equal(Object.values(inv.byType).reduce((a, b) => a + b, 0),
      inv.counts.literalSites);
    assert.ok(inv.sites.every((s) => s.line >= 1 && s.primitiveType));
    assert.ok(inv.dynamicSites >= 1, "hill prim dynamic site counted");
    assert.equal(inv.placement, "proof-blocked-editor");
  });
  it("plan via AR-12 resolver: blocked excluded, missing/unmapped named", () => {
    const inv = primInventory([{ file: "TEST.cs", text: [
      "var a = GameObject.CreatePrimitive(PrimitiveType.Cube);",
      "HubLook.Prim(h, PrimitiveType.Sphere, p, s, m, n);",
      "var b = GameObject.CreatePrimitive(PrimitiveType.Plane);",
    ].join("\n") }]);
    assert.deepEqual(inv.byType, { Cube: 1, Sphere: 1, Plane: 1 });
    const rows = [
      { path: "TEST/rock.prefab", family: "models/organic",
        license_class: "cc0", source: "TEST" },
      { path: "TEST/meshy.prefab", family: "models/meshy",
        license_class: "blocked_pending", source: "TEST" }];
    const out = replacementPlan(inv,
      { Cube: "TEST/rock.prefab", Sphere: "TEST/meshy.prefab",
        Plane: "TEST/absent.prefab" }, rows);
    assert.equal(out.plan.length, 1);
    assert.equal(out.plan[0].primitiveType, "Cube");
    assert.deepEqual(out.refused.map((r) => r.reason).sort(),
      ["blocked_pending", "missing"]);
    const unmapped = replacementPlan(inv, {}, rows);
    assert.equal(unmapped.unmapped.length, 3);
    assert.equal(unmapped.counts.plannedSites, 0);
    assert.match(out.sceneEdits, /plan only/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AssetsPrimReplacement, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.assets\.primReplacement': false/);
  });
});
