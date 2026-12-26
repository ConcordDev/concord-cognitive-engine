// WF-01 pin: WorldNames.cs canonical names agree with Canon.cs GateDefs,
// folders exist in Canon/, country counts reconcile with countries.json
// (70 total), and WORLD_SCALE.md lists all ten lands. C# compile/EditMode
// green is proof-blocked-runner; this pin is the headless cross-check.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("WF-01 world scale + canonical names", () => {
  const names = read(path.join(U, "Scripts/WorldNames.cs"));
  const canon = read(path.join(U, "Scripts/Canon.cs"));
  const lands = [...names.matchAll(/Id = WorldId\.(\w+), Canonical = "([^"]+)", Folder = "([^"]+)"/g)]
    .map((m) => ({ id: m[1], canonical: m[2], folder: m[3] }));
  it("ten lands, gate names match Canon.cs exactly", () => {
    assert.equal(lands.length, 10);
    const gates = [...canon.matchAll(/world = WorldId\.(\w+), shortName = "[^"]+", name = "([^"]+)"/g)];
    assert.equal(gates.length, 8);
    for (const [, id, name] of gates)
      assert.equal(lands.find((l) => l.id === id)?.canonical, name, id);
    assert.equal(lands.find((l) => l.id === "Hub").canonical, "The Unburned Court");
    assert.equal(lands.find((l) => l.id === "Sere").canonical, "Sere");
  });
  it("folders exist; country counts reconcile to 70 from real data", () => {
    let total = 0;
    for (const land of lands) {
      const dir = path.join(U, "Resources/Concordia/Canon", land.folder);
      assert.ok(fs.existsSync(dir), land.folder);
      const cj = path.join(dir, "countries.json");
      const declared = Number(names.match(new RegExp(`Id = WorldId\\.${land.id},[\\s\\S]*?Countries = (\\d+)`))[1]);
      if (fs.existsSync(cj)) {
        const real = JSON.parse(read(cj)).countries.length;
        assert.equal(declared, real, land.id); total += real;
      } else assert.equal(declared, 0, land.id);
    }
    assert.equal(total, 70);
  });
  it("doc lists 10 lands x footprint, scale rule, UNVERIFIED extents, Q13", () => {
    const doc = read(path.join(ROOT, "apps/concordia-living-world/bible/WORLD_SCALE.md"));
    for (const land of lands) assert.ok(doc.includes(land.canonical), land.canonical);
    assert.match(doc, /s = playable_side \/ canon_extent/);
    assert.match(doc, /UNVERIFIED/); assert.match(doc, /Q13/);
    assert.match(names, /float\.NaN/); // unmeasured extent refused, not 1
  });
});
