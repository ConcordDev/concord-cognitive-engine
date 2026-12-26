
// AN-F11 heavy attack presentation. Plan resolver only: clip choice
// (real Mixamo manifest clips or null+named gap per FightStyle) plus
// the presentation constants that ALREADY exist in tree — duration
// scale 1.28 / contact 0.36 / combo-open 0.55 (CombatMotion.cs),
// shake base 0.22 heavy / 0.12 light / 0.05 miss and trail 0.22/0.12
// (CombatFeel.cs). Nothing here invents tuning. Behind
// cf.anim.combat (default OFF): flag off returns null = legacy path.
// Playback layer AN-F08 editor cross-lane; feel proof-blocked-editor.
// JS mirror of HeavyAttackPresentation.cs.
export const HEAVY_CLIPS = {
  Sword: { clip: "Great_Sword_Slash", lightClip: "One_Hand_Sword_Combo", gap: null },
  MuayThai: { clip: "Roundhouse_Kick", lightClip: null, gap: null },
  Karate: { clip: null, lightClip: "Punch_Combo",
    gap: "MISSING: no Karate heavy clip in Mixamo 110 (Punch_Combo is the light combo)" },
  WingChun: { clip: null, lightClip: null,
    gap: "MISSING: no WingChun heavy or light clip in Mixamo 110" },
  Capoeira: { clip: null, lightClip: null,
    gap: "MISSING: no Capoeira heavy or light clip in Mixamo 110" },
  Generic: { clip: "Standing_Melee_Attack_Downward", lightClip: null,
    gap: null, note: "generic overhead; style-specific heavies above" },
};
export function heavyAttackPlan({ style = "Generic", heavy = true,
  connected = true, flagOn = false } = {}) {
  if (!flagOn) return null;
  const row = HEAVY_CLIPS[style] ?? HEAVY_CLIPS.Generic;
  return {
    style, heavy,
    clip: heavy ? row.clip : row.lightClip,
    gap: heavy ? row.gap : (row.lightClip ? null : `MISSING: no ${style} light clip in Mixamo 110`),
    durationScale: heavy ? 1.28 : 1,       // CombatMotion.Duration
    contactFraction: 0.36,                  // CombatMotion.Delay
    comboOpenFraction: 0.55,                // CombatMotion.ComboOpen
    shakeBase: connected ? (heavy ? 0.22 : 0.12) : 0.05, // CombatFeel.Strike
    trailSec: heavy ? 0.22 : 0.12,          // CombatFeel.ArmTrail
  };
}
