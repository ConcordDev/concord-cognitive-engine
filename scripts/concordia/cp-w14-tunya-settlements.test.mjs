import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { tunyaSettlements }
  from "../../server/lib/concordia-tunya-settlements.js";
const W = "apps/concordia-living-world/unity-client/Assets/Concordia/" +
  "Resources/Concordia/World/tunya/settlements.json";
describe("CP-W14 Tunya: 12", () => {
  it("real CP-01 specs reconcile to 12; districts/services from anchors", () => {
    const file = JSON.parse(read(W));
    const npcs = JSON.parse(read("content/world/tunya/npcs.json"));
    const out = tunyaSettlements(file.settlements, npcs);
    assert.equal(file.count, 12);
    assert.equal(out.counts.settlements, 12);
    assert.equal(out.counts.countReconciles, true);
    assert.equal(out.ok, true);
    assert.ok(out.counts.districts >= 12);
    for (const s of out.settlements) {
      assert.ok(s.capital && s.gate, s.countryId);
      for (const svc of s.services)
        assert.ok(["trade", "lore"].includes(svc));
    }
    assert.match(out.editorDep, /AR-02.*proof-blocked-editor/);
    assert.match(out.claim, /not a placed scene/);
  });
  it("short spec list names the gap; none invented", () => {
    const file = JSON.parse(read(W));
    const out = tunyaSettlements(file.settlements.slice(0, 2), []);
    assert.equal(out.counts.countReconciles, false);
    assert.match(out.missing[0], /expected 12.*carries 2/);
    assert.equal(out.settlements.length, 2);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentTunyaSettlements, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.tunyaSettlements': false/);
  });
});
