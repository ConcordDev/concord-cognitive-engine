
// AU-P04 combat audio + mixer. Bus/ducking logic only; asset
// reality named: the only audio in Resources is Footsteps/*.ogg —
// there are NO combat clips in tree, so combat cues resolve to
// missing-honest entries, never placeholder sounds claimed as real.
// Settings input mirrors ConcordiaSettings.cs shape (volumes 0..1,
// mute); out-of-range values clamp, missing settings = defaults
// named. Ducking: a combat event ducks ambience by duckDb for
// holdMs then recovers linearly; numbers are tuningPending
// proposals (no audio tuning in tree). Event routing covers the
// SY-C21 combat event kinds. Behind cf.audio.combatMixer.
export const BUSES = Object.freeze(["master", "combat", "ambience", "ui"]);
export const MIXER_TUNING = Object.freeze({
  duckDb: -9, holdMs: 600, recoverMs: 900, tuningPending: true });
export const COMBAT_CUES = Object.freeze({
  "combat:hit": { bus: "combat", asset: null,
    missing: "no-combat-audio-assets-in-tree-honest-missing" },
  "combat:kill": { bus: "combat", asset: null,
    missing: "no-combat-audio-assets-in-tree-honest-missing" },
  "npc:attack": { bus: "combat", asset: null,
    missing: "no-combat-audio-assets-in-tree-honest-missing" },
  "footstep": { bus: "ambience",
    asset: "Concordia/Footsteps/footstep00.ogg", missing: null } });
const clamp01 = (v, dflt) => Number.isFinite(v)
  ? Math.min(1, Math.max(0, v)) : dflt;
export function normalizeMixerSettings(stored = {}) {
  return { master: clamp01(stored.master, 1),
    combat: clamp01(stored.combat, 1),
    ambience: clamp01(stored.ambience, 1),
    ui: clamp01(stored.ui, 1),
    muted: stored.muted === true };
}
/** Effective gain per bus at nowMs given last combat event time. */
export function busGains(settings, { lastCombatAtMs = null,
  nowMs = 0, tuning = MIXER_TUNING } = {}) {
  const s = normalizeMixerSettings(settings);
  if (s.muted) {return { master: 0, combat: 0, ambience: 0, ui: 0,
    duckDbApplied: 0, muted: true };}
  let duckDbApplied = 0;
  if (lastCombatAtMs !== null) {
    const since = nowMs - lastCombatAtMs;
    if (since >= 0 && since < tuning.holdMs) duckDbApplied = tuning.duckDb;
    else if (since >= tuning.holdMs
        && since < tuning.holdMs + tuning.recoverMs)
      {duckDbApplied = tuning.duckDb
        * (1 - (since - tuning.holdMs) / tuning.recoverMs);}
  }
  const duckLinear = Math.pow(10, duckDbApplied / 20);
  return { master: s.master, combat: s.master * s.combat,
    ambience: s.master * s.ambience * duckLinear,
    ui: s.master * s.ui, duckDbApplied, muted: false,
    tuningPending: tuning.tuningPending };
}
export function cueFor(eventKind) {
  const cue = COMBAT_CUES[eventKind];
  if (!cue) return { ok: false, reason: "unknown-cue:" + eventKind };
  return { ok: true, bus: cue.bus, asset: cue.asset,
    playable: cue.asset !== null, missing: cue.missing };
}
