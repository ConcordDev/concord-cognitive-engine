import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildLandSettlements, ruinsSettlements }
  from "../../server/lib/concordia-ruins-settlements.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const doc = JSON.parse(read(`${RES}/sovereign-ruins/settlements.json`));
const npcs = JSON.parse(read("content/world/sovereign-ruins/npcs.json"));
describe("CP-W12 Sovereign Ruins 6 settlements", () => {
  it("count 6 reconciles with CP-01 spec file; districts/services derive from anchors", () => {
    const out = ruinsSettlements(doc.settlements, npcs);
    assert.equal(out.ok, true, JSON.stringify(out.problems));
    assert.equal(out.counts.settlements, 6);
    assert.equal(out.counts.countReconciles, true);
    assert.equal(out.counts.districts, 12); // 6 trade_zone + 6 lore_anchor
    for (const s of out.settlements) {
      assert.deepEqual(s.services, ["lore", "trade"], s.countryId);
      assert.ok(s.capital && s.gate, s.countryId);
      assert.equal(s.claim, "settlement spec data; not a placed scene");
    }
    // authored NPCs matched by faction (13 rows, 1 without faction_id)
    assert.equal(out.counts.authoredNpcsMatched,
      npcs.filter((n) => n.faction_id).length);
    assert.equal(out.placement, "proof-blocked-runner");
  });
  it("short spec list is named missing, never padded; unknown anchor kind unmapped", () => {
    const short = ruinsSettlements(doc.settlements.slice(0, 5), []);
    assert.equal(short.ok, false); assert.match(short.missing[0], /expected 6/);
    const odd = buildLandSettlements([{ countryId: "TEST_x", name: "TEST",
      capital: { name: "T", x: 0, z: 0 }, gate: { id: "g" },
      npcAnchors: [{ id: "a", name: "A", x: 1, z: 1, kind: "TEST_kind" }] }],
      { expectedCount: 1 });
    assert.deepEqual(odd.settlements[0].services, []);
    assert.deepEqual(odd.settlements[0].unmappedAnchorKinds, ["TEST_kind"]);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentRuinsSettlements, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.ruinsSettlements': false/);
  });
});
