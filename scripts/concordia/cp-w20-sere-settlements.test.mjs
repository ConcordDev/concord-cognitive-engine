import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { settlements, LAND, EXPECTED }
  from "../../server/lib/concordia-sere-settlements.js";
const W = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World/sere/settlements.json";
describe("CP-W20 Sere", () => {
  it("real CP-01 specs reconcile to 11; anchors/services real only", () => {
    assert.equal(LAND, "sere"); assert.equal(EXPECTED, 11);
    const file = JSON.parse(read(W));
    const npcs = JSON.parse(read("content/world/sere/npcs.json"));
    const out = settlements(file.settlements, npcs);
    assert.equal(file.count, 11);
    assert.equal(out.counts.settlements, 11);
    assert.equal(out.counts.countReconciles, true);
    assert.equal(out.ok, true);
    assert.equal(out.displayName, "Sere");
    for (const s of out.settlements) {
      assert.ok(s.capital && s.gate, s.countryId);
      for (const svc of s.services)
        assert.ok(["trade", "lore"].includes(svc), svc);
      for (const d of s.districts)
        assert.ok(d.anchorId && Number.isFinite(d.x), d.anchorId);
    }
    assert.ok(out.counts.authoredNpcsMatched > 0);
    assert.ok(out.counts.authoredNpcsMatched <= npcs.length);
    assert.match(out.editorDep, /AR-10.*proof-blocked-editor/);
    assert.match(out.claim, /not a placed scene/);
  });
  it("short spec list names the gap; none invented", () => {
    const file = JSON.parse(read(W));
    const out = settlements(file.settlements.slice(0, 2), []);
    assert.equal(out.counts.countReconciles, false);
    assert.match(out.missing[0], /expected 11.*carries 2/);
  });

  it("WF-12 gate: unattuned refused, attuned validates; meta name named", async () => {
    const meta = JSON.parse(read("content/world/sere/meta.json"));
    assert.equal(meta.world_id, "sere");
    assert.equal(meta.world_name, "Corrupt Earth");
    const { sereEntryCheck, SERE_CANON } = await import(
      "../../server/lib/concordia-sere-settlements.js");
    assert.equal(SERE_CANON.metaWorldName, "Corrupt Earth");
    const no = sereEntryCheck({});
    assert.equal(no.ok, false);
    assert.equal(no.reason, "sere-waystone-unattuned");
    assert.equal(no.attunementAssumed, false);
    const yes = sereEntryCheck({ waystoneAttuned: true });
    assert.equal(yes.ok, true); assert.equal(yes.destination, "sere");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentSereSettlements, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.sereSettlements': false/);
  });
});
