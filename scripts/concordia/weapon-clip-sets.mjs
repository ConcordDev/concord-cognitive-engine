
// AN-08 magic + firearm clip sets (+ archery, which the manifest
// also really carries). Mapped only to clips present in the Mixamo
// 110 manifest; absent verbs stay null+named — neighbours are not
// substituted (Rifle_Aiming_Idle is not a pistol aim). Playback
// over locomotion is AN-F08 editor cross-lane; behind
// cf.anim.weaponSets (default OFF). JS mirror of WeaponClipSets.cs.
export const WEAPON_CLIP_SETS = {
  magic: [
    { verb: "cast_1h", clip: "Standing_1H_Cast_Spell_01", note: null },
    { verb: "cast_2h", clip: "Standing_2H_Cast_Spell_01", note: null },
    { verb: "magic_attack", clip: "Standing_2H_Magic_Attack_01", note: null },
    { verb: "magic_idle", clip: null, note: "MISSING: no caster idle in Mixamo 110" },
    { verb: "magic_channel", clip: null, note: "MISSING: no channel/loop cast in Mixamo 110" },
  ],
  firearm: [
    { verb: "rifle_fire", clip: "Firing_Rifle", note: null },
    { verb: "rifle_aim", clip: "Rifle_Aiming_Idle", note: null },
    { verb: "pistol_fire", clip: "Shooting_Pistol", note: null },
    { verb: "reload", clip: "Reloading", note: "generic reload; weapon-specific reloads missing" },
    { verb: "pistol_aim", clip: null, note: "MISSING: Rifle_Aiming_Idle is not a substitute" },
    { verb: "shotgun_fire", clip: null, note: "MISSING in Mixamo 110" },
    { verb: "firearm_draw", clip: null, note: "MISSING in Mixamo 110" },
    { verb: "firearm_holster", clip: null, note: "MISSING in Mixamo 110" },
  ],
  archery: [
    { verb: "bow_draw", clip: "Standing_Draw_Arrow", note: null },
    { verb: "bow_fire", clip: "Shooting_Arrow", note: null },
    { verb: "bow_idle", clip: null, note: "MISSING: no bow idle in Mixamo 110" },
  ],
};
export function clipFor(set, verb) {
  const row = (WEAPON_CLIP_SETS[set] ?? []).find((r) => r.verb === verb);
  return row ? row.clip : null;
}
export function setCoverage(manifestNames) {
  const names = new Set(manifestNames);
  const mapped = [], missing = [], broken = [];
  let total = 0;
  for (const rows of Object.values(WEAPON_CLIP_SETS))
    for (const row of rows) {
      total++;
      if (row.clip == null) missing.push(row.verb);
      else if (names.has(row.clip)) mapped.push(row.verb);
      else broken.push(`${row.verb}->${row.clip}`);
    }
  return { total, mapped, missing, broken };
}
