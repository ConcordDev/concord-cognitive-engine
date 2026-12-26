import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { compileCreatures, buildSpawnTables }
  from "../../server/lib/concordia-creatures-compile.js";
import fs2 from "node:fs";
const rows = [], worldsWithFile = [];
for (const d of fs2.readdirSync(path.join(ROOT, "content/world"))) {
  const p = path.join(ROOT, "content/world", d, "creatures.json");
  if (fs2.existsSync(p)) {
    worldsWithFile.push(d);
    rows.push(...JSON.parse(fs2.readFileSync(p, "utf8")));
  }
}
describe("CP-05 creatures compile + spawn tables", () => {
  it("real 32 rows / 8 worlds compile deterministically", () => {
    const r = compileCreatures(rows);
    assert.equal(r.counts.rows, 32);
    assert.equal(r.counts.compiled, 32);
    assert.equal(r.counts.worlds, 8);
    assert.deepEqual(r.duplicates, ["gloom_stalker"]); // real cross-world dup, named
    assert.equal(r.counts.problems, 0);
    assert.equal(r.bosses.length, 0);
    assert.match(r.bossNote, /none invented/);
    assert.deepEqual(compileCreatures(rows).creatures, r.creatures);
    assert.ok(!worldsWithFile.includes("tunya"));
    console.log("CP-05 byWorld", JSON.stringify(r.byWorld));
  });
  it("spawn tables from real roster; sundering missing named", () => {
    const s = buildSpawnTables();
    assert.ok(s.universes.includes("sovereign_ruins"));
    assert.ok(s.universes.includes("tunya"));
    assert.ok(s.universes.includes("concordia_hub"));
    assert.deepEqual(s.missingUniverses, ["sundering"]);
    assert.ok(s.tables.sovereign_ruins.plains
      .some((x) => x.speciesId === "wraith_deer"));
    assert.ok(s.tables.tunya.plains
      .some((x) => x.speciesId === "kraal_buck"));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentCreaturesCompile, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.creaturesCompile': false/);
  });
});
