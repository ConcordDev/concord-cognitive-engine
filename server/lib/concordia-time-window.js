
// AD-A09 time_window objective. Clock is the B4 server world clock
// (world-clock.js getWorldPhase [0,1), getDayPhase segments
// dawn/morning/midday/afternoon/dusk/night). Authored row is real:
// sealed-record obj_seal3_wait {type:"time_window",
// target:"asbir_writing_hours", "Wait for Quartus phase"} — but no
// Quartus->segment/phase mapping exists anywhere in tree, so this
// layer never invents one: the window spec must be supplied
// server-side ({segments:[...]} or {phaseFrom,phaseTo}); without
// it the result is window-undefined-honest. Behind
// cf.quest.timeWindow (default OFF).
import { getDayPhase, getWorldPhase } from "./world-clock.js";
export const WINDOW_SEGMENTS = Object.freeze(
  ["dawn", "morning", "midday", "afternoon", "dusk", "night"]);
export function authoredTimeWindowObjectives(quest) {
  return (quest?.objectives ?? []).filter((o) => o?.type === "time_window");
}
export function phaseInWindow(phase, window) {
  if (!Number.isFinite(phase) || !window) return null;
  if (Array.isArray(window.segments)) {
    const seg = getDayPhase(((phase % 1) + 1) % 1);
    return window.segments.includes(seg);
  }
  if (Number.isFinite(window.phaseFrom) && Number.isFinite(window.phaseTo)) {
    const p = ((phase % 1) + 1) % 1;
    return window.phaseFrom <= window.phaseTo
      ? p >= window.phaseFrom && p < window.phaseTo
      : p >= window.phaseFrom || p < window.phaseTo; // wraps midnight
  }
  return null;
}
export function validateTimeWindow({ quest, objectiveId = null, target,
  window = null, nowMs = null, phase = null } = {}) {
  const objectives = authoredTimeWindowObjectives(quest);
  if (!objectives.length)
    {return { ok: false, reason: "quest-has-no-time-window-objective",
      honestEmpty: true };}
  const obj = objectives.find((o) =>
    (objectiveId ? o.id === objectiveId : true) && o.target === target);
  if (!obj) {return { ok: false, reason: "time-window-target-not-authored",
    authoredTargets: objectives.map((o) => o.target) };}
  const spec = window ?? obj.window ?? null;
  if (!spec)
    {return { ok: false, reason: "window-undefined-honest",
      note: "authored target names no clock mapping in tree; server must supply window spec, none invented",
      target: obj.target };}
  const p = Number.isFinite(phase) ? phase
    : getWorldPhase(nowMs ?? Date.now());
  const inside = phaseInWindow(p, spec);
  if (inside === null)
    {return { ok: false, reason: "window-spec-invalid", window: spec };}
  if (!inside)
    {return { ok: false, reason: "outside-time-window", phase: p,
      segment: getDayPhase(((p % 1) + 1) % 1), window: spec };}
  return { ok: true, objectiveId: obj.id, target: obj.target, phase: p,
    segment: getDayPhase(((p % 1) + 1) % 1), window: spec,
    report: { type: "time_window", target: obj.target } };
}
