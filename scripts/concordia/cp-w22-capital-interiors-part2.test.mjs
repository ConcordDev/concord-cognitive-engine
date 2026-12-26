import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { capitalInteriorsPart2, sevenSpokesInn }
  from "../../server/lib/concordia-capital-interiors-part2.js";
import { capitalInteriorsPart1 }
  from "../../server/lib/concordia-capital-interiors.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const ruins = JSON.parse(read(`${RES}/sovereign-ruins/settlements.json`));
const fantasy = JSON.parse(read(`${RES}/fantasy/settlements.json`));
describe("CP-W22 interiors part 2 + Seven Spokes Inn", () => {
  it("part 2 = B11 queue (6 ruins capitals); 8+6=14 reconciles, layouts valid", () => {
    const p1 = capitalInteriorsPart1([ruins, fantasy]);
    const out = capitalInteriorsPart2([ruins, fantasy]);
    assert.deepEqual(out.counts, { capitals: 14, part1: 8, part2: 6,
      part2Queued: 6, valid: 6, reconciles: true });
    assert.deepEqual(out.interiors.map((i) => i.countryId).sort(),
      p1.part2Queue.map((q) => q.countryId).sort());
    const all = new Set([...p1.interiors, ...out.interiors]
      .map((i) => i.countryId));
    assert.equal(all.size, 14);
    for (const i of out.interiors) {
      assert.equal(i.land, "sovereign-ruins");
      assert.equal(i.validation.ok, true, i.countryId);
      assert.equal(i.layout.label,
        "generated-layout-data-not-placed-scene");
    }
    assert.equal(out.placement, "proof-blocked-editor");
    assert.deepEqual(capitalInteriorsPart2([ruins, fantasy]), out);
    assert.deepEqual(capitalInteriorsPart2([]).counts,
      { capitals: 0, part1: 0, part2: 0, part2Queued: 0,
        valid: 0, reconciles: true });
  });
  it("Seven Spokes Inn from real zone row + inn blueprint; absent row refused", () => {
    const zones = JSON.parse(read("content/world/concordia-hub/zones.json"));
    const row = zones.find((z) => z.name === "The Seven Spokes Inn");
    assert.ok(row); assert.equal(row.kind, "sanctuary");
    const inn = sevenSpokesInn(row);
    assert.equal(inn.ok, true); assert.equal(inn.sanctuary, true);
    assert.deepEqual(inn.at, { x: row.x, z: row.z, radius: row.radius });
    assert.ok(inn.programme.roomKinds.includes("tavern"));
    assert.equal(inn.validation.ok, true);
    assert.match(inn.programme.rule, /generated layout, not authored/);
    assert.equal(sevenSpokesInn(null).ok, false);
    assert.equal(sevenSpokesInn({ name: "TEST Inn" }).ok, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentCapitalInteriorsPart2, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.capitalInteriorsPart2': false/);
  });
});
