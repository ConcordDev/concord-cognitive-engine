import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { UI_CUES, resolveUiCue, uiCueInventory }
  from "../../server/lib/concordia-ui-sounds.js";
function resourceAudio(dir, prefix = "") {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + "/" + e.name : e.name;
    if (e.isDirectory()) out.push(...resourceAudio(path.join(dir, e.name), rel));
    else if (/\.(ogg|wav|mp3)$/i.test(e.name)) out.push(rel);
  }
  return out;
}
describe("AU-P05 UI sounds", () => {
  it("asset reality: only footsteps audio in Resources, UI cues missing", () => {
    const audio = resourceAudio(path.join(U, "Resources"));
    assert.ok(audio.length > 0);
    assert.ok(audio.every((a) => a.includes("Footsteps/")),
      JSON.stringify(audio));
    const inv = uiCueInventory(audio);
    assert.equal(inv.present, 0);
    assert.equal(inv.missingCount, Object.keys(UI_CUES).length);
    console.log("AU-P05 resources audio", audio.length,
      "all footsteps; ui cues missing", inv.missingCount);
  });
  it("gain via AU-P04 mixer; flag off + mute = silent; unknown refused", () => {
    const on = resolveUiCue("ui:click",
      { settings: { master: 0.5, ui: 0.8 }, flagOn: true });
    assert.equal(on.ok, true);
    assert.equal(on.playable, false); // no asset — honest
    assert.ok(Math.abs(on.gain - 0.4) < 1e-9);
    assert.match(on.reason, /honest-missing/);
    assert.equal(resolveUiCue("ui:click", { settings: {} }).gain, 0);
    assert.equal(resolveUiCue("ui:click",
      { settings: { muted: true }, flagOn: true }).gain, 0);
    assert.equal(resolveUiCue("ui:bogus", { flagOn: true }).ok, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AudioUiSounds, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.audio\.uiSounds': false/);
  });
});
