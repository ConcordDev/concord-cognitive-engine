import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { auditReducedMotion, reducedMotionGate,
  normalizeReducedMotionSettings }
  from "../../server/lib/concordia-reduced-motion-audit.js";
describe("AU-P14 reduced-motion audit", () => {
  it("synthetic TEST sources: guarded compliant, unguarded violation", () => {
    const r = auditReducedMotion([
      { name: "TEST-guarded.js",
        text: "shakeAmplitude = reducedMotion ? 0 : 1" },
      { name: "TEST-unguarded.js", text: "cameraShake = 2; animated = true" },
      { name: "TEST-plain.js", text: "const x = 1" }]);
    assert.equal(r.compliant.length, 1);
    assert.equal(r.violations.length, 1);
    assert.equal(r.violations[0].name, "TEST-unguarded.js");
    assert.equal(r.clean, false);
    assert.equal(reducedMotionGate({ reducedMotion: true }, "anim", "static"),
      "static");
    assert.equal(reducedMotionGate({}, "anim", "static"), "anim");
    assert.equal(normalizeReducedMotionSettings({}).source,
      "default-off-named");
  });
  it("real tree audit: known three compliant, violations named as found", () => {
    const dir = path.join(ROOT, "server/lib");
    const files = fs.readdirSync(dir)
      .filter((f) => f.startsWith("concordia-") && f.endsWith(".js")
        && f !== "concordia-reduced-motion-audit.js");
    const sources = files.map((f) => ({ name: f,
      text: fs.readFileSync(path.join(dir, f), "utf8") }));
    const r = auditReducedMotion(sources);
    const compliantNames = r.compliant.map((c) => c.name);
    for (const known of ["concordia-damage-numbers.js",
        "concordia-hitstop.js", "concordia-weapon-trails.js"])
      assert.ok(compliantNames.includes(known), known);
    console.log("AU-P14 scanned", r.counts.scanned, "compliant",
      JSON.stringify(compliantNames), "violations",
      JSON.stringify(r.violations.map((v) => v.name + ":" + v.keywords)));
    // C# settings surface carries the toggle (ConcordiaSettings.cs).
    const settings = read(path.join(U, "Scripts/Aura/ConcordiaSettings.cs"));
    assert.match(settings, /ReducedMotion/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AudioReducedMotionAudit, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.audio\.reducedMotionAudit': false/);
  });
});
