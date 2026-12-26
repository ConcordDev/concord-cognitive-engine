
// AN-08 pin: magic + firearm (+archery, manifest-real) clip sets
// mapped only to clips in the real Mixamo manifest; absent verbs
// null+named, no substitution. cf.anim.weaponSets default OFF;
// playback layer AN-F08 editor cross-lane.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { WEAPON_CLIP_SETS, clipFor, setCoverage } from "./weapon-clip-sets.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const names = JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, ""));
describe("AN-08 magic + firearm clip sets", () => {
  it("every mapped clip exists in manifest; gaps null+named", () => {
    const cov = setCoverage(names);
    assert.deepEqual(cov.broken, []);
    assert.equal(cov.total, cov.mapped.length + cov.missing.length);
    for (const gap of ["magic_idle", "magic_channel", "pistol_aim",
      "shotgun_fire", "firearm_draw", "firearm_holster"])
      assert.ok(cov.missing.includes(gap), gap);
    assert.equal(clipFor("magic", "cast_1h"), "Standing_1H_Cast_Spell_01");
    assert.equal(clipFor("magic", "cast_2h"), "Standing_2H_Cast_Spell_01");
    assert.equal(clipFor("magic", "magic_attack"), "Standing_2H_Magic_Attack_01");
    assert.equal(clipFor("firearm", "rifle_fire"), "Firing_Rifle");
    assert.equal(clipFor("firearm", "rifle_aim"), "Rifle_Aiming_Idle");
    assert.equal(clipFor("firearm", "pistol_fire"), "Shooting_Pistol");
    assert.equal(clipFor("firearm", "reload"), "Reloading");
    assert.equal(clipFor("archery", "bow_draw"), "Standing_Draw_Arrow");
    assert.equal(clipFor("archery", "bow_fire"), "Shooting_Arrow");
    assert.equal(clipFor("magic", "magic_idle"), null);
    assert.equal(clipFor("nope", "cast_1h"), null);
  });
  it("C# mirror identical; flag default off both sides", () => {
    const cs = read(path.join(U, "Scripts/Aura/WeaponClipSets.cs"));
    for (const [set, rows] of Object.entries(WEAPON_CLIP_SETS))
      for (const row of rows)
        if (row.clip) assert.ok(cs.includes(`{ "${set}:${row.verb}", "${row.clip}" }`),
          `${set}:${row.verb}`);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimWeaponSets, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.anim\.weaponSets': false/);
  });
});
