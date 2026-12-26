import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { settlements, LAND, EXPECTED }
  from "../../server/lib/concordia-crucible-settlements.js";
const W = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World/lattice-crucible/settlements.json";
describe("CP-W19 The Crucible", () => {
  it("real CP-01 specs reconcile to 6; anchors/services real only", () => {
    assert.equal(LAND, "lattice-crucible"); assert.equal(EXPECTED, 6);
    const file = JSON.parse(read(W));
    const npcs = JSON.parse(read("content/world/lattice-crucible/npcs.json"));
    const out = settlements(file.settlements, npcs);
    assert.equal(file.count, 6);
    assert.equal(out.counts.settlements, 6);
    assert.equal(out.counts.countReconciles, true);
    assert.equal(out.ok, true);
    assert.equal(out.displayName, "The Crucible");
    for (const s of out.settlements) {
      assert.ok(s.capital && s.gate, s.countryId);
      for (const svc of s.services)
        assert.ok(["trade", "lore"].includes(svc), svc);
      for (const d of s.districts)
        assert.ok(d.anchorId && Number.isFinite(d.x), d.anchorId);
    }
    assert.ok(out.counts.authoredNpcsMatched > 0);
    assert.ok(out.counts.authoredNpcsMatched <= npcs.length);
    assert.match(out.editorDep, /AR-09.*proof-blocked-editor/);
    assert.match(out.claim, /not a placed scene/);
  });
  it("short spec list names the gap; none invented", () => {
    const file = JSON.parse(read(W));
    const out = settlements(file.settlements.slice(0, 2), []);
    assert.equal(out.counts.countReconciles, false);
    assert.match(out.missing[0], /expected 6.*carries 2/);
  });

  it("canon folder/meta agree: lattice-crucible = The Crucible", () => {
    const meta = JSON.parse(read(
      "content/world/lattice-crucible/meta.json"));
    assert.equal(meta.world_id, "lattice-crucible");
    assert.equal(meta.world_name, "The Crucible");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentCrucibleSettlements, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.crucibleSettlements': false/);
  });
});
