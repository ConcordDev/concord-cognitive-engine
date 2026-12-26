import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { sunderingSettlements, SUNDERING_LAND_FOLDER }
  from "../../server/lib/concordia-sundering-settlements.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const doc = JSON.parse(read(`${RES}/fantasy/settlements.json`));
const npcs = JSON.parse(read("content/world/fantasy/npcs.json"));
const creatures = JSON.parse(read("content/world/fantasy/creatures.json"));
describe("CP-W13 The Sundering 8 settlements", () => {
  it("count 8 reconciles; canon folder is fantasy; services from anchors", () => {
    assert.equal(SUNDERING_LAND_FOLDER, "fantasy");
    const out = sunderingSettlements(doc.settlements, npcs, creatures);
    assert.equal(out.ok, true, JSON.stringify(out.problems));
    assert.equal(out.counts.settlements, 8);
    assert.equal(out.counts.districts, 16);
    assert.equal(out.counts.authoredNpcsMatched,
      npcs.filter((n) => n.faction_id).length);
    for (const s of out.settlements)
      assert.deepEqual(s.services, ["lore", "trade"], s.countryId);
  });
  it("fauna scoped honestly: 5 authored fantasy rows, sundering-keyed sources named absent", () => {
    const out = sunderingSettlements(doc.settlements, npcs, creatures);
    assert.equal(out.fauna.authoredCount, creatures.length);
    assert.equal(out.fauna.authoredCount, 5);
    assert.deepEqual(out.fauna.sunderingKeyedSources, []);
    assert.equal(out.fauna.missingSources.length, 3);
    assert.ok(out.fauna.authoredFantasyCreatures
      .every((c) => c.worldId === "fantasy"));
    const empty = sunderingSettlements([], [], []);
    assert.equal(empty.ok, false); assert.match(empty.missing[0], /expected 8/);
    assert.equal(empty.fauna.authoredCount, 0);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentSunderingSettlements, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.sunderingSettlements': false/);
  });
});
