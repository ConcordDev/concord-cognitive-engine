import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { settlements, LAND, EXPECTED }
  from "../../server/lib/concordia-dawn-settlements.js";
const W = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World/superhero/settlements.json";
describe("CP-W18 The Permanent Dawn", () => {
  it("real CP-01 specs reconcile to 7; anchors/services real only", () => {
    assert.equal(LAND, "superhero"); assert.equal(EXPECTED, 7);
    const file = JSON.parse(read(W));
    const npcs = JSON.parse(read("content/world/superhero/npcs.json"));
    const out = settlements(file.settlements, npcs);
    assert.equal(file.count, 7);
    assert.equal(out.counts.settlements, 7);
    assert.equal(out.counts.countReconciles, true);
    assert.equal(out.ok, true);
    assert.equal(out.displayName, "The Permanent Dawn");
    for (const s of out.settlements) {
      assert.ok(s.capital && s.gate, s.countryId);
      for (const svc of s.services)
        assert.ok(["trade", "lore"].includes(svc), svc);
      for (const d of s.districts)
        assert.ok(d.anchorId && Number.isFinite(d.x), d.anchorId);
    }
    assert.ok(out.counts.authoredNpcsMatched > 0);
    assert.ok(out.counts.authoredNpcsMatched <= npcs.length);
    assert.match(out.editorDep, /AR-08.*proof-blocked-editor/);
    assert.match(out.claim, /not a placed scene/);
  });
  it("short spec list names the gap; none invented", () => {
    const file = JSON.parse(read(W));
    const out = settlements(file.settlements.slice(0, 2), []);
    assert.equal(out.counts.countReconciles, false);
    assert.match(out.missing[0], /expected 7.*carries 2/);
  });

  it("canon: Dawn = superhero land (kingdom snapshot), meta name named", async () => {
    const meta = JSON.parse(read("content/world/superhero/meta.json"));
    assert.equal(meta.world_id, "superhero");
    assert.equal(meta.world_name, "The Superhero City");
    const snap = read("server/lib/concordia-kingdom-snapshot.js");
    assert.match(snap, /superhero: \{[\s\S]*?title: "The Permanent Dawn"/);
    assert.match(snap, /worldId: "superhero", name: "The Permanent Dawn"/);
    const { DAWN_CANON } = await import(
      "../../server/lib/concordia-dawn-settlements.js");
    assert.equal(DAWN_CANON.folder, "superhero");
    assert.match(DAWN_CANON.corrects, /B12 SY-C29/);
    // No separate dawn folder exists; superhero is the canon home.
    assert.equal(fs.existsSync(path.join(ROOT, "content/world/dawn")), false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentDawnSettlements, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.dawnSettlements': false/);
  });
});
