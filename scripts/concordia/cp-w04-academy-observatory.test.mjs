import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { districtServices, serviceStatus }
  from "../../server/lib/concordia-academy-observatory.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("CP-W04 academy + observatory districts", () => {
  it("registry reconciles to real buildings; not-configured stays honest", () => {
    const out = districtServices(layout);
    const [academy, observatory] = out.districts;
    assert.equal(academy.concept, "Knowledge");
    assert.equal(observatory.concept, "Systems");
    assert.equal(academy.counts.total, 13);
    assert.equal(observatory.counts.total, 11);
    for (const d of out.districts)
      assert.equal(d.counts.lensPortal + d.counts.stationLens
        + d.counts.notConfigured, d.counts.total);
    const well = observatory.services.find((s) => s.buildingId === "service-well");
    assert.equal(well.status, "not-configured");
    assert.match(well.note, /honest not-configured/);
    assert.match(out.editorProof, /proof-blocked-editor/);
  });
  it("status derivation never upgrades a backing-less building", () => {
    assert.equal(serviceStatus({ source: "service", lens: null }).status,
      "not-configured");
    assert.equal(serviceStatus({ source: "lens_portal", lens: "research" }).status,
      "lens-portal");
    assert.equal(serviceStatus({ source: "station", lens: "physics" }).status,
      "station-lens");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubAcademyObservatory, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.academyObservatory': false/);
  });
});
