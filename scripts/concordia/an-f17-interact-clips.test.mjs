// AN-F17 pin: every mapped clip exists in the real Mixamo manifest,
// missing verbs (repair/chopping/hammering/sawing/sweeping/reading/
// cooking/eating) are null+named in JS and C# mirrors (identical maps),
// player logs clip names flag-gated, cf.anim.social default off.
// Upper-body playback: AN-F08 editor cross-lane.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { INTERACT_CLIPS, coverage } from "./interact-clip-map.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("AN-F17 interact/pickup/talk/repair clips", () => {
  const names = JSON.parse(read(path.join(ROOT, "docs/concordia/mixamo-clips-manifest.json")))
    .rows.map((r) => r.name.replace(/\.fbx$/i, ""));
  it("coverage: 19 mapped real, 8 missing named, 0 broken", () => {
    const cov = coverage(names);
    assert.equal(cov.total, 27);
    assert.equal(cov.mapped.length, 19);
    assert.deepEqual(cov.missing.sort(), ["chopping", "cooking", "eating",
      "hammering", "reading", "repair", "sawing", "sweeping"]);
    assert.deepEqual(cov.broken, []);
    for (const verb of ["interact", "pickup", "talk"])
      assert.ok(cov.mapped.includes(verb), verb);
  });
  it("C# mirror identical to JS map", () => {
    const cs = read(path.join(U, "Scripts/Aura/InteractClipMap.cs"));
    for (const row of INTERACT_CLIPS) {
      if (row.clip) assert.ok(cs.includes(`{ "${row.verb}", "${row.clip}" }`), row.verb);
      else assert.ok(cs.includes(`"${row.verb}"`), row.verb);
    }
  });
  it("player logs clip names flag-gated; flag default off", () => {
    const player = read(path.join(U, "Scripts/ConcordiaPlayer.cs"));
    assert.match(player, /\[AN-F17\] interact clip=/);
    assert.match(player, /\[AN-F17\] talk clip=/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimSocial, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.anim\.social': false/);
  });
});
