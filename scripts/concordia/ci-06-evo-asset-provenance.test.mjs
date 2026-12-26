import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { provenanceRecord, provenanceRecords }
  from "../../server/lib/concordia-evo-asset-provenance.js";
describe("CI-06 evo-asset provenance", () => {
  it("craft + loot events create deterministic record-only records", () => {
    const craft = { kind: "craft", itemId: "sword-1",
      recipeId: "recipe-iron-sword", actorId: "TEST-user",
      meta: { license_class: "tradeable" } };
    const a = provenanceRecord(craft), b = provenanceRecord(craft);
    assert.equal(a.ok, true);
    assert.equal(a.record.recordId, b.record.recordId);
    assert.equal(a.record.tradeable, true);
    assert.equal(a.record.minted, false);
    assert.equal(a.record.moneyMoved, 0);
    const loot = provenanceRecord({ kind: "loot", itemId: "fang-1",
      speciesId: "wolf", meta: { source: "mixamo" } });
    assert.equal(loot.record.licenseClass, "in_game_only");
    assert.equal(loot.record.tradeable, false);
  });
  it("unknown kind / missing ids refused; licence never upgraded", () => {
    assert.equal(provenanceRecord({ kind: "gift", itemId: "x",
      sourceId: "y" }).ok, false);
    assert.equal(provenanceRecord({ kind: "craft" }).ok, false);
    const blocked = provenanceRecord({ kind: "loot", itemId: "x",
      deathId: "d1", meta: { license_class: "blocked_pending" } });
    assert.equal(blocked.record.tradeable, false);
    assert.match(blocked.record.tradeableReason, /not-upgraded/);
    const batch = provenanceRecords([
      { kind: "craft", itemId: "a", recipeId: "r",
        meta: { license_class: "tradeable" } },
      { kind: "craft", itemId: "a", recipeId: "r",
        meta: { license_class: "tradeable" } }]);
    assert.equal(batch.records.length, 1);
    assert.equal(batch.refused[0].reason, "duplicate-event-record");
    assert.equal(provenanceRecords([]).empty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyEvoAssetProvenance, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.evoAssetProvenance': false/);
  });
});
