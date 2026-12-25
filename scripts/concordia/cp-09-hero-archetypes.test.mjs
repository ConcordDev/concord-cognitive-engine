import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildHeroArchetypes, classifyUndead }
  from "../../server/lib/concordia-hero-archetypes.js";
const manifest = JSON.parse(
  read("docs/concordia/mixamo-characters-manifest.json"));
describe("CP-09 hero archetypes + KayKit undead", () => {
  it("registry over real 108 manifest rows reconciles", () => {
    const r = buildHeroArchetypes(manifest.rows);
    assert.equal(r.counts.manifestRows, 108);
    assert.equal(r.counts.assigned + r.counts.unassigned, 108);
    assert.equal(r.counts.imported, 0); // guid null on all rows
    assert.ok(r.heroArchetypes.length >= 3);
    assert.ok(r.undead.every((u) => /zombie|skeleton/i.test(u.name)));
    assert.ok(r.undead.length >= 4);
    assert.ok(r.creatureNonUndead.some((n) => /demon/i.test(n)));
    assert.equal(r.kaykitUndead.present, false);
    console.log("CP-09 heroes", JSON.stringify(r.heroArchetypes),
      "undead", r.undead.map((u) => u.name).join(","),
      "nonUndeadCreature", r.creatureNonUndead.join(","));
  });
  it("classification strict; empty honest", () => {
    assert.equal(classifyUndead("Warzombie_F_Pedroso.fbx").undead, true);
    assert.equal(classifyUndead("Demon_T_Wiezzorek.fbx").undead, false);
    assert.equal(buildHeroArchetypes([]).counts.manifestRows, 0);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentHeroArchetypes, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.heroArchetypes': false/);
  });
});
