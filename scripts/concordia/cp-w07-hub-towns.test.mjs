import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveTowns } from "../../server/lib/concordia-hub-towns.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("CP-W07 Hub towns (4)", () => {
  it("4 derived towns cover all 6 districts and 60 buildings exactly once", () => {
    const out = deriveTowns(layout);
    assert.deepEqual(out.counts,
      { towns: 4, districtsCovered: 6, buildingsCovered: 60 });
    assert.deepEqual(out.towns.map((t) => t.role).sort(),
      ["Commerce", "Creation", "Knowledge", "Social"]);
    for (const t of out.towns) {
      assert.match(t.derivation, /not a canon town name/);
      const roles = [...t.settlementRoles.present,
        ...t.settlementRoles.missing].sort();
      assert.equal(roles.length, 10); // SETTLEMENT_COMPOSITION roles
    }
    const industrial = out.towns.find((t) => t.coreDistrict.endsWith("industrial"));
    assert.ok(industrial.settlementRoles.present.includes("blacksmith")); // service-forge
    const market = out.towns.find((t) => t.coreDistrict.endsWith("market"));
    assert.ok(market.settlementRoles.present.includes("merchant"));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubTowns, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.towns': false/);
  });
});
