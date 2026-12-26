import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { crucibleSereBestiary }
  from "../../server/lib/concordia-bestiary-crucible-sere.js";
const crucible = JSON.parse(read(
  "content/world/lattice-crucible/creatures.json"));
const sereDoc = JSON.parse(read("content/world/sere/bestiary.json"));
describe("SY-C30 Crucible + Sere bestiary", () => {
  it("real rows reconcile per land; undiscovered redacted", () => {
    const out = crucibleSereBestiary({ crucibleRows: crucible,
      sereRegistry: sereDoc.creatures });
    const [cru, sere] = out.lands;
    assert.equal(cru.counts.total, crucible.length);
    assert.equal(sere.counts.total, sereDoc.creatures.length);
    assert.equal(out.counts.total,
      crucible.length + sereDoc.creatures.length);
    assert.equal(out.counts.discovered, 0);
    for (const land of out.lands) {
      assert.equal(land.honestEmpty, false, land.world);
      for (const e of land.entries) {
        assert.equal(e.discovered, false);
        assert.equal(e.name, null); assert.equal(e.description, null);
      }
    }
    assert.equal(fs.existsSync(path.join(ROOT,
      "content/world/sere/creatures.json")), false);
  });
  it("discovered entries keep authored fields verbatim; empty honest", () => {
    const ids = [...crucible.map((c) => c.id),
      ...sereDoc.creatures.map((c) => c.id)];
    const out = crucibleSereBestiary({ crucibleRows: crucible,
      sereRegistry: sereDoc.creatures, discoveredIds: ids });
    const cru = out.lands[0].entries.find(
      (e) => e.id === crucible[0].id);
    assert.equal(cru.name, crucible[0].name);
    assert.equal(cru.topology, crucible[0].topology_hint);
    const sere = out.lands[1].entries.find(
      (e) => e.id === sereDoc.creatures[0].id);
    assert.equal(sere.kind, sereDoc.creatures[0].kind);
    assert.deepEqual(sere.habitats, sereDoc.creatures[0].habitats);
    assert.equal(sere.powerTier, sereDoc.creatures[0].power_tier);
    assert.equal(sere.source, "bestiary.json-registry");
    const empty = crucibleSereBestiary({});
    for (const land of empty.lands) {
      assert.equal(land.honestEmpty, true, land.world);
      assert.ok(land.missingSources.length > 0, land.world);
    }
    assert.match(empty.lands[1].missingSources.join(" "),
      /creatures\.json \(absent/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayBestiaryCrucibleSere, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.bestiaryCrucibleSere': false/);
  });
});
