// AN-F17 interact/pickup/talk/repair clip mapping + coverage tool.
// Mapping is verified against the real Mixamo 110 manifest: a verb maps
// only to a clip that exists; missing verbs stay missing by name
// (repair/chopping/hammering/sawing/sweeping/reading/cooking/eating
// have no clip in the manifest — neighbours like Digging/Drinking/
// Writing exist but are NOT substituted). AN-F08 (upper-body layer) is
// the editor cross-lane dep for playing these over locomotion; the
// mapping/coverage half is headless-provable here.
export const INTERACT_CLIPS = [
  { verb: "interact", clip: "Pointing_Gesture", note: "generic reach/point; no dedicated interact clip in manifest" },
  { verb: "pickup", clip: "Picking_Up", note: null },
  { verb: "talk", clip: "Talking", note: null },
  { verb: "repair", clip: null, note: "MISSING: no Fixing/Hammering clip in Mixamo 110 (UAL Fixing_Kneeling is not in the manifest); route AN-03/AN-04 Q9" },
  { verb: "beckon", clip: "Beckoning", note: null },
  { verb: "lift", clip: "Lifting_Object", note: null },
  { verb: "push", clip: "Pushing", note: null },
  { verb: "pull", clip: "Pull_Heavy_Object", note: null },
  { verb: "dig", clip: "Digging", note: null },
  { verb: "open_lid", clip: "Opening_A_Lid", note: null },
  { verb: "water", clip: "Watering", note: null },
  { verb: "fish_cast", clip: "Fishing_Cast", note: null },
  { verb: "fish_idle", clip: "Fishing_Idle", note: null },
  { verb: "drink", clip: "Drinking", note: "drinking exists; eating does not" },
  { verb: "write", clip: "Writing", note: "writing exists; reading does not" },
  { verb: "type", clip: "Typing", note: null },
  { verb: "sit_chair", clip: "Sitting_Idle_Chair", note: null },
  { verb: "sit_floor", clip: "Sitting_Idle_Floor", note: null },
  { verb: "sleep", clip: "Sleeping_Idle", note: null },
  { verb: "climb_ladder", clip: "Climbing_Ladder", note: null },
  // Known gaps — no clip in the manifest, named, never substituted:
  { verb: "chopping", clip: null, note: "MISSING in Mixamo 110" },
  { verb: "hammering", clip: null, note: "MISSING in Mixamo 110" },
  { verb: "sawing", clip: null, note: "MISSING in Mixamo 110" },
  { verb: "sweeping", clip: null, note: "MISSING in Mixamo 110" },
  { verb: "reading", clip: null, note: "MISSING in Mixamo 110 (Writing exists, not a substitute)" },
  { verb: "cooking", clip: null, note: "MISSING in Mixamo 110" },
  { verb: "eating", clip: null, note: "MISSING in Mixamo 110 (Drinking exists, not a substitute)" },
];

export function coverage(manifestNames) {
  const names = new Set(manifestNames);
  const mapped = [], missing = [], broken = [];
  for (const row of INTERACT_CLIPS) {
    if (row.clip == null) missing.push(row.verb);
    else if (names.has(row.clip)) mapped.push(row.verb);
    else broken.push(`${row.verb}->${row.clip} (clip not in manifest)`);
  }
  return { total: INTERACT_CLIPS.length, mapped, missing, broken,
    coverageRatio: mapped.length / INTERACT_CLIPS.length };
}
