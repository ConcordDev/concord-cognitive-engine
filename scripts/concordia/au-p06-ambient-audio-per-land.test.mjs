import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { ambientPerLand, ambientModulation }
  from "../../server/lib/concordia-ambient-audio-per-land.js";
const LANDS = ["concord-link-frontier", "sovereign-ruins", "crime",
  "cyber", "fantasy", "superhero", "lattice-crucible", "tunya", "sere"];
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ogg|wav|mp3)$/.test(e.name)) out.push(p);
  }
  return out;
}
describe("AU-P06 ambient audio per land", () => {
  it("real tree audit: only footstep audio, every land ambient missing-named", () => {
    const assets = walk(path.join(U, "Resources"));
    assert.ok(assets.length > 0);
    assert.ok(assets.every((a) => a.includes("Footsteps")), assets.join(","));
    const out = ambientPerLand({ landIds: LANDS, assets });
    assert.equal(out.counts.lands, 9);
    assert.equal(out.counts.present, 0);
    assert.equal(out.counts.missing, 9);
    assert.deepEqual(out.missingLands, LANDS);
  });
  it("mapping only from a real supplied ambient asset naming the land", () => {
    const out = ambientPerLand({ landIds: ["crime"],
      assets: ["TEST/crime-ambient-bed.ogg", "TEST/footstep00.ogg"] });
    assert.equal(out.counts.present, 1);
    assert.match(out.rows[0].asset, /crime-ambient/);
  });
  it("modulation deterministic over real weather types; unknown refused", () => {
    assert.equal(ambientModulation({ weather: "clear", phase: "day" }).gain, 1);
    assert.equal(ambientModulation({ weather: "storm", phase: "night" }).gain, 0.3);
    assert.equal(ambientModulation({ weather: "lava" }).ok, false);
    assert.match(read("server/lib/weather.js"), /"storm"/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AudioAmbientPerLand, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.audio\.ambientPerLand': false/);
  });
});
