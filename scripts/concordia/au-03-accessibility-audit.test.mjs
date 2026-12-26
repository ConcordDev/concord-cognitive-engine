import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { accessibilityAudit, auditPalettes,
  normalizeAccessibilitySettings, CONTRAST_MIN }
  from "../../server/lib/concordia-accessibility-audit.js";
describe("AU-03 accessibility audit", () => {
  it("palette contrast computed over real AU-P13 roles, failures named", () => {
    const r = auditPalettes();
    assert.equal(r.counts.modes, 2);
    assert.equal(r.counts.rolePairs, 12);
    for (const m of r.modes) for (const role of m.roles) {
      assert.ok(role.ratio > 1);
      assert.equal(role.passes, role.ratio >= CONTRAST_MIN);
    }
    // every violation is a real sub-AA pair, none hidden
    assert.ok(r.violations.every((v) => v.ratio < CONTRAST_MIN));
    assert.equal(r.clean, r.violations.length === 0);
    console.log("AU-03 palette violations vs #101418:",
      JSON.stringify(r.violations));
  });
  it("full audit over real concordia lib sources (AU-P14 scan)", () => {
    const dir = path.join(ROOT, "server/lib");
    const sources = fs.readdirSync(dir)
      .filter((f) => f.startsWith("concordia-") && f.endsWith(".js"))
      .sort().map((f) => ({ name: f, text: read(path.join("server/lib", f)) }));
    const r = accessibilityAudit({ sources,
      lines: [{ speaker: "TEST", text: "TEST line" }, { text: "" }] });
    assert.equal(r.motion.counts.scanned, sources.length);
    assert.ok(r.counts.motionCompliant > 0);
    assert.ok(r.violations.some(
      (v) => v.system === "AU-P12 subtitles"));
    assert.ok(r.presentationChecklist
      .every((c) => /proof-blocked/.test(c.proof)));
    console.log("AU-03 motion violations:",
      JSON.stringify(r.motion.violations.map((v) => v.name)));
  });
  it("settings normalization: clamps + named fallbacks (in-scope fix)", () => {
    const s = normalizeAccessibilitySettings(
      { textScale: 99, paletteMode: "nope", reducedMotion: true });
    assert.ok(s.textScale <= 1.6);
    assert.equal(s.paletteMode, "default");
    assert.match(s.paletteNote, /falls back/);
    assert.equal(s.reducedMotion, true);
    const ok = normalizeAccessibilitySettings(
      { paletteMode: "okabe-ito" });
    assert.equal(ok.paletteMode, "okabe-ito");
    assert.equal(ok.paletteNote, null);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ UiAccessibilityAudit, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.ui\.accessibilityAudit': false/);
  });
});
