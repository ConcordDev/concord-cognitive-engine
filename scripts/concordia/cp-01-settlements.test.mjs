// CP-01 pin: compiler reads the real Canon countries.json files, compiles
// exactly 70 specs (capital, gate, grammar, NPC anchors, neighbour roads
// only from disputed_border), output deterministic and byte-identical to
// the committed settlements.json files.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileAll, render, LAND_FOLDERS } from "./compile-settlements.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RES = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia");
describe("CP-01 settlement compiler (70 countries)", () => {
  const { lands, total } = compileAll(path.join(RES, "Canon"));
  it("70 specs across 9 lands, counts match source files", () => {
    assert.equal(total, 70); assert.equal(lands.size, 9);
    for (const folder of LAND_FOLDERS) {
      const src = JSON.parse(fs.readFileSync(path.join(RES, "Canon", folder, "countries.json"), "utf8"));
      assert.equal(lands.get(folder).count, src.countries.length, folder);
    }
  });
  it("every spec has capital, gate, grammar, anchors; roads trace to disputed_border", () => {
    for (const [folder, compiled] of lands) {
      const src = new Map(JSON.parse(fs.readFileSync(
        path.join(RES, "Canon", folder, "countries.json"), "utf8")).countries.map((c) => [c.country_id, c]));
      for (const s of compiled.settlements) {
        assert.ok(s.capital && typeof s.capital.x === "number", s.countryId);
        assert.ok(s.gate, s.countryId);
        if (s.gate.source === "gate_anchor") assert.ok(s.gate.id.endsWith("_gate"), s.countryId);
        else assert.equal(s.gate.name, s.capital.name, s.countryId); // capital_anchor entry
        assert.ok(s.grammar, s.countryId);
        assert.ok(s.npcAnchors.length >= 1, s.countryId);
        const declared = src.get(s.countryId).disputed_border;
        const expected = Array.isArray(declared) ? declared.filter((id) => src.has(id)).sort() : [];
        assert.deepEqual(s.neighbourRoads.map((r) => r.to), expected, s.countryId);
        for (const r of s.neighbourRoads) assert.equal(r.source, "disputed_border");
      }
    }
  });
  it("deterministic: committed files byte-identical to compiler output", () => {
    for (const [folder, compiled] of lands) {
      const committed = fs.readFileSync(path.join(RES, "World", folder, "settlements.json"), "utf8");
      assert.equal(committed, render(compiled), folder);
      assert.equal(render(compiled), render(compileAll(path.join(RES, "Canon")).lands.get(folder)));
    }
  });
});
