import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { factionWarsVisible }
  from "../../server/lib/concordia-faction-wars-visible.js";
const graph = JSON.parse(read(
  "content/world/sere/diplomatic_graph.json"));
const factions = JSON.parse(read("content/world/sere/factions.json"));
const sereSpecs = JSON.parse(read(
  "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World/sere/settlements.json"));
describe("AD-A28 faction wars visible", () => {
  it("Sere: exactly the authored war edge is war; feud/parity/rivalry not promoted", () => {
    const out = factionWarsVisible({
      diplomaticEdges: graph.edges, factions,
      settlements: sereSpecs.settlements });
    const authoredWars = graph.edges
      .filter((e) => e.relationship === "war");
    assert.equal(out.counts.wars, authoredWars.length);
    assert.equal(out.counts.wars, 1);
    assert.deepEqual(out.markers[0].factions, ["dovrane", "keshar"]);
    assert.equal(out.state, "war");
    assert.ok(out.counts.hostileNotWar >= 3);
    assert.ok(out.hostileNotWar.some(
      (e) => e.relationship === "blood_feud"));
    assert.ok(out.hostileNotWar.some(
      (e) => e.relationship === "managed_parity"));
    assert.ok(out.counts.rivalriesNotWar > 0);
    for (const a of out.markers[0].anchors) {
      assert.ok(a.capital && Number.isFinite(a.capital.x),
        a.factionId);
      assert.match(a.coordsBasis, /real CP-01/);
    }
  });
  it("no records = honest peace; caller active war record counts, ended does not; coords null without specs", () => {
    const peace = factionWarsVisible({});
    assert.equal(peace.state, "peace");
    assert.equal(peace.honestEmpty, true);
    assert.deepEqual(peace.markers, []);
    const active = factionWarsVisible({ warRecords: [
      { attackerRealmId: "TEST_a", defenderRealmId: "TEST_b",
        status: "active", campaignId: "TEST_c1" },
      { attackerRealmId: "TEST_c", defenderRealmId: "TEST_d",
        status: "ended" }] });
    assert.equal(active.counts.wars, 1);
    assert.equal(active.markers[0].anchors[0].capital, null);
    assert.match(active.markers[0].anchors[0].coordsBasis,
      /not invented/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayFactionWarsVisible, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.factionWarsVisible': false/);
  });
});
