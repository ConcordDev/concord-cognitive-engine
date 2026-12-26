import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { applyPalette, contrastRatio, relativeLuminance, OKABE_ITO }
  from "../../server/lib/concordia-colorblind-palettes.js";
describe("AU-P13 colorblind palettes", () => {
  it("WCAG contrast math: black/white = 21, same colour = 1", () => {
    assert.ok(Math.abs(contrastRatio("#000000", "#FFFFFF") - 21) < 0.01);
    assert.ok(Math.abs(contrastRatio("#E69F00", "#E69F00") - 1) < 1e-9);
    assert.equal(relativeLuminance("#FFFFFF"), 1);
    assert.equal(contrastRatio("not-a-colour", "#FFFFFF"), null);
  });
  it("Okabe-Ito roles distinguishable + contrast reported per role", () => {
    const r = applyPalette("okabe-ito", { background: "#101418" });
    assert.equal(r.ok, true);
    const hexes = Object.values(r.roles).map((x) => x.hex);
    assert.equal(new Set(hexes).size, hexes.length); // all distinct
    assert.equal(r.roles.hostile.hex, OKABE_ITO.vermillion);
    for (const role of Object.values(r.roles))
      assert.ok(role.contrastVsBackground > 1);
    // failing pairs are named, never hidden
    assert.ok(Array.isArray(r.failing));
    const strict = applyPalette("okabe-ito",
      { background: "#101418", minRatio: 21 });
    assert.equal(strict.failing.length, hexes.length);
  });
  it("unknown mode refused by name, no silent substitution", () => {
    const r = applyPalette("protanopia-diagnosed-mode");
    assert.equal(r.ok, false); assert.match(r.reason, /unknown-palette-mode/);
    assert.match(applyPalette("high-contrast").note, /no medical claim/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ UiColorblindPalettes, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.ui\.colorblindPalettes': false/);
  });
});
