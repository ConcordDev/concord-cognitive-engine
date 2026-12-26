import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { capitalInteriorsPart1 }
  from "../../server/lib/concordia-capital-interiors.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const ruins = JSON.parse(read(`${RES}/sovereign-ruins/settlements.json`));
const fantasy = JSON.parse(read(`${RES}/fantasy/settlements.json`));
describe("CP-W21 interiors capitals part 1 (S8)", () => {
  it("first 8 of 14 real capitals get valid layout data; 6 named in part-2 queue", () => {
    const out = capitalInteriorsPart1([ruins, fantasy]);
    assert.deepEqual(out.counts,
      { capitals: 14, part1: 8, part2Queued: 6, valid: 8 });
    assert.equal(out.part2Queue.length, 6);
    const ids = new Set([...out.interiors, ...out.part2Queue]
      .map((i) => i.countryId));
    assert.equal(ids.size, 14); // none dropped or duplicated
    for (const i of out.interiors) {
      assert.ok(i.capitalName, i.countryId);
      assert.deepEqual(i.programme.districtRooms,
        ["library", "market_stall"], i.countryId);
      assert.equal(i.layout.label,
        "generated-layout-data-not-placed-scene");
      assert.ok(i.layout.rooms.length >= 4);
    }
    assert.equal(out.placement, "proof-blocked-editor");
    assert.deepEqual(capitalInteriorsPart1([ruins, fantasy]), out);
  });
  it("empty input is honest empty, no capitals invented", () => {
    const out = capitalInteriorsPart1([]);
    assert.deepEqual(out.counts,
      { capitals: 0, part1: 0, part2Queued: 0, valid: 0 });
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentCapitalInteriors, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.capitalInteriors': false/);
  });
});
