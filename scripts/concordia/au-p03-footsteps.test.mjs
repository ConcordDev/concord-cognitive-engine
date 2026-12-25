
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// AU-P03 pin: surface->footstep plan. Real audio in tree is ONE
// generic Kenney set (footstep00..09.ogg, verified on disk);
// per-surface sets do not exist and stay null+named — generic
// fallback is labelled generic, never claimed as surface audio.
// Volume/pitch logic + reduced-motion/volume-scale respect.
// cf.audio.footsteps off = null (legacy Footsteps.cs exactly).
import { footstepPlan, SURFACES } from "./footstep-surface.mjs";
describe("AU-P03 footsteps by surface", () => {
  it("real generic set on disk; per-surface assets honestly missing", () => {
    const dir = path.join(U, "Resources/Concordia/Footsteps");
    const oggs = fs.readdirSync(dir).filter((f) => f.endsWith(".ogg")).sort();
    assert.deepEqual(oggs, Array.from({ length: 10 },
      (_, i) => `footstep0${i}.ogg`));
    for (const s of SURFACES) {
      const plan = footstepPlan({ surface: s, speedMps: 3, flagOn: true });
      assert.equal(plan.clipSet, "Concordia/Footsteps", s);
      assert.equal(plan.surfaceAudio, s === "unknown" ? "generic" : "missing-generic-fallback", s);
      if (s !== "unknown") assert.match(plan.gap, /MISSING/);
    }
    assert.equal(footstepPlan({ surface: "lava", flagOn: true }).gap, "unknown-surface");
  });
  it("volume/pitch: speed, crouch, surface pitch proposals labelled", () => {
    const walk = footstepPlan({ surface: "stone", speedMps: 1.5, flagOn: true });
    const run = footstepPlan({ surface: "stone", speedMps: 6, flagOn: true });
    assert.ok(run.volume > walk.volume);
    const crouch = footstepPlan({ surface: "stone", speedMps: 3, crouched: true, flagOn: true });
    const stand = footstepPlan({ surface: "stone", speedMps: 3, flagOn: true });
    assert.ok(crouch.volume < stand.volume);
    assert.notEqual(footstepPlan({ surface: "snow", speedMps: 3, flagOn: true }).pitch,
      footstepPlan({ surface: "metal", speedMps: 3, flagOn: true }).pitch);
    assert.equal(stand.tuningPending, true);
    assert.equal(footstepPlan({ surface: "stone", speedMps: 0.2, flagOn: true }).audible, false);
  });
  it("accessibility: volume scale clamps, reduced motion dampens, mute wins", () => {
    const base = footstepPlan({ surface: "wood", speedMps: 3, flagOn: true });
    const half = footstepPlan({ surface: "wood", speedMps: 3, volumeScale: 0.5, flagOn: true });
    assert.ok(Math.abs(half.volume - base.volume * 0.5) < 1e-9);
    const rm = footstepPlan({ surface: "wood", speedMps: 3, reducedMotion: true, flagOn: true });
    assert.ok(rm.volume < base.volume);
    assert.equal(footstepPlan({ surface: "wood", speedMps: 3, volumeScale: 0, flagOn: true }).audible, false);
    assert.equal(footstepPlan({ surface: "wood", speedMps: 3, volumeScale: 99, flagOn: true }).volume,
      base.volume);
  });
  it("flag off null; Footsteps.cs wired gated; flag default off", () => {
    assert.equal(footstepPlan({ surface: "stone", speedMps: 3, flagOn: false }), null);
    const cs = read(path.join(U, "Scripts/Footsteps.cs"));
    assert.match(cs, /FootstepSurface\.Plan/);
    assert.match(cs, /ConcordiaFlags\.On\(ConcordiaFlags\.AudioFootsteps\)/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AudioFootsteps, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.audio\.footsteps': false/);
  });
});
