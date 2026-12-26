import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { industrialAnchors }
  from "../../server/lib/concordia-industrial-districts.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("CP-W05 industrial/riverside/landing/forge/Creative", () => {
  it("anchors reconcile: 16 industrial + 5 riverside + 3 pads", () => {
    const out = industrialAnchors(layout);
    assert.deepEqual(out.counts, { industrial: 16, riverside: 5,
      landingPads: 3, total: 24, notConfigured: out.counts.notConfigured });
    const forge = out.anchors.find((a) => a.role === "forge");
    assert.equal(forge.buildingId, "service-forge");
    assert.deepEqual(forge.integrationFlags, ["cf.gear.forgePanel"]);
    const bench = out.anchors.find((a) => a.role === "creative-bench");
    assert.equal(bench.buildingId, "station-workshop");
    assert.equal(bench.designClass, "non-physics Concordia design");
    assert.match(bench.note, /never an engineering verdict/);
    const warehouse = out.anchors.find((a) => a.buildingId === "service-warehouse");
    assert.equal(warehouse.status, "not-configured");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubIndustrialDistricts, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.industrialDistricts': false/);
  });
});
